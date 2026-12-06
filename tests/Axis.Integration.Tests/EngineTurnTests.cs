using System.Globalization;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Data.Storage;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using static Axis.Server.Tests.Polling;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent host's engine turn against NexKit's real engine, see <c>docs/reference/authoring-request-engine.md#events</c>: a request whose <c>wait</c> has not come due
/// is not claimed and nothing is written, and the first turn after its time ends the wait, with no old step registered. The host has no MCP server to reach, so the turn that
/// follows runs the implement session to a transient answer, and the engine asks for a wait before it runs again, see <c>docs/reference/model-bindings.md#the-runner</c>.
/// </summary>
public sealed class EngineTurnTests(PostgreSqlFixture database, NexKitEngineFixture engine) : IClassFixture<PostgreSqlFixture>, IDisposable
{
    private readonly HttpClient _http = new();

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public void Dispose() => _http.Dispose();

    [Fact]
    public async Task A_wait_that_is_not_due_is_not_claimed_and_writes_nothing_and_the_first_turn_after_its_time_finishes_it()
    {
        var address = await engine.BaseAddressAsync();
        var client = EngineTestDocuments.Client(_http, address);
        var clock = new ShiftedClock();
        var connectionString = await database.CreateDatabaseAsync("engine_turn", CancellationToken);
        await DataDatabaseFixture.MigrateTenantAsync(connectionString, CancellationToken);
        var id = await InsertRequestAsync(connectionString);
        var held = await InsertRequestAsync(connectionString);
        var document = await EngineTestDocuments.WaitingAsync(client, id, clock.GetUtcNow(), CancellationToken);
        var until = DateTimeOffset.Parse(document["pending"]![0]!["until"]!.GetValue<string>(), CultureInfo.InvariantCulture);
        Assert.Equal("wait", document["pending"]![0]!["kind"]!.GetValue<string>());
        Assert.True(clock.GetUtcNow() < until);

        // The host is built and not started, so only the test's turns run. It registers no old step, which the engine turn needs none of.
        await using var host = AgentTestHost.Build(
            aiOn: true,
            new Dictionary<string, string?>
            {
                ["Tenants:a:Hosts:0"] = "a.example.test",
                ["Tenants:a:ConnectionString"] = PostgreSqlServer.RuntimeConnectionString(connectionString),
                ["Ai:EngineUrl"] = address.ToString(),
            },
            new LogCollector(),
            services =>
            {
                services.RemoveAll<IAuthoringStep>();
                services.AddSingleton<TimeProvider>(clock);
            });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        Assert.True(await store.WriteEngineStateAsync("a", id, 0, document.ToJsonString(), CancellationToken));
        // Another host holds the claim of the second request, whose wait is due as soon as the clock passes it.
        Assert.True(await store.WriteEngineStateAsync("a", held, 0, (await EngineTestDocuments.WaitingAsync(client, held, clock.GetUtcNow(), CancellationToken)).ToJsonString(), CancellationToken));
        await PostgreSqlServer.AdminScalarAsync(connectionString, $"UPDATE axis.authoring_requests SET claimed_by = 'other-host', claimed_until = now() + interval '1 hour' WHERE id = '{held}'", CancellationToken);
        var before = await StateOfAsync(connectionString, id);
        var heldBefore = await StateOfAsync(connectionString, held);

        var claimed = await turn.RunTurnAsync("a", CancellationToken);

        Assert.False(claimed);
        Assert.Equal(before, await StateOfAsync(connectionString, id));
        Assert.StartsWith("1|true|0|", before, StringComparison.Ordinal);

        clock.Shift(TimeSpan.FromMinutes(20));
        await host.StartAsync(CancellationToken);
        var after = await WaitForAsync(
            () => StateOfAsync(connectionString, id),
            // The first turn commits the tick, actionStarted and actionFinished of the wait. The next turn runs the implement session, which writes its step row and ends
            // transient, so the engine asks for a wait. That is the state in which nothing more runs until the wait is due.
            state => state.Split('|')[2] == "1" && state.Contains("|true|", StringComparison.Ordinal),
            "The host did not finish the wait and run the session after it.");

        // The tick ended the wait and the wait action's actionFinished took it out of the pending list. The engine's next action was the model's, which the turn ran.
        // Its transient answer made the engine ask for a new wait and then the session again, so one wait is pending and the clock has not reached it.
        var stored = JsonNode.Parse((await store.ReadEngineStateAsync("a", id, CancellationToken))!.Document!)!;
        Assert.Equal(["wait"], stored["pending"]!.AsArray().Select(action => action!["kind"]!.GetValue<string>()));
        Assert.Single(stored["waits"]!.AsArray());
        var parts = after.Split('|');
        Assert.True(long.Parse(parts[0], CultureInfo.InvariantCulture) >= 5, after);
        Assert.Equal(["true", "1"], parts[1..3]);
        Assert.Equal(
            "work:unfinished",
            await PostgreSqlServer.AdminScalarAsync(
                connectionString,
                $"SELECT string_agg(kind || ':' || coalesce(outcome, '-'), ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'",
                CancellationToken));
        // The request that another host holds is left alone, whatever the clock says.
        Assert.Equal(heldBefore, await StateOfAsync(connectionString, held));
        await host.StopAsync(CancellationToken);
    }

    // The revision, whether the claim is free, the number of step rows and the state column, as one text.
    private static async Task<string> StateOfAsync(string connectionString, Guid id) =>
        (string)(await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"SELECT engine_revision || '|' || (claimed_by IS NULL) || '|' || (SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}') || '|' || state FROM axis.authoring_requests WHERE id = '{id}'",
            CancellationToken))!;

    private static async Task<Guid> InsertRequestAsync(string connectionString)
    {
        var id = Guid.NewGuid();
        await PostgreSqlServer.AdminScalarAsync(
            connectionString,
            $"INSERT INTO axis.authoring_requests (id, application_id, author, text, state) VALUES ('{id}', '{Guid.NewGuid()}', 'author-1', 'Add a field.', 'working')",
            CancellationToken);
        return id;
    }

    // The real clock moved by a set time, so timers and the poll interval run as they do and a test can pass the time of a wait.
    private sealed class ShiftedClock : TimeProvider
    {
        private long _shiftTicks;

        public void Shift(TimeSpan by) => Interlocked.Add(ref _shiftTicks, by.Ticks);

        public override DateTimeOffset GetUtcNow() => base.GetUtcNow() + TimeSpan.FromTicks(Interlocked.Read(ref _shiftTicks));
    }
}
