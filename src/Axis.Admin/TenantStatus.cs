using Axis.Tenancy.Platform;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Axis.Admin;

/// <summary>
/// <c>tenant suspend</c>, <c>tenant resume</c>, <c>tenant read-only</c> and <c>tenant list</c>. They write and read only the tenant directory.
/// The hosts pick a change up at their next directory refresh.
/// </summary>
internal static class TenantStatus
{
    private const string Active = "active";

    private const string Suspended = "suspended";

    private const string ReadOnly = "readOnly";

    private const string Provisioning = "provisioning";

    internal const string UnknownMessage = "The tenant does not exist.";

    internal const string ProvisioningMessage = "the tenant is still provisioning. Finish tenant create first.";

    internal const string SuspendedMessage = "the tenant is suspended. Resume it first.";

    /// <summary>The columns of <c>tenant list</c>, which docs/reference/tenant-status-commands.md#tenant-list documents.</summary>
    internal static readonly string[] ListHeader = ["id", "status", "hosts", "schema version", "preview of"];

    public static Task<int> SuspendAsync(string connectionString, string id, TenantAudit audit, TextWriter output, TextWriter error, CancellationToken cancellationToken) =>
        SetAsync(connectionString, id, [Active, ReadOnly], Suspended, audit, output, error, cancellationToken);

    public static Task<int> ResumeAsync(string connectionString, string id, TenantAudit audit, TextWriter output, TextWriter error, CancellationToken cancellationToken) =>
        SetAsync(connectionString, id, [Suspended, ReadOnly], Active, audit, output, error, cancellationToken);

    public static Task<int> ReadOnlyAsync(string connectionString, string id, TenantAudit audit, TextWriter output, TextWriter error, CancellationToken cancellationToken) =>
        SetAsync(connectionString, id, [Active], ReadOnly, audit, output, error, cancellationToken);

    /// <summary>
    /// Moves a tenant from one of the <paramref name="from"/> statuses to another with one conditional update, so a <c>tenant create</c>
    /// that finishes at the same moment is never overwritten. A read first refuses an unknown tenant, so that a refusal writes no audit record.
    /// When the update changed no row, a second read tells a no-op from a refusal.
    /// </summary>
    private static async Task<int> SetAsync(
        string connectionString,
        string id,
        IReadOnlyList<string> from,
        string to,
        TenantAudit audit,
        TextWriter output,
        TextWriter error,
        CancellationToken cancellationToken)
    {
        try
        {
            await using var connection = new NpgsqlConnection(connectionString);
            await connection.OpenAsync(cancellationToken);

            await using (var exists = new NpgsqlCommand("SELECT status FROM platform.tenants WHERE id = @id", connection))
            {
                exists.Parameters.AddWithValue("id", id);
                if (await exists.ExecuteScalarAsync(cancellationToken) is null)
                {
                    error.WriteLine(UnknownMessage);
                    return 2;
                }
            }

            if (!await audit.WriteAsync(id, output, cancellationToken))
            {
                return 1;
            }

            switch (await ChangeAsync(connection, id, from, to, cancellationToken))
            {
                case StatusChange.Unknown:
                    error.WriteLine(UnknownMessage);
                    return 2;
                case StatusChange.Provisioning:
                    output.WriteLine($"{id} status failed: {ProvisioningMessage}");
                    return 1;
                case StatusChange.Refused:
                    output.WriteLine($"{id} status failed: {SuspendedMessage}");
                    return 1;
                default:
                    // Changed, or unchanged because the tenant already has the wanted status: a no-op that leaves the version alone.
                    output.WriteLine($"{id} status ok");
                    return 0;
            }
        }
        catch (Exception exception) when (exception is NpgsqlException or InvalidOperationException or OperationCanceledException)
        {
            output.WriteLine($"{id} status failed: {Safe(exception)}");
            return 1;
        }
    }

    /// <summary>
    /// Moves a tenant from one of the <paramref name="from"/> statuses to <paramref name="to"/> with one conditional update, so a
    /// <c>tenant create</c> that finishes at the same moment is never overwritten. When the update changed no row, a read tells an
    /// unknown tenant, a provisioning one, a refusal and a no-op apart. The command line and the provisioning jobs both call it.
    /// </summary>
    internal static async Task<StatusChange> ChangeAsync(NpgsqlConnection connection, string id, IReadOnlyList<string> from, string to, CancellationToken cancellationToken)
    {
        await using (var update = new NpgsqlCommand(
            "UPDATE platform.tenants SET status = @to, version = version + 1, updated_at = now(), updated_by = 'operator' WHERE id = @id AND status = ANY(@from)",
            connection))
        {
            update.Parameters.AddWithValue("to", to);
            update.Parameters.AddWithValue("from", from.ToArray());
            update.Parameters.AddWithValue("id", id);
            if (await update.ExecuteNonQueryAsync(cancellationToken) == 1)
            {
                return StatusChange.Changed;
            }
        }

        await using var read = new NpgsqlCommand("SELECT status FROM platform.tenants WHERE id = @id", connection);
        read.Parameters.AddWithValue("id", id);
        var current = (string?)await read.ExecuteScalarAsync(cancellationToken);
        return current switch
        {
            null => StatusChange.Unknown,
            Provisioning => StatusChange.Provisioning,
            _ when current == to => StatusChange.Unchanged,
            _ => StatusChange.Refused,
        };
    }

    /// <summary>Suspends an active or read-only tenant, as <c>tenant suspend</c> does.</summary>
    internal static Task<StatusChange> SuspendChangeAsync(NpgsqlConnection connection, string id, CancellationToken cancellationToken) =>
        ChangeAsync(connection, id, [Active, ReadOnly], Suspended, cancellationToken);

    /// <summary>Resumes a suspended or read-only tenant, as <c>tenant resume</c> does.</summary>
    internal static Task<StatusChange> ResumeChangeAsync(NpgsqlConnection connection, string id, CancellationToken cancellationToken) =>
        ChangeAsync(connection, id, [Suspended, ReadOnly], Active, cancellationToken);

    /// <summary>Makes an active tenant read-only, as <c>tenant read-only</c> does. A suspended tenant is <see cref="StatusChange.Refused"/>.</summary>
    internal static Task<StatusChange> ReadOnlyChangeAsync(NpgsqlConnection connection, string id, CancellationToken cancellationToken) =>
        ChangeAsync(connection, id, [Active], ReadOnly, cancellationToken);

    /// <summary>Sets a provisioning tenant active, as the last step of a create job does. A tenant that already left <c>provisioning</c> is <see cref="StatusChange.Unchanged"/> when it is active and <see cref="StatusChange.Refused"/> otherwise.</summary>
    internal static Task<StatusChange> ActivateChangeAsync(NpgsqlConnection connection, string id, CancellationToken cancellationToken) =>
        ChangeAsync(connection, id, [Provisioning], Active, cancellationToken);

    public static async Task<int> ListAsync(string connectionString, TextWriter output, TextWriter error, CancellationToken cancellationToken)
    {
        List<(string Id, string Status, string SchemaVersion, string? PreviewOf)> tenants;
        ILookup<string, string> hosts;
        try
        {
            await using var platform = new PlatformDbContext(new DbContextOptionsBuilder<PlatformDbContext>().UseNpgsql(connectionString).Options);

            // Only these columns are read, so no secret ever reaches the tool.
            var rows = await platform.Tenants.AsNoTracking()
                .Select(tenant => new { tenant.Id, tenant.Status, tenant.SchemaVersion, tenant.PreviewOf })
                .ToListAsync(cancellationToken);
            var hostRows = await platform.TenantHosts.AsNoTracking()
                .Select(host => new { host.TenantId, host.Host, host.SitePath })
                .ToListAsync(cancellationToken);
            tenants = [.. rows.Select(row => (row.Id, row.Status, row.SchemaVersion, row.PreviewOf)).OrderBy(row => row.Id, StringComparer.Ordinal)];
            hosts = hostRows.OrderBy(row => row.Host, StringComparer.Ordinal).ToLookup(row => row.TenantId, row => row.SitePath is null ? row.Host : $"{row.Host} ({row.SitePath})");
        }
        catch (Exception exception) when (exception is NpgsqlException or InvalidOperationException or OperationCanceledException)
        {
            error.WriteLine($"The setting {AdminCommands.PlatformSetting} could not be used to read the tenant directory.");
            return 1;
        }

        var table = new List<string[]>()
        {
            ListHeader,
        };
        table.AddRange(tenants.Select(tenant => new[]
        {
            tenant.Id,
            tenant.Status,
            string.Join(',', hosts[tenant.Id]),
            tenant.SchemaVersion.Length == 0 ? "-" : tenant.SchemaVersion,
            tenant.PreviewOf ?? "-",
        }));

        var widths = Enumerable.Range(0, ListHeader.Length).Select(column => table.Max(row => row[column].Length)).ToArray();
        foreach (var row in table)
        {
            output.WriteLine(string.Join("  ", row.Select((cell, column) => cell.PadRight(widths[column]))).TrimEnd());
        }

        return 0;
    }

    // Never ToString(): an Npgsql message can name the host.
    private static string Safe(Exception exception) => exception switch
    {
        OperationCanceledException => "canceled",
        InvalidOperationException invalid => invalid.Message,
        PostgresException postgres => postgres.MessageText,
        _ => exception.GetType().Name,
    };
}

/// <summary>The outcome of <see cref="TenantStatus.ChangeAsync"/>.</summary>
internal enum StatusChange
{
    /// <summary>The tenant had the old status and now has the new one.</summary>
    Changed,

    /// <summary>The tenant already had the new status, so nothing changed and the version stays.</summary>
    Unchanged,

    /// <summary>There is no such tenant.</summary>
    Unknown,

    /// <summary>The tenant is still provisioning, so its status is not changed.</summary>
    Provisioning,

    /// <summary>The tenant has a status that the change does not start from, such as a suspended tenant made read-only, so nothing changes.</summary>
    Refused,
}
