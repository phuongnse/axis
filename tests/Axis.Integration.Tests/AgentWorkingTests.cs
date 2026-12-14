using System.Net;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Configuration.Tests;
using Axis.Data.Storage;
using Axis.Processes.Storage;
using Axis.Studio;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using static Axis.Integration.Tests.AgentPlanningTests;
using static Axis.Integration.Tests.AuthoringRealm;

namespace Axis.Integration.Tests;

/// <summary>
/// The working session of the agent host's engine turn makes the approved change in the request's draft through the write and layer tools of the MCP server, which name the request and whose first call makes the draft and sends no <c>create_draft</c>, see
/// <c>docs/reference/authoring-requests.md#states</c>. A request is sent through the send route, planned on the engine turn and approved through the approve route, and the tests
/// run <c>EngineTurn.RunTurnAsync</c> one turn at a time up to the step they test. The model is the scripted adapter, and the session reaches the server of
/// <see cref="AuthoringRealm"/> as the author. A call to a tool that is not offered, or one that names another draft or another application, gets a tool error and never reaches the
/// server. A session whose model does not end its turn within 50 model calls, or whose answer stops at the output limit, stops the request as <c>failed</c> with the outcome
/// <c>unfinished</c>, see <c>docs/reference/authoring-requests.md#budgets</c>. A request that the author sent back with the request-changes route, see
/// <c>docs/reference/authoring-requests.md#routes</c>, keeps its draft, and its fix session's first message holds the comment. A work or fix session that loses its host's lease is recorded <c>interrupted</c> with no tokens and runs again in the
/// request, whose first write makes the draft, and the request does not end <c>failed</c>, see <c>docs/reference/authoring-requests.md#durable-requests</c>. The host is built and not started.
/// </summary>
public sealed class AgentWorkingTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private const string Module = "department-budgets";
    private const string ProcessId = "94f1cc25-6a68-435f-9383-36fc43aae860";
    private const string Comment = "Rename the field to Cost centre.";

    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-agent-working-revisions-").FullName;
    private AuthoringRealm _realm = null!;
    private string _folder = null!;
    private Uri _engineAddress = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task An_approved_request_gets_a_draft_that_the_model_writes_a_layer_and_a_scenario_in_and_moves_to_checking()
    {
        using var client = await _realm.SignInAsync();
        var script = new ScriptedModelAdapter(
        [
            Plan("Add a finance review step through the layer and a scenario for it."),
            new ModelAnswer(
                [
                    new ModelToolCall("layer-1", "write_layer", AgentPlanningTests.Json(LayerInput())),
                    new ModelToolCall("scenario-1", "write_resource", AgentPlanningTests.Json(ScenarioInput())),
                ],
                ModelStopReason.ToolUse,
                new ModelTokens(100, 20)),
            new ModelAnswer([new ModelText("Done.")], ModelStopReason.EndTurn, new ModelTokens(30, 10)),
        ]);
        var server = new RecordingHandler(_realm.Factory.Server.CreateHandler());
        await using var host = BuildEngineAgent(script, server);
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await PlanAndApproveAsync(client, turn);
        await TurnsUntilStepAsync(turn, _realm.SchemaConnection, id, "work");
        var worked = server.ToolCalls;

        // The engine publishes the draft after the work session, which makes no model call, and then the request is in checking with the checks as its next action.
        Assert.Equal("working", await StateAsync(id));
        Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));
        Assert.Equal("checking", await StateAsync(id));
        var draft = await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'");
        Assert.True(Guid.TryParse(draft, out _), "The request holds no draft.");
        Assert.Matches(@"^\d+:work:-:160:true$", await StepsAsync(id, "work"));
        // The plan session lists the applications first. The work session lists them, makes no draft before its writes, and looks at the draft's tip when it ends.
        Assert.Equal(["write_layer", "write_resource", "diff_draft"], worked.Skip(1).Where(tool => tool != "list_applications"));
        // The steps are the plan, one write for each write call and the work session's row, which is written when its action finishes.
        Assert.Equal("plan,write,write,work", await ScalarAsync($"SELECT string_agg(kind, ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'"));
        Assert.Equal(
            $"write_layer:saved:process:BudgetApproval:{ProcessId},write_resource:saved:scenario:FinanceReviewAdded",
            (await ScalarAsync(
                $"SELECT string_agg(input_summary || ':' || outcome || ':' || (resource->>'kind') || ':' || (resource->>'name') || CASE WHEN input_summary = 'write_layer' THEN ':' || (resource->>'id') ELSE '' END, ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'write'")));
        foreach (var tool in new[] { "write_layer", "write_resource" })
        {
            Assert.Equal(
                "1",
                await ScalarAsync($"SELECT count(*) FROM axis.audit_records WHERE action = 'mcp.toolCalled' AND details->>'draftId' = '{draft}' AND details->>'tool' = '{tool}'"));
        }

        // The model left out the draft and the request, so the session named the request in each write and no draft, and the writes were saved. The first write made the draft, with the
        // request's id in its record, as StudioDrafts stores it. The plan session made the first call.
        Assert.All(
            server.Calls.Where(call => call.Name is "write_layer" or "write_resource"),
            call =>
            {
                Assert.Equal(id.ToString("D"), (string?)call.Arguments!["authoringRequest"]);
                Assert.Null(call.Arguments["draft"]);
            });
        Assert.DoesNotContain("create_draft", server.ToolCalls);
        Assert.Equal(id, (await DraftRecordAsync(id, draft)).Request);
        var results = script.Calls[2].Messages[^1].Content.OfType<ModelToolResult>().ToList();
        Assert.Equal(["layer-1", "scenario-1"], results.Select(result => result.CallId));
        Assert.All(results, result => Assert.False(result.IsError, result.Content));
        Assert.Contains("customizations/department-budgets/", results[0].Content, StringComparison.Ordinal);
        // The model is offered the seven read tools, the six tools that write or check the draft and the three package tools that write or test it, and no other.
        Assert.Equal(
            [
                "check_expression", "delete_package_file", "delete_resource", "diff_draft", "list_package_files", "list_resources", "read_module_resource",
                "read_names", "read_package_file", "read_reference", "read_resource", "test_package", "validate_draft", "write_layer", "write_package_file",
                "write_resource",
            ],
            script.Calls[1].Tools.Select(tool => tool.Name).Order(StringComparer.Ordinal));
        Assert.DoesNotContain(draft, script.Calls[1].System, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_call_to_a_tool_that_is_not_offered_or_to_another_request_draft_or_application_gets_a_tool_error_and_never_reaches_the_server()
    {
        using var client = await _realm.SignInAsync();
        var script = new ScriptedModelAdapter(
        [
            Plan("Never offered."),
            new ModelAnswer(
                [
                    new ModelToolCall("create-1", "create_draft", AgentPlanningTests.Json("""{"application":"PurchaseRequests"}""")),
                    new ModelToolCall("run-1", "run_scenarios", AgentPlanningTests.Json("""{"application":"PurchaseRequests"}""")),
                    new ModelToolCall("draft-1", "write_resource", AgentPlanningTests.Json($$$"""{"application":"PurchaseRequests","draft":"{{{Guid.NewGuid():D}}}","content":{}}""")),
                    new ModelToolCall("draft-2", "validate_draft", AgentPlanningTests.Json("""{"application":"PurchaseRequests","draft":7}""")),
                    new ModelToolCall("other-1", "list_resources", AgentPlanningTests.Json("""{"application":"LeaveRequests"}""")),
                    new ModelToolCall("own-1", "read_names", AgentPlanningTests.Json("""{"application":"purchaserequests"}""")),
                    new ModelToolCall("diff-1", "diff_draft", AgentPlanningTests.Json("""{"application":"PurchaseRequests"}""")),
                    new ModelToolCall("request-1", "write_resource", AgentPlanningTests.Json($$$"""{"authoringRequest":"{{{Guid.NewGuid():D}}}","content":{}}""")),
                    new ModelToolCall("write-1", "write_resource", AgentPlanningTests.Json(ScenarioInput())),
                ],
                ModelStopReason.ToolUse,
                new ModelTokens(10, 5)),
            new ModelAnswer([new ModelText("Done.")], ModelStopReason.EndTurn, new ModelTokens(1, 1)),
        ]);
        var server = new RecordingHandler(_realm.Factory.Server.CreateHandler());
        await using var host = BuildEngineAgent(script, server);
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await PlanAndApproveAsync(client, turn);
        await TurnsUntilStepAsync(turn, _realm.SchemaConnection, id, "work");

        var results = script.Calls[2].Messages[^1].Content.OfType<ModelToolResult>().ToList();
        Assert.Equal(["create-1", "run-1", "draft-1", "draft-2", "other-1", "own-1", "diff-1", "request-1", "write-1"], results.Select(result => result.CallId));
        Assert.All(results.Take(5), result => Assert.True(result.IsError, result.Content));
        Assert.All(results.Skip(6).Take(2), result => Assert.True(result.IsError, result.Content));
        Assert.Equal("The tool is not offered in working.", results[0].Content);
        Assert.Equal("The tool is not offered in working.", results[1].Content);
        // The request has no draft before its first write, so no draft may be named.
        Assert.Equal("The request has no draft yet. Name no draft.", results[2].Content);
        Assert.Equal("The request has no draft yet. Name no draft.", results[3].Content);
        Assert.StartsWith("The tool may name only the application '", results[4].Content, StringComparison.Ordinal);
        // The name of the application is matched ignoring letter case, as the server matches it, and a read before the first write reads with no draft.
        Assert.False(results[5].IsError, results[5].Content);
        // A tool that needs a draft gets the agent host's own error before the first write, and a write that names another request is refused.
        Assert.Equal("The request has no draft yet. Write first.", results[6].Content);
        Assert.StartsWith("The tool may name only the request '", results[7].Content, StringComparison.Ordinal);
        Assert.False(results[8].IsError, results[8].Content);
        // The own application's read_names and the one valid write reach the server, and none of the refused calls does. The last call is the engine's own look at the
        // draft's tip when the session ends.
        Assert.Equal(["read_names", "write_resource", "diff_draft"], server.ToolCalls.Skip(1).Where(tool => tool != "list_applications"));
    }

    [Fact]
    public async Task A_request_that_the_author_sent_back_with_request_changes_keeps_its_draft_and_the_fix_sessions_first_message_holds_the_comment()
    {
        using var client = await _realm.SignInAsync();
        var script = new ScriptedModelAdapter([.. EngineTurnRunAgentTests.ReadyAnswers(), Answer("Done.")]);
        var server = new RecordingHandler(_realm.Factory.Server.CreateHandler());
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        await using var host = BuildEngineAgent(script, server);
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await PlanAndApproveAsync(client, turn);
        await RunTurnsAsync(turn);

        Assert.Equal("ready", await StateAsync(id));
        var draft = await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'");
        Assert.True(Guid.TryParse(draft, out _), "The request holds no draft.");
        var calls = script.Calls.Count;
        var toolCalls = server.ToolCalls.Count;

        using var changes = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/request-changes", Host, new JsonObject { ["comment"] = Comment }.ToJsonString());
        Assert.Equal(HttpStatusCode.OK, changes.StatusCode);
        Assert.Equal("fixing", await StateAsync(id));
        Assert.Equal("1", await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'changeRequest'"));
        await TurnsUntilStepAsync(turn, _realm.SchemaConnection, id, "fix");

        // The fix session is the first model call after the route.
        var first = Assert.IsType<ModelText>(Assert.Single(script.Calls[calls].Messages[0].Content)).Text;
        Assert.Contains(Comment, first, StringComparison.Ordinal);
        Assert.Contains("Purchases get a cost centre.", first, StringComparison.Ordinal);
        Assert.DoesNotContain("create_draft", server.ToolCalls.Skip(toolCalls));
        Assert.Equal(draft, await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task A_work_session_lost_with_its_hosts_lease_before_its_first_write_is_interrupted_and_runs_again_and_its_first_write_makes_the_draft()
    {
        using var client = await _realm.SignInAsync();
        var lease = new AuthoringLoopOptions(TimeSpan.FromSeconds(3), TimeSpan.FromMilliseconds(100));
        Guid id;
        await using (var planner = BuildEngineAgent(new ScriptedModelAdapter([Plan("Add a finance review step.", inputTokens: 100, outputTokens: 20)]), new RecordingHandler(_realm.Factory.Server.CreateHandler())))
        {
            var turn = planner.Services.GetRequiredService<EngineTurn>();
            var store = planner.Services.GetRequiredService<AuthoringRequestStore>();
            id = await PlanAndApproveAsync(client, turn);
            await TurnsUntilActionAsync(turn, store, id, "runAgent:implement");
        }

        var planTokens = await ScalarAsync($"SELECT tokens FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'plan'");
        var lostId = await EngineTurnRunAgentTests.LoseInModelCallAsync(_realm, _engineAddress, id, lease, new BlockingHandler(LostSessionAnswer));
        // The lost session had not written yet, so it made no draft.
        Assert.Equal("", await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'"));

        var script = new ScriptedModelAdapter([ToolUse("write-1", "write_resource", ScenarioInput(), 30, 10), Answer("Done.")]);
        var server = new RecordingHandler(_realm.Factory.Server.CreateHandler());
        await using var second = BuildAgent(_realm, script, server, new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() }, options: lease);
        var secondTurn = second.Services.GetRequiredService<EngineTurn>();
        var secondStore = second.Services.GetRequiredService<AuthoringRequestStore>();
        Assert.True(await secondTurn.RunTurnAsync(Tenant, CancellationToken));
        var document = await EngineTurnRunAgentTests.DocumentAsync(secondStore, id);
        Assert.Contains("lost-" + lostId, document["recentEvents"]!.AsArray().Select(recorded => recorded!.GetValue<string>()));
        for (var turns = 0; turns < 3 && !(await StepsAsync(id, "work")).EndsWith(":work:-:40:true", StringComparison.Ordinal); turns++)
        {
            Assert.True(await secondTurn.RunTurnAsync(Tenant, CancellationToken), "No turn claimed the request.");
        }

        // The lost session is one interrupted row with no tokens, the rerun finished, and the request did not fail.
        Assert.Matches(@"^\d+:work:interrupted:0:true,\d+:work:-:40:true$", await StepsAsync(id, "work"));
        Assert.NotEqual("failed", await StateAsync(id));
        var draft = await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'");
        Assert.True(Guid.TryParse(draft, out _), "The rerun made no draft.");
        Assert.Equal(id, (await DraftRecordAsync(id, draft)).Request);
        Assert.DoesNotContain("create_draft", server.ToolCalls);
        // The lost session spent 35 tokens, which the request's tokens leave out.
        var stepTokens = await ScalarAsync($"SELECT sum(tokens) FROM axis.authoring_request_steps WHERE request_id = '{id}'");
        Assert.Equal(stepTokens, await ScalarAsync($"SELECT tokens FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal((long.Parse(planTokens, System.Globalization.CultureInfo.InvariantCulture) + 40).ToString(System.Globalization.CultureInfo.InvariantCulture), stepTokens);
        Assert.Equal("false", await ScalarAsync($"SELECT (refresh_token IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task A_fix_session_lost_with_its_hosts_lease_after_request_changes_runs_again_in_the_stored_draft()
    {
        using var client = await _realm.SignInAsync();
        var lease = new AuthoringLoopOptions(TimeSpan.FromSeconds(3), TimeSpan.FromMilliseconds(100));
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        Guid id;
        await using (var planner = BuildEngineAgent(new ScriptedModelAdapter(EngineTurnRunAgentTests.ReadyAnswers()), new RecordingHandler(_realm.Factory.Server.CreateHandler())))
        {
            var turn = planner.Services.GetRequiredService<EngineTurn>();
            var store = planner.Services.GetRequiredService<AuthoringRequestStore>();
            id = await PlanAndApproveAsync(client, turn);
            await RunTurnsAsync(turn);
            Assert.Equal("ready", await StateAsync(id));

            using var changes = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/request-changes", Host, new JsonObject { ["comment"] = Comment }.ToJsonString());
            Assert.Equal(HttpStatusCode.OK, changes.StatusCode);
            await TurnsUntilActionAsync(turn, store, id, "runAgent:fix", most: 3);
        }

        var draft = await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'");
        Assert.True(Guid.TryParse(draft, out _), "The request holds no draft.");
        await EngineTurnRunAgentTests.LoseInModelCallAsync(_realm, _engineAddress, id, lease, new BlockingHandler(LostSessionAnswer));

        var script = new ScriptedModelAdapter([Answer("Done.", 30, 10)]);
        var server = new RecordingHandler(_realm.Factory.Server.CreateHandler());
        await using var second = BuildAgent(_realm, script, server, new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() }, options: lease);
        var secondTurn = second.Services.GetRequiredService<EngineTurn>();
        Assert.True(await secondTurn.RunTurnAsync(Tenant, CancellationToken));
        for (var turns = 0; turns < 3 && !(await StepsAsync(id, "fix")).EndsWith(":fix:-:40:true", StringComparison.Ordinal); turns++)
        {
            Assert.True(await secondTurn.RunTurnAsync(Tenant, CancellationToken), "No turn claimed the request.");
        }

        Assert.Matches(@"^\d+:fix:interrupted:0:true,\d+:fix:-:40:true$", await StepsAsync(id, "fix"));
        Assert.NotEqual("failed", await StateAsync(id));
        Assert.Equal(draft, await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.DoesNotContain("create_draft", server.ToolCalls);
        Assert.Equal(
            await ScalarAsync($"SELECT sum(tokens) FROM axis.authoring_request_steps WHERE request_id = '{id}'"),
            await ScalarAsync($"SELECT tokens FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task A_model_that_never_ends_its_turn_within_50_model_calls_stops_the_request_failed_with_the_outcome_unfinished()
    {
        using var client = await _realm.SignInAsync();
        var script = new ScriptedModelAdapter(
            [Plan("A change."), .. Enumerable.Range(0, 55).Select(number => ToolUse($"call-{number}", "read_names", """{"application":"PurchaseRequests"}""", 1, 1))]);
        await using var host = BuildEngineAgent(script, new RecordingHandler(_realm.Factory.Server.CreateHandler()));
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await PlanAndApproveAsync(client, turn);
        await TurnsUntilFailedAsync(turn, id);

        // The plan session made the first call.
        Assert.Equal(50, script.Calls.Count - 1);
        Assert.Matches(@"^\d+:work:unfinished:100:true$", await StepsAsync(id, "work"));
        Assert.Equal("true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task An_answer_cut_off_at_the_output_limit_stops_the_request_failed_with_the_outcome_unfinished()
    {
        using var client = await _realm.SignInAsync();
        var script = new ScriptedModelAdapter([Plan("A change."), new ModelAnswer([new ModelText("A change that stops")], ModelStopReason.MaxTokens, new ModelTokens(7, 3))]);
        await using var host = BuildEngineAgent(script, new RecordingHandler(_realm.Factory.Server.CreateHandler()));
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await PlanAndApproveAsync(client, turn);
        await TurnsUntilFailedAsync(turn, id);

        Assert.Matches(@"^\d+:work:unfinished:10:true$", await StepsAsync(id, "work"));
        Assert.Equal("true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(2, script.Calls.Count);
    }

    [Fact]
    public async Task A_request_whose_application_the_author_cannot_list_any_more_stops_failed_with_the_outcome_unfinished_and_no_model_call()
    {
        using var client = await _realm.SignInAsync();
        var script = new ScriptedModelAdapter([Plan("Never used again.")]);
        var server = new RecordingHandler(_realm.Factory.Server.CreateHandler());
        await using var host = BuildEngineAgent(script, server);
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await PlanAndApproveAsync(client, turn);
        // The request keeps its document and only names an application that the author cannot list.
        await ScalarAsync($"UPDATE axis.authoring_requests SET application_id = '{Guid.NewGuid()}' WHERE id = '{id}' RETURNING 1");
        await TurnsUntilFailedAsync(turn, id);

        Assert.Matches(@"^\d+:work:unfinished:0:true$", await StepsAsync(id, "work"));
        // Only the plan session called the model, and the work session listed the applications and stopped.
        Assert.Single(script.Calls);
        Assert.Equal(["list_applications", "list_applications"], server.ToolCalls);
        Assert.Equal("", await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'"));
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

    // The draft needs the history of the application's folder, and the layer needs the module the application pins, as McpWriteToolTests sets them. The server also reaches
    // the engine, which the approve and request-changes routes need.
    private void Configure(IWebHostBuilder builder, string folder)
    {
        _folder = folder;
        builder.UseSetting("Studio:RevisionsPath", _revisions);
        builder.UseSetting("Modules:Path", SampleModules.Path);
        builder.UseSetting("Extensions:Path", SamplePackages.Path);
        builder.UseSetting("Ai:EngineUrl", _engineAddress.ToString());
    }

    /// <summary>Sends a request, plans it on the engine turn and approves the plan through the approve route. No turn runs after the approval. It answers the request's id.</summary>
    internal static async Task<Guid> PlanAndApproveAsync(HttpClient client, EngineTurn turn)
    {
        var id = await EngineTurnRunAgentTests.SendAndPlanAsync(client, turn);
        await EngineTurnRunAgentTests.ApproveRouteAsync(client, id);
        return id;
    }

    /// <summary>
    /// Runs single turns until the request has a finished step row of the kind, and fails at the cap. The approval leaves the engine's cancel of the plan session first, which makes
    /// no row, so the work session's row comes on the second turn.
    /// </summary>
    internal static async Task TurnsUntilStepAsync(EngineTurn turn, string schemaConnection, Guid id, string kind, int most = 4)
    {
        for (var turns = 0; turns < most; turns++)
        {
            Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken), "No turn claimed the request.");
            var finished = Convert.ToString(
                await PostgreSqlServer.AdminScalarAsync(
                    schemaConnection,
                    $"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = '{kind}' AND finished_at IS NOT NULL",
                    CancellationToken),
                System.Globalization.CultureInfo.InvariantCulture);
            if (finished != "0")
            {
                return;
            }
        }

        Assert.Fail($"The turns did not finish a {kind} step.");
    }

    // The first answer of a session that is lost later: it reads the names and spends 35 tokens, and the next model call blocks.
    private const string LostSessionAnswer =
        """{"content":[{"type":"tool_use","id":"read-lost","name":"read_names","input":{"application":"PurchaseRequests"}}],"stop_reason":"tool_use","usage":{"input_tokens":30,"output_tokens":5}}""";

    /// <summary>Runs single turns until the engine's next action is <paramref name="action"/>, such as <c>runAgent:implement</c>, and fails at the cap. It runs none when the action is next already.</summary>
    private static async Task TurnsUntilActionAsync(EngineTurn turn, AuthoringRequestStore store, Guid id, string action, int most = 2)
    {
        for (var turns = 0; ; turns++)
        {
            var next = EngineTurnRunAgentTests.NextAction(await EngineTurnRunAgentTests.DocumentAsync(store, id));
            if (next is not null && EngineTurnRunAgentTests.ActionName(next) == action)
            {
                return;
            }

            Assert.True(turns < most, $"The next action did not become {action}.");
            Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken), "No turn claimed the request.");
        }
    }

    // Runs single turns until the request is failed, and fails at the cap.
    private async Task TurnsUntilFailedAsync(EngineTurn turn, Guid id)
    {
        for (var turns = 0; turns < 4; turns++)
        {
            Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken), "No turn claimed the request.");
            if (await StateAsync(id) == "failed")
            {
                return;
            }
        }

        Assert.Fail("The turns did not stop the request as failed.");
    }

    // The host of a test whose sessions run on the real engine. The host is built and not started, so only the test's turns run, see RunTurnsAsync.
    private WebApplication BuildEngineAgent(ScriptedModelAdapter script, RecordingHandler server) =>
        BuildAgent(_realm, script, server, new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });

    // The edited process of the module with one step added, as the layer tool takes it.
    internal static string LayerInput(Action<JsonNode>? edit = null)
    {
        var edited = JsonNode.Parse(File.ReadAllText(Path.Combine(SampleModules.Path, Module, "1.2.0", "processes", "budget-approval.json")))!;
        ((JsonArray)edited["steps"]!).Add(JsonNode.Parse(
            """
            {
              "name": "financeReview",
              "type": "task",
              "label": { "textKey": "department-budgets.budgetApproval.review" },
              "assignee": { "role": "approver" },
              "form": "BudgetReview",
              "outcomes": [
                { "name": "approve", "label": { "textKey": "department-budgets.budgetApproval.approve" }, "next": "markApproved" },
                { "name": "reject", "label": { "textKey": "department-budgets.budgetApproval.reject" }, "next": "markRejected" }
              ]
            }
            """));
        edit?.Invoke(edited);
        return new JsonObject { ["application"] = "PurchaseRequests", ["module"] = Module, ["id"] = ProcessId, ["content"] = edited }.ToJsonString();
    }

    // A copy of a scenario of the sample with a new id and name.
    internal static string ScenarioInput()
    {
        var scenario = JsonNode.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Samples", "purchase-requests", "scenarios", "approval-below-threshold.json")))!;
        scenario["id"] = Guid.NewGuid().ToString("D");
        scenario["name"] = "FinanceReviewAdded";
        return new JsonObject { ["application"] = "PurchaseRequests", ["content"] = scenario }.ToJsonString();
    }

    // The record of the draft in the revisions repository, which holds the id of the request that made it.
    private async Task<StudioDraft> DraftRecordAsync(Guid request, string draft)
    {
        var author = await ScalarAsync($"SELECT author FROM axis.authoring_requests WHERE id = '{request}'");
        var found = await StudioDrafts.For(_revisions, _folder, author, author, _realm.Factory.Services.GetRequiredService<IStudioWriteLock>())!.FindAsync(draft, CancellationToken);
        Assert.Null(found.Refusal);
        return found.Value!;
    }

    private async Task<string> ScalarAsync(string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(_realm.SchemaConnection, sql, CancellationToken), System.Globalization.CultureInfo.InvariantCulture) ?? "";

    private Task<string> StateAsync(Guid id) => ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'");

    private Task<string> StepsAsync(Guid id, string? kind = null) =>
        ScalarAsync(
            $"SELECT string_agg(ordinal || ':' || kind || ':' || coalesce(outcome, '-') || ':' || tokens || ':' || (finished_at IS NOT NULL), ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'"
            + (kind is null ? "" : $" AND kind = '{kind}'"));
}
