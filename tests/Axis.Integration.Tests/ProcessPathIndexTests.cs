using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// The unique index of a call keys on the instance, the path, the step and the staged revision, and a null path,
/// the root path, counts as one value. A path row only holds one of the five path states. See
/// <c>docs/reference/process-tables.md#paths</c>.
/// </summary>
public sealed class ProcessPathIndexTests(ProcessStepFixture fixture) : IClassFixture<ProcessStepFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Theory]
    [InlineData("connector_calls")]
    [InlineData("package_calls")]
    public async Task Call_index_accepts_two_calls_that_differ_only_by_path_and_refuses_two_with_the_same_path_null_included(string table)
    {
        await using var connection = await OpenRuntimeAsync();
        var instance = await InsertInstanceAsync(connection);
        var path = await InsertPathAsync(connection, instance, "running");

        // The root path, a null path, and a path stage a call of the same step and revision.
        await InsertCallAsync(connection, table, instance, path: null);
        await InsertCallAsync(connection, table, instance, path);

        // A second call of the root path, and a second call of the path, are refused.
        Assert.Equal(PostgresErrorCodes.UniqueViolation, await ErrorCodeAsync(() => InsertCallAsync(connection, table, instance, path: null)));
        Assert.Equal(PostgresErrorCodes.UniqueViolation, await ErrorCodeAsync(() => InsertCallAsync(connection, table, instance, path)));
    }

    [Fact]
    public async Task Path_row_is_written_over_the_runtime_role_and_refuses_a_state_outside_the_five_path_states()
    {
        await using var connection = await OpenRuntimeAsync();
        var instance = await InsertInstanceAsync(connection);

        foreach (var state in new[] { "running", "waiting", "completed", "failed", "cancelled" })
        {
            await InsertPathAsync(connection, instance, state);
        }

        Assert.Equal(PostgresErrorCodes.CheckViolation, await ErrorCodeAsync(() => InsertPathAsync(connection, instance, "paused")));
    }

    private static async Task<string?> ErrorCodeAsync(Func<Task> action)
    {
        var error = await Assert.ThrowsAsync<PostgresException>(action);
        return error.SqlState;
    }

    private async Task<NpgsqlConnection> OpenRuntimeAsync()
    {
        var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(fixture.ConnectionString));
        await connection.OpenAsync(CancellationToken);
        return connection;
    }

    private async Task<Guid> InsertInstanceAsync(NpgsqlConnection connection)
    {
        var id = Guid.CreateVersion7();
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO axis.process_instances (id, application_id, process_id, subject_entity_id, subject_id, release_id, state, revision, step)
            VALUES (@id, @application, @process, @entity, @subject, @release, 'waiting', 1, 'fanOut')
            """,
            connection);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("application", fixture.Model.Manifest.Id);
        command.Parameters.AddWithValue("process", Guid.NewGuid());
        command.Parameters.AddWithValue("entity", Guid.NewGuid());
        command.Parameters.AddWithValue("subject", Guid.NewGuid());
        command.Parameters.AddWithValue("release", fixture.FirstReleaseId);
        await command.ExecuteNonQueryAsync(CancellationToken);
        return id;
    }

    private static async Task<Guid> InsertPathAsync(NpgsqlConnection connection, Guid instance, string state)
    {
        var id = Guid.CreateVersion7();
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO axis.process_paths (id, process_instance_id, block, branch, state, revision)
            VALUES (@id, @instance, 'fanOut', 'a', @state, 1)
            """,
            connection);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("instance", instance);
        command.Parameters.AddWithValue("state", state);
        await command.ExecuteNonQueryAsync(CancellationToken);
        return id;
    }

    /// <summary>Inserts a call of the step <c>send</c> at staged revision 2, on <paramref name="path"/> or on the root path.</summary>
    private async Task InsertCallAsync(NpgsqlConnection connection, string table, Guid instance, Guid? path)
    {
        var sql = table == "connector_calls"
            ? """
              INSERT INTO axis.connector_calls (id, process_instance_id, path_id, step, staged_revision, release_id, connector, operation, state, attempts)
              VALUES (@id, @instance, @path, 'send', 2, @release, 'Purchasing', 'createOrder', 'pending', 0)
              """
            : """
              INSERT INTO axis.package_calls (id, process_instance_id, path_id, step, staged_revision, release_id, package, version, operation, state, attempts)
              VALUES (@id, @instance, @path, 'send', 2, @release, 'ledger', '1.0.0', 'post', 'pending', 0)
              """;
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("id", Guid.CreateVersion7());
        command.Parameters.AddWithValue("instance", instance);
        command.Parameters.Add(new NpgsqlParameter("path", NpgsqlTypes.NpgsqlDbType.Uuid) { Value = (object?)path ?? DBNull.Value });
        command.Parameters.AddWithValue("release", fixture.FirstReleaseId);
        await command.ExecuteNonQueryAsync(CancellationToken);
    }
}
