using System.Globalization;
using System.Net;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Configuration.Tests;
using Axis.Processes.Storage;
using Microsoft.AspNetCore.Builder;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using static Axis.Integration.Tests.AgentPlanningTests;
using static Axis.Integration.Tests.AuthoringRealm;

namespace Axis.Integration.Tests;

/// <summary>
/// The token and time budgets of an authoring request on NexKit's engine, see <c>docs/reference/authoring-requests.md#budgets</c>. The request is sent and approved through
/// Studio's routes, the engine is the real <c>nexkit-engine serve</c>, and only the turns of the test run, see <see cref="AgentPlanningTests.RunTurnsAsync"/>. A session that would
/// pass <c>Ai:RequestTokenBudget</c> makes no further model call, and its step ends <c>overBudget</c> in the plan stage as in the work stage. The engine counts the time of
/// <c>Ai:RequestTimeout</c> from the approval or from the newest request for changes, see <c>docs/reference/authoring-request-engine.md#axiss-policies</c>. It fails the
/// request where it would start a session after the limit and where a session ends without a result, and a session still running at the limit is cancelled and
/// ends <c>timedOut</c>. The request ends <c>failed</c> and keeps its draft. The model is the scripted adapter, except for the session that is cancelled, which a real binding sends to a handler that never answers.
/// </summary>
public sealed class AgentRequestBudgetTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private const string Limit = "00:30:00";
    private const int LimitSeconds = 1800;

    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-agent-budget-revisions-").FullName;
    private AuthoringRealm? _realm;
    private Uri _engineAddress = null!;
    private string _folder = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    private AuthoringRealm Realm => _realm!;

    [Fact]
    public async Task A_work_session_that_would_pass_the_token_budget_makes_no_second_call_and_the_request_ends_failed_with_an_overBudget_work_step_its_draft_and_no_refresh_token()
    {
        await StartAsync(Limit);
        using var client = await Realm.SignInAsync();
        // The default output limit is 16000. The first call fits, and its input of 3000 and the next output limit pass 20000.
        var script = new ScriptedModelAdapter(
        [
            Plan("A plan.", inputTokens: 100, outputTokens: 20),
            ToolUse("call-1", "write_resource", AgentWorkingTests.ScenarioInput(), 3000, 100),
            Plan("Never sent."),
        ]);
        await using var host = BuildHost(script, new Dictionary<string, string?> { ["Ai:RequestTokenBudget"] = "20000" }, out var server);
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAsync(client);
        Assert.Equal([true], await RunTurnsAsync(turn));
        Assert.Equal("awaitingApproval", await StateAsync(id));

        await ApproveAsync(client, id);
        await RunTurnsAsync(turn);

        Assert.Equal(2, script.Calls.Count);
        Assert.Contains("write_resource", server.ToolCalls);
        Assert.Equal("failed", await StateAsync(id));
        Assert.Equal("1:plan:-:120:true,2:write:saved:0:true,3:work:overBudget:3100:true", await StepsAsync(id));
        Assert.True(Guid.TryParse(await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'"), out _), "The request lost its draft.");
        Assert.Equal("true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        var document = await DocumentAsync(id);
        Assert.Equal("failed", document["state"]!.GetValue<string>());
        // The engine got noResult, which it fails as a round that gave no result. Its own budget was not used up.
        Assert.Equal("roundFailed", document["attention"]!["reason"]!.GetValue<string>());
        Assert.False(await turn.RunTurnAsync(Tenant, CancellationToken));
    }

    [Fact]
    public async Task A_plan_session_that_would_pass_the_token_budget_makes_no_call_and_the_request_ends_failed_with_an_overBudget_plan_step_and_no_refresh_token()
    {
        await StartAsync(Limit);
        using var client = await Realm.SignInAsync();
        var script = new ScriptedModelAdapter([Plan("Never sent.")]);
        // The binding's output limit of 16000 alone passes 10000.
        await using var host = BuildHost(script, new Dictionary<string, string?> { ["Ai:RequestTokenBudget"] = "10000" }, out _);
        var id = await SendAsync(client);

        Assert.Equal([true], await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>()));

        Assert.Empty(script.Calls);
        Assert.Equal("failed", await StateAsync(id));
        Assert.Equal("1:plan:overBudget:0:true", await StepsAsync(id));
        Assert.Equal("true", await ScalarAsync($"SELECT (refresh_token IS NULL AND draft_id IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task A_session_still_running_at_the_time_limit_is_cancelled_and_the_request_ends_failed_with_a_timedOut_work_step_and_no_draft()
    {
        // The engine asks for the session with the time that is left when it is asked, so the server's limit is the session's budget.
        await StartAsync("00:00:02");
        using var client = await Realm.SignInAsync();
        var settings = new Dictionary<string, string?> { ["Ai:RequestTimeout"] = "00:00:02" };
        Guid id;
        await using (var first = BuildHost(new ScriptedModelAdapter([Plan("A plan.", inputTokens: 100, outputTokens: 20)]), settings, out _))
        {
            id = await SendAsync(client);
            Assert.Equal([true], await RunTurnsAsync(first.Services.GetRequiredService<EngineTurn>()));
            await ApproveAsync(client, id);
        }

        // A real binding sends the session's call to a handler that never answers, so only the limit ends the session.
        var blocking = new BlockingHandler();
        var binding = BindingSettings(_engineAddress);
        binding["Ai:RequestTimeout"] = "00:00:02";
        await using var second = BuildAgent(
            Realm,
            script: null,
            new RecordingHandler(Realm.Factory.Server.CreateHandler()),
            binding,
            configure: services => services.AddHttpClient(ModelAdapters.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => blocking));
        var turn = second.Services.GetRequiredService<EngineTurn>();

        await RunTurnsAsync(turn);

        Assert.True(blocking.Reached.Task.IsCompleted, "The session never called the model.");
        Assert.Equal("failed", await StateAsync(id));
        // Only the plan and the work session ran: a time-out at the limit is not a reason to ask the engine for another plan.
        Assert.Equal("1:plan:-:120:true,2:work:timedOut:0:true", await StepsAsync(id));
        // The session was cancelled before its first write, which makes the draft.
        Assert.Equal("", await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("failed", (await DocumentAsync(id))["attention"]!["reason"]!.GetValue<string>());
        Assert.False(await turn.RunTurnAsync(Tenant, CancellationToken));
    }

    [Fact]
    public async Task A_session_that_the_engine_asked_for_in_time_and_ends_without_a_result_after_the_limit_fails_the_request_with_the_sessions_outcome_and_its_draft()
    {
        await StartAsync(Limit);
        using var client = await Realm.SignInAsync();
        var clock = new ShiftedClock();
        // The work session writes, which makes the draft, and ends its turn with no text, which is no result.
        var script = new ScriptedModelAdapter([Plan("A plan.", inputTokens: 100, outputTokens: 20), ToolUse("write-1", "write_resource", AgentWorkingTests.ScenarioInput(), 0, 0), Answer("", 10, 1)]);
        await using var host = BuildHost(script, new Dictionary<string, string?> { ["Ai:RequestTimeout"] = Limit }, out _, services => services.AddSingleton<TimeProvider>(clock));
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAsync(client);
        Assert.Equal([true], await RunTurnsAsync(turn));
        await ApproveAsync(client, id);

        // The host takes up the request 31 minutes after its approval. The engine asked for the session at the approval, so the session still runs.
        clock.Shift(TimeSpan.FromMinutes(31));
        await RunTurnsAsync(turn);

        Assert.Equal(3, script.Calls.Count);
        Assert.Equal("failed", await StateAsync(id));
        Assert.Equal("1:plan:-:120:true,2:write:saved:0:true,3:work:unfinished:11:true", await StepsAsync(id));
        Assert.True(Guid.TryParse(await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'"), out _), "The request lost its draft.");
        // The engine fails the session's end for the time, not as a round that gave no result.
        Assert.Equal("failed", (await DocumentAsync(id))["attention"]!["reason"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_request_approved_longer_ago_than_the_time_limit_gets_no_review_session_and_ends_failed_with_no_review_step_and_its_draft()
    {
        await StartAsync(Limit);
        using var client = await Realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, AuthoringRealm.Host, Realm.SchemaConnection, studio: (_folder, _revisions));
        var clock = new ShiftedClock();
        var script = EngineTurnRunAgentTests.ReadyScript();
        await using var host = BuildHost(script, new Dictionary<string, string?> { ["Ai:RequestTimeout"] = Limit }, out _, services => services.AddSingleton<TimeProvider>(clock));
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAsync(client);
        Assert.Equal([true], await RunTurnsAsync(turn));
        await ApproveAsync(client, id);

        // The engine cancels the plan session first, then the work session, the draft and the checks follow, one action for each turn. The last turn is left for after the shift.
        for (var turns = 0; turns < 3; turns++)
        {
            Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));
        }

        // The checks end 31 minutes after the approval, which is when the engine would ask for the review session.
        clock.Shift(TimeSpan.FromMinutes(31));
        Assert.Equal([true], await RunTurnsAsync(turn));

        Assert.Equal(4, script.Calls.Count);
        Assert.Equal("failed", await StateAsync(id));
        Assert.Equal("plan,write,work,check", await ScalarAsync($"SELECT string_agg(kind, ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'"));
        Assert.True(Guid.TryParse(await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'"), out _), "The request lost its draft.");
        Assert.Equal("true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("failed", (await DocumentAsync(id))["attention"]!["reason"]!.GetValue<string>());
        Assert.False(await turn.RunTurnAsync(Tenant, CancellationToken));
    }

    [Fact]
    public async Task A_request_for_changes_starts_the_time_limit_again_so_the_fix_session_has_the_whole_limit_where_the_approval_alone_would_leave_less()
    {
        await StartAsync(Limit);
        using var client = await Realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, AuthoringRealm.Host, Realm.SchemaConnection, studio: (_folder, _revisions));
        await using var host = BuildHost(EngineTurnRunAgentTests.ReadyScript(), new Dictionary<string, string?> { ["Ai:RequestTimeout"] = Limit }, out _);
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAsync(client);
        Assert.Equal([true], await RunTurnsAsync(turn));
        await ApproveAsync(client, id);
        var approvedAt = Since(await DocumentAsync(id));
        await RunTurnsAsync(turn);
        Assert.Equal("ready", await StateAsync(id));
        Assert.Equal(approvedAt, Since(await DocumentAsync(id)));

        // The request is ready after the work, checks and review sessions, which take more than the second that the engine counts in.
        using var changes = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/request-changes", AuthoringRealm.Host, """{ "comment": "Change it." }""");

        Assert.Equal(HttpStatusCode.OK, changes.StatusCode);
        var document = await DocumentAsync(id);
        Assert.True(Since(document) > approvedAt, "The request for changes did not start the time again.");
        var fix = document["pending"]!.AsArray().OfType<JsonObject>().Single(action => action["kind"]!.GetValue<string>() == "runAgent");
        Assert.Equal("fix", fix["stage"]!.GetValue<string>());
        // The session is given the limit less what the request used since its newest start, which is nothing.
        Assert.Equal(LimitSeconds, fix["budget"]!["seconds"]!.GetValue<int>());
        Assert.Equal("fixing", await StateAsync(id));
    }

    public async ValueTask InitializeAsync() => _engineAddress = await engine.BaseAddressAsync();

    public async ValueTask DisposeAsync()
    {
        if (_realm is not null)
        {
            await _realm.DisposeAsync();
        }

        Directory.Delete(_revisions, recursive: true);
    }

    // The server is built with the time limit that the routes send the engine, because the engine gives each session the time that is left under the policies of the event
    // that asked for it. The draft needs the history of the application's folder and the layer needs the module the application pins, as EngineTurnRunAgentTests sets them.
    private async Task StartAsync(string timeout)
    {
        _realm = new AuthoringRealm(
            keycloak,
            database,
            engine,
            configure: (builder, folder) =>
            {
                _folder = folder;
                builder.UseSetting("Studio:RevisionsPath", _revisions);
                builder.UseSetting("Modules:Path", SampleModules.Path);
                builder.UseSetting("Extensions:Path", SamplePackages.Path);
                builder.UseSetting("Ai:EngineUrl", _engineAddress.ToString());
                builder.UseSetting("Ai:RequestTimeout", timeout);
            });
        await _realm.InitializeAsync();

        // The publisher serves a tenant only when its database holds every migration, the processes module's too.
        await using (var processes = new ProcessesDbContext(new DbContextOptionsBuilder<ProcessesDbContext>().UseNpgsql(_realm.SchemaConnection).Options))
        {
            await processes.Database.MigrateAsync(CancellationToken);
        }

        await PostgreSqlServer.GrantRuntimeRoleAsync(_realm.SchemaConnection, CancellationToken);
    }

    // The agent host of the test is built and not started, so only the test's turns run. It reaches the engine, and the server of the realm as the author.
    private WebApplication BuildHost(ScriptedModelAdapter script, Dictionary<string, string?> settings, out RecordingHandler server, Action<IServiceCollection>? configure = null)
    {
        settings["Ai:EngineUrl"] = _engineAddress.ToString();
        server = new RecordingHandler(Realm.Factory.Server.CreateHandler());
        return BuildAgent(Realm, script, server, settings, configure: configure);
    }

    private static async Task ApproveAsync(HttpClient client, Guid id)
    {
        using var approved = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", AuthoringRealm.Host);
        Assert.Equal(HttpStatusCode.OK, approved.StatusCode);
    }

    // Where the engine counts the request's time from.
    private static DateTimeOffset Since(JsonObject document) =>
        DateTimeOffset.Parse(document["used"]!["since"]!.GetValue<string>(), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal);

    private async Task<JsonObject> DocumentAsync(Guid id) =>
        JsonNode.Parse(await ScalarAsync($"SELECT engine_state::text FROM axis.authoring_requests WHERE id = '{id}'"))!.AsObject();

    private async Task<string> ScalarAsync(string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(Realm.SchemaConnection, sql, CancellationToken), CultureInfo.InvariantCulture) ?? "";

    private Task<string> StateAsync(Guid id) => ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'");

    private Task<string> StepsAsync(Guid id) =>
        ScalarAsync(
            $"SELECT string_agg(ordinal || ':' || kind || ':' || coalesce(outcome, '-') || ':' || tokens || ':' || (finished_at IS NOT NULL), ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'");
}
