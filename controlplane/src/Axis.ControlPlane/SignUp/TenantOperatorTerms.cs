using System.Text.Json.Nodes;
using Axis.ControlPlane.Cells;
using Axis.ControlPlane.Jobs;
using Axis.ControlPlane.RegionDirectory;
using Npgsql;

namespace Axis.ControlPlane.SignUp;

/// <summary>
/// Runs the <c>syncTenantOperatorTerms</c> job: sends one subscription's tenant's cell the current terms, data processing agreement and Privacy policy, and
/// appends the acceptances that the cell recorded, see <c>docs/reference/sign-up.md#terms-acceptance</c>. The payload is <c>{ subscriptionId }</c>. The job
/// sends <c>PUT /api/cell/tenants/{id}/operator-terms</c> with each document's version and addresses from the sign-up document settings and, for the terms and the
/// data processing agreement, the version that the tenant accepted most recently in <c>terms_acceptances</c> (the latest <c>accepted_at</c>, then the highest id), or
/// no version. It then reads <c>GET /api/cell/tenants/{id}/operator-terms/acceptances</c> and appends each acceptance through <see cref="TermsAcceptances"/> in one
/// transaction, with the administrator's user id as the account and the cell's time, address, user agent and acceptance id. An acceptance that is already
/// there is not appended again, so a retry or a second run adds nothing. The PUT sets every document, so sending it again each day is safe.
/// <para>
/// A subscription that is gone, <c>deleting</c> or <c>deleted</c>, a tenant with no directory row and a cell that answers <c>404</c> to either call end the
/// job as succeeded with no row: the next run asks again. Nothing is sent while the sign-up document settings are not set. A cell that is not one of the
/// region's, a failed cell call and an acceptance the control plane cannot store fail the job, so the job queue retries it. The job changes no subscription,
/// so it writes no audit record, and a failure logs a warning that names the subscription and the cell, never the tenant, the address or the user agent.
/// </para>
/// </summary>
internal sealed partial class TenantOperatorTerms(
    NpgsqlDataSource controlPlane,
    [FromKeyedServices("directory")] NpgsqlDataSource directory,
    CellClients cells,
    ControlPlaneOptions options,
    ILogger<TenantOperatorTerms> logger) : IJobHandler
{
    public const string JobKind = "syncTenantOperatorTerms";

    public string Kind => JobKind;

    /// <summary>Queues a <c>syncTenantOperatorTerms</c> job for a subscription and returns its id, in the <paramref name="transaction"/> of the sync that queues it.</summary>
    public static Task<Guid> EnqueueAsync(NpgsqlConnection connection, NpgsqlTransaction? transaction, Guid subscriptionId, CancellationToken cancellationToken) =>
        JobQueue.EnqueueAsync(connection, transaction, JobKind, new JsonObject { ["subscriptionId"] = subscriptionId.ToString() }, null, cancellationToken);

    public async Task RunAsync(ClaimedJob job, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(job);
        var id = Guid.TryParse(TenantRecordJobs.Text(job.Payload, "subscriptionId", Kind), out var parsed)
            ? parsed
            : throw new InvalidOperationException($"The {Kind} payload has no valid subscriptionId.");
        if (!options.SignUp.HasDocuments)
        {
            return;
        }

        await using var select = controlPlane.CreateCommand("SELECT tenant_id, state FROM control_plane.subscriptions WHERE id = $1");
        select.Parameters.AddWithValue(id);
        string tenantId;
        await using (var reader = await select.ExecuteReaderAsync(cancellationToken))
        {
            if (!await reader.ReadAsync(cancellationToken) || reader.GetString(1) is "deleting" or "deleted")
            {
                return;
            }

            tenantId = reader.GetString(0);
        }

        var accepted = await ReadAcceptedAsync(tenantId, cancellationToken);
        var cellId = await TenantCells.FindCellIdAsync(directory, tenantId, cancellationToken);
        if (cellId is null)
        {
            return;
        }

        var cell = TenantCells.Client(cells, cellId);
        if (cell is null)
        {
            LogNoCell(id);
            throw new InvalidOperationException($"The operator's terms of the subscription {id} could not be synced: its cell is not one of the region's.");
        }

        try
        {
            var signUp = options.SignUp;
            var body = new CellOperatorTermsBody(
                Document(signUp.Terms, accepted.GetValueOrDefault(TermsAcceptances.Terms)),
                Document(signUp.Dpa, accepted.GetValueOrDefault(TermsAcceptances.Dpa)),
                new CellOperatorTermsPrivacy(signUp.Privacy.Version ?? "", signUp.Privacy.Urls.En, signUp.Privacy.Urls.Vi));
            if (!await cell.PutOperatorTermsAsync(tenantId, body, cancellationToken))
            {
                return;
            }

            if (await cell.ListOperatorTermsAcceptancesAsync(tenantId, cancellationToken) is not { } acceptances)
            {
                return;
            }

            await using var connection = await controlPlane.OpenConnectionAsync(cancellationToken);
            await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
            foreach (var acceptance in acceptances)
            {
                await TermsAcceptances.AppendAsync(
                    transaction,
                    acceptance.UserId,
                    tenantId,
                    acceptance.Document,
                    acceptance.Version,
                    acceptance.PrivacyVersion,
                    acceptance.ClientAddress,
                    acceptance.UserAgent,
                    cancellationToken,
                    acceptance.AcceptedAt,
                    acceptance.Id);
            }

            await transaction.CommitAsync(cancellationToken);
        }
        catch (Exception exception) when (exception is CellCallException or TimeoutException)
        {
            LogSyncFailed(exception, id, cell.CellId);
            throw;
        }
    }

    private static CellOperatorTermsDocument Document(SignUpDocumentOptions document, string? accepted) =>
        new(document.Version ?? "", document.Urls.En, document.Urls.Vi, accepted);

    // The newest accepted version of each document: the latest time, then the highest id.
    private async Task<Dictionary<string, string>> ReadAcceptedAsync(string tenantId, CancellationToken cancellationToken)
    {
        var accepted = new Dictionary<string, string>(StringComparer.Ordinal);
        await using var command = controlPlane.CreateCommand(
            "SELECT DISTINCT ON (document) document, version FROM control_plane.terms_acceptances WHERE tenant_id = $1 ORDER BY document, accepted_at DESC, id DESC");
        command.Parameters.AddWithValue(tenantId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            accepted[reader.GetString(0)] = reader.GetString(1);
        }

        return accepted;
    }

    [LoggerMessage(LogLevel.Warning, "The operator's terms of the subscription {SubscriptionId} could not be synced: its cell is not one of the region's. The job tries again.")]
    private partial void LogNoCell(Guid subscriptionId);

    [LoggerMessage(LogLevel.Warning, "The operator's terms of the subscription {SubscriptionId} could not be synced, as the cell {CellId} did not accept the call. The job tries again.")]
    private partial void LogSyncFailed(Exception exception, Guid subscriptionId, string cellId);
}
