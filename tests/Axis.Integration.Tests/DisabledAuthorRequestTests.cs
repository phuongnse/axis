using System.Net;
using Axis.Agent.Engine;
using Axis.Agent.Models;
using Axis.Data.Engine;
using Axis.Hosting.Problems;
using Axis.Server.Authentication;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using static Axis.Integration.Tests.AgentPlanningTests;
using static Axis.Integration.Tests.AuthoringRealm;
using static Axis.Integration.Tests.EngineTurnRunAgentTests;

namespace Axis.Integration.Tests;

/// <summary>
/// An administrator disables an author through <c>POST /api/users/{id}/disable</c>, and each of the author's requests that has not ended fails with the outcome
/// <c>authorDisabled</c> at once, in its row and its state document, with one step of that outcome, no refresh token and no claim, whatever the request waits for.
/// An <c>accepted</c> request stays as it was, and no agent host turn claims a stopped request or calls the model for it, see
/// <c>docs/reference/authoring-requests.md#states</c> and <c>docs/reference/authoring-request-engine.md#events</c>. A disable that is refused for an old login stops nothing,
/// and a disable that cannot reach the engine answers <c>503</c> and changes nothing, so the author keeps their sessions and a second disable runs the whole command, see
/// <c>docs/reference/user-administration.md#disabled-users</c>.
/// </summary>
public sealed class DisabledAuthorRequestTests(KeycloakFixture keycloak, PostgreSqlFixture database, NexKitEngineFixture engine) : IAsyncLifetime, IClassFixture<PostgreSqlFixture>
{
    private const string Administrator = "administrator";
    private const string Summary = "Purchases get a cost centre.";

    private readonly string _revisions = Directory.CreateTempSubdirectory("axis-disabled-author-revisions-").FullName;
    private AuthoringRealm _realm = null!;
    private Uri _engineAddress = null!;
    private volatile bool _engineDown;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Disabling_an_author_fails_each_open_request_with_authorDisabled_frees_its_claim_and_leaves_an_accepted_request_and_the_model_alone()
    {
        using var client = await _realm.SignInAsync();
        var (working, accepted, waiting) = await PlanThreeAsync(client);
        await ApproveRouteAsync(client, working);
        await ScalarAsync(_realm.SchemaConnection, $"UPDATE axis.authoring_requests SET state = 'accepted', finished_at = now(), refresh_token = NULL WHERE id = '{accepted}'");
        await ScalarAsync(_realm.SchemaConnection, $"UPDATE axis.authoring_requests SET claimed_by = 'other-host', claimed_until = now() + interval '10 minutes' WHERE id = '{working}'");
        Assert.Equal("working|working", await RowAndDocumentAsync(_realm.SchemaConnection, working));
        Assert.Equal("awaitingApproval|awaitingApproval", await RowAndDocumentAsync(_realm.SchemaConnection, waiting));
        var acceptedBefore = await HeldAsync(accepted);

        using var disabled = await DisableAsync(authenticatedMinutesAgo: 0);

        Assert.Equal(HttpStatusCode.NoContent, disabled.StatusCode);
        foreach (var (id, kind) in new[] { (working, "work"), (waiting, "plan") })
        {
            Assert.Equal("failed|failed", await RowAndDocumentAsync(_realm.SchemaConnection, id));
            Assert.Contains("stopped-authorDisabled", await ScalarAsync(_realm.SchemaConnection, $"SELECT engine_state->>'recentEvents' FROM axis.authoring_requests WHERE id = '{id}'"));
            Assert.EndsWith($"{kind}:authorDisabled:0", await StepsAsync(_realm.SchemaConnection, id), StringComparison.Ordinal);
            Assert.Equal(
                "true|true|true",
                await ScalarAsync(
                    _realm.SchemaConnection,
                    $"SELECT (refresh_token IS NULL) || '|' || (finished_at IS NOT NULL) || '|' || (claimed_by IS NULL AND claimed_until IS NULL) FROM axis.authoring_requests WHERE id = '{id}'"));
        }

        Assert.Equal(acceptedBefore, await HeldAsync(accepted));
        var script = new ScriptedModelAdapter([]);
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        Assert.False(await host.Services.GetRequiredService<EngineTurn>().RunTurnAsync(Tenant, CancellationToken));
        Assert.Empty(script.Calls);
    }

    [Fact]
    public async Task A_disable_that_is_refused_for_an_old_login_leaves_the_authors_request_working_with_its_refresh_token()
    {
        using var client = await _realm.SignInAsync();
        var id = await WorkingAsync(client);

        using var refused = await DisableAsync(authenticatedMinutesAgo: 6);

        Assert.Equal(HttpStatusCode.Forbidden, refused.StatusCode);
        Assert.Equal("working|working", await RowAndDocumentAsync(_realm.SchemaConnection, id));
        Assert.Equal("false", await ScalarAsync(_realm.SchemaConnection, $"SELECT (refresh_token IS NULL)::text FROM axis.authoring_requests WHERE id = '{id}'"));
        Assert.Equal("plan:-:0", await StepsAsync(_realm.SchemaConnection, id));
    }

    [Fact]
    public async Task A_disable_that_cannot_reach_the_engine_answers_503_and_changes_nothing_and_a_second_disable_runs_the_whole_command()
    {
        using var client = await _realm.SignInAsync();
        var id = await WorkingAsync(client);

        _engineDown = true;
        using var failed = await DisableAsync(authenticatedMinutesAgo: 0);

        using (await RecordApiFixture.ReadProblemAsync(failed, ProblemTypes.TemporarilyUnavailable))
        {
        }

        Assert.Equal("0", await ScalarAsync(_realm.SchemaConnection, "SELECT count(*) FROM axis.audit_records WHERE action = 'user.disabled'"));
        Assert.Equal("working|working", await RowAndDocumentAsync(_realm.SchemaConnection, id));

        // The person is not disabled and keeps their session, so the administrator can run disable again from the page.
        using (var stillSignedIn = await client.GetAsync(new Uri(AuthoringRealm.Url, UriKind.Relative), CancellationToken))
        {
            Assert.Equal(HttpStatusCode.OK, stillSignedIn.StatusCode);
        }

        _engineDown = false;
        using var again = await DisableAsync(authenticatedMinutesAgo: 0);

        Assert.Equal(HttpStatusCode.NoContent, again.StatusCode);
        Assert.Equal("1", await ScalarAsync(_realm.SchemaConnection, "SELECT count(*) FROM axis.audit_records WHERE action = 'user.disabled'"));
        Assert.Equal("failed|failed", await RowAndDocumentAsync(_realm.SchemaConnection, id));
        Assert.EndsWith("work:authorDisabled:0", await StepsAsync(_realm.SchemaConnection, id), StringComparison.Ordinal);
        using var ended = await client.GetAsync(new Uri(AuthoringRealm.Url, UriKind.Relative), CancellationToken);
        Assert.Equal(HttpStatusCode.Unauthorized, ended.StatusCode);
    }

    public async ValueTask InitializeAsync()
    {
        _engineAddress = await engine.BaseAddressAsync();
        _realm = new AuthoringRealm(keycloak, database, engine, configure: Configure);
        await _realm.InitializeAsync();
        await PrepareTenantDatabaseAsync(_realm.SchemaConnection);
    }

    public async ValueTask DisposeAsync()
    {
        await _realm.DisposeAsync();
        Directory.Delete(_revisions, recursive: true);
    }

    // The server reaches the engine, and a person with the administrator role may disable. The engine's transport fails while a test sets the flag, so the send route still works.
    private void Configure(IWebHostBuilder builder, string folder)
    {
        EngineServerSettings(builder, _revisions, _engineAddress);
        builder.UseSetting($"Tenants:{Tenant}:Oidc:UsersClientSecret", "users-secret-1");
        builder.UseSetting("Users:AdministratorRole", Administrator);
        builder.ConfigureTestServices(services =>
        {
            services.AddSingleton<IStartupFilter, UserCommandTests.SessionStartupFilter>();
            services.RemoveAll<IEngineTransport>();
            services.AddSingleton<IEngineTransport>(provider => new SwitchedTransport(
                new EngineHttpTransport(provider.GetRequiredService<IHttpClientFactory>().CreateClient(EngineHttpTransport.HttpClientName), provider.GetRequiredService<EngineSettings>().EngineUrl),
                () => _engineDown));
        });
    }

    // Sends three requests and runs the turns that plan them, so each waits in awaitingApproval with its refresh token. The first and the second are the oldest.
    private async Task<(Guid First, Guid Second, Guid Third)> PlanThreeAsync(HttpClient client)
    {
        var first = await SendAsync(client);
        var second = await SendAsync(client);
        var third = await SendAsync(client);
        var script = new ScriptedModelAdapter([Plan(Summary), Plan(Summary), Plan(Summary)]);
        await using var host = BuildAgent(
            _realm,
            script,
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() });
        Assert.Equal([true, true, true], await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>()));
        return (first, second, third);
    }

    // One request that is approved and so waits in working for its session, with no turn run.
    private async Task<Guid> WorkingAsync(HttpClient client)
    {
        var id = await SendAsync(client);
        await using (var host = BuildAgent(
            _realm,
            new ScriptedModelAdapter([Plan(Summary)]),
            new RecordingHandler(_realm.Factory.Server.CreateHandler()),
            new Dictionary<string, string?> { ["Ai:EngineUrl"] = _engineAddress.ToString() }))
        {
            Assert.Equal([true], await RunTurnsAsync(host.Services.GetRequiredService<EngineTurn>()));
        }

        await ApproveRouteAsync(client, id);
        Assert.Equal("working|working", await RowAndDocumentAsync(_realm.SchemaConnection, id));
        return id;
    }

    // The state, the engine revision, the number of steps and the end time, as one text.
    private Task<string> HeldAsync(Guid id) =>
        ScalarAsync(
            _realm.SchemaConnection,
            $"SELECT state || '|' || engine_revision || '|' || (SELECT count(*) FROM axis.authoring_request_steps WHERE request_id = '{id}') || '|' || finished_at::text FROM axis.authoring_requests WHERE id = '{id}'");

    // Disables the author as an administrator whose login at the identity provider was that many minutes ago.
    private async Task<HttpResponseMessage> DisableAsync(int authenticatedMinutesAgo)
    {
        using var client = _realm.Factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri($"http://{Host}"),
            AllowAutoRedirect = false,
            HandleCookies = false,
        });
        using var session = await client.GetAsync(
            new Uri($"/test/session?user={Administrator}&role={Administrator}&authenticatedMinutesAgo={authenticatedMinutesAgo}", UriKind.Relative), CancellationToken);
        Assert.Equal(HttpStatusCode.NoContent, session.StatusCode);
        var prefix = $"{Session.Scheme}=";
        var cookie = session.Headers.GetValues("Set-Cookie").Single(value => value.StartsWith(prefix, StringComparison.Ordinal)).Split(';')[0];

        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri($"/api/users/{_realm.UserId}/disable", UriKind.Relative));
        request.Headers.Add("X-Axis-Csrf", "1");
        request.Headers.Add("Cookie", cookie);
        return await client.SendAsync(request, CancellationToken);
    }

    // The engine over HTTP, except that every call fails as an engine that cannot be reached does while the flag is set.
    private sealed class SwitchedTransport(IEngineTransport inner, Func<bool> down) : IEngineTransport
    {
        public async Task<string> SendAsync(string callName, string requestJson, CancellationToken cancellationToken) =>
            down() ? throw new EngineCallException(callName, "The engine could not be reached.") : await inner.SendAsync(callName, requestJson, cancellationToken);
    }
}
