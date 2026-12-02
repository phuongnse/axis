using System.Text.Json.Nodes;
using Axis.ControlPlane.Cells;
using Axis.ControlPlane.Jobs;
using Axis.ControlPlane.Plans;
using Axis.ControlPlane.RegionDirectory;
using Npgsql;

namespace Axis.ControlPlane.Subscriptions;

/// <summary>
/// Runs the <c>writeSubscription</c> job: writes the cell's copy of one subscription, see
/// <c>docs/reference/subscriptions.md#what-a-tenant-administrator-sees</c>. The payload is <c>{ subscriptionId }</c>. One
/// <c>PUT /api/cell/tenants/{id}/subscription</c> sets the plan's name in each locale, the state and the date that the state's term names. The plan is the
/// pinned plan version, or the newest trial plan when the subscription pins none, as <c>docs/reference/plans.md#from-a-plan-to-the-quotas</c> says. The date
/// is the paid-through date at 00:00 UTC for <c>active</c> and the subscription's next date for every other state. The call sets the whole copy, so a repeat
/// writes the same row. A subscription that is <c>deleting</c> or <c>deleted</c>, and a tenant with no row in the region directory, get no call and the job
/// succeeds, as a trial that waits for a cell has no copy to write yet. A catalogue with no trial plan for a subscription that pins none, a cell that is not one
/// of the region's and a failed cell call fail the job, so the job queue retries it. The job changes no subscription, so it writes no audit record. A failure
/// logs a warning that names the subscription and the cell, never the tenant.
/// </summary>
internal sealed partial class SubscriptionCopy(
    NpgsqlDataSource controlPlane,
    [FromKeyedServices("directory")] NpgsqlDataSource directory,
    CellClients cells,
    PlanCatalogue catalogue,
    ILogger<SubscriptionCopy> logger) : IJobHandler
{
    public const string JobKind = "writeSubscription";

    public string Kind => JobKind;

    /// <summary>
    /// Queues a <c>writeSubscription</c> job for a subscription and returns its id. Each change of a subscription queues it in the
    /// <paramref name="transaction"/> of its own change, so both commit or neither does.
    /// </summary>
    public static Task<Guid> EnqueueAsync(NpgsqlConnection connection, NpgsqlTransaction? transaction, Guid subscriptionId, CancellationToken cancellationToken) =>
        JobQueue.EnqueueAsync(connection, transaction, JobKind, new JsonObject { ["subscriptionId"] = subscriptionId.ToString() }, null, cancellationToken);

    public async Task RunAsync(ClaimedJob job, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(job);
        var id = Guid.TryParse(TenantRecordJobs.Text(job.Payload, "subscriptionId", Kind), out var parsed)
            ? parsed
            : throw new InvalidOperationException($"The {Kind} payload has no valid subscriptionId.");

        string tenantId;
        string state;
        DateTimeOffset nextAt;
        DateOnly? paidThrough;
        await using (var select = controlPlane.CreateCommand("SELECT tenant_id, state, next_at, paid_through FROM control_plane.subscriptions WHERE id = $1"))
        {
            select.Parameters.AddWithValue(id);
            await using var reader = await select.ExecuteReaderAsync(cancellationToken);
            if (!await reader.ReadAsync(cancellationToken) || reader.GetString(1) is "deleting" or "deleted")
            {
                return;
            }

            tenantId = reader.GetString(0);
            state = reader.GetString(1);
            nextAt = reader.IsDBNull(2) ? default : reader.GetFieldValue<DateTimeOffset>(2);
            paidThrough = reader.IsDBNull(3) ? null : reader.GetFieldValue<DateOnly>(3);
        }

        PlanVersion plan;
        await using (var connection = await controlPlane.OpenConnectionAsync(cancellationToken))
        {
            plan = (await SubscriptionPlans.ReadAsync(connection, null, id, catalogue, cancellationToken))?.Plan
                ?? catalogue.Trial
                ?? throw new InvalidOperationException($"The subscription {id} pins no plan and the catalogue has no trial plan, so its copy has no plan name.");
        }

        // Only an active subscription names the day it is paid through. Every other state names the term that next_at holds.
        if (state == "active")
        {
            nextAt = paidThrough is { } day
                ? new DateTimeOffset(day.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero)
                : throw new InvalidOperationException($"The subscription {id} is active and has no paid-through date.");
        }
        else if (nextAt == default)
        {
            throw new InvalidOperationException($"The subscription {id} is {state} and has no next date.");
        }

        var cellId = await TenantCells.FindCellIdAsync(directory, tenantId, cancellationToken);
        if (cellId is null)
        {
            // A trial that waits for a cell has no row yet. The job that marks its sign-up ready queues this job again.
            return;
        }

        var cell = TenantCells.Client(cells, cellId);
        if (cell is null)
        {
            LogNoCell(id);
            throw new InvalidOperationException($"The copy of the subscription {id} could not be written: its cell is not one of the region's.");
        }

        try
        {
            await cell.PutSubscriptionAsync(tenantId, new CellSubscriptionCopy(plan.NameEn, plan.NameVi, state, nextAt), cancellationToken);
        }
        catch (Exception exception) when (exception is CellCallException or TimeoutException)
        {
            LogWriteFailed(exception, id, cell.CellId);
            throw;
        }
    }

    [LoggerMessage(LogLevel.Warning, "The copy of the subscription {SubscriptionId} could not be written: its cell is not one of the region's. The job tries again.")]
    private partial void LogNoCell(Guid subscriptionId);

    [LoggerMessage(LogLevel.Warning, "The copy of the subscription {SubscriptionId} could not be written, as the cell {CellId} did not accept the call. The job tries again.")]
    private partial void LogWriteFailed(Exception exception, Guid subscriptionId, string cellId);
}
