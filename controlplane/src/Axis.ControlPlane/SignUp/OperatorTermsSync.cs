using Axis.ControlPlane.Jobs;
using Npgsql;

namespace Axis.ControlPlane.SignUp;

/// <summary>
/// Runs the recurring <c>syncOperatorTerms</c> job: queues one <c>syncTenantOperatorTerms</c> job for each subscription that is not <c>deleting</c> or
/// <c>deleted</c>, see <c>docs/reference/sign-up.md#terms-acceptance</c>. Each of them sends its tenant's cell the current versions of the region's documents
/// and reads back the acceptances the cell recorded. The jobs are queued in one transaction, ordered by subscription id, so a retry never queues part of them,
/// and each tenant is its own job, so one that fails never stops the others. Nothing is queued while the sign-up document settings are not set. The payload
/// is not used.
/// </summary>
internal sealed class OperatorTermsSync(NpgsqlDataSource controlPlane, ControlPlaneOptions options) : IJobHandler
{
    public const string JobKind = "syncOperatorTerms";

    public string Kind => JobKind;

    public async Task RunAsync(ClaimedJob job, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(job);
        if (!options.SignUp.HasDocuments)
        {
            return;
        }

        await using var connection = await controlPlane.OpenConnectionAsync(cancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        var ids = new List<Guid>();
        await using (var select = new NpgsqlCommand(
            "SELECT id FROM control_plane.subscriptions WHERE state NOT IN ('deleting', 'deleted') ORDER BY id",
            connection,
            transaction))
        {
            await using var reader = await select.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                ids.Add(reader.GetGuid(0));
            }
        }

        foreach (var id in ids)
        {
            await TenantOperatorTerms.EnqueueAsync(connection, transaction, id, cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
    }
}
