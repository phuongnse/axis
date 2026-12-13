using System.Text.Json;
using Axis.Agent;
using Axis.Data.Storage;
using Axis.Processes.Storage;
using Microsoft.AspNetCore.Builder;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Npgsql;
using static Axis.Server.Tests.Polling;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent host's store keeps a request's engine state document under compare-and-set on its revision, see
/// <c>docs/reference/authoring-request-storage.md#authoring-requests</c>.
/// </summary>
public sealed class AuthoringRequestEngineStateTests(PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_document_is_stored_from_revision_0_and_read_back_and_a_stale_write_changes_nothing()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString);

        var first = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
        var stored = await host.Store.WriteEngineStateAsync("a", id, 0, """{ "state": "working", "round": 1 }""", CancellationToken);
        var second = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
        var stale = await host.Store.WriteEngineStateAsync("a", id, 0, """{"state":"failed"}""", CancellationToken);
        var third = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
        var next = await host.Store.WriteEngineStateAsync("a", id, 1, """{"state":"ready"}""", CancellationToken);
        var fourth = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);

        Assert.Equal(new AuthoringRequestEngineState(null, 0), first);
        Assert.True(stored);
        Assert.Equal(1, second!.Revision);
        Assert.Equal("""{"round":1,"state":"working"}""", Compact(second.Document));
        Assert.False(stale);
        Assert.Equal(second, third);
        Assert.True(next);
        Assert.Equal(2, fourth!.Revision);
        Assert.Equal("""{"state":"ready"}""", Compact(fourth.Document));
    }

    [Fact]
    public async Task An_oversized_or_invalid_document_is_refused_and_the_stored_document_and_revision_stay()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString);
        Assert.True(await host.Store.WriteEngineStateAsync("a", id, 0, """{"state":"working"}""", CancellationToken));
        var before = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
        var oversized = $$"""{"a":"{{new string('x', AuthoringRequestStore.MaxEngineStateBytes - 7)}}"}""";

        await Assert.ThrowsAsync<ArgumentException>(() => host.Store.WriteEngineStateAsync("a", id, 1, oversized, CancellationToken));
        await Assert.ThrowsAsync<ArgumentException>(() => host.Store.WriteEngineStateAsync("a", id, 1, "{", CancellationToken));

        Assert.Equal(before, await host.Store.ReadEngineStateAsync("a", id, CancellationToken));
    }

    [Fact]
    public async Task A_write_or_read_for_an_unknown_request_changes_nothing_and_finds_nothing()
    {
        await using var host = await BuildAsync();

        Assert.False(await host.Store.WriteEngineStateAsync("a", Guid.NewGuid(), 0, """{"state":"working"}""", CancellationToken));
        Assert.Null(await host.Store.ReadEngineStateAsync("a", Guid.NewGuid(), CancellationToken));
    }

    [Fact]
    public async Task Of_two_writes_from_the_same_revision_that_wait_on_the_row_exactly_one_wins()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString);
        var superuser = await PostgreSqlServer.SuperuserConnectionStringAsync(host.ConnectionString);

        // The row lock holds both writes at their UPDATE until both wait, so the race happens on every run.
        await using var holder = new NpgsqlConnection(superuser);
        await holder.OpenAsync(CancellationToken);
        await using var transaction = await holder.BeginTransactionAsync(CancellationToken);
        await using (var lockRow = new NpgsqlCommand($"SELECT 1 FROM axis.authoring_requests WHERE id = '{id}' FOR UPDATE", holder, transaction))
        {
            await lockRow.ExecuteScalarAsync(CancellationToken);
        }

        var writeA = host.Store.WriteEngineStateAsync("a", id, 0, """{"winner":"A"}""", CancellationToken);
        var writeB = host.Store.WriteEngineStateAsync("a", id, 0, """{"winner":"B"}""", CancellationToken);
        await WaitForAsync(
            async () => (long)(await PostgreSqlServer.AdminScalarAsync(
                host.ConnectionString,
                """
                SELECT count(*) FROM pg_stat_activity
                WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'UPDATE axis.authoring_requests SET engine_state%'
                """,
                CancellationToken))!,
            waiting => waiting == 2,
            "The two writes did not both wait on the row lock.");
        await transaction.CommitAsync(CancellationToken);
        var results = await Task.WhenAll(writeA, writeB);

        Assert.Single(results, won => won);
        var stored = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
        Assert.Equal(1, stored!.Revision);
        using var document = JsonDocument.Parse(stored.Document!);
        Assert.Equal(results[0] ? "A" : "B", document.RootElement.GetProperty("winner").GetString());
    }

    [Fact]
    public async Task A_commit_writes_the_document_the_derived_columns_and_the_step_rows_together()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString);
        var steps = new[]
        {
            new EngineStepRow("fix", Outcome: "unfinished", InputSummary: "Fix the checks.", Tokens: 40, Checks: """{"review":{"outcome":"findings"}}"""),
            new EngineStepRow("check", Finished: false),
        };

        var committed = await host.Store.CommitEngineAnswerAsync("a", id, 0, Document("fixing", rounds: 2, input: 100, cached: 5, output: 20), steps, cancellationToken: CancellationToken);

        Assert.True(committed);
        var stored = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
        Assert.Equal(1, stored!.Revision);
        using (var document = JsonDocument.Parse(stored.Document!))
        {
            Assert.Equal("fixing", document.RootElement.GetProperty("state").GetString());
        }

        Assert.Equal("fixing|2|125|true", await ColumnsAsync(host.ConnectionString, id));
        Assert.Equal(
            "1|fix|unfinished|Fix the checks.|40|true|true;2|check||||false|false",
            await StepsAsync(host.ConnectionString, id));
    }

    [Fact]
    public async Task A_commit_from_a_stale_revision_changes_no_document_column_or_step_row()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString);
        Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, 0, Document("working", rounds: 0, input: 10), [new EngineStepRow("work")], cancellationToken: CancellationToken));
        var before = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
        var columns = await ColumnsAsync(host.ConnectionString, id);
        var steps = await StepsAsync(host.ConnectionString, id);

        var stale = await host.Store.CommitEngineAnswerAsync("a", id, 0, Document("failed", rounds: 3, input: 999), [new EngineStepRow("check")], cancellationToken: CancellationToken);

        Assert.False(stale);
        Assert.Equal(before, await host.Store.ReadEngineStateAsync("a", id, CancellationToken));
        Assert.Equal(columns, await ColumnsAsync(host.ConnectionString, id));
        Assert.Equal(steps, await StepsAsync(host.ConnectionString, id));
        Assert.False(await host.Store.CommitEngineAnswerAsync("a", Guid.NewGuid(), 0, Document("working"), [new EngineStepRow("work")], cancellationToken: CancellationToken));
    }

    [Fact]
    public async Task A_commit_that_ends_in_noChange_sets_finished_at_and_erases_the_refresh_token()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString);
        await PostgreSqlServer.AdminScalarAsync(host.ConnectionString, $"UPDATE axis.authoring_requests SET refresh_token = decode('0102', 'hex') WHERE id = '{id}'", CancellationToken);
        Assert.Equal("planning|true|false", await EndColumnsAsync(host.ConnectionString, id));

        // A commit that does not end the request keeps the token.
        Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, 0, Document("working"), [], cancellationToken: CancellationToken));
        Assert.Equal("working|true|false", await EndColumnsAsync(host.ConnectionString, id));

        Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, 1, Document("noChange"), [new EngineStepRow("plan", Outcome: "noChange")], cancellationToken: CancellationToken));

        Assert.Equal("noChange|false|true", await EndColumnsAsync(host.ConnectionString, id));
    }

    [Fact]
    public async Task A_commit_of_a_document_that_has_not_ended_to_an_accepted_request_keeps_it_accepted_with_its_first_finished_at_and_no_token()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString);
        await PostgreSqlServer.AdminScalarAsync(host.ConnectionString, $"UPDATE axis.authoring_requests SET refresh_token = decode('0102', 'hex') WHERE id = '{id}'", CancellationToken);
        Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, 0, Document("accepted"), [], cancellationToken: CancellationToken));
        Assert.Equal("accepted|false|true", await EndColumnsAsync(host.ConnectionString, id));
        var finished = await ScalarTextAsync(host.ConnectionString, $"SELECT finished_at::text FROM axis.authoring_requests WHERE id = '{id}'");

        // The document moves on to states that have not ended, one commit at a time. The request stays accepted, because no step moves an accepted request.
        Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, 1, Document("ready", rounds: 1, input: 7), [], cancellationToken: CancellationToken));
        Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, 2, Document("accepting", rounds: 1, input: 7), [new EngineStepRow("accept", Outcome: "accepted")], cancellationToken: CancellationToken));

        Assert.Equal("accepted|false|true", await EndColumnsAsync(host.ConnectionString, id));
        Assert.Equal(finished, await ScalarTextAsync(host.ConnectionString, $"SELECT finished_at::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("accepting|3", await ScalarTextAsync(host.ConnectionString, $"SELECT (engine_state->>'state') || '|' || engine_revision FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("1|7", await ScalarTextAsync(host.ConnectionString, $"SELECT round || '|' || tokens FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("1|accept|accepted|||true|false", await StepsAsync(host.ConnectionString, id));
    }

    [Fact]
    public async Task A_commit_of_a_document_the_columns_cannot_come_from_throws_and_writes_nothing()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString);
        var step = new[] { new EngineStepRow("work") };

        foreach (var document in new[]
        {
            Document("unknown"),
            """{"rounds":{"started":0},"used":{"tokens":{"input":0,"cached":0,"output":0}}}""",
            """{"state":"working","used":{"tokens":{"input":0,"cached":0,"output":0}}}""",
            """{"state":"working","rounds":{"started":"1"},"used":{"tokens":{"input":0,"cached":0,"output":0}}}""",
            """{"state":"working","rounds":{"started":0},"used":{"tokens":{"input":0,"cached":0}}}""",
        })
        {
            await Assert.ThrowsAsync<ArgumentException>(() => host.Store.CommitEngineAnswerAsync("a", id, 0, document, step, cancellationToken: CancellationToken));
        }

        Assert.Equal(new AuthoringRequestEngineState(null, 0), await host.Store.ReadEngineStateAsync("a", id, CancellationToken));
        Assert.Equal("planning|false|false", await EndColumnsAsync(host.ConnectionString, id));
        Assert.Equal("", await StepsAsync(host.ConnectionString, id));
    }

    [Fact]
    public async Task Each_move_to_awaitingApproval_ready_and_failed_stores_one_notice_for_the_author_alone()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString, "Orders");
        long revision = 0;

        async Task CommitAsync(string state) =>
            Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, revision++, Document(state), [], cancellationToken: CancellationToken));

        await CommitAsync("planning");
        Assert.Equal("", await NoticesAsync(host.ConnectionString));
        await CommitAsync("awaitingApproval");
        await CommitAsync("awaitingApproval");
        await CommitAsync("working");
        await CommitAsync("checking");
        await CommitAsync("reviewing");
        Assert.Equal(
            "action|notices.authoringPlanReady.subject|notices.authoringPlanReady.body|platformUser|author-1|authoringRequest|Orders",
            await NoticesAsync(host.ConnectionString));

        await CommitAsync("ready");
        await CommitAsync("working");
        await CommitAsync("failed");

        Assert.Equal(
            "action|notices.authoringPlanReady.subject|notices.authoringPlanReady.body|platformUser|author-1|authoringRequest|Orders;"
            + "action|notices.authoringDraftReady.subject|notices.authoringDraftReady.body|platformUser|author-1|authoringRequest|Orders;"
            + "warning|notices.authoringFailed.subject|notices.authoringFailed.body|platformUser|author-1|authoringRequest|Orders",
            await NoticesAsync(host.ConnectionString));
        Assert.Equal(
            id.ToString("D"),
            await ScalarTextAsync(host.ConnectionString, "SELECT string_agg(DISTINCT \"values\"->>'request', ',') FROM axis.notifications"));
    }

    [Fact]
    public async Task The_step_from_reviewing_to_accepting_stores_no_notice_and_the_return_to_ready_after_a_refused_accept_stores_one()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString, "Orders");
        long revision = 0;
        foreach (var state in new[] { "working", "checking", "reviewing", "accepting" })
        {
            Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, revision++, Document(state), [], cancellationToken: CancellationToken));
        }

        Assert.Equal("", await NoticesAsync(host.ConnectionString));

        Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, revision, Document("ready"), [], cancellationToken: CancellationToken));

        Assert.Equal(
            "action|notices.authoringDraftReady.subject|notices.authoringDraftReady.body|platformUser|author-1|authoringRequest|Orders",
            await NoticesAsync(host.ConnectionString));
    }

    [Fact]
    public async Task A_commit_from_an_out_of_date_revision_stores_no_notice()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString, "Orders");
        Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, 0, Document("working"), [], cancellationToken: CancellationToken));

        Assert.False(await host.Store.CommitEngineAnswerAsync("a", id, 0, Document("failed"), [new EngineStepRow("check")], cancellationToken: CancellationToken));
        Assert.False(await host.Store.CommitEngineAnswerAsync("a", id, 0, Document("awaitingApproval"), [], cancellationToken: CancellationToken));

        Assert.Equal("", await NoticesAsync(host.ConnectionString));
    }

    [Fact]
    public async Task A_move_of_a_request_with_no_application_name_stores_no_notice()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString);

        Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, 0, Document("awaitingApproval"), [], cancellationToken: CancellationToken));
        Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, 1, Document("failed"), [], cancellationToken: CancellationToken));

        Assert.Equal("", await NoticesAsync(host.ConnectionString));
    }

    [Fact]
    public async Task A_move_of_a_request_that_the_publisher_accepted_stores_no_notice()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString, "Orders");
        Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, 0, Document("ready"), [], cancellationToken: CancellationToken));
        await PostgreSqlServer.AdminScalarAsync(
            host.ConnectionString, $"UPDATE axis.authoring_requests SET state = 'accepted' WHERE id = '{id}'", CancellationToken);
        await PostgreSqlServer.AdminScalarAsync(host.ConnectionString, "DELETE FROM axis.notifications", CancellationToken);

        Assert.True(await host.Store.CommitEngineAnswerAsync("a", id, 1, Document("failed"), [], cancellationToken: CancellationToken));

        Assert.Equal("", await NoticesAsync(host.ConnectionString));
    }

    // An engine state document with the parts that a commit reads.
    private static string Document(string state, int rounds = 0, long input = 0, long cached = 0, long output = 0) =>
        JsonSerializer.Serialize(new
        {
            state,
            rounds = new { started = rounds },
            used = new { tokens = new { input, cached, output } },
        });

    private static Task<string> ColumnsAsync(string connectionString, Guid id) => ScalarTextAsync(
        connectionString,
        $"SELECT state || '|' || round || '|' || tokens || '|' || (engine_state->>'state' = state) FROM axis.authoring_requests WHERE id = '{id}'");

    private static Task<string> EndColumnsAsync(string connectionString, Guid id) => ScalarTextAsync(
        connectionString,
        $"SELECT state || '|' || (refresh_token IS NOT NULL) || '|' || (finished_at IS NOT NULL) FROM axis.authoring_requests WHERE id = '{id}'");

    private static Task<string> StepsAsync(string connectionString, Guid id) => ScalarTextAsync(
        connectionString,
        $"""
         SELECT coalesce(string_agg(ordinal || '|' || kind || '|' || coalesce(outcome, '') || '|' || coalesce(input_summary, '') || '|' || CASE WHEN tokens = 0 THEN '' ELSE tokens::text END
                                    || '|' || (finished_at IS NOT NULL) || '|' || (checks IS NOT NULL), ';' ORDER BY ordinal), '')
         FROM axis.authoring_request_steps WHERE request_id = '{id}'
         """);

    // Each notice as kind|subject|body|recipient kind|recipient|source|application, oldest first.
    private static Task<string> NoticesAsync(string connectionString) => ScalarTextAsync(
        connectionString,
        """
        SELECT coalesce(string_agg(kind || '|' || subject_key || '|' || body_key || '|' || recipient_kind || '|' || recipient || '|' || source || '|' || ("values"->>'application'), ';' ORDER BY created_at, id), '')
        FROM axis.notifications
        """);

    private static async Task<string> ScalarTextAsync(string connectionString, string sql) =>
        (string)(await PostgreSqlServer.AdminScalarAsync(connectionString, sql, CancellationToken))!;

    private async Task<TestHost> BuildAsync()
    {
        var connectionString = await database.CreateDatabaseAsync("engine_state", CancellationToken);
        await DataDatabaseFixture.MigrateTenantAsync(connectionString, CancellationToken);

        // The notices of a move are stored in the processes' table, which the platform migrates in every tenant database.
        await using (var processes = new ProcessesDbContext(new DbContextOptionsBuilder<ProcessesDbContext>().UseNpgsql(connectionString).Options))
        {
            await processes.Database.MigrateAsync(CancellationToken);
        }

        await PostgreSqlServer.GrantRuntimeRoleAsync(connectionString, CancellationToken);
        var app = AgentTestHost.Build(
            aiOn: true,
            new Dictionary<string, string?>
            {
                ["Tenants:a:Hosts:0"] = "a.example.test",
                ["Tenants:a:ConnectionString"] = PostgreSqlServer.RuntimeConnectionString(connectionString),
            },
            new LogCollector());
        // The host is not started, so no turn moves or claims the planning rows these tests insert.
        return new TestHost(app, connectionString);
    }

    // The row goes in as the superuser of the container, which names the database through the connection string.
    private static async Task<Guid> InsertRequestAsync(string connectionString, string? applicationName = null)
    {
        var id = Guid.NewGuid();
        var name = applicationName is null ? "NULL" : $"'{applicationName}'";
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"INSERT INTO axis.authoring_requests (id, application_id, application_name, author, text, state) VALUES ('{id}', '{Guid.NewGuid()}', {name}, 'author-1', 'Add a field.', 'planning')",
            CancellationToken);
        return id;
    }

    // jsonb keeps its own spacing and key order, so a test compares the document as the canonical store writes it.
    private static string Compact(string? document)
    {
        using var parsed = JsonDocument.Parse(document!);
        return Axis.Configuration.Releases.JsonCanonicalizer.Canonicalize(parsed.RootElement);
    }

    private sealed class TestHost(WebApplication app, string connectionString) : IAsyncDisposable
    {
        public string ConnectionString { get; } = connectionString;

        public AuthoringRequestStore Store { get; } = app.Services.GetRequiredService<AuthoringRequestStore>();

        public ValueTask DisposeAsync() => app.DisposeAsync();
    }
}
