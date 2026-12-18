using Npgsql;

namespace Axis.Tenancy.Platform;

/// <summary>
/// Limits the platform reader role, the user of <c>ConnectionStrings:Platform</c>, to reading the
/// <c>platform</c> schema: <c>USAGE</c> on the schema and <c>SELECT</c> on its tables, and <c>INSERT</c> on
/// <c>data_protection_keys</c>, where the server stores its keys, and <c>INSERT</c>, <c>UPDATE</c> and <c>DELETE</c> on
/// <c>tenant_usage</c>, <c>tenant_usage_latest</c> and <c>tenant_token_usage</c>, where a cell's worker and the agent host keep usage, on <c>tenant_leases</c>, where
/// the hosts of a cell share their running work, on <c>operator_sessions</c>, where the cell console keeps the sessions of its operators, <c>INSERT</c> on <c>jobs</c>, where the provisioning API queues its
/// jobs, <c>INSERT</c> on <c>tenant_host_requests</c>, where it stores the requests for hosts of a tenant's own, <c>INSERT</c> on <c>tenant_operator_terms_acceptances</c>, where a tenant host records an acceptance that is never changed or deleted, and <c>INSERT</c> and <c>UPDATE</c> on <c>tenant_daily_counters</c>,
/// where it counts the emails of the day, and <c>INSERT</c> and <c>UPDATE</c> on <c>host_keys</c>, where the agent host publishes its public key and which it never deletes from, and <c>UPDATE</c> on the column <c>last_used_at</c> alone of <c>person_secrets</c> and <c>person_ai_connections</c>, where the agent host records a use, and nothing else. The one exception to reading is
/// <c>audit_records</c>: the role has no right on it at all.
/// Any wider right it had there is revoked. The role name comes from configuration, so an EF Core migration
/// cannot hold it. The server runs this step after the platform migrations.
/// </summary>
public static class PlatformRoleGrants
{
    /// <summary>The <c>pg_advisory_xact_lock</c> key that serializes the platform grant steps of concurrent servers.</summary>
    public const long LockKey = 0x4158_4953_504C_4752; // "AXISPLGR" in ASCII.

    /// <summary>
    /// Applies the grants over <paramref name="connection"/>, which must be the platform schema role, in one
    /// transaction. The transaction holds the advisory lock <see cref="LockKey"/> until it ends, so servers
    /// that start together run this step one after the other. It can run any number of times. It throws <see cref="InvalidOperationException"/> when
    /// <paramref name="readerRole"/> is the role the connection uses, because revoking rights from that role
    /// would remove the owner's own access.
    /// </summary>
    public static async Task ApplyAsync(NpgsqlConnection connection, string readerRole, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(connection);
        ArgumentException.ThrowIfNullOrWhiteSpace(readerRole);

        var role = Quote(readerRole);
        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);

        // Concurrent servers run these grants at the same time, and their GRANT statements update the same catalog rows.
        await using (var lockCommand = new NpgsqlCommand($"SELECT pg_advisory_xact_lock({LockKey})", connection, transaction))
        {
            await lockCommand.ExecuteNonQueryAsync(cancellationToken);
        }

        await using (var check = new NpgsqlCommand("SELECT current_user = @role", connection, transaction))
        {
            check.Parameters.AddWithValue("role", readerRole);
            if ((bool)(await check.ExecuteScalarAsync(cancellationToken))!)
            {
                throw new InvalidOperationException(
                    $"The role of ConnectionStrings:Platform, '{readerRole}', is the role of ConnectionStrings:PlatformSchema. They must be different roles.");
            }
        }

        await using (var grants = new NpgsqlCommand(
            $"""
            REVOKE ALL ON SCHEMA platform FROM {role};
            GRANT USAGE ON SCHEMA platform TO {role};
            REVOKE ALL ON ALL TABLES IN SCHEMA platform FROM {role};
            REVOKE ALL ON ALL SEQUENCES IN SCHEMA platform FROM {role};
            GRANT SELECT ON ALL TABLES IN SCHEMA platform TO {role};
            GRANT INSERT ON platform.data_protection_keys TO {role};
            GRANT INSERT, UPDATE, DELETE ON platform.tenant_usage, platform.tenant_usage_latest, platform.tenant_token_usage TO {role};
            GRANT INSERT, UPDATE, DELETE ON platform.tenant_leases TO {role};
            GRANT INSERT, UPDATE, DELETE ON platform.operator_sessions TO {role};
            GRANT INSERT ON platform.jobs TO {role};
            GRANT INSERT ON platform.tenant_host_requests TO {role};
            GRANT INSERT ON platform.tenant_operator_terms_acceptances TO {role};
            GRANT INSERT, UPDATE ON platform.tenant_daily_counters TO {role};
            GRANT INSERT, UPDATE ON platform.host_keys TO {role};
            GRANT UPDATE (last_used_at) ON platform.person_secrets, platform.person_ai_connections TO {role};
            REVOKE ALL ON platform.audit_records FROM {role};
            ALTER DEFAULT PRIVILEGES IN SCHEMA platform REVOKE ALL ON TABLES FROM {role};
            ALTER DEFAULT PRIVILEGES IN SCHEMA platform GRANT SELECT ON TABLES TO {role};
            """,
            connection,
            transaction))
        {
            await grants.ExecuteNonQueryAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
    }

    private static string Quote(string identifier) => $"\"{identifier.Replace("\"", "\"\"", StringComparison.Ordinal)}\"";
}
