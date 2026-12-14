using System.Net;
using System.Text.Json;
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
using static Axis.Integration.Tests.AgentPlanningTests;
using static Axis.Integration.Tests.AgentWorkingTests;
using static Axis.Integration.Tests.AuthoringRealm;
using static Axis.Integration.Tests.EngineTurnRunAgentTests;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent host's engine turn runs the <c>check</c> step of a request that the send route stored with its engine document and the approve route moved on: the publisher
/// compiles the request's draft and runs every scenario of the application and its modules on it, naming the request in <c>validate_draft</c> and <c>run_scenarios</c>, see <c>docs/reference/authoring-requests.md#states</c>. The step stores
/// <c>{ compile, scenarios }</c> in its <c>checks</c>, and the read route of the request answers them, see
/// <c>docs/reference/authoring-request-storage.md#authoring-requests</c>. A request that passes its checks goes on to the review, and one that fails moves to <c>fixing</c>.
/// The model is the scripted adapter, the publisher runs beside the host as it does in production, and the test runs one turn at a time. No test writes a request's state, plan,
/// draft or check rows, see <c>docs/reference/authoring-request-engine.md#actions</c>.
/// </summary>
public sealed class AgentCheckingTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-agent-checking-revisions-").FullName;
    private AuthoringRealm _realm = null!;
    private string _folder = null!;
    private Uri _engineAddress = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task An_approved_request_that_passes_every_check_records_them_is_reviewed_and_a_review_that_passes_makes_it_ready_and_the_read_route_answers_both()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var script = new ScriptedModelAdapter(
        [
            Plan("Add a finance review step through the layer and a scenario for it."),
            new ModelAnswer(
                [
                    new ModelToolCall("layer-1", "write_layer", AgentPlanningTests.Json(LayerInput(DueInThreeDays))),
                    new ModelToolCall("scenario-1", "write_resource", AgentPlanningTests.Json(ScenarioInput())),
                ],
                ModelStopReason.ToolUse,
                new ModelTokens(100, 20)),
            Answer("Done.", 30, 10),
            ReviewAnswer(),
        ]);
        var server = new RecordingHandler(_realm.Factory.Server.CreateHandler());
        await using var host = BuildAgent(_realm, script, server, HostSettings());
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn);
        await ApproveRouteAsync(client, id);

        await RunTurnsAsync(turn);

        Assert.Equal("ready", await StateAsync(id));

        // The check step ran while the request was in checking. It named the request in validate_draft and run_scenarios, polls included, and no draft.
        var named = server.Calls.Where(call => call.Name is "validate_draft" or "run_scenarios").ToList();
        Assert.Contains(named, call => call.Name == "validate_draft");
        Assert.Contains(named, call => call.Name == "run_scenarios" && call.Arguments!["request"] is not null);
        Assert.All(
            named,
            call =>
            {
                Assert.Equal(id.ToString("D"), (string?)call.Arguments!["authoringRequest"]);
                Assert.Null(call.Arguments["draft"]);
            });
        Assert.Equal(4, script.Calls.Count);
        Assert.Equal("passed", await ScalarAsync($"SELECT outcome FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'review'"));
        Assert.Equal("passed", await ScalarAsync($"SELECT checks->'review'->>'outcome' FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'review'"));
        Assert.Equal("passed", await ScalarAsync($"SELECT outcome FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'"));
        Assert.Equal("passed", await ScalarAsync($"SELECT checks->'compile'->>'outcome' FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'"));
        Assert.Equal("passed", await ScalarAsync($"SELECT checks->'scenarios'->>'outcome' FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'"));

        // The read route answers the checks of the check step and the review of the review step, and null on the other steps, the write steps among them. A write step comes
        // before the work step that it belongs to, because a session's row is written when its action finishes.
        using var read = await StudioPublishTests.SendAsync(client, HttpMethod.Get, $"{Url}/{id}", Host);
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        using var request = await StudioPublishTests.ReadAsync(read);
        var steps = request.RootElement.GetProperty("steps").EnumerateArray().ToList();
        Assert.Equal(["plan", "write", "write", "work", "check", "review"], steps.Select(step => step.GetProperty("kind").GetString()));
        foreach (var step in steps.Take(4))
        {
            Assert.Equal(JsonValueKind.Null, step.GetProperty("checks").ValueKind);
        }

        var checks = steps[4].GetProperty("checks");
        Assert.Equal("passed", checks.GetProperty("compile").GetProperty("outcome").GetString());
        var scenarios = checks.GetProperty("scenarios");
        Assert.Equal("passed", scenarios.GetProperty("outcome").GetString());
        Assert.Equal(JsonValueKind.String, scenarios.GetProperty("request").ValueKind);
        var items = scenarios.GetProperty("items").EnumerateArray().ToDictionary(item => item.GetProperty("name").GetString()!, item => item.GetProperty("outcome").GetString());
        Assert.Equal("passed", items["FinanceReviewAdded"]);
        Assert.Equal("passed", items["department-budgets/ApprovalRecordsDecision"]);
        Assert.DoesNotContain(items.Values, outcome => outcome == "failed");
        Assert.Equal("passed", steps[5].GetProperty("checks").GetProperty("review").GetProperty("outcome").GetString());
    }

    [Fact]
    public async Task A_layer_that_breaks_a_module_scenario_records_it_as_failed_with_its_step_and_moves_the_request_to_fixing()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var script = new ScriptedModelAdapter(
        [
            Plan("Add a finance review step through the layer and a scenario for it."),
            ToolUse("layer-1", "write_layer", LayerInput(Reroute), 100, 20),
            Answer("Done.", 30, 10),
        ]);
        await using var host = BuildAgent(_realm, script, new RecordingHandler(_realm.Factory.Server.CreateHandler()), HostSettings());
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn);
        await ApproveRouteAsync(client, id);

        // One turn at a time, until the check step is finished. The turn after it would run the fix round, which this test leaves.
        for (var turns = 0; await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'") == "0"; turns++)
        {
            Assert.True(turns < MostTurns, "The turns did not reach the check step.");
            Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));
        }

        Assert.Equal("fixing", await StateAsync(id));
        Assert.Equal("failed", await ScalarAsync($"SELECT outcome FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'"));
        Assert.Equal("passed", await ScalarAsync($"SELECT checks->'compile'->>'outcome' FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'"));
        Assert.Equal("failed", await ScalarAsync($"SELECT checks->'scenarios'->>'outcome' FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'"));
        var items = JsonNode.Parse(await ScalarAsync($"SELECT checks->'scenarios'->'items' FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'"))!.AsArray();
        var broken = Assert.Single(items, item => item!["name"]!.GetValue<string>() == "department-budgets/ApprovalRecordsDecision")!;
        Assert.Equal("failed", broken["outcome"]!.GetValue<string>());
        // The step is the 0-based index of the failing step: expectInstance, the fourth step of the scenario.
        Assert.Equal(3, broken["step"]!.GetValue<int>());
        Assert.Equal("/steps/3", broken["path"]!.GetValue<string>());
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
        builder.UseSetting("Ai:EngineUrl", _engineAddress.ToString());
    }

    // The layer of the working test adds a step that nothing reaches, which does not compile. This one keeps the process as it is and gives the review a due time.
    internal static void DueInThreeDays(JsonNode process)
    {
        var steps = (JsonArray)process["steps"]!;
        steps.Remove(steps.Single(step => step!["name"]!.GetValue<string>() == "financeReview"));
        steps.OfType<JsonObject>().Single(step => step["name"]!.GetValue<string>() == "review")["dueIn"] = "P3D";
    }

    // Sends the approval to the finance review step that the layer adds, which no scenario completes, so ApprovalRecordsDecision no longer ends its process.
    private static void Reroute(JsonNode process)
    {
        var steps = (JsonArray)process["steps"]!;
        var review = steps.OfType<JsonObject>().Single(step => step["name"]!.GetValue<string>() == "review");
        review["outcomes"]!.AsArray().OfType<JsonObject>().Single(outcome => outcome["name"]!.GetValue<string>() == "approve")["next"] = "financeReview";
    }

    // The agent host reaches the engine that the send route stored its document for.
    private Dictionary<string, string?> HostSettings() => new() { ["Ai:EngineUrl"] = _engineAddress.ToString() };

    private async Task<string> ScalarAsync(string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(_realm.SchemaConnection, sql, CancellationToken), System.Globalization.CultureInfo.InvariantCulture) ?? "";

    private Task<string> StateAsync(Guid id) => ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'");
}
