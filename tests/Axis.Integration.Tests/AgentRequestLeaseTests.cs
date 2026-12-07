using System.Collections.Concurrent;
using System.Globalization;
using Axis.Agent;
using Axis.Data.Engine;
using Axis.Hosting;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using static Axis.Server.Tests.Polling;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent host takes its tenants in turn and claims an authoring request with a lease for one step, commits the step and frees the request,
/// resumes after a stop and writes nothing once its claim is gone.
/// </summary>
public sealed class AgentRequestLeaseTests(PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>
{
    private static readonly AuthoringLoopOptions _options = new(TimeSpan.FromSeconds(3), TimeSpan.FromMilliseconds(100));

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    private static TaskCompletionSource NewSignal() => new(TaskCreationOptions.RunContinuationsAsynchronously);

    [Fact]
    public async Task A_host_that_stops_in_a_step_leaves_the_request_claimed_until_the_lease_ends_and_the_next_host_resumes_after_the_last_finished_step()
    {
        var (connectionString, requestId) = await CreateRequestAsync("working");
        var reached = NewSignal();
        var working = new TestStep("working", "work", "checking");
        var checkingOfFirstHost = new TestStep("checking", "check", "reviewing", async (context, token) =>
        {
            await context.AddTokensAsync(100, token);
            reached.SetResult();
            await new TaskCompletionSource().Task.WaitAsync(token);
        });
        var firstHost = BuildAgent(connectionString, new LogCollector(), working, checkingOfFirstHost);
        await firstHost.StartAsync(CancellationToken);
        await reached.Task.WaitAsync(TimeSpan.FromSeconds(30), CancellationToken);

        Assert.Equal("100|100", await ScalarAsync(connectionString, $"SELECT r.tokens || '|' || s.tokens FROM axis.authoring_requests r JOIN axis.authoring_request_steps s ON s.request_id = r.id AND s.finished_at IS NULL WHERE r.id = '{requestId}'"));
        var claimedBy = await ScalarAsync(connectionString, $"SELECT claimed_by FROM axis.authoring_requests WHERE id = '{requestId}'");
        await firstHost.StopAsync(CancellationToken);
        await firstHost.DisposeAsync();

        Assert.Equal($"{claimedBy}|true", await ScalarAsync(connectionString, $"SELECT claimed_by || '|' || (claimed_until > now()) FROM axis.authoring_requests WHERE id = '{requestId}'"));

        var checkingOfSecondHost = new TestStep("checking", "check", "reviewing", (context, token) => context.AddTokensAsync(40, token));
        await using var secondHost = BuildAgent(connectionString, new LogCollector(), working, checkingOfSecondHost);
        await secondHost.StartAsync(CancellationToken);
        await WaitForAsync(() => StateAsync(connectionString, requestId), state => state == "reviewing", "The second host did not move the request to reviewing.");

        Assert.Equal(1, working.Runs);
        Assert.Equal(1, checkingOfFirstHost.Runs);
        Assert.Equal(1, checkingOfSecondHost.Runs);
        Assert.Equal("1:work:done:0:true,2:check:interrupted:100:true,3:check:done:40:true", await StepsAsync(connectionString, requestId));
        Assert.Equal("reviewing|140|-", await RequestAsync(connectionString, requestId));
    }

    [Theory]
    [InlineData("claimed by another host", "UPDATE axis.authoring_requests SET claimed_by = 'other', claimed_until = now() + interval '1 hour' WHERE id = '{0}'", "working|0|other")]
    [InlineData("dropped", "UPDATE axis.authoring_requests SET state = 'dropped', finished_at = now(), claimed_by = NULL, claimed_until = NULL WHERE id = '{0}'", "dropped|0|-")]
    public async Task A_host_that_lost_its_claim_or_whose_request_was_dropped_commits_nothing_more(string reason, string takeSql, string expectedRequest)
    {
        var (connectionString, requestId) = await CreateRequestAsync("working");
        var logs = new LogCollector();
        var reached = NewSignal();
        var release = NewSignal();
        var ended = NewSignal();
        Exception? refused = null;
        var working = new TestStep("working", "work", "checking", async (context, _) =>
        {
            reached.SetResult();
            await release.Task;
            try
            {
                await context.AddTokensAsync(50, CancellationToken.None);
            }
            catch (AuthoringClaimLostException exception)
            {
                refused = exception;
            }

            ended.SetResult();
        });
        var checking = new TestStep("checking", "check", "reviewing");
        await using var host = BuildAgent(connectionString, logs, working, checking);
        await host.StartAsync(CancellationToken);
        await reached.Task.WaitAsync(TimeSpan.FromSeconds(30), CancellationToken);

        await ScalarAsync(connectionString, string.Format(System.Globalization.CultureInfo.InvariantCulture, takeSql, requestId) + " RETURNING 1");
        release.SetResult();
        await ended.Task.WaitAsync(TimeSpan.FromSeconds(30), CancellationToken);
        await WaitForAsync(
            () => logs.Entries.FirstOrDefault(entry => entry.Contains("no longer holds the claim", StringComparison.Ordinal)),
            entry => entry is not null,
            $"The host did not notice that it lost the request ({reason}).");
        await host.StopAsync(CancellationToken);

        Assert.IsType<AuthoringClaimLostException>(refused);
        Assert.Equal(expectedRequest, await RequestAsync(connectionString, requestId));
        Assert.Equal("1:work:-:0:false", await StepsAsync(connectionString, requestId));
        Assert.Equal(0, checking.Runs);
    }

    [Fact]
    public async Task The_tokens_of_a_step_are_on_its_row_and_on_the_request_while_the_step_still_runs()
    {
        var (connectionString, requestId) = await CreateRequestAsync("working");
        var reached = NewSignal();
        var release = NewSignal();
        var working = new TestStep("working", "work", "checking", async (context, token) =>
        {
            await context.AddTokensAsync(30, token);
            await context.AddTokensAsync(12, token);
            reached.SetResult();
            await release.Task.WaitAsync(token);
        });
        await using var host = BuildAgent(connectionString, new LogCollector(), working);
        await host.StartAsync(CancellationToken);
        await reached.Task.WaitAsync(TimeSpan.FromSeconds(30), CancellationToken);

        Assert.Equal("working|42|true", await ScalarAsync(connectionString, $"SELECT r.state || '|' || r.tokens || '|' || (s.tokens = 42 AND s.finished_at IS NULL) FROM axis.authoring_requests r JOIN axis.authoring_request_steps s ON s.request_id = r.id WHERE r.id = '{requestId}'"));

        release.SetResult();
        await WaitForAsync(() => StateAsync(connectionString, requestId), state => state == "checking", "The host did not commit the step.");

        Assert.Equal("checking|42|-", await RequestAsync(connectionString, requestId));
        Assert.Equal("1:work:done:42:true", await StepsAsync(connectionString, requestId));
    }

    [Fact]
    public async Task A_host_frees_the_request_when_it_commits_each_step_and_claims_it_again_for_the_next()
    {
        var (connectionString, requestId) = await CreateRequestAsync("planning");
        var claims = new List<string>();
        Func<AuthoringStepContext, CancellationToken, Task> readClaim = async (_, _) =>
            claims.Add(await ScalarAsync(connectionString, $"SELECT claimed_by FROM axis.authoring_requests WHERE id = '{requestId}'"));
        var planning = new TestStep("planning", "plan", "working", readClaim);
        var working = new TestStep("working", "work", "awaitingApproval", readClaim);
        await using var host = BuildAgent(connectionString, new LogCollector(), planning, working);
        await host.StartAsync(CancellationToken);

        await WaitForAsync(() => StateAsync(connectionString, requestId), state => state == "awaitingApproval", "The host did not finish the steps.");

        Assert.Equal(2, claims.Count);
        Assert.All(claims, claim => Assert.False(string.IsNullOrEmpty(claim)));
        Assert.NotEqual(claims[0], claims[1]);
        Assert.Equal("awaitingApproval|0|-", await RequestAsync(connectionString, requestId));
        Assert.Equal("1:plan:done:0:true,2:work:done:0:true", await StepsAsync(connectionString, requestId));
    }

    [Fact]
    public async Task A_step_that_outlasts_the_lease_still_holds_the_claim_when_it_ends_and_its_commit_succeeds()
    {
        var (connectionString, requestId) = await CreateRequestAsync("planning");
        string? claimed = null;
        var planning = new TestStep("planning", "plan", "awaitingApproval", async (_, _) =>
        {
            // The step runs past its first lease. The host renews the claim while the step runs, so the claim still holds at its end.
            await WaitForAsync(
                () => ScalarAsync(connectionString, $"SELECT now() > started_at + make_interval(secs => {_options.Lease.TotalSeconds.ToString(CultureInfo.InvariantCulture)}) FROM axis.authoring_request_steps WHERE request_id = '{requestId}' AND finished_at IS NULL"),
                passed => passed == "True",
                "The step did not outlast its first lease by the database clock.");
            claimed = await ScalarAsync(connectionString, $"SELECT claimed_until > now() FROM axis.authoring_requests WHERE id = '{requestId}'");
        });
        await using var host = BuildAgent(connectionString, new LogCollector(), planning);
        await host.StartAsync(CancellationToken);

        await WaitForAsync(() => StateAsync(connectionString, requestId), state => state == "awaitingApproval", "The host did not commit the step.");

        Assert.Equal("True", claimed);
        Assert.Equal("1:plan:done:0:true", await StepsAsync(connectionString, requestId));
    }

    [Fact]
    public async Task A_one_step_request_of_one_tenant_finishes_before_the_third_step_of_a_five_step_request_of_another()
    {
        var (connectionOfA, requestOfA) = await CreateRequestAsync("planning");
        var (connectionOfB, requestOfB) = await CreateRequestAsync("fixing");
        var steps = new[]
        {
            new TestStep("planning", "plan", "working"),
            new TestStep("working", "work", "checking"),
            new TestStep("checking", "check", "reviewing"),
            new TestStep("reviewing", "review", "fixing"),
            new TestStep("fixing", "fix", "awaitingApproval"),
        };
        await using var host = BuildAgent([("a", connectionOfA), ("b", connectionOfB)], new LogCollector(), steps);
        await host.StartAsync(CancellationToken);

        await WaitForAsync(() => StateAsync(connectionOfA, requestOfA), state => state == "awaitingApproval", "The host did not finish the request of tenant a.");

        Assert.Equal("awaitingApproval", await StateAsync(connectionOfB, requestOfB));
        var finishedB = await ScalarAsync(connectionOfB, $"SELECT to_char(finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') FROM axis.authoring_request_steps WHERE request_id = '{requestOfB}' AND ordinal = 1");
        var startedThirdOfA = await ScalarAsync(connectionOfA, $"SELECT to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') FROM axis.authoring_request_steps WHERE request_id = '{requestOfA}' AND ordinal = 3");
        Assert.True(string.CompareOrdinal(finishedB, startedThirdOfA) < 0, $"The step of tenant b finished at {finishedB}, and the third step of tenant a started at {startedThirdOfA}.");
    }

    [Fact]
    public async Task A_host_with_no_registered_step_claims_nothing_with_the_old_loop_and_still_runs_the_engine_turn()
    {
        var (connectionString, requestId) = await CreateRequestAsync("working");
        var (_, withDocument) = await CreateRequestAsync("working", connectionString);
        var transport = new SweepRecorder();
        await using var host = BuildAgent([("a", connectionString)], new LogCollector(), services => services.AddSingleton<IEngineTransport>(transport));
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        // The engine turn sweeps only a request that has an action it carries out, which the document names.
        Assert.True(await store.WriteEngineStateAsync("a", withDocument, 0, """{"state":"working","pending":[{"id":"a1.1","kind":"publish","next":null}]}""", CancellationToken));
        await host.StartAsync(CancellationToken);

        // With no step registered the work loop runs on, so the engine turn asks the engine's sweep. The fake starts nothing, so no request is claimed.
        await WaitForAsync(() => transport.Calls, calls => calls.Contains("sweep"), "The agent host with no step did not run its engine turn.");

        Assert.Equal("working|0|-", await RequestAsync(connectionString, requestId));
        Assert.Equal("working|0|-", await RequestAsync(connectionString, withDocument));
    }

    private async Task<(string ConnectionString, Guid RequestId)> CreateRequestAsync(string state, string? existing = null)
    {
        var connectionString = existing;
        if (connectionString is null)
        {
            connectionString = await database.CreateDatabaseAsync("agent_lease", CancellationToken);
            await DataDatabaseFixture.MigrateTenantAsync(connectionString, CancellationToken);
        }

        var requestId = Guid.CreateVersion7();
        await ScalarAsync(
            connectionString,
            $"INSERT INTO axis.authoring_requests (id, application_id, author, text, state) VALUES ('{requestId}', '{Guid.NewGuid()}', 'author-1', 'Add a field.', '{state}') RETURNING 1");
        return (connectionString, requestId);
    }

    private static WebApplication BuildAgent(string connectionString, LogCollector logs, params TestStep[] steps) =>
        BuildAgent([("a", connectionString)], logs, steps);

    private static WebApplication BuildAgent(IReadOnlyList<(string TenantId, string ConnectionString)> tenants, LogCollector logs, params TestStep[] steps) =>
        BuildAgent(tenants, logs, null, steps);

    private static WebApplication BuildAgent(
        IReadOnlyList<(string TenantId, string ConnectionString)> tenants, LogCollector logs, Action<IServiceCollection>? configure, params TestStep[] steps)
    {
        var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Health:Urls"] = "http://127.0.0.1:0",
            ["Ai:Bindings:main:Kind"] = "anthropic",
            ["Ai:Bindings:main:Model"] = "model-1",
            ["Ai:DefaultBinding"] = "main",
        });
        foreach (var (tenantId, connectionString) in tenants)
        {
            builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
            {
                [$"Tenants:{tenantId}:Hosts:0"] = $"{tenantId}.example.test",
                [$"Tenants:{tenantId}:ConnectionString"] = PostgreSqlServer.RuntimeConnectionString(connectionString),
            });
        }

        builder.Logging.ClearProviders();
        builder.Logging.AddProvider(logs);
        builder.Services.AddSingleton(_options);
        builder.Services.AddAxisAgent(builder.Configuration, builder.Environment);
        // The test steps take the place of the built-in one, and the old loop's tests run without the move of open requests.
        AgentTestHost.WithoutMove(builder.Services);
        builder.Services.RemoveAll<IAuthoringStep>();
        foreach (var step in steps)
        {
            builder.Services.AddSingleton<IAuthoringStep>(step);
        }

        configure?.Invoke(builder.Services);
        var app = builder.Build();
        app.MapHostHealth();
        return app;
    }

    // The rows are read and changed as the superuser of the container, which names the database through the connection string.
    private static async Task<string> ScalarAsync(string connectionString, string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(connectionString, sql, CancellationToken), System.Globalization.CultureInfo.InvariantCulture) ?? "";

    private static Task<string> StateAsync(string connectionString, Guid requestId) =>
        ScalarAsync(connectionString, $"SELECT state FROM axis.authoring_requests WHERE id = '{requestId}'");

    private static Task<string> RequestAsync(string connectionString, Guid requestId) =>
        ScalarAsync(connectionString, $"SELECT state || '|' || tokens || '|' || coalesce(claimed_by, '-') FROM axis.authoring_requests WHERE id = '{requestId}'");

    private static Task<string> StepsAsync(string connectionString, Guid requestId) =>
        ScalarAsync(
            connectionString,
            $"SELECT string_agg(ordinal || ':' || kind || ':' || coalesce(outcome, '-') || ':' || tokens || ':' || (finished_at IS NOT NULL), ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{requestId}'");

    private sealed class TestStep(string state, string kind, string nextState, Func<AuthoringStepContext, CancellationToken, Task>? body = null) : IAuthoringStep
    {
        private int _runs;

        public int Runs => Volatile.Read(ref _runs);

        public string State { get; } = state;

        public string Kind { get; } = kind;

        public async Task<AuthoringStepResult> RunAsync(AuthoringStepContext context, CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref _runs);
            if (body is not null)
            {
                await body(context, cancellationToken);
            }

            return new AuthoringStepResult(nextState, "done");
        }
    }

    // An engine that answers a sweep with no start and records the calls it got.
    private sealed class SweepRecorder : IEngineTransport
    {
        private readonly ConcurrentQueue<string> _calls = new();

        public IReadOnlyCollection<string> Calls => _calls;

        public Task<string> SendAsync(string call, string request, CancellationToken cancellationToken)
        {
            _calls.Enqueue(call);
            return Task.FromResult("""{"protocol":1,"starts":[],"waits":[]}""");
        }
    }
}
