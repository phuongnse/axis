using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Data.Engine;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Axis.Integration.Tests;

/// <summary>
/// The move of open requests onto NexKit's engine, on PostgreSQL and the pinned engine, see
/// <c>docs/reference/authoring-request-engine.md#moving-open-requests</c>.
/// </summary>
public sealed class OpenRequestMoveTests(PostgreSqlFixture database, NexKitEngineFixture engine) : IClassFixture<PostgreSqlFixture>, IDisposable
{
    private const string Plan =
        """{"summary":"Add a field.","questions":[{"question":"Which label?","options":["Name","Title"],"recommended":2}],"changes":["Add the field."],"decisions":[],"risks":[],"checks":["The form shows it."],"checklist":[],"details":[]}""";

    private readonly HttpClient _http = new();

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public void Dispose() => _http.Dispose();

    [Fact]
    public async Task A_request_in_each_open_state_gets_a_document_that_the_engine_accepts_and_that_keeps_its_state_round_tokens_and_draft()
    {
        await using var host = await BuildAsync();
        var requests = new List<(Guid Id, string State, Guid Draft)>();
        foreach (var state in EngineStateDocument.OpenStates)
        {
            var draft = Guid.NewGuid();
            requests.Add((await InsertRequestAsync(host.ConnectionString, state, Plan, draft, round: 2, tokens: 12_345), state, draft));
        }

        var result = await host.Move.MoveAsync("a", CancellationToken);

        Assert.Equal((7, 0), result);
        var client = new EngineClient(new EngineHttpTransport(_http, await engine.BaseAddressAsync()));
        foreach (var (id, state, draft) in requests)
        {
            var stored = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
            Assert.Equal(1, stored!.Revision);
            Assert.Equal(1, JsonNode.Parse(stored.Document!)!["revision"]!.GetValue<int>());

            // A tick that no wait of the document names changes nothing, and the engine reads the whole document to find that out.
            var answer = await client.StepAsync(
                new JsonObject
                {
                    ["state"] = JsonNode.Parse(stored.Document!),
                    ["event"] = new JsonObject { ["protocol"] = 1, ["kind"] = "tick", ["id"] = $"tick-{state}", ["item"] = id.ToString("D"), ["at"] = "2026-12-06T10:00:00Z", ["wait"] = "w0" },
                    ["policies"] = EnginePolicies.Step(host.Settings.Engine, false, false),
                },
                CancellationToken);

            var kept = answer["state"]!;
            Assert.Equal(state, kept["state"]!.GetValue<string>());
            Assert.Equal(2, kept["rounds"]!["counted"]!.GetValue<int>());
            Assert.Equal(1, kept["rounds"]!["conflicts"]!.GetValue<int>());
            Assert.Equal(12_345, kept["used"]!["tokens"]!["input"]!.GetValue<long>());
            Assert.Equal(draft.ToString("D"), kept["change"]!["id"]!.GetValue<string>());
        }
    }

    [Fact]
    public async Task Closed_requests_get_no_document_and_a_second_run_changes_nothing()
    {
        await using var host = await BuildAsync();
        var closed = new List<Guid>();
        foreach (var state in new[] { "accepted", "dropped", "failed" })
        {
            closed.Add(await InsertRequestAsync(host.ConnectionString, state, Plan, Guid.NewGuid(), round: 1, tokens: 10));
        }

        var open = new[]
        {
            await InsertRequestAsync(host.ConnectionString, "working", Plan, Guid.NewGuid(), round: 1, tokens: 10),
            await InsertRequestAsync(host.ConnectionString, "ready", Plan, Guid.NewGuid(), round: 0, tokens: 20),
        };

        var first = await host.Move.MoveAsync("a", CancellationToken);
        var after = await ReadAllAsync(host, open);
        var second = await host.Move.MoveAsync("a", CancellationToken);

        Assert.Equal((2, 0), first);
        Assert.Equal((0, 0), second);
        Assert.Equal(after, await ReadAllAsync(host, open));
        Assert.All(after, state => Assert.Equal(1, state.Revision));
        foreach (var id in closed)
        {
            Assert.Equal(new AuthoringRequestEngineState(null, 0), await host.Store.ReadEngineStateAsync("a", id, CancellationToken));
        }

        // A request that already has a document is skipped even when it is moved by hand again.
        Assert.False(await host.Store.MoveToEngineAsync("a", open[0], _ => """{"state":"failed"}""", CancellationToken));
        Assert.Equal(after, await ReadAllAsync(host, open));
    }

    [Fact]
    public async Task A_request_whose_document_is_over_the_limit_keeps_none_and_stays_as_it_was_while_the_others_move()
    {
        await using var host = await BuildAsync();
        // A question of 49,000 characters is a valid plan, but the document keeps the questions, so it passes 48,000 bytes.
        var oversized = $$"""{"summary":"x","questions":[{"question":"{{new string('q', 49_000)}}","options":["a"],"recommended":0}],"changes":["y"],"checks":[]}""";
        var first = await InsertRequestAsync(host.ConnectionString, "working", Plan, Guid.NewGuid(), round: 1, tokens: 5);
        var failing = await InsertRequestAsync(host.ConnectionString, "awaitingApproval", oversized, Guid.NewGuid(), round: 3, tokens: 77);
        var last = await InsertRequestAsync(host.ConnectionString, "checking", Plan, Guid.NewGuid(), round: 2, tokens: 9);
        var before = await PostgreSqlServer.AdminScalarAsync(host.ConnectionString, RowSql(failing), CancellationToken);

        var result = await host.Move.MoveAsync("a", CancellationToken);

        Assert.Equal((2, 1), result);
        Assert.Equal(1, (await host.Store.ReadEngineStateAsync("a", first, CancellationToken))!.Revision);
        Assert.Equal(1, (await host.Store.ReadEngineStateAsync("a", last, CancellationToken))!.Revision);
        Assert.Equal(new AuthoringRequestEngineState(null, 0), await host.Store.ReadEngineStateAsync("a", failing, CancellationToken));
        Assert.Equal(before, await PostgreSqlServer.AdminScalarAsync(host.ConnectionString, RowSql(failing), CancellationToken));
        Assert.Equal(new[] { failing }, await host.Store.ListUnmovedOpenRequestsAsync("a", CancellationToken));
    }

    [Fact]
    public async Task A_moved_working_request_with_a_draft_is_claimed_by_the_next_turn_which_carries_out_the_engine_s_next_action_and_keeps_its_round_tokens_and_draft()
    {
        await using var host = await BuildAsync();
        var draft = Guid.NewGuid();
        var id = await InsertRequestAsync(host.ConnectionString, "working", Plan, draft, round: 2, tokens: 12_345);
        Assert.Equal((1, 0), await host.Move.MoveAsync("a", CancellationToken));
        Assert.Equal(1, (await host.Store.ReadEngineStateAsync("a", id, CancellationToken))!.Revision);
        var stepsBefore = await StepKindsAsync(host.ConnectionString, id);

        var claimed = await host.Turn.RunTurnAsync("a", CancellationToken);

        Assert.True(claimed);
        var stored = await host.Store.ReadEngineStateAsync("a", id, CancellationToken);
        Assert.True(stored!.Revision > 1);
        var document = JsonNode.Parse(stored.Document!)!;
        // The turn asked the engine for the state's action and carried it out: the work session wrote its step row, which a request with no draft tool server ends as unfinished.
        Assert.Equal(stepsBefore + ",work:unfinished", await StepKindsAsync(host.ConnectionString, id));
        Assert.Equal(draft.ToString("D"), document["change"]!["id"]!.GetValue<string>());
        Assert.Equal(2, document["rounds"]!["counted"]!.GetValue<int>());
        Assert.True(document["used"]!["tokens"]!["input"]!.GetValue<long>() >= 12_345);
        var columns = (string)(await PostgreSqlServer.AdminScalarAsync(
            host.ConnectionString,
            $"SELECT round || '|' || (tokens >= 12345) || '|' || draft_id || '|' || (claimed_by IS NULL) FROM axis.authoring_requests WHERE id = '{id}'",
            CancellationToken))!;
        Assert.Equal($"2|true|{draft}|true", columns);
    }

    [Theory]
    [InlineData("reviewing", "review")]
    [InlineData("fixing", "fix")]
    public async Task A_moved_request_in_a_model_state_is_claimed_by_the_next_turn_which_asks_the_engine_for_its_state_s_action_and_writes_that_step(string state, string step)
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString, state, Plan, Guid.NewGuid(), round: 1, tokens: 500);
        Assert.Equal((1, 0), await host.Move.MoveAsync("a", CancellationToken));
        var stepsBefore = await StepKindsAsync(host.ConnectionString, id);

        var claimed = await host.Turn.RunTurnAsync("a", CancellationToken);

        Assert.True(claimed);
        Assert.True((await host.Store.ReadEngineStateAsync("a", id, CancellationToken))!.Revision > 1);
        Assert.StartsWith(stepsBefore + "," + step + ":", await StepKindsAsync(host.ConnectionString, id), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_moved_checking_request_is_claimed_by_the_next_turn_which_starts_the_engine_s_check_of_the_draft()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString, "checking", Plan, Guid.NewGuid(), round: 1, tokens: 500);
        Assert.Equal((1, 0), await host.Move.MoveAsync("a", CancellationToken));

        var claimed = await host.Turn.RunTurnAsync("a", CancellationToken);

        Assert.True(claimed);
        var document = JsonNode.Parse((await host.Store.ReadEngineStateAsync("a", id, CancellationToken))!.Document!)!;
        Assert.Equal(("checking", "runChecks", true), (document["state"]!.GetValue<string>(), document["pending"]![0]!["kind"]!.GetValue<string>(), document["pending"]![0]!["started"]!.GetValue<bool>()));
        Assert.Contains("held-moved", document["recentEvents"]!.AsArray().Select(recorded => recorded!.GetValue<string>()));
    }

    [Fact]
    public async Task A_moved_ready_request_that_asked_for_auto_accept_is_claimed_by_the_next_turn_which_checks_the_draft_again_and_a_ready_one_that_did_not_is_left_alone()
    {
        await using var host = await BuildAsync();
        var asked = await InsertRequestAsync(host.ConnectionString, "ready", Plan, Guid.NewGuid(), round: 1, tokens: 500, autoAccept: true);
        var waiting = await InsertRequestAsync(host.ConnectionString, "ready", Plan, Guid.NewGuid(), round: 1, tokens: 500);
        Assert.Equal((2, 0), await host.Move.MoveAsync("a", CancellationToken));
        var waitingBefore = await host.Store.ReadEngineStateAsync("a", waiting, CancellationToken);

        var claimed = await host.Turn.RunTurnAsync("a", CancellationToken);

        Assert.True(claimed);
        // The engine takes the review that the turn requests as a new round of checks, which it asks for first.
        var document = JsonNode.Parse((await host.Store.ReadEngineStateAsync("a", asked, CancellationToken))!.Document!)!;
        Assert.Equal(("checking", "runChecks"), (document["state"]!.GetValue<string>(), document["pending"]![0]!["kind"]!.GetValue<string>()));
        Assert.Contains("requested-review-moved", document["recentEvents"]!.AsArray().Select(recorded => recorded!.GetValue<string>()));
        // The author's accept is still what the other waits for: the turn neither claimed it nor wrote a step row.
        Assert.Equal(waitingBefore, await host.Store.ReadEngineStateAsync("a", waiting, CancellationToken));
        Assert.Equal("accept:conflict", await StepKindsAsync(host.ConnectionString, waiting));
    }

    [Fact]
    public async Task A_request_whose_document_cannot_be_built_keeps_none_in_the_first_turn_while_the_others_move_and_a_request_sent_later_is_not_moved_by_the_second_turn()
    {
        await using var host = await BuildAsync();
        var oversized = $$"""{"summary":"x","questions":[{"question":"{{new string('q', 49_000)}}","options":["a"],"recommended":0}],"changes":["y"],"checks":[]}""";
        // Neither of these carries on by itself, so no turn claims them, and the document stays at the revision of the move.
        var waiting = await InsertRequestAsync(host.ConnectionString, "awaitingApproval", Plan, Guid.NewGuid(), round: 0, tokens: 1);
        var failing = await InsertRequestAsync(host.ConnectionString, "awaitingApproval", oversized, Guid.NewGuid(), round: 3, tokens: 77);
        var ready = await InsertRequestAsync(host.ConnectionString, "ready", Plan, Guid.NewGuid(), round: 1, tokens: 9);

        Assert.False(await host.Turn.RunTurnAsync("a", CancellationToken));

        Assert.Equal(1, (await host.Store.ReadEngineStateAsync("a", waiting, CancellationToken))!.Revision);
        Assert.Equal(1, (await host.Store.ReadEngineStateAsync("a", ready, CancellationToken))!.Revision);
        Assert.Equal(new AuthoringRequestEngineState(null, 0), await host.Store.ReadEngineStateAsync("a", failing, CancellationToken));

        var later = await InsertRequestAsync(host.ConnectionString, "awaitingApproval", Plan, Guid.NewGuid(), round: 0, tokens: 2);

        Assert.False(await host.Turn.RunTurnAsync("a", CancellationToken));

        Assert.Equal(new AuthoringRequestEngineState(null, 0), await host.Store.ReadEngineStateAsync("a", later, CancellationToken));
        Assert.Equal(new AuthoringRequestEngineState(null, 0), await host.Store.ReadEngineStateAsync("a", failing, CancellationToken));
        Assert.Equal(1, (await host.Store.ReadEngineStateAsync("a", waiting, CancellationToken))!.Revision);
    }

    [Fact]
    public async Task A_move_that_throws_writes_no_document_and_the_next_turn_runs_the_move_again_and_moves_the_request()
    {
        await using var host = await BuildAsync();
        var id = await InsertRequestAsync(host.ConnectionString, "awaitingApproval", Plan, Guid.NewGuid(), round: 0, tokens: 1);
        // The runtime role cannot read the requests, so the list of requests to move fails.
        await PostgreSqlServer.AdminScalarAsync(host.ConnectionString, $"REVOKE SELECT ON axis.authoring_requests FROM \"{PostgreSqlServer.RuntimeRole}\"", CancellationToken);

        Assert.False(await host.Turn.RunTurnAsync("a", CancellationToken));
        Assert.False(await host.Turn.RunTurnAsync("a", CancellationToken));

        Assert.Equal(new AuthoringRequestEngineState(null, 0), await ReadAsAdminAsync(host, id));
        // The same failure is logged once.
        Assert.Single(host.Logs.Entries, entry => entry.Contains("Running the engine turn of tenant a failed", StringComparison.Ordinal));

        await PostgreSqlServer.AdminScalarAsync(host.ConnectionString, $"GRANT SELECT ON axis.authoring_requests TO \"{PostgreSqlServer.RuntimeRole}\"", CancellationToken);

        Assert.False(await host.Turn.RunTurnAsync("a", CancellationToken));
        Assert.Equal(1, (await host.Store.ReadEngineStateAsync("a", id, CancellationToken))!.Revision);
    }

    // The runtime role may not read the requests in one test, so this reads as the superuser.
    private static async Task<AuthoringRequestEngineState> ReadAsAdminAsync(TestHost host, Guid id)
    {
        var row = (string)(await PostgreSqlServer.AdminScalarAsync(
            host.ConnectionString,
            $"SELECT engine_revision || '|' || (engine_state IS NULL) FROM axis.authoring_requests WHERE id = '{id}'",
            CancellationToken))!;
        var parts = row.Split('|');
        return new AuthoringRequestEngineState(parts[1] == "true" ? null : "document", long.Parse(parts[0], System.Globalization.CultureInfo.InvariantCulture));
    }

    private static async Task<string> StepKindsAsync(string connectionString, Guid id) =>
        (string)(await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"SELECT coalesce(string_agg(kind || ':' || coalesce(outcome, '-'), ',' ORDER BY ordinal), '') FROM axis.authoring_request_steps WHERE request_id = '{id}'",
            CancellationToken))!;

    private static string RowSql(Guid id) =>
        $"SELECT state || '|' || round || '|' || tokens || '|' || draft_id || '|' || md5(plan::text) FROM axis.authoring_requests WHERE id = '{id}'";

    private static async Task<List<AuthoringRequestEngineState>> ReadAllAsync(TestHost host, IEnumerable<Guid> ids)
    {
        var states = new List<AuthoringRequestEngineState>();
        foreach (var id in ids)
        {
            states.Add((await host.Store.ReadEngineStateAsync("a", id, CancellationToken))!);
        }

        return states;
    }

    // The host is built and not started, so only the test's own moves and turns run: a started host would move the rows in the background.
    private async Task<TestHost> BuildAsync()
    {
        var connectionString = await database.CreateDatabaseAsync("open_request_move", CancellationToken);
        await DataDatabaseFixture.MigrateTenantAsync(connectionString, CancellationToken);
        var logs = new LogCollector();
        var app = AgentTestHost.Build(
            aiOn: true,
            new Dictionary<string, string?>
            {
                ["Tenants:a:Hosts:0"] = "a.example.test",
                ["Tenants:a:ConnectionString"] = PostgreSqlServer.RuntimeConnectionString(connectionString),
                ["Ai:EngineUrl"] = (await engine.BaseAddressAsync()).ToString(),
            },
            logs,
            // The built-in steps would claim the rows these tests insert, so they run with no step.
            services => services.RemoveAll<IAuthoringStep>());
        return new TestHost(app, connectionString, logs);
    }

    // The row goes in as the superuser of the container, with one accept step that ended in a conflict.
    private static async Task<Guid> InsertRequestAsync(string connectionString, string state, string plan, Guid draft, int round, long tokens, bool autoAccept = false)
    {
        var id = Guid.NewGuid();
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"""
            INSERT INTO axis.authoring_requests (id, application_id, author, text, state, plan, draft_id, round, tokens, auto_accept)
            VALUES ('{id}', '{Guid.NewGuid()}', 'author-1', 'Add a field.', '{state}', '{plan}'::jsonb, '{draft}', {round}, {tokens}, {(autoAccept ? "true" : "false")})
            """,
            CancellationToken);
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"""
            INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, outcome, started_at, finished_at)
            VALUES ('{Guid.NewGuid()}', '{id}', 1, 'accept', 'conflict', now(), now())
            """,
            CancellationToken);
        return id;
    }

    private sealed class TestHost(WebApplication app, string connectionString, LogCollector logs) : IAsyncDisposable
    {
        public string ConnectionString { get; } = connectionString;

        public LogCollector Logs { get; } = logs;

        public EngineTurn Turn { get; } = app.Services.GetRequiredService<EngineTurn>();

        public AuthoringRequestStore Store { get; } = app.Services.GetRequiredService<AuthoringRequestStore>();

        public OpenRequestMove Move { get; } = app.Services.GetRequiredService<OpenRequestMove>();

        public AiSettings Settings { get; } = app.Services.GetRequiredService<AiSettings>();

        public ValueTask DisposeAsync() => app.DisposeAsync();
    }
}
