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
        await using var host = await StartAsync();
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
        await using var host = await StartAsync();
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
        await using var host = await StartAsync();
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

    private async Task<TestHost> StartAsync()
    {
        var connectionString = await database.CreateDatabaseAsync("open_request_move", CancellationToken);
        await DataDatabaseFixture.MigrateTenantAsync(connectionString, CancellationToken);
        var app = AgentTestHost.Build(
            aiOn: true,
            new Dictionary<string, string?>
            {
                ["Tenants:a:Hosts:0"] = "a.example.test",
                ["Tenants:a:ConnectionString"] = PostgreSqlServer.RuntimeConnectionString(connectionString),
            },
            new LogCollector(),
            // The built-in steps would claim the rows these tests insert, so they run with no step.
            services => services.RemoveAll<IAuthoringStep>());
        await app.StartAsync(CancellationToken);
        return new TestHost(app, connectionString);
    }

    // The row goes in as the superuser of the container, with one accept step that ended in a conflict.
    private static async Task<Guid> InsertRequestAsync(string connectionString, string state, string plan, Guid draft, int round, long tokens)
    {
        var id = Guid.NewGuid();
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"""
            INSERT INTO axis.authoring_requests (id, application_id, author, text, state, plan, draft_id, round, tokens)
            VALUES ('{id}', '{Guid.NewGuid()}', 'author-1', 'Add a field.', '{state}', '{plan}'::jsonb, '{draft}', {round}, {tokens})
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

    private sealed class TestHost(WebApplication app, string connectionString) : IAsyncDisposable
    {
        public string ConnectionString { get; } = connectionString;

        public AuthoringRequestStore Store { get; } = app.Services.GetRequiredService<AuthoringRequestStore>();

        public OpenRequestMove Move { get; } = app.Services.GetRequiredService<OpenRequestMove>();

        public AiSettings Settings { get; } = app.Services.GetRequiredService<AiSettings>();

        public ValueTask DisposeAsync() => app.DisposeAsync();
    }
}
