using Axis.Data.Storage;
using Npgsql;
using static Axis.Server.Tests.Polling;

namespace Axis.Integration.Tests;

/// <summary>
/// The grant step takes the grant lock, so the grant steps of servers that start together run one after the other.
/// The test holds the lock on its own connection and checks that a grant queues on it until the lock is released.
/// </summary>
public sealed class RuntimeRoleGrantsTests(PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_grant_waits_while_another_holds_the_grant_lock_and_then_succeeds()
    {
        var schemaConnection = await database.CreateDatabaseAsync("grantlock", CancellationToken);
        await using var holder = new NpgsqlConnection(schemaConnection);
        await holder.OpenAsync(CancellationToken);
        await using var transaction = await holder.BeginTransactionAsync(CancellationToken);
        await using (var command = new NpgsqlCommand($"SELECT pg_advisory_xact_lock({RuntimeRoleGrants.LockKey})", holder, transaction))
        {
            await command.ExecuteNonQueryAsync(CancellationToken);
        }

        var grant = PostgreSqlServer.GrantRuntimeRoleAsync(schemaConnection, CancellationToken);
        await WaitForWaiterAsync(schemaConnection);
        Assert.False(grant.IsCompleted);

        await transaction.CommitAsync(CancellationToken);
        await grant;
    }

    private static Task<long> WaitForWaiterAsync(string connectionString) =>
        WaitForAsync(() => WaitingCountAsync(connectionString), waiting => waiting >= 1, "The grant did not queue on the lock in time.");

    private static async Task<long> WaitingCountAsync(string connectionString)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand(
            """
            SELECT count(*) FROM pg_locks
            WHERE locktype = 'advisory'
              AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
              AND NOT granted
            """,
            connection);
        return (long)(await command.ExecuteScalarAsync(CancellationToken))!;
    }
}
