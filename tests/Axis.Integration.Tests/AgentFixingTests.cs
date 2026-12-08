using System.Net;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Configuration.Tests;
using Axis.Data.Storage;
using Axis.Processes.Storage;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using static Axis.Integration.Tests.AgentCheckingTests;
using static Axis.Integration.Tests.AgentPlanningTests;
using static Axis.Integration.Tests.AgentWorkingTests;
using static Axis.Integration.Tests.AuthoringRealm;
using static Axis.Integration.Tests.EngineTurnRunAgentTests;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent host's engine turn runs the fix rounds of a request that the send route stored with its engine document and the approve route moved on. After a failed check or a
/// review with findings the request is in <c>fixing</c>, a fix session works on the request's stored draft, and the checks run again, see
/// <c>docs/reference/authoring-requests.md#states</c>. The request's <c>round</c> is the engine's count of started rounds, see
/// <c>docs/reference/authoring-request-storage.md#authoring-requests</c>, and a request still failing when <c>Ai:FixRounds</c> are used up stops as <c>failed</c> with its draft kept,
/// see <c>docs/reference/authoring-requests.md#budgets</c>. The model is the scripted adapter, the publisher runs beside the host as it does in production, and no test writes a
/// request's state, plan or draft.
/// </summary>
public sealed class AgentFixingTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    // The server and the agent host both send the engine's policies, so both are set, and every test of the class has them.
    private const string FixRounds = "1";

    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-agent-fixing-revisions-").FullName;
    private AuthoringRealm _realm = null!;
    private string _folder = null!;
    private Uri _engineAddress = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_draft_that_fails_its_compile_check_is_fixed_then_checked_and_reviewed_and_the_request_is_ready_and_the_fix_step_is_not_offered_run_scenarios()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var script = new ScriptedModelAdapter(
        [
            Plan("Add a finance review step through the layer and a scenario for it."),
            // The layer of the working step adds a step that nothing reaches, which does not compile.
            ToolUse("layer-1", "write_layer", LayerInput(), 100, 20),
            Answer("Done.", 30, 10),
            new ModelAnswer(
                [
                    new ModelToolCall("run-1", "run_scenarios", AgentPlanningTests.Json("""{"application":"PurchaseRequests"}""")),
                    new ModelToolCall("layer-2", "write_layer", AgentPlanningTests.Json(LayerInput(DueInThreeDays))),
                    new ModelToolCall("scenario-1", "write_resource", AgentPlanningTests.Json(ScenarioInput())),
                ],
                ModelStopReason.ToolUse,
                new ModelTokens(100, 20)),
            Answer("Fixed.", 30, 10),
            ReviewAnswer(),
        ]);
        await using var host = BuildAgent(_realm, script, new RecordingHandler(_realm.Factory.Server.CreateHandler()), HostSettings());
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn);
        await ApproveRouteAsync(client, id);

        await RunTurnsAsync(turn);

        Assert.Equal("ready", await StateAsync(id));
        Assert.Equal(6, script.Calls.Count);
        Assert.Equal("plan,write:saved,work,check:failed,write:saved,write:saved,fix,check:passed,review:passed", await StepsAsync(id));
        // The request's round is the engine's count of rounds started, which the document holds: the first work and the fix round.
        var document = await DocumentAsync(store, id);
        Assert.Equal(2, document["rounds"]!["started"]!.GetValue<int>());
        Assert.Equal("2", await ScalarAsync($"SELECT round FROM axis.authoring_requests WHERE id = '{id}'"));

        // The first message of the fix session holds the compile diagnostics of the failed check, and the session offers the tools of working.
        var code = await ScalarAsync($"SELECT checks->'compile'->'diagnostics'->0->>'code' FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check' ORDER BY ordinal LIMIT 1");
        Assert.NotEmpty(code);
        var fix = script.Calls[3];
        var first = Assert.IsType<ModelText>(Assert.Single(fix.Messages[0].Content)).Text;
        Assert.Contains(code, first, StringComparison.Ordinal);
        Assert.Contains("write_layer", fix.Tools.Select(tool => tool.Name));
        Assert.DoesNotContain("run_scenarios", fix.Tools.Select(tool => tool.Name));

        // A tool that is not offered gets a tool error, and the writes of the same answer still reach the draft.
        var results = script.Calls[4].Messages[^1].Content.OfType<ModelToolResult>().ToList();
        Assert.Equal(["run-1", "layer-2", "scenario-1"], results.Select(result => result.CallId));
        Assert.True(results[0].IsError);
        Assert.Equal("The tool is not offered in fixing.", results[0].Content);
        Assert.False(results[1].IsError, results[1].Content);
        Assert.False(results[2].IsError, results[2].Content);
    }

    [Fact]
    public async Task With_one_fix_round_a_request_still_failing_after_it_is_failed_and_keeps_its_draft_which_the_author_can_still_read()
    {
        using var client = await _realm.SignInAsync();
        var script = new ScriptedModelAdapter(
        [
            Plan("Add a finance review step through the layer and a scenario for it."),
            ToolUse("layer-1", "write_layer", LayerInput(), 100, 20),
            Answer("Done.", 30, 10),
            // The fix ends its turn with no change, so the compile fails again. A failed compile needs no publisher.
            Answer("Nothing to change.", 30, 10),
        ]);
        await using var host = BuildAgent(_realm, script, new RecordingHandler(_realm.Factory.Server.CreateHandler()), HostSettings());
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn);
        await ApproveRouteAsync(client, id);

        await RunTurnsAsync(turn);

        // The engine counts the first work as round 1, and the one fix round that Ai:FixRounds allows is round 2. The fix session wrote nothing, so the compile fails again, and
        // the request ends failed instead of going to fixing a second time.
        Assert.Equal("failed", await StateAsync(id));
        Assert.Equal("plan,write:saved,work,check:failed,fix,check:failed", await StepsAsync(id));
        Assert.Equal(4, script.Calls.Count);
        var document = await DocumentAsync(store, id);
        Assert.Equal("failed", document["state"]!.GetValue<string>());
        Assert.Equal(2, document["rounds"]!["started"]!.GetValue<int>());
        Assert.Equal(1, document["rounds"]!["counted"]!.GetValue<int>());
        Assert.Equal("2", await ScalarAsync($"SELECT round FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("true", await ScalarAsync($"SELECT (finished_at IS NOT NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        var draft = await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'");
        Assert.True(Guid.TryParse(draft, out _), "The request holds no draft.");
        using var diff = await StudioPublishTests.SendAsync(client, HttpMethod.Get, $"/api/studio/apps/PurchaseRequests/drafts/{draft}/diff", Host);
        Assert.Equal(HttpStatusCode.OK, diff.StatusCode);
    }

    public async ValueTask InitializeAsync()
    {
        _engineAddress = await engine.BaseAddressAsync();
        _realm = new AuthoringRealm(keycloak, database, engine, configure: Configure);
        await _realm.InitializeAsync();

        // The publisher serves a tenant only when its database holds every migration, the processes module's too.
        await using (var processes = new ProcessesDbContext(new DbContextOptionsBuilder<ProcessesDbContext>().UseNpgsql(_realm.SchemaConnection).Options))
        {
            await processes.Database.MigrateAsync(CancellationToken);
        }

        await PostgreSqlServer.GrantRuntimeRoleAsync(_realm.SchemaConnection, CancellationToken);
    }

    public async ValueTask DisposeAsync()
    {
        await _realm.DisposeAsync();
        Directory.Delete(_revisions, recursive: true);
    }

    // The draft needs the history of the application's folder, and the layer needs the module the application pins, as AgentWorkingTests sets them.
    private void Configure(IWebHostBuilder builder, string folder)
    {
        _folder = folder;
        builder.UseSetting("Studio:RevisionsPath", _revisions);
        builder.UseSetting("Modules:Path", SampleModules.Path);
        builder.UseSetting("Extensions:Path", SamplePackages.Path);
        // The approve route sends the engine's policies from the server's settings, as the agent host's turns send theirs, so both hold the fix rounds of the test.
        builder.UseSetting("Ai:EngineUrl", _engineAddress.ToString());
        builder.UseSetting("Ai:FixRounds", FixRounds);
    }

    // The agent host reaches the engine that the send route stored its document for.
    private Dictionary<string, string?> HostSettings() => new() { ["Ai:EngineUrl"] = _engineAddress.ToString(), ["Ai:FixRounds"] = FixRounds };

    private async Task<string> ScalarAsync(string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(_realm.SchemaConnection, sql, CancellationToken), System.Globalization.CultureInfo.InvariantCulture) ?? "";

    private Task<string> StateAsync(Guid id) => ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'");

    // The kinds of the steps in order, each with its outcome when it has one.
    private Task<string> StepsAsync(Guid id) =>
        ScalarAsync($"SELECT string_agg(kind || coalesce(':' || outcome, ''), ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'");
}
