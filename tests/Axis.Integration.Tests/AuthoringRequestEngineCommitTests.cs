using System.Text.Json;
using Axis.Data.Storage;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// The commit of an engine answer runs in the caller's transaction on PostgreSQL, so a route can commit it together with its audit record, see
/// <c>docs/reference/authoring-request-engine.md#the-state-document</c>.
/// </summary>
public sealed class AuthoringRequestEngineCommitTests(PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_commit_in_the_callers_transaction_that_is_rolled_back_writes_no_document_column_or_step_row()
    {
        var connectionString = await MigratedDatabaseAsync();
        var id = await InsertRequestAsync(connectionString);
        var before = await RowAsync(connectionString, id);
        await using var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(connectionString));
        await connection.OpenAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);

        var committed = await AuthoringRequestEngineCommits.CommitAsync(
            connection,
            transaction,
            id,
            0,
            Document("fixing", rounds: 2, input: 100, cached: 5, output: 20),
            [new EngineStepRow("check", Outcome: "failed", Tokens: 7)],
            cancellationToken: CancellationToken);

        Assert.True(committed);
        // The caller's own transaction sees what the commit wrote.
        await using (var inside = new NpgsqlCommand(
            $"SELECT engine_revision || '|' || state || '|' || round || '|' || tokens || '|' || (SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}') FROM axis.authoring_requests WHERE id = '{id}'",
            connection,
            transaction))
        {
            Assert.Equal("1|fixing|2|125|1", (string?)await inside.ExecuteScalarAsync(CancellationToken));
        }

        await transaction.RollbackAsync(CancellationToken);

        Assert.Equal(before, await RowAsync(connectionString, id));
        Assert.Equal("working|0|0|0|true|0", before);
    }

    [Fact]
    public async Task A_commit_the_caller_commits_writes_the_document_the_columns_and_the_step_row_together()
    {
        var connectionString = await MigratedDatabaseAsync();
        var id = await InsertRequestAsync(connectionString);
        await using var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(connectionString));
        await connection.OpenAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);

        Assert.True(await AuthoringRequestEngineCommits.CommitAsync(
            connection, transaction, id, 0, Document("checking", rounds: 1, input: 10), [new EngineStepRow("work", Outcome: "passed")], cancellationToken: CancellationToken));
        await transaction.CommitAsync(CancellationToken);

        Assert.Equal("checking|1|1|10|false|1", await RowAsync(connectionString, id));
    }

    [Fact]
    public async Task A_commit_stores_the_model_of_a_step_row_and_null_for_a_row_without_one()
    {
        var connectionString = await MigratedDatabaseAsync();
        var id = await InsertRequestAsync(connectionString);
        await using var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(connectionString));
        await connection.OpenAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);

        Assert.True(await AuthoringRequestEngineCommits.CommitAsync(
            connection,
            transaction,
            id,
            0,
            Document("checking", rounds: 1),
            [new EngineStepRow("review", Outcome: "passed", Model: "model-1"), new EngineStepRow("check", Outcome: "passed")],
            cancellationToken: CancellationToken));
        await transaction.CommitAsync(CancellationToken);

        Assert.Equal(
            "review=model-1|check=",
            (string)(await PostgreSqlServer.AdminScalarAsync(
                connectionString,
                $"SELECT string_agg(kind || '=' || coalesce(model, ''), '|' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'",
                CancellationToken))!);
        Assert.Equal(
            1L,
            await PostgreSqlServer.AdminScalarAsync(
                connectionString, $"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}' AND model IS NULL", CancellationToken));
    }

    [Fact]
    public async Task A_commit_from_a_stale_revision_in_the_callers_transaction_answers_false_and_writes_no_step_row()
    {
        var connectionString = await MigratedDatabaseAsync();
        var id = await InsertRequestAsync(connectionString);
        var before = await RowAsync(connectionString, id);
        await using var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(connectionString));
        await connection.OpenAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);

        var stale = await AuthoringRequestEngineCommits.CommitAsync(
            connection, transaction, id, 5, Document("failed", rounds: 3, input: 999), [new EngineStepRow("check")], cancellationToken: CancellationToken);
        var unknown = await AuthoringRequestEngineCommits.CommitAsync(
            connection, transaction, Guid.NewGuid(), 0, Document("working"), [new EngineStepRow("work")], cancellationToken: CancellationToken);
        await transaction.CommitAsync(CancellationToken);

        Assert.False(stale);
        Assert.False(unknown);
        Assert.Equal(before, await RowAsync(connectionString, id));
    }

    [Fact]
    public async Task A_document_the_columns_cannot_come_from_throws_before_any_write_and_the_transaction_stays_usable()
    {
        var connectionString = await MigratedDatabaseAsync();
        var id = await InsertRequestAsync(connectionString);
        var before = await RowAsync(connectionString, id);
        await using var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(connectionString));
        await connection.OpenAsync(CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);

        await Assert.ThrowsAsync<ArgumentException>(() => AuthoringRequestEngineCommits.CommitAsync(
            connection, transaction, id, 0, Document("unknown"), [new EngineStepRow("work")], cancellationToken: CancellationToken));
        await Assert.ThrowsAsync<ArgumentException>(() => AuthoringRequestEngineCommits.CommitAsync(
            connection, transaction, id, 0, "{", [new EngineStepRow("work")], cancellationToken: CancellationToken));
        await transaction.CommitAsync(CancellationToken);

        Assert.Equal(before, await RowAsync(connectionString, id));
    }

    [Fact]
    public async Task A_commit_with_a_plan_and_a_title_writes_both_and_a_stale_commit_or_one_without_them_leaves_them_as_they_were()
    {
        var connectionString = await MigratedDatabaseAsync();
        var id = await InsertRequestAsync(connectionString);
        await using var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(connectionString));
        await connection.OpenAsync(CancellationToken);

        Assert.True(await CommitAsync(connection, id, 0, "awaitingApproval", """{"summary":"One plan."}""", "A title"));
        Assert.Equal("""A title|{"summary": "One plan."}""", await PlanAsync(connectionString, id));

        Assert.False(await CommitAsync(connection, id, 0, "awaitingApproval", """{"summary":"Another plan."}""", "Another title"));
        Assert.Equal("""A title|{"summary": "One plan."}""", await PlanAsync(connectionString, id));

        Assert.True(await CommitAsync(connection, id, 1, "working", plan: null, title: null));
        Assert.Equal("""A title|{"summary": "One plan."}""", await PlanAsync(connectionString, id));
    }

    private static async Task<bool> CommitAsync(NpgsqlConnection connection, Guid id, long revision, string state, string? plan, string? title)
    {
        await using var transaction = await connection.BeginTransactionAsync(CancellationToken);
        var committed = await AuthoringRequestEngineCommits.CommitAsync(
            connection, transaction, id, revision, Document(state), [], plan, title, CancellationToken);
        await transaction.CommitAsync(CancellationToken);
        return committed;
    }

    private static async Task<string> PlanAsync(string connectionString, Guid id) =>
        (string)(await PostgreSqlServer.AdminScalarAsync(
            connectionString, $"SELECT title || '|' || plan::text FROM axis.authoring_requests WHERE id = '{id}'", CancellationToken))!;

    // An engine state document with the parts that a commit reads.
    private static string Document(string state, int rounds = 0, long input = 0, long cached = 0, long output = 0) =>
        JsonSerializer.Serialize(new
        {
            state,
            rounds = new { started = rounds },
            used = new { tokens = new { input, cached, output } },
        });

    // What a commit writes, as admin SQL reads it: the state, the revision, the round, the tokens, whether there is no document, and the number of step rows.
    private static async Task<string> RowAsync(string connectionString, Guid id) =>
        (string)(await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"""
             SELECT state || '|' || engine_revision || '|' || round || '|' || tokens || '|' || (engine_state IS NULL)
                    || '|' || (SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = a.id)
             FROM axis.authoring_requests a WHERE a.id = '{id}'
             """,
            CancellationToken))!;

    private async Task<string> MigratedDatabaseAsync()
    {
        var connectionString = await database.CreateDatabaseAsync("engine_commit", CancellationToken);
        await DataDatabaseFixture.MigrateTenantAsync(connectionString, CancellationToken);
        return connectionString;
    }

    // The row goes in as the superuser of the container, which names the database through the connection string.
    private static async Task<Guid> InsertRequestAsync(string connectionString)
    {
        var id = Guid.NewGuid();
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"INSERT INTO axis.authoring_requests (id, application_id, author, text, state) VALUES ('{id}', '{Guid.NewGuid()}', 'author-1', 'Add a field.', 'working')",
            CancellationToken);
        return id;
    }
}
