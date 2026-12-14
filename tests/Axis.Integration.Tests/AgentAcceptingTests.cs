using Axis.Agent;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Configuration.Diagnostics;
using Axis.Configuration.Tests;
using Axis.Processes.Storage;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using static Axis.Integration.Tests.AgentPlanningTests;
using static Axis.Integration.Tests.AuthoringRealm;
using static Axis.Integration.Tests.EngineTurnRunAgentTests;

namespace Axis.Integration.Tests;

/// <summary>
/// The agent's accept of a request runs on NexKit's engine turn, as production runs it, with the send route, the approve route and the real <c>nexkit-engine serve</c>. The
/// engine asks for the agent's accept after a passing review when the application and the request allow auto-accept, and the turn carries it out with no model call, see
/// <c>docs/reference/authoring-requests.md#states</c> (Accepting by the agent, Plans need approval) and <c>docs/reference/authoring-request-engine.md#actions</c>. These tests
/// cover the denied cases: an accept that <c>accept_draft</c> refuses at its gate, because the application's auto-accept is off or the newest review has an open blocking
/// finding, which the agent host's client gets as a tool error and records as <c>refused</c>, see <c>docs/reference/authoring-requests.md#accepting</c> (the gate), and which
/// leaves the request <c>ready</c> with its token and no second ask, an accept that does not end in time, which stops the request <c>failed</c> with the outcome <c>notAccepted</c> and keeps its draft, and a request that asked for
/// auto-accept, which waits in <c>awaitingApproval</c> until its author approves it. The conflict, success and claim rules are covered by the engine tests, see <c>docs/reference/authoring-requests.md#durable-requests</c>: <c>EngineActionTests.An_accept_that_meets_a_conflict_…</c>, <c>EngineTurnRunAgentTests.An_agent_accept_of_a_draft_whose_version_is_its_tip_…</c> and
/// <c>EngineTurnRunAgentTests.A_full_request_runs_from_send_to_accepted_…</c>.
/// </summary>
public sealed class AgentAcceptingTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private const string SendWithAutoAccept = """{ "text": "Add a cost centre to every purchase request.", "autoAccept": true }""";

    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-agent-accepting-revisions-").FullName;
    private AuthoringRealm _realm = null!;
    private Uri _engineAddress = null!;
    private string _folder = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Theory]
    [InlineData("auto-accept off")]
    [InlineData("open blocking finding")]
    public async Task An_agent_accept_refused_at_the_gate_leaves_the_request_ready_with_one_refused_step_its_token_and_no_further_claim(string refusal)
    {
        using var client = await _realm.SignInAsync();
        var conn = _realm.SchemaConnection;
        await using var publisher = RunPublisher();
        await using var host = BuildHost(ReadyScript());
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn, SendWithAutoAccept);
        await SetAutoAcceptAsync(conn, id, true);
        await ApproveAndWorkAsync(conn, client, turn, id, stopBeforeAccept: true);
        // The review passed with auto-accept on, so the agent's accept is pending.
        Assert.Equal("ready|accepting", await RowAndDocumentAsync(conn, id));

        // A gate rule breaks before the turn that carries out the accept, so accept_draft refuses it.
        if (refusal == "auto-accept off")
        {
            await SetAutoAcceptAsync(conn, id, false);
        }
        else
        {
            const string Review =
                """{"review":{"outcome":"passed","summary":"s","findings":[],"criteria":[],"checklist":[],"open":[{"severity":"blocking","text":"t","file":null,"path":null}]}}""";
            await ScalarAsync(
                conn,
                $"UPDATE axis.authoring_request_steps SET checks = '{Review}'::jsonb WHERE request_id = '{id}' AND kind = 'review' AND ordinal = (SELECT max(ordinal) FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'review')");
        }

        await RunTurnsAsync(turn);

        Assert.Equal("1:refused", await ScalarAsync(conn, $"SELECT count(*) || ':' || coalesce(string_agg(outcome, ','), '') FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'accept'"));
        Assert.Equal("ready|ready", await RowAndDocumentAsync(conn, id));
        // The request keeps its token and no claim, so the author can still accept or drop it.
        Assert.Equal("true", await ScalarAsync(conn, $"SELECT (refresh_token IS NOT NULL AND claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("0", await ScalarAsync(conn, "SELECT count(*) FROM axis.publish_requests WHERE kind = 'accept'"));

        // The turn asks again for nothing, so no later turn claims the request and the document and its claim do not change.
        var held = await HeldStateAsync(conn, id);
        Assert.False(await turn.RunTurnAsync(Tenant, CancellationToken));
        Assert.Equal(held, await HeldStateAsync(conn, id));
    }

    [Fact]
    public async Task An_agent_accept_that_does_not_end_in_time_writes_one_notAccepted_step_and_ends_the_request_failed_with_its_draft_and_no_token()
    {
        using var client = await _realm.SignInAsync();
        var conn = _realm.SchemaConnection;
        var publisher = RunPublisher();
        await using var host = BuildHost(ReadyScript());
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn, SendWithAutoAccept);
        await SetAutoAcceptAsync(conn, id, true);
        await ApproveAndWorkAsync(conn, client, turn, id, stopBeforeAccept: true);
        Assert.Equal("ready|accepting", await RowAndDocumentAsync(conn, id));
        var draft = await ScalarAsync(conn, $"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'");

        // The publisher stops before the accept, so the accept request is never answered. The accepting host polls only twice, 100 ms apart, and the accept does not end.
        await publisher.DisposeAsync();
        await using var impatient = BuildHost(
            new ScriptedModelAdapter([]),
            services => services.Replace(ServiceDescriptor.Singleton(new CheckingOptions(TimeSpan.FromMilliseconds(100), 2))));
        await RunTurnsAsync(impatient.Services.GetRequiredService<EngineTurn>());

        Assert.Equal("1:notAccepted", await ScalarAsync(conn, $"SELECT count(*) || ':' || coalesce(string_agg(outcome, ','), '') FROM axis.authoring_request_steps WHERE request_id = '{id}' AND kind = 'accept'"));
        Assert.Equal("failed|failed", await RowAndDocumentAsync(conn, id));
        Assert.Equal(draft, await ScalarAsync(conn, $"SELECT draft_id FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("true", await ScalarAsync(conn, $"SELECT (refresh_token IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("0", await ScalarAsync(conn, "SELECT count(*) FROM axis.publish_requests WHERE kind = 'accept' AND status = 'succeeded'"));
        Assert.DoesNotContain(
            DiagnosticCodes.AcceptConflict,
            await ScalarAsync(conn, "SELECT coalesce(string_agg(diagnostics::text, ' '), '') FROM axis.publish_requests WHERE kind = 'accept'"),
            StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_request_that_asked_for_auto_accept_in_an_application_that_allows_it_is_not_claimed_in_awaitingApproval_until_the_approve_route()
    {
        using var client = await _realm.SignInAsync();
        var conn = _realm.SchemaConnection;
        var script = ReadyScript();
        await using var host = BuildHost(script);
        var turn = host.Services.GetRequiredService<EngineTurn>();
        var id = await SendAndPlanAsync(client, turn, SendWithAutoAccept);
        // The request and its application both allow auto-accept, so only the approval moves the request.
        await SetAutoAcceptAsync(conn, id, true);
        Assert.Equal("awaitingApproval|awaitingApproval", await RowAndDocumentAsync(conn, id));
        Assert.Equal("true", await ScalarAsync(conn, $"SELECT (claimed_by IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));

        var held = await HeldStateAsync(conn, id);
        Assert.False(await turn.RunTurnAsync(Tenant, CancellationToken));
        Assert.Equal(held, await HeldStateAsync(conn, id));

        await ApproveRouteAsync(client, id);
        // The first turn after the approval is the engine's cancel of the plan session, which calls no model.
        Assert.True(await turn.RunTurnAsync(Tenant, CancellationToken));
        Assert.Equal("working|working", await RowAndDocumentAsync(conn, id));
        // Only the plan session called the model, and the approval's cancel calls none.
        Assert.Single(script.Calls);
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

    // The draft needs the history of the application's folder, and the layer needs the module the application pins, as EngineActionTests sets them. The server also reaches
    // the engine, which the approve route needs.
    private void Configure(IWebHostBuilder builder, string folder)
    {
        _folder = folder;
        builder.UseSetting("Studio:RevisionsPath", _revisions);
        builder.UseSetting("Modules:Path", SampleModules.Path);
        builder.UseSetting("Extensions:Path", SamplePackages.Path);
        builder.UseSetting("Ai:EngineUrl", _engineAddress.ToString());
    }

    // An agent host that runs the move of open requests, as production does, and is built and not started, so only the test's turns run.
    private WebApplication BuildHost(ScriptedModelAdapter script, Action<IServiceCollection>? configure = null) =>
        BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() },
            configure: configure);

    private StudioPublishTests.RunningPublisher RunPublisher() =>
        StudioPublishTests.RunPublisher(Tenant, Host, _realm.SchemaConnection, studio: (_folder, _revisions));
}
