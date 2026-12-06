using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Configuration.Tests;
using Axis.Data.Engine;
using Axis.Processes.Storage;
using Axis.Server.Tests;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using static Axis.Integration.Tests.AgentPlanningTests;
using static Axis.Integration.Tests.AgentWorkingTests;
using static Axis.Integration.Tests.AuthoringRealm;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent host's engine turn runs the engine's model sessions through the runner on the real <c>nexkit-engine serve</c>, with a scripted model, and takes a request from its
/// <c>created</c> document to <c>awaitingApproval</c> and, after the approve route, through work, check and review to <c>ready</c>, see
/// <c>docs/reference/authoring-request-engine.md#actions</c> and <c>docs/reference/model-bindings.md#the-runner</c>. The plan session's plan and title are stored with the
/// engine's next document, so Studio and the review read the plan as before. A plan that finds no change waits for its author's approval as every plan does, with its reason, its
/// refresh token and no claim, see <c>docs/reference/authoring-requests.md#states</c>. The host is built and not started, so only the test's turns run.
/// </summary>
public sealed class EngineTurnRunAgentTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private const string SupplierId = "2deb5acd-dfd8-4c5a-b546-a1aa03df6964";
    private const string Summary = "Purchases get a cost centre.";
    private const string Title = "Add a cost centre";
    private const int MostTurns = 10;

    private static readonly string[] _tokenKinds = ["input", "cached", "output"];

    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-engine-run-agent-revisions-").FullName;
    private AuthoringRealm _realm = null!;
    private Uri _engineAddress = null!;
    private string _folder = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_created_request_goes_to_awaitingApproval_with_its_plan_and_title_and_after_approval_through_work_check_and_review_to_ready()
    {
        using var http = new HttpClient();
        var engineClient = EngineTestDocuments.Client(http, _engineAddress);
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var script = new ScriptedModelAdapter(
        [
            Plan(Summary, inputTokens: 100, outputTokens: 20, title: Title),
            ToolUse("read-1", "read_resource", $$"""{"application":"PurchaseRequests","id":"{{SupplierId}}"}""", 30, 5),
            ToolUse("write-1", "write_resource", ScenarioInput(), 40, 6),
            Answer("Done.", 10, 1),
            ReviewAnswer(checks: [], inputTokens: 50, outputTokens: 7),
        ]);
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();

        // The send route stores the request, which gets its document as the engine answers created and the start of an item that waits to start.
        var id = await SendAsync(client);
        var created = await EngineTestDocuments.CreatedAsync(engineClient, id, DateTimeOffset.UtcNow, CancellationToken);
        Assert.Equal("new", created["state"]!.GetValue<string>());
        var started = await EngineTestDocuments.StartedForPlanAsync(engineClient, created, id, DateTimeOffset.UtcNow, CancellationToken);
        Assert.True(await store.CommitEngineAnswerAsync(Tenant, id, 0, started.ToJsonString(), [], cancellationToken: CancellationToken));

        Assert.Equal([true], await RunTurnsAsync(turn));

        Assert.Equal("awaitingApproval", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("awaitingApproval", (await DocumentAsync(store, id))["state"]!.GetValue<string>());
        Assert.Equal(Summary, await ScalarAsync($"SELECT plan->>'summary' FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(Title, await ScalarAsync($"SELECT title FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("plan:-:120", await StepsAsync(id));
        await AssertColumnsMatchDocumentAsync(store, id);

        using var approved = await StudioPublishTests.SendAsync(client, HttpMethod.Post, $"{Url}/{id}/approve", Host);
        Assert.Equal(HttpStatusCode.OK, approved.StatusCode);
        Assert.Equal("working", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));

        // The approval leaves the engine's cancel of the plan session first, which makes no step row, then the implement session, the publish, the checks and the review,
        // one action for each turn.
        Assert.Equal([true, true, true, true, true], await RunTurnsAsync(turn));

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
    public async Task A_plan_that_finds_no_change_waits_in_awaitingApproval_with_its_reason_its_refresh_token_and_no_claim()
    {
        using var http = new HttpClient();
        var engineClient = EngineTestDocuments.Client(http, _engineAddress);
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
        var created = await EngineTestDocuments.CreatedAsync(engineClient, id, DateTimeOffset.UtcNow, CancellationToken);
        var started = await EngineTestDocuments.StartedForPlanAsync(engineClient, created, id, DateTimeOffset.UtcNow, CancellationToken);
        Assert.True(await store.CommitEngineAnswerAsync(Tenant, id, 0, started.ToJsonString(), [], cancellationToken: CancellationToken));

        await RunTurnsAsync(turn);

        Assert.Equal("awaitingApproval", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("awaitingApproval", (await DocumentAsync(store, id))["state"]!.GetValue<string>());
        Assert.Equal("Purchases already have a cost centre.", await ScalarAsync($"SELECT plan->>'noChange' FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("0", await ScalarAsync($"SELECT jsonb_array_length(plan->'changes')::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("true|true|true", await ScalarAsync($"SELECT (refresh_token IS NOT NULL)::text || '|' || (finished_at IS NULL)::text || '|' || (claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("plan:-:120", await StepsAsync(id));
        await AssertColumnsMatchDocumentAsync(store, id);
        Assert.Single(script.Calls);
    }

    [Fact]
    public async Task A_host_that_stops_in_a_model_call_leaves_a_started_action_and_a_later_host_sends_actionLost_records_the_step_interrupted_and_runs_the_action_again()
    {
        using var http = new HttpClient();
        var engineClient = EngineTestDocuments.Client(http, _engineAddress);
        using var client = await _realm.SignInAsync();
        var keyFile = Path.Combine(_revisions, "key");
        await File.WriteAllTextAsync(keyFile, "sk-installation-9901234567890\n", CancellationToken);
        var lease = new AuthoringLoopOptions(TimeSpan.FromSeconds(3), TimeSpan.FromMilliseconds(100));
        var blocking = new BlockingHandler();
        var id = await SendAsync(client);
        var created = await EngineTestDocuments.CreatedAsync(engineClient, id, DateTimeOffset.UtcNow, CancellationToken);
        var started = await EngineTestDocuments.StartedForPlanAsync(engineClient, created, id, DateTimeOffset.UtcNow, CancellationToken);

        // The first host calls the model of a real binding, which never answers. It stops while the call is out.
        string lostId;
        await using (var first = BuildAgent(
            _realm,
            script: null,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?>
            {
                ["Ai:EngineUrl"] = _engineAddress.ToString(),
                ["Ai:Bindings:main:Kind"] = "anthropic",
                ["Ai:Bindings:main:Endpoint"] = "http://models.example",
                ["Ai:Bindings:main:Model"] = "model-1",
                ["Ai:Bindings:main:KeyFile"] = keyFile,
                ["Ai:DefaultBinding"] = "main",
            },
            options: lease,
            configure: services => services.AddHttpClient(ModelAdapters.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => blocking)))
        {
            var store = first.Services.GetRequiredService<AuthoringRequestStore>();
            Assert.True(await store.CommitEngineAnswerAsync(Tenant, id, 0, started.ToJsonString(), [], cancellationToken: CancellationToken));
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
        Assert.Equal("true", await ScalarAsync($"SELECT (claimed_by IS NOT NULL AND claimed_until > now())::text FROM axis.authoring_requests WHERE id = '{id}'"));
        await Polling.WaitForAsync(
            () => ScalarAsync($"SELECT (claimed_until < now())::text FROM axis.authoring_requests WHERE id = '{id}'"),
            lapsed => lapsed == "true",
            "The lease of the stopped host did not lapse.",
            TimeSpan.FromSeconds(30));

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
        Assert.Equal("plan:interrupted:0,plan:-:120", await StepsAsync(id));
        Assert.Equal("awaitingApproval", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("awaitingApproval", document["state"]!.GetValue<string>());
        Assert.Equal(Summary, await ScalarAsync($"SELECT plan->>'summary' FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(Title, await ScalarAsync($"SELECT title FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("true", await ScalarAsync($"SELECT (claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        await AssertColumnsMatchDocumentAsync(secondStore, id);
        Assert.Single(script.Calls);
    }

    [Fact]
    public async Task A_request_whose_author_token_ended_stops_failed_with_a_tokenEnded_step_finished_at_and_no_token_and_the_model_is_never_called()
    {
        using var http = new HttpClient();
        var engineClient = EngineTestDocuments.Client(http, _engineAddress);
        using var client = await _realm.SignInAsync();
        var script = new ScriptedModelAdapter([]);
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var id = await SendAsync(client);
        var created = await EngineTestDocuments.CreatedAsync(engineClient, id, DateTimeOffset.UtcNow, CancellationToken);
        var started = await EngineTestDocuments.StartedForPlanAsync(engineClient, created, id, DateTimeOffset.UtcNow, CancellationToken);
        Assert.True(await store.CommitEngineAnswerAsync(Tenant, id, 0, started.ToJsonString(), [], cancellationToken: CancellationToken));
        await ScalarAsync($"UPDATE axis.authoring_requests SET refresh_token = NULL WHERE id = '{id}' RETURNING 1");

        Assert.Equal([true], await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>()));

        var document = await DocumentAsync(store, id);
        Assert.Equal("failed", await ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("failed", EngineRequestState.RequestStateOf(document["state"]!.GetValue<string>()));
        Assert.Contains("stopped-tokenEnded", document["recentEvents"]!.AsArray().Select(recorded => recorded!.GetValue<string>()));
        Assert.Equal("plan:tokenEnded:0", await StepsAsync(id));
        Assert.Equal("true|true|true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text || '|' || (finished_at IS NOT NULL)::text || '|' || (claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        await AssertColumnsMatchDocumentAsync(store, id);
        Assert.Empty(script.Calls);
    }

    public async ValueTask InitializeAsync()
    {
        _engineAddress = await engine.BaseAddressAsync();
        _realm = new AuthoringRealm(keycloak, database, configure: Configure);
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

    // The draft needs the history of the application's folder and the layer needs the module the application pins, as EngineActionTests sets them. The server also reaches
    // the engine, which the approve route needs.
    private void Configure(IWebHostBuilder builder, string folder)
    {
        _folder = folder;
        builder.UseSetting("Studio:RevisionsPath", _revisions);
        builder.UseSetting("Modules:Path", SampleModules.Path);
        builder.UseSetting("Extensions:Path", SamplePackages.Path);
        builder.UseSetting("Ai:EngineUrl", _engineAddress.ToString());
    }

    // Runs turns until one claims nothing, and answers what each turn answered. A request that no turn leaves would fail the test by the cap.
    private static async Task<List<bool>> RunTurnsAsync(EngineTurn turn)
    {
        var claimed = new List<bool>();
        while (claimed.Count < MostTurns)
        {
            var did = await turn.RunTurnAsync(Tenant, CancellationToken);
            if (!did)
            {
                break;
            }

            claimed.Add(true);
        }

        Assert.True(claimed.Count < MostTurns, "The turns did not end.");
        return claimed;
    }

    private static async Task<JsonObject> DocumentAsync(AuthoringRequestStore store, Guid id) =>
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

    private Task<string> StepsAsync(Guid id) =>
        ScalarAsync($"SELECT string_agg(kind || ':' || coalesce(outcome, '-') || ':' || tokens, ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'");

    private async Task<string> ScalarAsync(string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(_realm.SchemaConnection, sql, CancellationToken), System.Globalization.CultureInfo.InvariantCulture) ?? "";

    // A model endpoint that takes the call and never answers, so a host that sends it stops in the middle of its action.
    private sealed class BlockingHandler : HttpMessageHandler
    {
        public TaskCompletionSource Reached { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Reached.TrySetResult();
            await new TaskCompletionSource().Task.WaitAsync(cancellationToken);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("{}", Encoding.UTF8, "application/json") };
        }
    }
}
