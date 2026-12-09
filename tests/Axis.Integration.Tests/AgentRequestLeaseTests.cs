using System.Collections.Concurrent;
using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Data.Engine;
using Axis.Server.Tests;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using static Axis.Integration.Tests.AgentPlanningTests;
using static Axis.Integration.Tests.AgentWorkingTests;
using static Axis.Integration.Tests.AuthoringRealm;
using static Axis.Integration.Tests.EngineTurnRunAgentTests;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent host's fair share across tenants and its lease renewal run on the engine turn with the real <c>nexkit-engine serve</c>, see
/// <c>docs/reference/authoring-requests.md#durable-requests</c>. The realm serves two tenants, each on its own database and host, so a started agent host runs a real work loop
/// over both. A short request of tenant <c>a</c>, which needs only its plan, reaches <c>awaitingApproval</c> before the long, approved request of tenant <c>b</c> has
/// carried out three actions (cancel, implement and publish), which the engine calls the host made show in their order, not in elapsed time ("Fair use"). A model
/// session that runs past its first lease by the database clock still holds its claim when it ends, and its commit takes the request to <c>awaitingApproval</c>
/// ("Claimed with a lease"). The tests of the old loop's own mechanics are gone. The rules that are still documented are covered on the engine turn: a lost lease and a
/// stop in a model call by <c>EngineTurnRunAgentTests.A_host_that_stops_in_a_model_call_…</c>, a stale revision by
/// <c>AuthoringRequestEngineStateTests.A_commit_from_a_stale_revision_changes_no_document_column_or_step_row</c>, and a claim freed after each action by the consistency check of
/// the full-request test of <c>EngineTurnRunAgentTests</c>.
/// </summary>
public sealed class AgentRequestLeaseTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private const string Summary = "Purchases get a cost centre.";
    private const string Title = "Add a cost centre";

    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-agent-lease-revisions-").FullName;
    private AuthoringRealm _realm = null!;
    private Uri _engineAddress = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_short_request_of_one_tenant_reaches_awaitingApproval_before_the_long_request_of_another_tenant_has_carried_out_three_actions()
    {
        using var http = new HttpClient();
        var recording = new RecordingTransport(new EngineHttpTransport(http, _engineAddress));
        var settings = _realm.SecondAgentSettings();
        settings["Ai:EngineUrl"] = _engineAddress.ToString();

        // Tenant b has a request that its author approved: the engine's next action is the cancel of the plan session, then the implement session and the publish.
        using var clientB = await _realm.SignInAsync(SecondHost);
        var idB = await SendAsync(clientB, SecondHost);
        await using (var planner = BuildAgent(
            _realm,
            new ScriptedModelAdapter([Plan(Summary, inputTokens: 100, outputTokens: 20, title: Title)]),
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            settings))
        {
            Assert.Equal([true], await RunTurnsAsync(planner.Services.GetRequiredService<EngineTurn>(), tenant: SecondTenant));
        }

        await ApproveRouteAsync(clientB, idB, SecondHost);
        Assert.Equal("cancel", ActionName(NextAction(await DocumentOfBAsync(idB))!));

        // Tenant a has a request that needs only its plan. One scripted model serves both tenants, because the cancel of tenant b calls no model.
        using var clientA = await _realm.SignInAsync();
        var idA = await SendAsync(clientA);
        var script = new ScriptedModelAdapter(
        [
            Plan(Summary, inputTokens: 100, outputTokens: 20, title: Title),
            ToolUse("write-2", "write_resource", ScenarioInput(), 40, 6),
            Answer("Done.", 10, 1),
        ]);
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            settings,
            moveOpenRequests: true,
            configure: services => services.Replace(ServiceDescriptor.Singleton<IEngineTransport>(recording)));
        await host.StartAsync(CancellationToken);

        // The host's work loop gives each tenant one action in turn. The test stops it when tenant b has carried out three actions.
        await Polling.WaitForAsync(
            () => recording.Steps.Count(step => step.Item == idB && step.Kind == "actionFinished"),
            finished => finished >= 3,
            "The host did not carry out three actions of the request of tenant b.",
            TimeSpan.FromSeconds(120));
        await host.StopAsync(CancellationToken);

        var steps = recording.Steps;
        var awaitingA = steps.FindIndex(step => step.Item == idA && step.State == "awaitingApproval");
        var finishedOfB = Enumerable.Range(0, steps.Count).Where(index => steps[index].Item == idB && steps[index].Kind == "actionFinished").ToList();
        var thirdOfB = finishedOfB.Count >= 3 ? finishedOfB[2] : -1;
        Assert.True(awaitingA >= 0, "The request of tenant a did not reach awaitingApproval.");
        Assert.True(thirdOfB >= 0, "The request of tenant b did not carry out three actions.");
        Assert.True(awaitingA < thirdOfB, $"Tenant a reached awaitingApproval at call {awaitingA}, and tenant b finished its third action at call {thirdOfB}.");
        Assert.Equal("awaitingApproval", await ScalarAsync(_realm.SchemaConnection, $"SELECT state FROM axis.authoring_requests WHERE id = '{idA}'"));
        Assert.Contains("work", (await ScalarAsync(_realm.SecondSchemaConnection, $"SELECT string_agg(kind, ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{idB}'")).Split(','));
    }

    [Fact]
    public async Task A_model_session_that_outlasts_its_first_lease_still_holds_the_claim_at_its_end_and_its_commit_takes_the_request_to_awaitingApproval()
    {
        using var client = await _realm.SignInAsync();
        var keyFile = Path.Combine(_revisions, "key");
        await File.WriteAllTextAsync(keyFile, "sk-installation-9901234567890\n", CancellationToken);
        var lease = new AuthoringLoopOptions(TimeSpan.FromSeconds(3), TimeSpan.FromMilliseconds(100));
        var slow = new OutlastingModelHandler(sql => ScalarAsync(_realm.SchemaConnection, sql), lease.Lease);
        await using var host = BuildAgent(
            _realm,
            script: null,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            BindingSettings(_engineAddress, keyFile),
            options: lease,
            configure: services => services.AddHttpClient(ModelAdapters.HttpClientName).ConfigurePrimaryHttpMessageHandler(() => slow));
        var id = await SendAsync(client);

        // The session runs past its first lease. The host renews the claim while the session runs, so the claim still holds at its end.
        Assert.Equal([true], await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>()));

        Assert.NotEqual("-", slow.ClaimedBefore);
        Assert.Equal($"true|{slow.ClaimedBefore}", slow.ClaimAtEnd);
        Assert.Equal("awaitingApproval|awaitingApproval", await ScalarAsync(_realm.SchemaConnection, $"SELECT state || '|' || (engine_state->>'state') FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("plan:-:7", await ScalarAsync(_realm.SchemaConnection, $"SELECT string_agg(kind || ':' || coalesce(outcome, '-') || ':' || tokens, ',' ORDER BY ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}'"));
        Assert.Equal("-", await ScalarAsync(_realm.SchemaConnection, $"SELECT coalesce(claimed_by, '-') FROM axis.authoring_requests WHERE id = '{id}'"));
    }

    public async ValueTask InitializeAsync()
    {
        _engineAddress = await engine.BaseAddressAsync();
        _realm = new AuthoringRealm(
            keycloak, database, engine, configure: (builder, _) => EngineServerSettings(builder, _revisions, _engineAddress), secondTenant: true);
        await _realm.InitializeAsync();
        await PrepareTenantDatabaseAsync(_realm.SchemaConnection);
        await PrepareTenantDatabaseAsync(_realm.SecondSchemaConnection);
    }

    public async ValueTask DisposeAsync()
    {
        await _realm.DisposeAsync();
        Directory.Delete(_revisions, recursive: true);
    }

    private async Task<JsonObject> DocumentOfBAsync(Guid id) =>
        JsonNode.Parse(await ScalarAsync(_realm.SecondSchemaConnection, $"SELECT engine_state::text FROM axis.authoring_requests WHERE id = '{id}'"))!.AsObject();

    // The rows are read as the superuser of the container, which names the database through the connection string.
    private static async Task<string> ScalarAsync(string connectionString, string sql) =>
        Convert.ToString(await PostgreSqlServer.AdminScalarAsync(connectionString, sql, CancellationToken), System.Globalization.CultureInfo.InvariantCulture) ?? "";

    // The engine over HTTP, which records each step call after the engine answered it: the event's item and kind, and the state of the document that the engine gave back.
    private sealed class RecordingTransport(IEngineTransport inner) : IEngineTransport
    {
        private readonly ConcurrentQueue<(Guid Item, string Kind, string State)> _steps = new();

        public List<(Guid Item, string Kind, string State)> Steps => [.. _steps];

        public async Task<string> SendAsync(string callName, string requestJson, CancellationToken cancellationToken)
        {
            var answer = await inner.SendAsync(callName, requestJson, cancellationToken);
            if (callName == "step")
            {
                var sent = JsonNode.Parse(requestJson)!["event"]!;
                _steps.Enqueue((Guid.Parse(sent["item"]!.GetValue<string>()), sent["kind"]!.GetValue<string>(), JsonNode.Parse(answer)!["state"]!["state"]!.GetValue<string>()));
            }

            return answer;
        }
    }

    // A model endpoint that holds its answer until the database clock passes the lease that the request's claim began with, reads the claim then, and answers a valid plan.
    private sealed class OutlastingModelHandler(Func<string, Task<string>> scalar, TimeSpan lease) : HttpMessageHandler
    {
        public string? ClaimedBefore { get; private set; }

        public string? ClaimAtEnd { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            ClaimedBefore = await scalar("SELECT coalesce(claimed_by, '-') FROM axis.authoring_requests");
            var started = await scalar("SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US')");
            await Polling.WaitForAsync(
                () => scalar($"SELECT (clock_timestamp() > '{started}'::timestamp AT TIME ZONE 'UTC' + make_interval(secs => {lease.TotalSeconds.ToString(System.Globalization.CultureInfo.InvariantCulture)}))::text"),
                passed => passed == "true",
                "The model session did not outlast its first lease by the database clock.");
            ClaimAtEnd = await scalar("SELECT (claimed_until > clock_timestamp())::text || '|' || coalesce(claimed_by, '-') FROM axis.authoring_requests");
            var answer = new JsonObject
            {
                ["content"] = new JsonArray(new JsonObject
                {
                    ["type"] = "tool_use",
                    ["id"] = "plan-1",
                    ["name"] = "propose_plan",
                    ["input"] = PlanInput(Summary, Title),
                }),
                ["stop_reason"] = "tool_use",
                ["usage"] = new JsonObject { ["input_tokens"] = 3, ["output_tokens"] = 4 },
            };
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(answer.ToJsonString(), Encoding.UTF8, "application/json") };
        }
    }
}
