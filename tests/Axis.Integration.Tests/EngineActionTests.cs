using System.Net;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Configuration.Diagnostics;
using Axis.Configuration.Tests;
using Axis.Data.Engine;
using Axis.Data.Storage;
using Axis.Processes.Storage;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using static Axis.Integration.Tests.AgentPlanningTests;
using static Axis.Integration.Tests.AgentWorkingTests;
using static Axis.Integration.Tests.AuthoringRealm;
using static Axis.Server.Tests.Polling;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent host carries out the engine's <c>publish</c>, <c>replaceChange</c>, <c>runChecks</c> and <c>accept</c> actions on a real tenant and answers each with its step row,
/// which the commit of part 1 stores with the engine's next document, see <c>docs/reference/authoring-request-engine.md#actions</c>. An accept that meets the
/// <see cref="DiagnosticCodes.AcceptConflict"/> diagnostic answers the refusal <c>conflict</c>, and a <c>replaceChange</c> then gives a new draft, see
/// <c>docs/reference/authoring-requests.md#accepting</c>. The publisher runs beside the host as it does in production. The host's engine turn carries out a pending
/// <c>publish</c> and <c>runChecks</c> of a document that NexKit's real engine stepped, and commits each answer, see <c>docs/reference/authoring-request-engine.md#events</c>.
/// </summary>
public sealed class EngineActionTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private const string SendWithAutoAccept = """{ "text": "Add a cost centre to every purchase request.", "autoAccept": true }""";
    private const string SupplierFile = "entities/supplier.json";
    private const string SupplierId = "2deb5acd-dfd8-4c5a-b546-a1aa03df6964";
    private const string ClaimedBy = "engine-action-test";

    private static readonly string[] _tokenKinds = ["input", "cached", "output"];

    private static readonly TimeSpan _runs = TimeSpan.FromMinutes(8);
    private static readonly TimeSpan _lease = TimeSpan.FromMinutes(30);

    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-engine-action-revisions-").FullName;
    private AuthoringRealm _realm = null!;
    private string _folder = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_publish_runChecks_and_accept_actions_make_a_draft_store_the_checks_and_accept_the_revision_with_the_accept_step_outcome()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = RunPublisher();
        await using var actionsHost = BuildAgent(_realm, new ScriptedModelAdapter([]), new RecordingHandler(_realm.Factory.Server.CreateHandler()));
        var store = actionsHost.Services.GetRequiredService<AuthoringRequestStore>();
        var actions = actionsHost.Services.GetRequiredService<EngineActions>();
        var (id, draft, checking) = await PublishAsync(client, store, actions);

        Assert.Equal(draft, checking.DraftId);
        var checks = await actions.RunAsync(Tenant, checking!, ClaimedBy, Action("a4.1", "runChecks"), CancellationToken);
        Assert.Equal("passed", checks.Step?.Outcome);
        // The draft changes no package, so only the compile and the scenarios run.
        Assert.Equal(
            ["compile:passed", "packages:skipped", "scenarios:passed"],
            checks.Finished!["result"]!["checks"]!.AsArray().Select(check => $"{check!["name"]!.GetValue<string>()}:{(check["passed"]!.GetValue<bool>() ? "passed" : check["skipped"]!.GetValue<bool>() ? "skipped" : "failed")}"));
        await CommitAsync(store, id, "reviewing", draft, checks.Step!);
        await ScalarAsync(
            "INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, outcome, started_at, finished_at) "
            + $"SELECT gen_random_uuid(), '{id}', max(ordinal) + 1, 'review', 'passed', now(), now() FROM axis.authoring_request_steps WHERE request_id = '{id}' RETURNING 1");
        await CommitAsync(store, id, "ready", draft);
        await AllowAutoAcceptAsync(id);

        var accepted = await actions.RunAsync(Tenant, checking!, ClaimedBy, Action("a8.1", "accept"), CancellationToken);
        Assert.True(accepted.Finished!["result"]!["accepted"]!.GetValue<bool>(), await DescribeAsync(id));
        Assert.Equal(new EngineStepRow("accept", "accepted"), accepted.Step);
        await CommitAsync(store, id, "accepted", draft, accepted.Step!);

        Assert.Equal(draft.ToString("D"), await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("passed", await ScalarAsync($"SELECT checks->'compile'->>'outcome' FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'"));
        Assert.Equal("passed", await ScalarAsync($"SELECT checks->'scenarios'->>'outcome' FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check'"));
        Assert.Equal("1", await ScalarAsync($"SELECT count(*) FROM axis.publish_requests WHERE kind = 'accept' AND status = 'succeeded' AND draft_id = '{draft}'"));
        Assert.Equal("accepted|accepted", await ScalarAsync($"SELECT state || '|' || (engine_state->>'state') FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal(
            "work:-,write:saved,check:passed,review:passed,accept:accepted",
            await ScalarAsync($"SELECT string_agg(kind || ':' || coalesce(outcome, '-'), ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'"));
    }

    [Fact]
    public async Task An_accept_that_meets_a_conflict_answers_the_refusal_conflict_with_the_step_outcome_conflict_and_a_replaceChange_then_stores_a_new_draft()
    {
        using var client = await _realm.SignInAsync();
        await using var publisher = RunPublisher();
        await using var actionsHost = BuildAgent(_realm, new ScriptedModelAdapter([]), new RecordingHandler(_realm.Factory.Server.CreateHandler()));
        var store = actionsHost.Services.GetRequiredService<AuthoringRequestStore>();
        var actions = actionsHost.Services.GetRequiredService<EngineActions>();
        var (id, first, request) = await PublishAsync(client, store, actions);
        foreach (var kind in new[] { "check", "review" })
        {
            await ScalarAsync(
                "INSERT INTO axis.authoring_request_steps (id, request_id, ordinal, kind, outcome, started_at, finished_at) "
                + $"SELECT gen_random_uuid(), '{id}', max(ordinal) + 1, '{kind}', 'passed', now(), now() FROM axis.authoring_request_steps WHERE request_id = '{id}' RETURNING 1");
        }

        await CommitAsync(store, id, "ready", first);
        await AllowAutoAcceptAsync(id);
        // The draft read the supplier, so a change to its file on main is a conflict when the publisher accepts it.
        File.AppendAllText(Path.Combine(_folder, SupplierFile), "\n");

        var refused = await actions.RunAsync(Tenant, request, ClaimedBy, Action("a8.1", "accept"), CancellationToken);

        Assert.False(refused.Finished!["result"]!["accepted"]!.GetValue<bool>(), await DescribeAsync(id));
        Assert.Equal("conflict", refused.Finished["result"]!["refusal"]!.GetValue<string>());
        Assert.Equal(new EngineStepRow("accept", "conflict"), refused.Step);
        Assert.Equal(
            DiagnosticCodes.AcceptConflict,
            await ScalarAsync($"SELECT diagnostics->0->>'code' FROM axis.publish_requests WHERE kind = 'accept' AND status = 'failed' AND draft_id = '{first}'"));
        await CommitAsync(store, id, "working", first, refused.Step!);

        var replaced = await actions.RunAsync(Tenant, request, ClaimedBy, Action("a9.1", "replaceChange"), CancellationToken);

        var second = replaced.DraftId!.Value;
        Assert.NotEqual(first, second);
        Assert.Equal(second.ToString("D"), replaced.Finished!["result"]!["change"]!["id"]!.GetValue<string>());
        Assert.Equal(second.ToString("D"), await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("working|conflict", await ScalarAsync($"SELECT state || '|' || (SELECT outcome FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'accept') FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    [Fact]
    public async Task The_engine_turn_carries_out_a_pending_publish_and_runChecks_and_commits_the_documents_the_columns_and_the_check_step_row_on_the_real_engine()
    {
        var address = await engine.BaseAddressAsync();
        using var http = new HttpClient();
        var engineClient = EngineTestDocuments.Client(http, address);
        using var client = await _realm.SignInAsync();
        await using var publisher = RunPublisher();
        await using var host = BuildAgent(
            _realm,
            new ScriptedModelAdapter([]),
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = address.ToString() });
        var store = host.Services.GetRequiredService<AuthoringRequestStore>();
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var (id, draft, _) = await PublishAsync(client, store, host.Services.GetRequiredService<EngineActions>());
        var stepsBefore = await ScalarAsync($"SELECT string_agg(kind || ':' || coalesce(outcome, '-'), ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'");

        // The request waits for its next action as the engine says it: the implement session finished, so publish comes next. The test gives up its own claim.
        await ScalarAsync($"UPDATE axis.authoring_requests SET claimed_by = NULL, claimed_until = NULL WHERE id = '{id}' RETURNING 1");
        var stepped = await EngineTestDocuments.ImplementedAsync(engineClient, id, DateTimeOffset.UtcNow, CancellationToken);
        Assert.Equal(["publish"], PendingKinds(stepped));
        var current = await store.ReadEngineStateAsync(Tenant, id, CancellationToken);
        Assert.True(await store.CommitEngineAnswerAsync(Tenant, id, current!.Revision, stepped.ToJsonString(), [], cancellationToken: CancellationToken));

        // One action per turn: the publish, then runChecks. The review session that follows is not run: the model is scripted with no answer, and the test stops here.
        var turns = new List<bool>();
        for (var turnCount = 0; turnCount < 2; turnCount++)
        {
            turns.Add(await turn.RunTurnAsync(Tenant, CancellationToken));
        }

        Assert.Equal([true, true], turns);
        var stored = JsonNode.Parse((await store.ReadEngineStateAsync(Tenant, id, CancellationToken))!.Document!)!.AsObject();
        // The carried-out actions are gone from the pending list, and the engine asks for the review next, which no turn has run.
        Assert.Equal(["runAgent"], PendingKinds(stored));
        Assert.Equal("reviewing", stored["state"]!.GetValue<string>());
        Assert.Equal(draft.ToString("D"), stored["change"]!["id"]!.GetValue<string>());
        // The derived columns are those of the document, and the claim is free.
        var rounds = stored["rounds"]!["started"]!.GetValue<int>();
        var tokens = _tokenKinds.Sum(kind => stored["used"]!["tokens"]![kind]!.GetValue<long>());
        Assert.Equal(
            $"{EngineRequestState.RequestStateOf("reviewing")}|{rounds}|{tokens}|true",
            await ScalarAsync($"SELECT state || '|' || round || '|' || tokens || '|' || (claimed_by IS NULL) FROM axis.authoring_requests WHERE id = '{id}'"));
        // The publish made no step row, and runChecks made the check step with the stored checks.
        Assert.Equal(
            stepsBefore + ",check:passed",
            await ScalarAsync($"SELECT string_agg(kind || ':' || coalesce(outcome, '-'), ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'"));
        Assert.Equal(
            "passed|passed",
            await ScalarAsync($"SELECT checks->'compile'->>'outcome' || '|' || (checks->'scenarios'->>'outcome') FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'check' ORDER BY ordinal DESC LIMIT 1"));
        Assert.Equal(draft.ToString("D"), await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    private static IEnumerable<string> PendingKinds(JsonObject document) => document["pending"]!.AsArray().Select(action => action!["kind"]!.GetValue<string>());

    public async ValueTask InitializeAsync()
    {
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

    // The draft needs the history of the application's folder, and the layer needs the module the application pins, as AgentAcceptingTests sets them.
    private void Configure(IWebHostBuilder builder, string folder)
    {
        _folder = folder;
        builder.UseSetting("Studio:RevisionsPath", _revisions);
        builder.UseSetting("Modules:Path", SampleModules.Path);
        builder.UseSetting("Extensions:Path", SamplePackages.Path);
    }

    private StudioPublishTests.RunningPublisher RunPublisher() =>
        StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));

    private static JsonObject Action(string id, string kind) => new() { ["id"] = id, ["kind"] = kind, ["next"] = null };

    // Sends a request that asked for auto-accept and claims it in working. The publish action makes its draft. A host with no checking step then lets the working step
    // read the supplier and write a scenario in that draft, and the request waits in checking. The test claims it there and only then gives it an engine state document,
    // because the old loop never claims a request that has one, see docs/reference/authoring-requests.md#durable-requests.
    private async Task<(Guid Id, Guid Draft, AuthoringRequestToWork Checking)> PublishAsync(HttpClient client, AuthoringRequestStore store, EngineActions actions)
    {
        using var sent = await StudioPublishTests.SendAsync(client, HttpMethod.Post, Url, Host, SendWithAutoAccept);
        Assert.Equal(HttpStatusCode.Accepted, sent.StatusCode);
        using var body = await StudioPublishTests.ReadAsync(sent);
        var id = Guid.Parse(body.RootElement.GetProperty("id").GetString()!);
        await ClearEngineStateAsync(_realm.SchemaConnection, id);
        await ScalarAsync($"UPDATE axis.authoring_requests SET state = 'working', plan = '{PlanJson}' WHERE id = '{id}' RETURNING 1");

        var request = await store.ClaimAsync(Tenant, ["working"], ClaimedBy, _lease, CancellationToken);
        Assert.Equal(id, request?.Id);
        var published = await actions.RunAsync(Tenant, request!, ClaimedBy, Action("a3.1", "publish"), CancellationToken);
        var draft = published.DraftId!.Value;
        Assert.Equal(draft.ToString("D"), published.Finished!["result"]!["change"]!["id"]!.GetValue<string>());
        Assert.Equal(draft.ToString("D"), await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Null(published.Step);

        // The test gives up its claim, so the host's working step claims the request and finds the stored draft.
        await ScalarAsync($"UPDATE axis.authoring_requests SET claimed_by = NULL, claimed_until = NULL WHERE id = '{id}' RETURNING 1");
        await using (var host = BuildAgent(_realm, new ScriptedModelAdapter(ReadAndWrite()), new RecordingHandler(_realm.Factory.Server.CreateHandler()), without: ["CheckingStep"]))
        {
            await host.StartAsync(CancellationToken);
            await WaitForAsync(() => ScalarAsync($"SELECT state FROM axis.authoring_requests WHERE id = '{id}'"), state => state == "checking", "The host did not work on the draft.");
            await host.StopAsync(CancellationToken);
        }

        var checking = await store.ClaimAsync(Tenant, ["checking"], ClaimedBy, _lease, CancellationToken);
        Assert.Equal(id, checking?.Id);
        Assert.True(await store.MoveToEngineAsync(Tenant, id, request => EngineStateDocument.FromRequest(request).ToJsonString(), CancellationToken));

        Assert.Equal(draft.ToString("D"), await ScalarAsync($"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'"));
        return (id, draft, checking!);
    }

    // Commits the next document of the request, which is its stored one with the state and the change the action left, and the step rows.
    private static async Task CommitAsync(AuthoringRequestStore store, Guid id, string state, Guid draft, params EngineStepRow[] steps)
    {
        var current = await store.ReadEngineStateAsync(Tenant, id, CancellationToken);
        var document = JsonNode.Parse(current!.Document!)!.AsObject();
        document["state"] = state;
        document["change"] = new JsonObject { ["id"] = draft.ToString("D"), ["version"] = "v1" };
        Assert.True(await store.CommitEngineAnswerAsync(Tenant, id, current.Revision, document.ToJsonString(), steps, cancellationToken: CancellationToken));
    }

    private static ModelAnswer[] ReadAndWrite() =>
    [
        ToolUse("read-1", "read_resource", $$"""{"application":"PurchaseRequests","id":"{{SupplierId}}"}""", 10, 5),
        ToolUse("write-1", "write_resource", ScenarioInput(), 10, 5),
        Answer("Done.", 1, 1),
    ];

    // Turns on the auto-accept of the application of the request, which the accept of a request that asked for auto-accept needs.
    private async Task AllowAutoAcceptAsync(Guid id) => await ScalarAsync(
        $"INSERT INTO axis.application_settings (application_id, auto_accept) SELECT application_id, true FROM axis.authoring_requests WHERE id = '{id}' "
        + "ON CONFLICT (application_id) DO UPDATE SET auto_accept = true");

    // The steps and the state, as the message of an assertion that fails.
    private Task<string> DescribeAsync(Guid id) =>
        ScalarAsync(
            $"SELECT 'state ' || (SELECT state FROM axis.authoring_requests WHERE id = '{id}') || ': ' || coalesce(string_agg(kind || ':' || coalesce(outcome, '-'), ',' ORDER BY ordinal), '') "
            + $"|| ' ' || coalesce((SELECT string_agg(kind || ':' || status || ' ' || coalesce(diagnostics::text, ''), '; ') FROM axis.publish_requests), '') FROM axis.authoring_request_steps WHERE request_id = '{id}'");

    private async Task<string> ScalarAsync(string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(_realm.SchemaConnection, sql, CancellationToken), System.Globalization.CultureInfo.InvariantCulture) ?? "";
}
