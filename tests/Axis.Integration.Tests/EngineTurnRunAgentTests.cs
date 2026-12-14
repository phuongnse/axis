using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Configuration.Diagnostics;
using Axis.Configuration.Tests;
using Axis.Data.Engine;
using Axis.Processes.Storage;
using Axis.Server.Tests;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using static Axis.Integration.Tests.AgentPlanningTests;
using static Axis.Integration.Tests.AgentWorkingTests;
using static Axis.Integration.Tests.AuthoringRealm;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent host's engine turn runs the engine's model sessions through the runner on the real <c>nexkit-engine serve</c>, with a scripted model, and takes a request that the send
/// route stored with its started document, which no test writes, to <c>awaitingApproval</c> and, after the approve route, through work, check and review to <c>ready</c>, see
/// <c>docs/reference/authoring-request-engine.md#actions</c> and <c>docs/reference/model-bindings.md#the-runner</c>. The plan session's plan and title are stored with the
/// engine's next document, so Studio and the review read the plan as before. A plan that finds no change waits for its author's approval as every plan does, with its reason, its
/// refresh token and no claim, see <c>docs/reference/authoring-requests.md#states</c>. A session that the provider's usage limit stops ends its step <c>limited</c>, and the engine
/// holds the request with a <c>wait</c> until the reset, which no turn claims before it is due, see <c>docs/reference/authoring-request-engine.md#what-the-engine-adds</c>. The host
/// is built and not started, so only the test's turns run. After the publisher accepted a request, the next turn settles its document as <c>accepted</c> without calling
/// <c>accept_draft</c> again, for the author's accept and for the agent's accept whose lease lapsed, and an author's accept that fails changes nothing, see
/// <c>docs/reference/authoring-requests.md#accepting</c>. One request runs the whole loop, from send to <c>accepted</c> and through two failed checks, a diagnosis round, a conflicted
/// accept and the author's retry, with every turn on a newly built host, and a second request is dropped and never claimed again, see
/// <c>docs/reference/authoring-request-engine.md#actions</c>.
/// </summary>
public sealed class EngineTurnRunAgentTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private const string SupplierId = "2deb5acd-dfd8-4c5a-b546-a1aa03df6964";
    private const string Summary = "Purchases get a cost centre.";
    private const string Title = "Add a cost centre";
    internal const int MostTurns = 10;
    private const string SupplierFile = "entities/supplier.json";
    private const string SendWithAutoAccept = """{ "text": "Add a cost centre to every purchase request.", "autoAccept": true }""";

    private static readonly string[] _tokenKinds = ["input", "cached", "output"];

    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-engine-run-agent-revisions-").FullName;
    private AuthoringRealm _realm = null!;
    private Uri _engineAddress = null!;
    private string _folder = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_created_request_goes_to_awaitingApproval_with_its_plan_and_title_and_after_approval_through_work_check_and_review_to_ready()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var script = ReadyScript();
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();

        var id = await SendAndPlanAsync(client, turn);

        Assert.Equal("awaitingApproval", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("awaitingApproval", (await DocumentAsync(store, id))["state"]!.GetValue<string>());
        Assert.Equal(Summary, await ScalarAsync($"SELECT plan->>'summary' FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(Title, await ScalarAsync($"SELECT title FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("plan:-:120", await StepsAsync(_realm.SchemaConnection, id));
        await AssertColumnsMatchDocumentAsync(store, id);

        await ApproveAndWorkAsync(_realm.SchemaConnection, client, turn, id);

        var document = await DocumentAsync(store, id);
        Assert.Equal("ready", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("ready", EngineRequestState.RequestStateOf(document["state"]!.GetValue<string>()));
        await AssertColumnsMatchDocumentAsync(store, id);
        // The write that the MCP server recorded comes before the work step that it belongs to, because a session's row is written when its action finishes.
        Assert.Equal("plan,write,work,check,review", await ScalarAsync($"SELECT string_agg(kind, ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'"));
        Assert.Equal("120|92|57", await ScalarAsync($"SELECT string_agg(tokens::text, '|' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind IN ('plan', 'work', 'review')"));
        Assert.Equal("269", await ScalarAsync($"SELECT tokens FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("passed|passed", await ScalarAsync($"SELECT outcome || '|' || (checks->'review'->>'outcome') FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'review'"));
        Assert.Equal(1, document["rounds"]!["started"]!.GetValue<int>());
        Assert.Equal("true", await ScalarAsync($"SELECT (claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(5, script.Calls.Count);
    }

    [Fact]
    public async Task A_planning_request_without_a_document_is_moved_by_the_first_turn_which_runs_its_plan_session_to_awaitingApproval()
    {
        using var client = await _realm.SignInAsync();
        var script = new ScriptedModelAdapter([Plan(Summary, inputTokens: 100, outputTokens: 20, title: Title)]);
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        // A request that was sent before the switch to the engine has its refresh token and no document.
        var id = await SendAsync(client);
        await ClearEngineStateAsync(_realm.SchemaConnection, id);
        Assert.Equal(new AuthoringRequestEngineState(null, 0), await store.ReadEngineStateAsync(Tenant, id, CancellationToken));
        Assert.Equal("planning", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));

        Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));

        Assert.Equal("awaitingApproval", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("awaitingApproval", (await DocumentAsync(store, id))["state"]!.GetValue<string>());
        Assert.Equal(Summary, await ScalarAsync($"SELECT plan->>'summary' FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("plan:-:120", await StepsAsync(_realm.SchemaConnection, id));
        Assert.Single(script.Calls);
        await AssertColumnsMatchDocumentAsync(store, id);
    }

    [Fact]
    public async Task A_plan_that_finds_no_change_waits_in_awaitingApproval_with_its_reason_its_refresh_token_and_no_claim()
    {
        using var client = await _realm.SignInAsync();
        var input = PlanInput(Summary, Title);
        var plan = (JsonObject)input["plan"]!;
        plan.Remove("changes");
        plan["noChange"] = "Purchases already have a cost centre.";
        var script = new ScriptedModelAdapter([ToolUse("plan-1", "propose_plan", input.ToJsonString(), 100, 20)]);
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAsync(client);

        await RunTurnsAsync(turn);

        Assert.Equal("awaitingApproval", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("awaitingApproval", (await DocumentAsync(store, id))["state"]!.GetValue<string>());
        Assert.Equal("Purchases already have a cost centre.", await ScalarAsync($"SELECT plan->>'noChange' FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("0", await ScalarAsync($"SELECT jsonb_array_length(plan->'changes')::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("true|true|true", await ScalarAsync($"SELECT (refresh_token IS NOT NULL)::text || '|' || (finished_at IS NULL)::text || '|' || (claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("plan:-:120", await StepsAsync(_realm.SchemaConnection, id));
        await AssertColumnsMatchDocumentAsync(store, id);
        Assert.Single(script.Calls);
    }

    [Fact]
    public async Task A_plan_with_parts_waits_in_awaitingApproval_with_its_parts_and_the_engine_reads_it_too_large()
    {
        using var client = await _realm.SignInAsync();
        var input = PlanInput(Summary, Title);
        ((JsonObject)input["plan"]!)["parts"] = new JsonArray(
            new JsonObject { ["title"] = "Cost centres", ["summary"] = "Add a cost centre to the application.", ["needs"] = new JsonArray() },
            new JsonObject { ["title"] = "Purchase form", ["summary"] = "Ask for a cost centre on the purchase form.", ["needs"] = new JsonArray(1) },
            new JsonObject { ["title"] = "Spend report", ["summary"] = "Report spend by cost centre.", ["needs"] = new JsonArray(1, 2) });
        var script = new ScriptedModelAdapter([ToolUse("plan-1", "propose_plan", input.ToJsonString(), 100, 20)]);
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAsync(client);

        await RunTurnsAsync(turn);

        Assert.Equal("awaitingApproval", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("3", await ScalarAsync($"SELECT jsonb_array_length(plan->'parts')::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("awaitingApproval", (await DocumentAsync(store, id))["state"]!.GetValue<string>());
        var split = (await DocumentAsync(store, id))["plan"]!;
        Assert.True(split["tooLarge"]!.GetValue<bool>());
        Assert.Equal(3, split["split"]!.AsArray().Count);
        Assert.Equal("plan:-:120", await StepsAsync(_realm.SchemaConnection, id));
        await AssertColumnsMatchDocumentAsync(store, id);
        Assert.Single(script.Calls);
    }

    [Fact]
    public async Task A_host_that_stops_in_a_model_call_leaves_a_started_action_and_a_later_host_sends_actionLost_records_the_step_interrupted_and_runs_the_action_again()
    {
        using var http = new HttpClient();
        using var client = await _realm.SignInAsync();
        var lease = new AuthoringLoopOptions(TimeSpan.FromSeconds(3), TimeSpan.FromMilliseconds(100));
        var blocking = new BlockingHandler();
        var id = await SendAsync(client);

        var lostId = await LoseInModelCallAsync(_realm, _engineAddress, id, lease, blocking);

        var script = new ScriptedModelAdapter([Plan(Summary, inputTokens: 100, outputTokens: 20, title: Title)]);
        await using var second = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() },
            options: lease);
        var secondStore = second.Services.GetRequiredService<AuthoringRequestStore>();

        Assert.Equal([true], await RunTurnsAsync(second.Services.GetRequiredService<EngineTurn>()));

        // The engine saw actionLost for the first action, asked for the plan again under a new id, and the second session finished it.
        var document = await DocumentAsync(secondStore, id);
        Assert.Contains("lost-" + lostId, document["recentEvents"]!.AsArray().Select(recorded => recorded!.GetValue<string>()));
        Assert.Equal("plan:interrupted:0,plan:-:120", await StepsAsync(_realm.SchemaConnection, id));
        Assert.Equal("awaitingApproval", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("awaitingApproval", document["state"]!.GetValue<string>());
        Assert.Equal(Summary, await ScalarAsync($"SELECT plan->>'summary' FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(Title, await ScalarAsync($"SELECT title FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("true", await ScalarAsync($"SELECT (claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        await AssertColumnsMatchDocumentAsync(secondStore, id);
        Assert.Single(script.Calls);
    }

    /// <summary>
    /// A first host calls the model of a real binding, whose handler <paramref name="blocking"/> never answers, and stops while the call is out. The request keeps a started
    /// <c>runAgent</c>, see <c>docs/reference/authoring-request-engine.md#events</c>. The helper waits until the lease of the stopped host lapses, so the next turn finds the action lost,
    /// and answers the id of the lost action.
    /// </summary>
    internal static async Task<string> LoseInModelCallAsync(AuthoringRealm realm, Uri engineAddress, Guid id, AuthoringLoopOptions lease, BlockingHandler blocking)
    {
        string lostId;
        await using (var first = BuildAgent(
            realm,
            script: null,
            new RecordingHandler(realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?>
            {
                ["Ai:EngineUrl"] = engineAddress.ToString(),
                ["Ai:Bindings:main:Kind"] = "anthropic",
                ["Ai:Bindings:main:Endpoint"] = "http://models.example",
                ["Ai:Bindings:main:Model"] = "model-1",
                ["Ai:DefaultBinding"] = "main",
            },
            options: lease,
            configure: services => services.AddHttpClient(ModelAdapters.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => blocking)))
        {
            var store = first.Services.GetRequiredService<AuthoringRequestStore>();
            using var stop = CancellationTokenSource.CreateLinkedTokenSource(CancellationToken);
            var turn = first.Services.GetRequiredService<EngineTurn>().RunTurnAsync(Tenant, stop.Token);
            await blocking.Reached.Task.WaitAsync(TimeSpan.FromSeconds(60), CancellationToken);
            await stop.CancelAsync();
            Assert.True(await turn);

            var pending = (await DocumentAsync(store, id))["pending"]!.AsArray().OfType<JsonObject>().Single(action => action["kind"]!.GetValue<string>() == "runAgent");
            lostId = pending["id"]!.GetValue<string>();
            Assert.True(pending["started"]!.GetValue<bool>());
        }

        // The claim of the stopped host is still live, so no turn lists the request until its lease lapses.
        Assert.Equal("true", await LeaseScalarAsync(realm, id, "(claimed_by IS NOT NULL AND claimed_until > now())"));
        await Polling.WaitForAsync(
            () => LeaseScalarAsync(realm, id, "(claimed_until < now())"),
            lapsed => lapsed == "true",
            "The lease of the stopped host did not lapse.",
            TimeSpan.FromSeconds(30));
        return lostId;
    }

    private static async Task<string> LeaseScalarAsync(AuthoringRealm realm, Guid id, string expression) =>
        Convert.ToString(
            await PostgreSqlServer.AdminScalarAsync(realm.SchemaConnection, $"SELECT {expression}::text FROM axis.authoring_requests WHERE id = '{id}'", CancellationToken),
            CultureInfo.InvariantCulture) ?? "";

    [Fact]
    public async Task A_usage_limit_ends_the_step_limited_and_the_request_is_not_claimed_before_the_reset_and_the_first_turn_after_it_carries_on()
    {
        using var client = await _realm.SignInAsync();
        var clock = new ShiftedClock();
        var id = await SendAsync(client);

        // The provider answers a rate limit to every try of the plan session. The last answer asks to wait ten minutes, which is the reset.
        var limited = new RateLimitedHandler("0", "0", "0", "600");
        await using (var first = BuildAgent(
            _realm,
            script: null,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            BindingSettings(_engineAddress),
            configure: services =>
            {
                services.AddSingleton<TimeProvider>(clock);
                services.AddHttpClient(ModelAdapters.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => limited);
            }))
        {
            var store = first.Services.GetRequiredService<AuthoringRequestStore>();
            var turn = first.Services.GetRequiredService<EngineTurn>();

            // The first turn runs the session and stops at the limit. The engine asks for a wait, which is not due, so no further turn claims the request.
            Assert.Equal([true], await RunTurnsAsync(turn));

            Assert.Equal(4, limited.Calls);
            var held = await DocumentAsync(store, id);
            var wait = Assert.IsType<JsonObject>(Assert.Single(held["waits"]!.AsArray()));
            Assert.Equal("usageLimit", wait["for"]!.GetValue<string>());
            Assert.True(DateTimeOffset.Parse(wait["until"]!.GetValue<string>(), CultureInfo.InvariantCulture) > clock.GetUtcNow());
            Assert.Equal(["wait"], held["pending"]!.AsArray().Select(action => action!["kind"]!.GetValue<string>()));
            Assert.Equal("plan:limited:0", await StepsAsync(_realm.SchemaConnection, id));
            Assert.Equal("planning", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
            Assert.Equal("true", await ScalarAsync($"SELECT (claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
            await AssertColumnsMatchDocumentAsync(store, id);

            // Before the reset a turn claims nothing and writes nothing, and the provider's key is not used again.
            var before = await HeldStateAsync(_realm.SchemaConnection, id);
            Assert.False(await turn.RunTurnAsync(Tenant, CancellationToken));
            Assert.Equal(before, await HeldStateAsync(_realm.SchemaConnection, id));
            Assert.Equal(4, limited.Calls);
        }

        clock.Shift(TimeSpan.FromMinutes(30));
        var script = new ScriptedModelAdapter([Plan(Summary, inputTokens: 100, outputTokens: 20, title: Title)]);
        await using var second = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() },
            configure: services => services.AddSingleton<TimeProvider>(clock));
        var secondStore = second.Services.GetRequiredService<AuthoringRequestStore>();
        var waitId = (await DocumentAsync(secondStore, id))["waits"]!.AsArray()[0]!["id"]!.GetValue<string>();

        // The first turn after the reset ends the wait. The next turn runs the session again, which gives the plan.
        Assert.Equal([true, true], await RunTurnsAsync(second.Services.GetRequiredService<EngineTurn>()));

        var document = await DocumentAsync(secondStore, id);
        Assert.Contains("tick-" + waitId, document["recentEvents"]!.AsArray().Select(recorded => recorded!.GetValue<string>()));
        Assert.Empty(document["waits"]!.AsArray());
        Assert.Equal("plan:limited:0,plan:-:120", await StepsAsync(_realm.SchemaConnection, id));
        Assert.Equal("awaitingApproval", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("awaitingApproval", document["state"]!.GetValue<string>());
        Assert.Equal(Summary, await ScalarAsync($"SELECT plan->>'summary' FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("true", await ScalarAsync($"SELECT (claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        await AssertColumnsMatchDocumentAsync(secondStore, id);
        Assert.Single(script.Calls);
    }

    [Fact]
    public async Task The_first_model_message_of_a_plan_session_is_the_text_that_the_engines_prompt_writes_and_holds_the_requests_words_and_the_document_never_holds_it()
    {
        using var client = await _realm.SignInAsync();
        var script = new ScriptedModelAdapter([Plan(Summary, inputTokens: 100, outputTokens: 20, title: Title)]);
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var id = await SendAsync(client);

        Assert.Equal([true], await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>()));

        var message = Assert.Single(Assert.Single(script.Calls).Messages);
        var first = Assert.IsType<ModelText>(Assert.Single(message.Content)).Text;
        Assert.StartsWith("You are Axis's planning agent", first, StringComparison.Ordinal);
        Assert.Contains("Add a cost centre to every purchase request.", first, StringComparison.Ordinal);
        Assert.DoesNotContain("The request:\n", first, StringComparison.Ordinal);
        var stored = (await store.ReadEngineStateAsync(Tenant, id, CancellationToken))!.Document!;
        Assert.DoesNotContain("planning agent", stored, StringComparison.Ordinal);
        Assert.Equal("awaitingApproval", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task A_fix_round_that_wrote_and_failed_the_same_check_again_is_followed_by_a_fix_round_that_diagnoses_it_with_the_diagnose_checks_before_the_text_that_the_engines_prompt_writes()
    {
        using var client = await _realm.SignInAsync();
        var script = new ScriptedModelAdapter(
        [
            Plan(Summary, inputTokens: 100, outputTokens: 20, title: Title),
            // The layer adds a step that nothing reaches, which does not compile.
            ToolUse("layer-1", "write_layer", LayerInput(), 100, 20),
            Answer("Done.", 30, 10),
            // The first fix round writes the same layer with its outcomes in another order. The draft has a new tip and the same compile error.
            ToolUse("layer-2", "write_layer", LayerInput(ReverseOutcomes), 100, 20),
            Answer("Tried.", 30, 10),
            Answer("Found no cause.", 30, 10),
        ]);
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn);
        using var approved = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);
        Assert.Equal(HttpStatusCode.OK, approved.StatusCode);

        // The turns work, publish and check the draft, whose compile fails, run the first fix round, which has nothing to diagnose, publish what it wrote and check again.
        // The document's change version after each publish is the draft's tip at that moment. No turn is written by the test.
        var document = await DocumentAsync(store, id);
        var versions = new List<string>();
        var firstFix = default(JsonObject);
        var published = 0;
        for (var turns = 0; !(IsFix(NextAction(document)) && NextAction(document)!["diagnose"]!.AsArray().Count > 0); turns++)
        {
            Assert.True(turns < MostTurns * 2, "The engine did not ask for a fix round that diagnoses.");
            var before = NextAction(document)!;
            if (IsFix(before) && firstFix is null)
            {
                firstFix = before;
                Assert.Empty(before["diagnose"]!.AsArray());
            }

            Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));
            document = await DocumentAsync(store, id);
            if (before["kind"]!.GetValue<string>() is "publish" or "updateChange")
            {
                // Its next action is the check. The tip is that of the draft now.
                published++;
                Assert.Equal("runChecks", NextAction(document)!["kind"]!.GetValue<string>());
                var version = document["change"]!["version"]!.GetValue<string>();
                Assert.Equal(await DiffTipAsync(client, id), version);
                versions.Add(version);
            }
        }

        Assert.NotNull(firstFix);
        Assert.Equal(2, published);
        Assert.Equal(2, versions.Distinct().Count());
        Assert.DoesNotContain("v1", versions);
        Assert.Equal(["compile"], NextAction(document)!["diagnose"]!.AsArray().Select(check => check!.GetValue<string>()));

        Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));

        // A session's first call has one message: the plan, the work, the first fix round, then the fix round that diagnoses.
        var sessions = script.Calls.Where(call => call.Messages.Count == 1).Select(call => Assert.IsType<ModelText>(Assert.Single(call.Messages[0].Content)).Text).ToList();
        Assert.Equal(4, sessions.Count);
        Assert.StartsWith("You are Axis's planning agent", sessions[0], StringComparison.Ordinal);
        Assert.StartsWith("You are Axis's implementation agent", sessions[1], StringComparison.Ordinal);
        Assert.StartsWith("You are Axis's implementation agent", sessions[2], StringComparison.Ordinal);
        var diagnosed = sessions[3];
        var heading = diagnosed.IndexOf("Diagnose these failed checks before you change the draft:\n- compile", StringComparison.Ordinal);
        var failed = diagnosed.IndexOf("What failed in them:", StringComparison.Ordinal);
        var compile = diagnosed.IndexOf("Compile diagnostics:", StringComparison.Ordinal);
        var prompt = diagnosed.IndexOf("You are Axis's implementation agent", StringComparison.Ordinal);
        Assert.Equal(0, heading);
        Assert.True(failed > heading, "What failed comes after the checks.");
        Assert.True(compile > failed, "The failed compile is listed.");
        Assert.True(prompt > compile, "The engine's prompt follows what failed.");
        Assert.Contains("Add a cost centre to every purchase request.", diagnosed[prompt..], StringComparison.Ordinal);
        Assert.Contains("Diagnosis round", diagnosed[prompt..], StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_agent_accept_of_a_draft_whose_version_is_its_tip_ends_accepted_in_row_and_document_with_one_accept_step()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var server = new RecordingHandler(_realm.Factory.Server.CreateHandler());
        var script = ReadyScript();
        await using var host = BuildAgent(
            _realm,
            script,
            server,
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn, SendWithAutoAccept);
        // The application allows auto-accept, so after the review the engine asks the agent for the accept.
        await SetAutoAcceptAsync(_realm.SchemaConnection, id, true);
        await ApproveAndWorkAsync(_realm.SchemaConnection, client, turn, id, stopBeforeAccept: true);

        // The publish answered the draft's tip, and the engine's accept of that version is the next action.
        var document = await DocumentAsync(store, id);
        var version = document["change"]!["version"]!.GetValue<string>();
        Assert.NotEqual("v1", version);
        Assert.Equal(await DiffTipAsync(client, id), version);
        Assert.Equal("ready|accepting", await RowAndDocumentAsync(_realm.SchemaConnection, id));

        await RunTurnsAsync(turn);

        Assert.Equal("accepted|accepted", await RowAndDocumentAsync(_realm.SchemaConnection, id));

        // The accept names the request and no draft, in its first call and in each poll. The publisher accepts on its own loop, so the start answers queued and a poll follows.
        var accepts = server.Calls.Where(call => call.Name == "accept_draft").ToList();
        Assert.True(accepts.Count >= 2, "The start and at least one poll.");
        Assert.Contains(accepts, call => call.Arguments!["request"] is not null);
        Assert.All(
            accepts,
            call =>
            {
                Assert.Equal(id.ToString("D"), (string?)call.Arguments!["authoringRequest"]);
                Assert.Null(call.Arguments["draft"]);
            });
        Assert.Equal("accept:accepted:0", (await StepsAsync(_realm.SchemaConnection, id)).Split(',')[^1]);
        Assert.Equal("1", await ScalarAsync("SELECT count(*) FROM axis.publish_requests WHERE kind = 'accept'"));
        await AssertColumnsMatchDocumentAsync(store, id);
    }

    [Fact]
    public async Task A_prompt_call_that_fails_starts_no_action_changes_no_revision_calls_no_model_and_a_later_turn_runs_the_plan_after_the_lease_lapses()
    {
        using var http = new HttpClient();
        using var client = await _realm.SignInAsync();
        var lease = new AuthoringLoopOptions(TimeSpan.FromSeconds(3), TimeSpan.FromMilliseconds(100));
        var script = new ScriptedModelAdapter([Plan(Summary, inputTokens: 100, outputTokens: 20, title: Title)]);
        var failing = new FailingPromptTransport(new EngineHttpTransport(http, _engineAddress));
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() },
            options: lease,
            configure: services => services.Replace(ServiceDescriptor.Singleton<IEngineTransport>(failing)));
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAsync(client);
        var revision = await ScalarAsync($"SELECT engine_revision FROM axis.authoring_requests WHERE id = '{id}'");

        Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));

        Assert.Equal(1, failing.Prompts);
        Assert.Equal(revision, await ScalarAsync($"SELECT engine_revision FROM axis.authoring_requests WHERE id = '{id}'"));
        var pending = (await DocumentAsync(store, id))["pending"]!.AsArray().OfType<JsonObject>().Single(action => action["kind"]!.GetValue<string>() == "runAgent");
        Assert.Null(pending["started"]);
        Assert.Empty(script.Calls);
        Assert.Equal("", await ScalarAsync($"SELECT coalesce(string_agg(kind, ','), '') FROM axis.authoring_request_steps WHERE request_id = '{id}'"));
        Assert.Equal("true", await ScalarAsync($"SELECT (claimed_by IS NOT NULL AND claimed_until > now())::text FROM axis.authoring_requests WHERE id = '{id}'"));

        // The claim lapses and a later turn asks again, which the engine answers: the plan runs, and the failed call used none of the engine's retries.
        await Polling.WaitForAsync(
            () => ScalarAsync($"SELECT (claimed_until < now())::text FROM axis.authoring_requests WHERE id = '{id}'"),
            lapsed => lapsed == "true",
            "The lease did not lapse.",
            TimeSpan.FromSeconds(30));
        Assert.Equal([true], await RunTurnsAsync(turn));
        Assert.Equal(2, failing.Prompts);
        Assert.Single(script.Calls);
        Assert.Equal("awaitingApproval", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("plan:-:120", await StepsAsync(_realm.SchemaConnection, id));
    }

    [Fact]
    public async Task A_request_whose_author_token_ended_stops_failed_with_a_tokenEnded_step_finished_at_and_no_token_and_the_model_is_never_called()
    {
        using var client = await _realm.SignInAsync();
        var script = new ScriptedModelAdapter([]);
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var id = await SendAsync(client);
        await ScalarAsync($"UPDATE axis.authoring_requests SET refresh_token = NULL WHERE id = '{id}' RETURNING 1");

        Assert.Equal([true], await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>()));

        var document = await DocumentAsync(store, id);
        Assert.Equal("failed", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("failed", EngineRequestState.RequestStateOf(document["state"]!.GetValue<string>()));
        Assert.Contains("stopped-tokenEnded", document["recentEvents"]!.AsArray().Select(recorded => recorded!.GetValue<string>()));
        Assert.Equal("plan:tokenEnded:0", await StepsAsync(_realm.SchemaConnection, id));
        Assert.Equal("true|true|true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text || '|' || (finished_at IS NOT NULL)::text || '|' || (claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        await AssertColumnsMatchDocumentAsync(store, id);
        Assert.Empty(script.Calls);
    }

    [Fact]
    public async Task The_authors_accept_is_settled_by_the_next_turn_which_sends_changeApproved_and_ends_document_and_row_accepted_with_the_first_finished_at_and_no_token()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var script = ReadyScript();
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn);
        await ApproveAndWorkAsync(_realm.SchemaConnection, client, turn, id);
        Assert.Equal("ready|ready", await RowAndDocumentAsync(_realm.SchemaConnection, id));

        await AcceptAsync(client, "succeeded");

        // The publisher moved the row only, and kept its first finished_at. The document is still ready.
        Assert.Equal("accepted|ready", await RowAndDocumentAsync(_realm.SchemaConnection, id));
        var finished = await ScalarAsync($"SELECT finished_at::text FROM axis.authoring_requests WHERE id = '{id}'");
        var steps = await StepsAsync(_realm.SchemaConnection, id);
        Assert.NotEqual("", finished);

        Assert.Equal([true], await RunTurnsAsync(turn));

        // The settle writes no step row for the author's accept, calls no model and makes no second accept.
        var document = await DocumentAsync(store, id);
        Assert.Equal("accepted|accepted", await RowAndDocumentAsync(_realm.SchemaConnection, id));
        Assert.Contains("approved-" + id.ToString("D"), document["recentEvents"]!.AsArray().Select(recorded => recorded!.GetValue<string>()));
        Assert.Equal(finished, await ScalarAsync($"SELECT finished_at::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("true|true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text || '|' || (claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(steps, await StepsAsync(_realm.SchemaConnection, id));
        Assert.Equal("1", await ScalarAsync("SELECT count(*) FROM axis.publish_requests WHERE kind = 'accept'"));
        Assert.Equal(5, script.Calls.Count);
        await AssertColumnsMatchDocumentAsync(store, id);
    }

    [Fact]
    public async Task An_authors_accept_that_fails_with_a_conflict_leaves_row_and_document_ready_and_the_next_turn_claims_nothing_and_changes_no_revision_or_step()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        await using var host = BuildAgent(
            _realm,
            ReadyScript(),
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn);
        await ApproveAndWorkAsync(_realm.SchemaConnection, client, turn, id);
        // The draft read the supplier, so a change to its file on main is a conflict when the publisher accepts it.
        File.AppendAllText(Path.Combine(_folder, SupplierFile), "\n");

        await AcceptAsync(client, "failed");

        Assert.Equal(DiagnosticCodes.AcceptConflict, await ScalarAsync("SELECT diagnostics->0->>'code' FROM axis.publish_requests WHERE kind = 'accept' AND status = 'failed'"));
        var held = await HeldStateAsync(_realm.SchemaConnection, id);
        var steps = await StepsAsync(_realm.SchemaConnection, id);

        Assert.False(await turn.RunTurnAsync(Tenant, CancellationToken));

        Assert.Equal("ready|ready", await RowAndDocumentAsync(_realm.SchemaConnection, id));
        Assert.Equal(held, await HeldStateAsync(_realm.SchemaConnection, id));
        Assert.Equal(steps, await StepsAsync(_realm.SchemaConnection, id));
        Assert.Equal("false", await ScalarAsync($"SELECT (refresh_token IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task The_implement_sessions_first_write_makes_the_requests_draft_with_the_requests_id_and_no_create_draft_is_sent()
    {
        using var client = await _realm.SignInAsync();
        var server = new RecordingHandler(_realm.Factory.Server.CreateHandler());
        await using var host = BuildAgent(_realm, ReadyScript(), server, new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn);

        await ApproveRouteAsync(client, id);

        Assert.Equal("", await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'"));
        // The approval leaves the engine's cancel of the plan session first, then the implement session.
        Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));
        Assert.Equal("", await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));

        var draft = await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'");
        Assert.True(Guid.TryParse(draft, out _), "The first write made no draft.");
        var author = await ScalarAsync($"SELECT author FROM axis.authoring_requests WHERE id = '{id}'");
        var found = await Axis.Studio.StudioDrafts.For(_revisions, _folder, author, author, _realm.Factory.Services.GetRequiredService<Axis.Studio.IStudioWriteLock>())!.FindAsync(draft, CancellationToken);
        Assert.Null(found.Refusal);
        Assert.Equal(id, found.Value!.Request);
        var write = Assert.Single(server.Calls, call => call.Name == "write_resource");
        Assert.Equal(id.ToString("D"), (string?)write.Arguments!["authoringRequest"]);
        Assert.Null(write.Arguments["draft"]);
        Assert.DoesNotContain("create_draft", server.ToolCalls);
    }

    [Fact]
    public async Task The_authors_retry_of_a_conflicted_accept_goes_to_working_with_a_replaceChange_that_clears_the_draft_and_makes_no_new_one()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var server = new RecordingHandler(_realm.Factory.Server.CreateHandler());
        await using var host = BuildAgent(
            _realm,
            ReadyScript(),
            server,
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn);
        await ApproveAndWorkAsync(_realm.SchemaConnection, client, turn, id);

        // Before any accept there is no conflict to retry.
        using var early = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/retry", Host);
        Assert.Equal(HttpStatusCode.Conflict, early.StatusCode);
        var held = await HeldStateAsync(_realm.SchemaConnection, id);

        // The draft read the supplier, so a change to its file on main is a conflict when the publisher accepts it.
        File.AppendAllText(Path.Combine(_folder, SupplierFile), "\n");
        await AcceptAsync(client, "failed");
        Assert.Equal(DiagnosticCodes.AcceptConflict, await ScalarAsync("SELECT diagnostics->0->>'code' FROM axis.publish_requests WHERE kind = 'accept' AND status = 'failed'"));
        Assert.Equal(held, await HeldStateAsync(_realm.SchemaConnection, id));
        var steps = await StepsAsync(_realm.SchemaConnection, id);
        var draft = await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'");
        var since = (await DocumentAsync(store, id))["used"]!["since"]!.GetValue<string>();

        using var retried = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/retry", Host);

        Assert.Equal(HttpStatusCode.OK, retried.StatusCode);
        Assert.Equal("working|working", await RowAndDocumentAsync(_realm.SchemaConnection, id));
        Assert.Equal(steps + ",retry:-:0", await StepsAsync(_realm.SchemaConnection, id));
        Assert.Equal("0", await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'accept'"));
        Assert.Equal(draft, await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'"));
        var document = await DocumentAsync(store, id);
        // The retry keeps the request's time limit, which the engine counts from the approval or the newest request for changes, see docs/reference/authoring-requests.md#budgets.
        Assert.Equal(since, document["used"]!["since"]!.GetValue<string>());
        // The engine first cancels the action of the refused accept's session, then asks for the new draft, as after the agent's own conflict.
        Assert.Equal(
            ["cancel", "replaceChange"],
            document["pending"]!.AsArray().OfType<JsonObject>().Select(pending => pending["kind"]!.GetValue<string>()).Where(kind => kind is not ("needPerson" or "show")));
        await AssertColumnsMatchDocumentAsync(store, id);

        // The agent host's next two turns carry out the cancel and the replaceChange, one action each. Neither calls the model, and the replaceChange clears the draft and makes no
        // new one: the next write makes it.
        Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));
        Assert.Equal(draft, await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));

        Assert.Equal("", await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.DoesNotContain("create_draft", server.ToolCalls);
        Assert.DoesNotContain(
            (await DocumentAsync(store, id))["pending"]!.AsArray().OfType<JsonObject>(), pending => pending["kind"]!.GetValue<string>() == "replaceChange");
        await AssertColumnsMatchDocumentAsync(store, id);
    }

    [Fact]
    public async Task An_agent_accept_whose_lease_lapsed_after_the_publisher_succeeded_is_settled_accepted_with_one_accept_step_and_one_accept_publish_request()
    {
        using var http = new HttpClient();
        var engineClient = EngineTestDocuments.Client(http, _engineAddress);
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var script = ReadyScript();
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn, SendWithAutoAccept);
        // The application allows auto-accept, so after the review the engine asks the agent for the accept.
        await SetAutoAcceptAsync(_realm.SchemaConnection, id, true);
        await ApproveAndWorkAsync(_realm.SchemaConnection, client, turn, id, stopBeforeAccept: true);
        var document = await DocumentAsync(store, id);
        var accept = document["pending"]!.AsArray().OfType<JsonObject>().Single(action => action["kind"]!.GetValue<string>() == "accept");
        Assert.Equal("ready|accepting", await RowAndDocumentAsync(_realm.SchemaConnection, id));

        // A host starts the accept and the publisher accepts the draft. The host stops before it commits, and its lease lapses.
        const string Lapsing = "lapsing-host";
        var claimed = await store.ClaimOnEngineAsync(Tenant, id, Lapsing, TimeSpan.FromMinutes(10), CancellationToken);
        Assert.NotNull(claimed);
        var started = await StepAsync(engineClient, document, EngineEvents.ActionStarted(id, accept["id"]!.GetValue<string>(), DateTimeOffset.UtcNow));
        Assert.True(await store.CommitEngineAnswerAsync(Tenant, id, claimed.Revision, started.ToJsonString(), [], cancellationToken: CancellationToken));
        var carried = await host.Services.GetRequiredService<EngineActions>().RunAsync(Tenant, claimed.Request, Lapsing, accept, CancellationToken);
        Assert.True(carried.Finished!["result"]!["accepted"]!.GetValue<bool>());
        Assert.Equal("accepted|accepting", await RowAndDocumentAsync(_realm.SchemaConnection, id));
        await ScalarAsync($"UPDATE axis.authoring_requests SET claimed_until = now() - interval '1 minute' WHERE id = '{id}' RETURNING 1");

        Assert.Equal([true], await RunTurnsAsync(turn));

        Assert.Equal("accepted|accepted", await RowAndDocumentAsync(_realm.SchemaConnection, id));
        Assert.Equal("1", await ScalarAsync("SELECT count(*) FROM axis.publish_requests WHERE kind = 'accept'"));
        Assert.Equal("1", await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'accept'"));
        Assert.Equal("accept:accepted:0", (await StepsAsync(_realm.SchemaConnection, id)).Split(',')[^1]);
        Assert.Equal("true|true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text || '|' || (claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(5, script.Calls.Count);
        await AssertColumnsMatchDocumentAsync(store, id);
    }

    [Fact]
    public async Task A_full_request_runs_from_send_to_accepted_across_agent_host_restarts_and_a_second_request_is_dropped_and_never_claimed_again()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));

        // The send route stores the started document, and each turn below runs on a new host that runs the move of open requests, as production does.
        var first = await SendAsync(client);
        await AssertConsistentOnNewHostAsync(first);
        Assert.True(await TurnOnNewHostAsync([first], Plan(Summary, inputTokens: 100, outputTokens: 20, title: Title)));
        Assert.Equal("awaitingApproval|awaitingApproval", await RowAndDocumentAsync(_realm.SchemaConnection, first));
        await ApproveAsync(client, first);

        // The approval leaves the cancel of the plan session. Then the work session writes a layer that does not compile and reads the supplier.
        Assert.True(await TurnOnNewHostAsync([first]));
        Assert.True(await TurnOnNewHostAsync(
            [first],
            ToolUse("layer-1", "write_layer", LayerInput(), 100, 20),
            ToolUse("read-1", "read_resource", $$"""{"application":"PurchaseRequests","id":"{{SupplierId}}"}""", 30, 5),
            Answer("Done.", 30, 10)));
        Assert.True(await TurnOnNewHostAsync([first]));
        Assert.True(await TurnOnNewHostAsync([first]));
        Assert.Equal("fixing|fixing", await RowAndDocumentAsync(_realm.SchemaConnection, first));
        Assert.Empty((await DocumentAsync(first))["pending"]!.AsArray().OfType<JsonObject>().Single(action => IsFix(action))["diagnose"]!.AsArray());

        // The first fix round writes the same layer with its outcomes in another order, which gives the draft a new tip and the same compile error.
        Assert.True(await TurnOnNewHostAsync(
            [first],
            ToolUse("layer-2", "write_layer", LayerInput(ReverseOutcomes), 100, 20),
            Answer("Tried.", 30, 10)));
        Assert.True(await TurnOnNewHostAsync([first]));
        Assert.True(await TurnOnNewHostAsync([first]));
        var diagnosing = NextAction(await DocumentAsync(first))!;
        Assert.True(IsFix(diagnosing));
        Assert.Equal(["compile"], diagnosing["diagnose"]!.AsArray().Select(check => check!.GetValue<string>()));

        // The fix round that diagnoses the compile error writes the module's own steps again, so the layer compiles and the module's scenarios pass.
        var scriptOfDiagnosis = new[]
        {
            ToolUse("layer-3", "write_layer", LayerInput(RemoveAddedStep), 100, 20),
            Answer("Fixed.", 30, 10),
        };
        var (_, diagnosis) = await TurnOnNewHostWithScriptAsync([first], scriptOfDiagnosis);
        var opening = Assert.IsType<ModelText>(Assert.Single(diagnosis.Calls[0].Messages[0].Content)).Text;
        Assert.StartsWith("Diagnose these failed checks before you change the draft:\n- compile", opening, StringComparison.Ordinal);
        Assert.True(await TurnOnNewHostAsync([first]));
        Assert.True(await TurnOnNewHostAsync([first]));
        Assert.True(await TurnOnNewHostAsync([first], ReviewAnswer(checks: [], inputTokens: 50, outputTokens: 7)));
        Assert.Equal("ready|ready", await RowAndDocumentAsync(_realm.SchemaConnection, first));
        // The two failed checks and the passed one, the fix rounds and the review, in order. A session's write step comes before the session's own row.
        const string FirstRound = "plan:-:120,write:saved:0,work:-:195,check:failed:0,write:saved:0,fix:-:160,check:failed:0,write:saved:0,fix:-:160,check:passed:0,review:passed:57";
        Assert.Equal(FirstRound, await StepsAsync(_realm.SchemaConnection, first));
        Assert.Equal(["failed", "failed", "passed"], (await ScalarAsync($"SELECT string_agg(outcome, ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{first}' AND kind = 'check'")).Split(','));

        // The supplier's file changes on main, so the publisher refuses the author's accept with a conflict, which changes nothing and starts no turn.
        File.AppendAllText(Path.Combine(_folder, SupplierFile), "\n");
        await AcceptAsync(client, "failed");
        Assert.Equal(DiagnosticCodes.AcceptConflict, await ScalarAsync("SELECT diagnostics->0->>'code' FROM axis.publish_requests WHERE kind = 'accept' AND status = 'failed'"));
        var held = await HeldStateAsync(_realm.SchemaConnection, first);
        Assert.False(await TurnOnNewHostAsync([first]));
        Assert.Equal("ready|ready", await RowAndDocumentAsync(_realm.SchemaConnection, first));
        Assert.Equal(held, await HeldStateAsync(_realm.SchemaConnection, first));
        var conflicted = await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{first}'");

        // The author's retry starts a new round, which cancels the refused accept's session and asks for a new draft.
        using (var retried = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{first}/retry", Host))
        {
            Assert.Equal(HttpStatusCode.OK, retried.StatusCode);
        }

        await AssertConsistentOnNewHostAsync(first);
        Assert.Equal("working|working", await RowAndDocumentAsync(_realm.SchemaConnection, first));
        Assert.Equal(FirstRound + ",retry:-:0", await StepsAsync(_realm.SchemaConnection, first));
        Assert.Equal(conflicted, await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{first}'"));
        Assert.Equal("cancel,replaceChange", await PendingKindsAsync(first));

        // The new round: each turn runs on a new host and is scripted by the action that the engine asks for, until the request is ready again. The author's earlier approval
        // stands for the new change, so the engine asks the agent for the accept after the review. The request did not ask for auto-accept, so the agent's accept is refused, and the
        // request stays ready with a notice for the author, who accepts it.
        var round = new List<string>();
        while (await RowAndDocumentAsync(_realm.SchemaConnection, first) != "ready|ready")
        {
            Assert.True(round.Count < MostTurns, "The new round did not end in ready.");
            var action = NextAction(await DocumentAsync(first))!;
            round.Add(ActionName(action));
            Assert.True(await TurnOnNewHostAsync([first], AnswersFor(action)));
        }

        Assert.Equal("cancel,replaceChange,runAgent:implement,publish:implement,runChecks,runAgent:review,accept", string.Join(',', round));
        // The replaceChange cleared the conflicted draft, and the implement session's first write made the new one.
        var renewed = await ScalarAsync($"SELECT coalesce(draft_id::text, '') FROM axis.authoring_requests WHERE id = '{first}'");
        Assert.NotEqual("", renewed);
        Assert.NotEqual(conflicted, renewed);
        Assert.Equal(
            FirstRound + ",retry:-:0,write:saved:0,work:-:57,check:passed:0,review:passed:57,accept:refused:0",
            await StepsAsync(_realm.SchemaConnection, first));
        Assert.Equal("1", await ScalarAsync("SELECT count(*) FROM axis.publish_requests WHERE kind = 'accept'"));

        // The author accepts again. The publisher moves the row only, so the next turn, on a new host, settles the document as accepted with no model call. No consistency
        // check fits between the two, as the settle test says.
        await AcceptAsync(client, "succeeded");
        Assert.Equal("accepted|ready", await RowAndDocumentAsync(_realm.SchemaConnection, first));
        Assert.True(await TurnOnNewHostAsync([]));
        await AssertConsistentOnNewHostAsync(first);
        Assert.Equal("accepted|accepted", await RowAndDocumentAsync(_realm.SchemaConnection, first));
        Assert.Equal("true|true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text || '|' || (finished_at IS NOT NULL)::text FROM axis.authoring_requests WHERE id = '{first}'"));
        Assert.Equal("failed,succeeded", await ScalarAsync("SELECT string_agg(status, ',' ORDER BY requested_at) FROM axis.publish_requests WHERE kind = 'accept'"));
        Assert.False(await TurnOnNewHostAsync([first]));

        // A second request is sent, planned and dropped. It ends dropped in row and document, and no later turn claims it.
        var second = await SendAsync(client);
        await AssertConsistentOnNewHostAsync(second);
        Assert.True(await TurnOnNewHostAsync([first, second], Plan(Summary, inputTokens: 100, outputTokens: 20, title: Title)));
        Assert.Equal("awaitingApproval|awaitingApproval", await RowAndDocumentAsync(_realm.SchemaConnection, second));
        using (var dropped = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{second}/drop", Host))
        {
            Assert.Equal(HttpStatusCode.OK, dropped.StatusCode);
        }

        await AssertConsistentOnNewHostAsync(second);
        Assert.Equal("dropped|dropped", await RowAndDocumentAsync(_realm.SchemaConnection, second));
        Assert.Equal("true|true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text || '|' || (finished_at IS NOT NULL)::text FROM axis.authoring_requests WHERE id = '{second}'"));
        var heldDropped = await HeldStateAsync(_realm.SchemaConnection, second);
        Assert.False(await TurnOnNewHostAsync([first, second]));
        Assert.Equal(heldDropped, await HeldStateAsync(_realm.SchemaConnection, second));
        Assert.Equal("plan:-:120", await StepsAsync(_realm.SchemaConnection, second));
    }

    public async ValueTask InitializeAsync()
    {
        _engineAddress = await engine.BaseAddressAsync();
        _realm = new AuthoringRealm(keycloak, database, engine, configure: Configure);
        await _realm.InitializeAsync();

        await PrepareTenantDatabaseAsync(_realm.SchemaConnection);
    }

    // The publisher serves a tenant only when its database holds every migration, the processes module's too.
    internal static async Task PrepareTenantDatabaseAsync(string schemaConnection)
    {
        await using (var processes = new ProcessesDbContext(new DbContextOptionsBuilder<ProcessesDbContext>().UseNpgsql(schemaConnection).Options))
        {
            await processes.Database.MigrateAsync(CancellationToken);
        }

        await PostgreSqlServer.GrantRuntimeRoleAsync(schemaConnection, CancellationToken);
    }

    public async ValueTask DisposeAsync()
    {
        await _realm.DisposeAsync();
        Directory.Delete(_revisions, recursive: true);
    }

    // The draft needs the history of the application's folder and the layer needs the module the application pins, as EngineActionTests sets them. The server also reaches
    // the engine, which the approve route needs.
    private void Configure(IWebHostBuilder builder, string folder)
    {
        _folder = folder;
        EngineServerSettings(builder, _revisions, _engineAddress);
    }

    // The server settings of a test that runs requests on the real engine, which a class that serves them from the realm gives it as its `configure`.
    internal static void EngineServerSettings(IWebHostBuilder builder, string revisions, Uri engineAddress)
    {
        builder.UseSetting("Studio:RevisionsPath", revisions);
        builder.UseSetting("Modules:Path", SampleModules.Path);
        builder.UseSetting("Extensions:Path", SamplePackages.Path);
        builder.UseSetting("Ai:EngineUrl", engineAddress.ToString());
    }

    // Runs one turn on a new agent host that runs the move of open requests, as production does, with only the model answers that the turn needs, and checks every request that
    // is given before the host is disposed, because a disposed host's store is unusable. It answers whether the turn claimed a request.
    private async Task<bool> TurnOnNewHostAsync(Guid[] check, params ModelAnswer[] answers)
    {
        var (claimed, _) = await TurnOnNewHostWithScriptAsync(check, answers);
        return claimed;
    }

    private async Task<(bool Claimed, ScriptedModelAdapter Script)> TurnOnNewHostWithScriptAsync(Guid[] check, ModelAnswer[] answers)
    {
        var script = new ScriptedModelAdapter([.. answers]);
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var claimed = await host.Services.GetRequiredService<EngineTurn>().RunTurnAsync(Tenant, CancellationToken);
        Assert.Equal(answers.Length, script.Calls.Count);
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        foreach (var id in check)
        {
            await AssertConsistentAsync(store, id);
        }

        return (claimed, script);
    }

    // The same checks after a route call, on a host that runs no turn.
    private async Task AssertConsistentOnNewHostAsync(Guid id)
    {
        await using var host = BuildAgent(_realm, null, new RecordingHandler(_realm.Factory.Server.CreateHandler()), new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        await AssertConsistentAsync(host.Services.GetRequiredService<AuthoringRequestStore>(), id);
    }

    // The columns are those that the document derives, the tokens are the step rows' sum, no step row is unfinished and no claim is live.
    private async Task AssertConsistentAsync(AuthoringRequestStore store, Guid id)
    {
        await AssertColumnsMatchDocumentAsync(store, id);
        Assert.Equal(
            "true",
            await ScalarAsync(
                $"SELECT (tokens = (SELECT coalesce(sum(tokens), 0) FROM axis.authoring_request_steps WHERE request_id = '{id}'))::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("0", await ScalarAsync($"SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}' AND finished_at IS NULL"));
        Assert.Equal("true", await ScalarAsync($"SELECT (claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    private async Task ApproveAsync(HttpClient client, Guid id)
    {
        using var approved = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);
        Assert.Equal(HttpStatusCode.OK, approved.StatusCode);
        await AssertConsistentOnNewHostAsync(id);
    }

    private async Task<JsonObject> DocumentAsync(Guid id) =>
        JsonNode.Parse(await ScalarAsync($"SELECT engine_state::text FROM axis.authoring_requests WHERE id = '{id}'"))!.AsObject();

    private async Task<string> PendingKindsAsync(Guid id) =>
        string.Join(',', (await DocumentAsync(id))["pending"]!.AsArray().OfType<JsonObject>().Where(action => action["kind"]!.GetValue<string>() is not ("show" or "needPerson")).Select(ActionName));

    // The kind of an action, with its stage when it is a model session.
    internal static string ActionName(JsonObject action) => action["kind"]!.GetValue<string>() + (action["stage"] is { } stage ? ":" + stage.GetValue<string>() : "");

    // The model answers that the engine's next action needs: a work session writes a scenario, a review passes, and every other action calls no model.
    private static ModelAnswer[] AnswersFor(JsonObject action) => ActionName(action) switch
    {
        "runAgent:implement" => [ToolUse("write-2", "write_resource", ScenarioInput(), 40, 6), Answer("Done.", 10, 1)],
        "runAgent:review" => [ReviewAnswer(checks: [], inputTokens: 50, outputTokens: 7)],
        _ => [],
    };

    internal static JsonObject? NextAction(JsonObject document) =>
        document["pending"]!.AsArray().OfType<JsonObject>().FirstOrDefault(action => action["kind"]!.GetValue<string>() is not ("show" or "needPerson"));

    internal static bool IsFix(JsonObject? action) => action?["kind"]?.GetValue<string>() == "runAgent" && action["stage"]!.GetValue<string>() == "fix";

    private static Task<JsonObject> StepAsync(EngineClient engineClient, JsonObject document, JsonObject @event) =>
        EngineTestDocuments.StepAsync(engineClient, document, @event, CancellationToken);

    // The tip of the request's draft, as the request's diff route answers it for the author.
    private static async Task<string> DiffTipAsync(HttpClient client, Guid id)
    {
        using var diff = await StudioPublishTests.SendAsync(client, HttpMethod.Get, $"{Url}/{id}/diff", Host);
        Assert.Equal(HttpStatusCode.OK, diff.StatusCode);
        using var read = await StudioPublishTests.ReadAsync(diff);
        return read.RootElement.GetProperty("tip").GetString()!;
    }

    // Takes the added step out, so the layer holds the module's own steps and compiles.
    private static void RemoveAddedStep(JsonNode layer)
    {
        var steps = (JsonArray)layer["steps"]!;
        steps.Remove(steps.OfType<JsonObject>().Single(step => step["name"]!.GetValue<string>() == "financeReview"));
    }

    // Puts the outcomes of the added step in the other order: the layer's content changes and its compile error stays.
    private static void ReverseOutcomes(JsonNode layer)
    {
        var outcomes = (JsonArray)((JsonArray)layer["steps"]!).OfType<JsonObject>().Single(step => step["name"]!.GetValue<string>() == "financeReview")["outcomes"]!;
        var reversed = outcomes.OfType<JsonObject>().Reverse().Select(outcome => outcome.DeepClone()).ToArray();
        outcomes.Clear();
        foreach (var outcome in reversed)
        {
            outcomes.Add(outcome);
        }
    }

    internal static async Task<JsonObject> DocumentAsync(AuthoringRequestStore store, Guid id) =>
        JsonNode.Parse((await store.ReadEngineStateAsync(Tenant, id, CancellationToken))!.Document!)!.AsObject();

    // The state, round and tokens columns are those that the stored document derives.
    private async Task AssertColumnsMatchDocumentAsync(AuthoringRequestStore store, Guid id)
    {
        var document = await DocumentAsync(store, id);
        var tokens = _tokenKinds.Sum(kind => document["used"]!["tokens"]![kind]!.GetValue<long>());
        Assert.Equal(
            $"{EngineRequestState.RequestStateOf(document["state"]!.GetValue<string>())}|{document["rounds"]!["started"]!.GetValue<int>()}|{tokens}",
            await ScalarAsync($"SELECT state || '|' || round || '|' || tokens FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    // The model's answers for a request that is planned, worked and reviewed to ready, in the order the turns ask for them.
    internal static ScriptedModelAdapter ReadyScript() => new(ReadyAnswers());

    // The answers of ReadyScript, for a test that adds answers of its own after them.
    internal static ModelAnswer[] ReadyAnswers() =>
    [
        Plan(Summary, inputTokens: 100, outputTokens: 20, title: Title),
        // The write comes first, because the first write makes the draft, and a read after it records the supplier's version in the draft, so a later change to the supplier is a conflict.
        ToolUse("write-1", "write_resource", ScenarioInput(), 40, 6),
        ToolUse("read-1", "read_resource", $$"""{"application":"PurchaseRequests","id":"{{SupplierId}}"}""", 30, 5),
        Answer("Done.", 10, 1),
        ReviewAnswer(checks: [], inputTokens: 50, outputTokens: 7),
    ];

    // The approve route, which sends the engine's planApproved and stores the next document. No turn runs.
    internal static async Task ApproveRouteAsync(HttpClient client, Guid id, string host = Host)
    {
        using var approved = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", host);
        Assert.Equal(HttpStatusCode.OK, approved.StatusCode);
    }

    // Sends a request through the send route, which stores its started document, and runs the turn that plans it. The test writes no document. It answers the request's id.
    internal static async Task<Guid> SendAndPlanAsync(HttpClient client, EngineTurn turn, string? body = null)
    {
        Guid id;
        if (body is null)
        {
            id = await SendAsync(client);
        }
        else
        {
            using var accepted = await StudioPublishTests.SendAsync(client, HttpMethod.Post, Url, Host, body);
            Assert.Equal(HttpStatusCode.Accepted, accepted.StatusCode);
            using var sent = await StudioPublishTests.ReadAsync(accepted);
            id = Guid.Parse(sent.RootElement.GetProperty("id").GetString()!);
        }


        Assert.Equal([true], await RunTurnsAsync(turn));
        return id;
    }

    // Approves the plan and runs the turns through work, check and review. A request that asked for auto-accept has the agent's accept pending after them, which a
    // further turn would carry out, so such a test stops after the five turns.
    internal static async Task ApproveAndWorkAsync(string schemaConnection, HttpClient client, EngineTurn turn, Guid id, bool stopBeforeAccept = false)
    {
        using var approved = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);
        Assert.Equal(HttpStatusCode.OK, approved.StatusCode);
        Assert.Equal("working", await ScalarAsync(schemaConnection, $"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));

        // The approval leaves the engine's cancel of the plan session first, which makes no step row, then the implement session, the publish, the checks and the review,
        // one action for each turn.
        if (stopBeforeAccept)
        {
            for (var turns = 0; turns < 5; turns++)
            {
                Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));
            }

            return;
        }

        Assert.Equal([true, true, true, true, true], await RunTurnsAsync(turn));
    }

    // The author's accept of the request's draft, and the wait until the publisher ended it with the status.
    private async Task AcceptAsync(HttpClient client, string status)
    {
        var id = await ScalarAsync("SELECT id FROM axis.authoring_requests");
        using var accepted = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/accept", Host);
        Assert.Equal(HttpStatusCode.Accepted, accepted.StatusCode);
        await Polling.WaitForAsync(
            () => ScalarAsync("SELECT status FROM axis.publish_requests WHERE kind = 'accept' ORDER BY requested_at DESC LIMIT 1"),
            ended => ended == status,
            $"The publisher did not end the accept as {status}.",
            TimeSpan.FromSeconds(120));
    }

    // The request's state and the state of its document, as one text.
    internal static Task<string> RowAndDocumentAsync(string schemaConnection, Guid id) =>
        ScalarAsync(schemaConnection, $"SELECT state || '|' || (engine_state->>'state') FROM axis.authoring_requests WHERE id = '{id}'");

    // The revision, whether the claim is free and the number of step rows, as one text.
    internal static Task<string> HeldStateAsync(string schemaConnection, Guid id) =>
        ScalarAsync(schemaConnection, $"SELECT engine_revision || '|' || (claimed_by IS NULL) || '|' || (SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}') FROM axis.authoring_requests WHERE id = '{id}'");

    internal static Task<string> StepsAsync(string schemaConnection, Guid id) =>
        ScalarAsync(schemaConnection, $"SELECT string_agg(kind || ':' || coalesce(outcome, '-') || ':' || tokens, ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'");

    // Turns the application's auto-accept of the request's application on or off. The engine asks for the agent's accept only while it is on at the review, and
    // accept_draft refuses while it is off, see docs/reference/authoring-requests.md#accepting.
    internal static Task<string> SetAutoAcceptAsync(string schemaConnection, Guid id, bool on)
    {
        var value = on ? "true" : "false";
        return ScalarAsync(
            schemaConnection,
            $"INSERT INTO axis.application_settings (application_id, auto_accept) SELECT application_id, {value} FROM axis.authoring_requests WHERE id = '{id}' "
            + $"ON CONFLICT (application_id) DO UPDATE SET auto_accept = {value}");
    }

    private Task<string> ScalarAsync(string sql) => ScalarAsync(_realm.SchemaConnection, sql);

    internal static async Task<string> ScalarAsync(string schemaConnection, string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(schemaConnection, sql, CancellationToken), CultureInfo.InvariantCulture) ?? "";

    // A model endpoint that answers 429 to every call, with the Retry-After seconds given for each call in turn and the last one for any later call.
    private sealed class RateLimitedHandler(params string[] retryAfter) : HttpMessageHandler
    {
        private int _calls;

        public int Calls => Volatile.Read(ref _calls);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var call = Interlocked.Increment(ref _calls);
            var response = new HttpResponseMessage(HttpStatusCode.TooManyRequests);
            response.Headers.TryAddWithoutValidation("Retry-After", retryAfter[Math.Min(call, retryAfter.Length) - 1]);
            return Task.FromResult(response);
        }
    }

    // The engine over HTTP, except that its first prompt call fails as an engine that cannot be reached does. The later calls go through.
    private sealed class FailingPromptTransport(IEngineTransport inner) : IEngineTransport
    {
        private int _prompts;

        public int Prompts => _prompts;

        public async Task<string> SendAsync(string callName, string requestJson, CancellationToken cancellationToken)
        {
            if (callName == "prompt" && Interlocked.Increment(ref _prompts) == 1)
            {
                throw new EngineCallException("prompt", "The engine could not be reached.");
            }

            return await inner.SendAsync(callName, requestJson, cancellationToken);
        }
    }
}
