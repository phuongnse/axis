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
/// The agent host's engine turn runs the <c>review</c> step of a request that the send route stored with its engine document and whose draft passed its checks, see
/// <c>docs/reference/authoring-requests.md#states</c>. The review is a new model session on the engine's prompt, and the test runs the turns one at a time up to it. The model is the
/// scripted adapter, the publisher runs beside the host as it does in production, and the session reaches the server of <see cref="AuthoringRealm"/> as the author. The answer must fit
/// the review's shape. A review with a blocking finding moves the request to <c>fixing</c>, and a review with only suggestions makes it <c>ready</c>, with the suggestions in
/// <c>open</c>. The read route answers the review in the <c>checks</c> of the <c>review</c> step, see <c>docs/reference/authoring-request-storage.md#authoring-requests</c>. An
/// answer outside the shape ends the <c>review</c> step <c>unfinished</c> with no <c>checks</c>, and the request goes on as the engine decides. The review is offered only the five
/// read tools and <c>diff_draft</c>, and a call to any other tool gets a tool error and never reaches the server. No test writes a request's state, plan, draft or check rows.
/// </summary>
public sealed class AgentReviewingTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private const string Check = "A scenario sets a cost centre.";
    private const string Suggestion = "Name the scenario after the finance team.";

    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-agent-reviewing-revisions-").FullName;
    private AuthoringRealm _realm = null!;
    private string _folder = null!;
    private Uri _engineAddress = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_review_with_a_blocking_finding_moves_the_request_to_fixing_and_the_read_route_answers_the_whole_review_in_the_checks_of_the_review_step()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var script = ScriptUpToReview(ReviewAnswer(blocking: true, checks: [Check], inputTokens: 40, outputTokens: 10), Answer("Done.", 5, 1));
        var server = new RecordingHandler(_realm.Factory.Server.CreateHandler());
        await using var host = BuildAgent(_realm, script, server, HostSettings());
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var id = await ReachReviewAsync(client, turn, store);
        var calls = script.Calls.Count;
        var toolCalls = server.ToolCalls.Count;

        Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));

        Assert.Equal("fixing", await StateAsync(id));
        Assert.Equal("findings", await ScalarAsync($"SELECT outcome FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'review'"));
        using var read = await StudioPublishTests.SendAsync(client, HttpMethod.Get, $"{Url}/{id}", Host);
        Assert.Equal(HttpStatusCode.OK, read.StatusCode);
        using var request = await StudioPublishTests.ReadAsync(read);
        var steps = request.RootElement.GetProperty("steps").EnumerateArray().ToList();
        var review = steps[^1];
        Assert.Equal("review", review.GetProperty("kind").GetString());
        Assert.Equal("findings", review.GetProperty("outcome").GetString());
        var checks = review.GetProperty("checks").GetProperty("review");
        Assert.Equal(
            ["checklist", "criteria", "findings", "open", "outcome", "summary"],
            checks.EnumerateObject().Select(property => property.Name).Order(StringComparer.Ordinal));
        Assert.Equal("findings", checks.GetProperty("outcome").GetString());
        Assert.Equal("The draft misses a scenario.", checks.GetProperty("summary").GetString());
        var finding = Assert.Single(checks.GetProperty("findings").EnumerateArray());
        Assert.Equal("blocking", finding.GetProperty("severity").GetString());
        Assert.Equal("The scenario for the finance review is missing.", finding.GetProperty("text").GetString());
        Assert.Equal("scenarios/finance.json", finding.GetProperty("file").GetString());
        Assert.Equal(Check, Assert.Single(checks.GetProperty("criteria").EnumerateArray()).GetProperty("check").GetString());
        Assert.Equal(PlanShape.ChecklistItems, checks.GetProperty("checklist").EnumerateArray().Select(entry => entry.GetProperty("item").GetString()));
        Assert.Equal(0, checks.GetProperty("open").GetArrayLength());

        // A new conversation with only the five read tools and diff_draft, which reaches the server as the old review did.
        var call = Assert.Single(script.Calls.Skip(calls));
        var first = Assert.IsType<ModelText>(Assert.Single(call.Messages).Content[0]);
        Assert.Contains("\"summary\": \"A plan.\"", first.Text, StringComparison.Ordinal);
        Assert.Contains("- `scenarios` (`run_scenarios`): passed", first.Text, StringComparison.Ordinal);
        Assert.Equal(
            ["diff_draft", "list_resources", "read_module_resource", "read_names", "read_reference", "read_resource"],
            call.Tools.Select(tool => tool.Name).Order(StringComparer.Ordinal));
        Assert.Equal(["list_applications"], server.ToolCalls.Skip(toolCalls));

        // The fix session that follows is the engine's next action, and its first message holds the blocking finding.
        Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));
        var fix = Assert.Single(script.Calls.Skip(calls + 1));
        var fixFirst = Assert.IsType<ModelText>(Assert.Single(fix.Messages[0].Content)).Text;
        Assert.StartsWith("You are Axis's implementation agent", fixFirst, StringComparison.Ordinal);
        Assert.Contains("The scenario for the finance review is missing.", fixFirst, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_call_to_a_tool_that_writes_gets_a_tool_error_and_never_reaches_the_server_and_a_review_with_only_a_suggestion_makes_the_request_ready_with_it_open()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var script = ScriptUpToReview(
            ToolUse("write-1", "write_resource", """{"application":"PurchaseRequests","content":{}}""", 10, 5),
            ReviewAnswer(checks: [Check], suggestion: Suggestion, inputTokens: 20, outputTokens: 5));
        var server = new RecordingHandler(_realm.Factory.Server.CreateHandler());
        await using var host = BuildAgent(_realm, script, server, HostSettings());
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var id = await ReachReviewAsync(client, turn, store);
        var calls = script.Calls.Count;
        var toolCalls = server.ToolCalls.Count;
        var audits = await ScalarAsync("SELECT count(*) FROM axis.audit_records WHERE action = 'mcp.toolCalled'");

        Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));

        Assert.Equal("ready", await StateAsync(id));
        var result = Assert.Single(script.Calls[calls + 1].Messages[^1].Content.OfType<ModelToolResult>());
        Assert.Equal("write-1", result.CallId);
        Assert.True(result.IsError);
        Assert.Equal("The tool is not offered in reviewing.", result.Content);
        Assert.Equal(["list_applications"], server.ToolCalls.Skip(toolCalls));
        Assert.Equal(audits, await ScalarAsync("SELECT count(*) FROM axis.audit_records WHERE action = 'mcp.toolCalled'"));
        Assert.Equal("passed", await ReviewValueAsync(id, "review->>'outcome'"));
        Assert.Equal(Suggestion, await ReviewValueAsync(id, "review->'open'->0->>'text'"));
        Assert.Equal("suggestion", await ReviewValueAsync(id, "review->'open'->0->>'severity'"));
        Assert.Equal("1", await ReviewValueAsync(id, "jsonb_array_length(review->'findings')::text"));
    }

    [Fact]
    public async Task An_answer_outside_the_review_shape_ends_the_review_step_unfinished_with_no_checks()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        var bad = ReviewAnswer(checks: [Check], inputTokens: 40, outputTokens: 10, change: answer => answer["verdict"] = "good");
        var script = ScriptUpToReview(bad, bad, bad, bad);
        await using var host = BuildAgent(_realm, script, new RecordingHandler(_realm.Factory.Server.CreateHandler()), HostSettings());
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var id = await ReachReviewAsync(client, turn, store);
        var calls = script.Calls.Count;

        Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));

        // The engine does not ask for the review again. It ends the request failed, with the reason for the author, and the step keeps no checks.
        var document = await DocumentAsync(store, id);
        Assert.Equal("failed", await StateAsync(id));
        Assert.Equal("failed", document["state"]!.GetValue<string>());
        Assert.Equal(["needPerson"], document["pending"]!.AsArray().Select(action => action!["kind"]!.GetValue<string>()).Where(kind => kind != "show"));
        Assert.Equal("plan,write:saved,work,check:passed,review:unfinished", await ScalarAsync($"SELECT string_agg(kind || coalesce(':' || outcome, ''), ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'"));
        Assert.Equal("true", await ScalarAsync($"SELECT (checks IS NULL)::text FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'review'"));
        Assert.Equal("true|true", await ScalarAsync($"SELECT (refresh_token IS NULL)::text || '|' || (finished_at IS NOT NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(1, script.Calls.Count - calls);
        Assert.False(await turn.RunTurnAsync(Tenant, CancellationToken));
    }

    [Fact]
    public async Task A_studio_requests_review_on_a_binding_that_needs_a_key_ends_no_key_and_fails_the_request_when_its_author_has_none_and_no_model_is_called()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
        Guid id;
        {
            // The first host's binding needs no key, so it runs the request up to its review.
            var script = ScriptUpToReview();
            await using var first = BuildAgent(_realm, script, new RecordingHandler(_realm.Factory.Server.CreateHandler()), HostSettings());
            id = await ReachReviewAsync(client, first.Services.GetRequiredService<EngineTurn>(), first.Services.GetRequiredService<AuthoringRequestStore>());
        }

        // The second host's binding needs a key, and the author has none: a Studio request stops, unlike an outside app's, see docs/reference/authoring-requests.md#states.
        var keyFile = Path.Combine(Path.GetTempPath(), $"axis-reviewing-key-{Guid.NewGuid():N}.txt");
        await File.WriteAllTextAsync(keyFile, "sk-placeholder-never-sent", CancellationToken);
        try
        {
            var unused = new ScriptedModelAdapter([]);
            var settings = HostSettings();
            settings["Ai:Bindings:main:KeyFile"] = keyFile;
            await using var second = BuildAgent(_realm, unused, new RecordingHandler(_realm.Factory.Server.CreateHandler()), settings);

            Assert.True(await second.Services.GetRequiredService<EngineTurn>().RunTurnAsync(Tenant, CancellationToken));

            Assert.Equal("failed", await StateAsync(id));
            Assert.Equal("noKey", await ScalarAsync($"SELECT outcome FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'review'"));
            Assert.Empty(unused.Calls);
        }
        finally
        {
            File.Delete(keyFile);
        }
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

    // The draft needs the history of the application's folder, and the scenario the work writes runs through the publisher, as AgentCheckingTests sets them.
    private void Configure(IWebHostBuilder builder, string folder)
    {
        _folder = folder;
        builder.UseSetting("Studio:RevisionsPath", _revisions);
        builder.UseSetting("Modules:Path", SampleModules.Path);
        builder.UseSetting("Extensions:Path", SamplePackages.Path);
        builder.UseSetting("Ai:EngineUrl", _engineAddress.ToString());
    }

    // The agent host reaches the engine that the send route stored its document for.
    private Dictionary<string, string?> HostSettings() => new() { ["Ai:EngineUrl"] = _engineAddress.ToString() };

    // The model's answers up to the review: a plan with one check, a work session that writes a scenario, and then the answers that the test gives the review.
    private static ScriptedModelAdapter ScriptUpToReview(params ModelAnswer[] review)
    {
        var input = PlanInput("A plan.", "Add a cost centre");
        ((JsonObject)input["plan"]!)["checks"] = new JsonArray(Check);
        return new ScriptedModelAdapter(
        [
            ToolUse("plan-1", "propose_plan", input.ToJsonString(), 100, 20),
            ToolUse("write-1", "write_resource", ScenarioInput(), 40, 6),
            Answer("Done.", 10, 1),
            .. review,
        ]);
    }

    // Sends the request, plans it, approves it and runs the turns of the work, the publish and the checks, which really run through the publisher, up to the turn that
    // reviews. The test runs that turn.
    private static async Task<Guid> ReachReviewAsync(HttpClient client, EngineTurn turn, AuthoringRequestStore store)
    {
        var id = await SendAndPlanAsync(client, turn);
        await ApproveRouteAsync(client, id);
        for (var turns = 0; ; turns++)
        {
            var next = NextAction(await DocumentAsync(store, id));
            if (next is not null && ActionName(next) == "runAgent:review")
            {
                return id;
            }

            Assert.True(turns < MostTurns, "The turns did not reach the review.");
            Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));
        }
    }

    // An SQL expression over the stored review, which it names review.
    private Task<string> ReviewValueAsync(Guid id, string expression) =>
        ScalarAsync($"SELECT {expression} FROM (SELECT checks->'review' AS review FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'review') stored");

    private async Task<string> ScalarAsync(string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(_realm.SchemaConnection, sql, CancellationToken), System.Globalization.CultureInfo.InvariantCulture) ?? "";

    private Task<string> StateAsync(Guid id) => ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'");
}
