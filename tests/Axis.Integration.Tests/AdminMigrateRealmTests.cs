using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Axis.Admin;
using Axis.Processes.Storage;
using Axis.Tenancy.Platform;

namespace Axis.Integration.Tests;

/// <summary>
/// The <c>realm</c> step of <c>migrate</c> on a real Keycloak: it makes <c>kc-admin-api</c> a default client scope of
/// <c>axis-activation</c> and <c>axis-users</c> in a tenant realm made without it, which the admin API of Keycloak 26.8.2 and later asks of a token
/// (<c>docs/reference/administration.md#migrate</c>). A second run changes nothing, and a failed step fails only its tenant.
/// </summary>
public sealed class AdminMigrateRealmTests(KeycloakFixture keycloak, PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>, IAsyncLifetime
{
    private const string OldVersion = "20000101000000_Old";

    private static readonly string[] _steps = ["realm", "grants", "migrations", "grants", "role-check", "version"];

    private readonly HttpClientHandler _handler = new();
    private readonly List<string> _realms = [];
    private Uri _baseAddress = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync() => _baseAddress = await keycloak.BaseAddressAsync();

    public async ValueTask DisposeAsync()
    {
        using var http = new HttpClient(_handler, disposeHandler: false);
        var token = await TokenAsync(http, "master", KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret);
        foreach (var realm in _realms)
        {
            using var response = await SendAsync(http, token, HttpMethod.Delete, $"admin/realms/{realm}");
            Assert.True(response.IsSuccessStatusCode || response.StatusCode == HttpStatusCode.NotFound,
                $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri} returned {(int)response.StatusCode} {response.StatusCode}.");
        }

        _handler.Dispose();
    }

    [Fact]
    public async Task Migrate_gives_the_activation_and_users_clients_kc_admin_api_and_a_second_run_changes_nothing()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var id = NewTenantId(scenario);
        (await RunAsync(scenario, AdminScenario.CreateArgs(id, $"{id}.example.test"))).AssertExit(0);
        using var http = new HttpClient(_handler, disposeHandler: false);
        var admin = await TokenAsync(http, "master", KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret);

        // The realm of a tenant made before Keycloak 26.8.2: both clients lack the scope.
        var clients = new[] { TenantRealm.ActivationClientId, TenantRealm.UsersClientId };
        var uuids = new Dictionary<string, string>();
        foreach (var clientId in clients)
        {
            uuids[clientId] = await ClientUuidAsync(http, admin, id, clientId);
            using var scopes = await SendAsync(http, admin, HttpMethod.Get, $"admin/realms/{id}/client-scopes");
            var scopeId = (await scopes.Content.ReadFromJsonAsync<JsonElement>(CancellationToken)).EnumerateArray()
                .Single(scope => scope.GetProperty("name").GetString() == TenantRealm.AdminApiScope).GetProperty("id").GetString();
            using var removed = await SendAsync(http, admin, HttpMethod.Delete, $"admin/realms/{id}/clients/{uuids[clientId]}/default-client-scopes/{scopeId}");
            Assert.True(removed.IsSuccessStatusCode);
            Assert.DoesNotContain(TenantRealm.AdminApiScope, await DefaultScopesAsync(http, admin, id, uuids[clientId]));
        }

        var secret = AdminScenario.Cipher.Decrypt(id, TenantSecretFields.RealmUsersClientSecret, (await scenario.RowAsync(id)).RealmUsersClientSecret!).Reveal();
        using (var refused = await SendAsync(http, await TokenAsync(http, id, TenantRealm.UsersClientId, secret), HttpMethod.Get, $"admin/realms/{id}/users"))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, refused.StatusCode);
        }

        var first = await RunAsync(scenario, ["migrate", "--tenant", id]);

        first.AssertExit(0);
        Assert.Contains($"{id} realm ok", first.Output);
        var after = new Dictionary<string, string[]>();
        foreach (var clientId in clients)
        {
            after[clientId] = await DefaultScopesAsync(http, admin, id, uuids[clientId]);
            Assert.Contains(TenantRealm.AdminApiScope, after[clientId]);
        }

        using (var listed = await SendAsync(http, await TokenAsync(http, id, TenantRealm.UsersClientId, secret), HttpMethod.Get, $"admin/realms/{id}/users"))
        {
            Assert.Equal(HttpStatusCode.OK, listed.StatusCode);
        }

        var second = await RunAsync(scenario, ["migrate", "--tenant", id]);

        second.AssertExit(0);
        Assert.Contains($"{id} realm ok", second.Output);
        foreach (var clientId in clients)
        {
            Assert.Equal(after[clientId], await DefaultScopesAsync(http, admin, id, uuids[clientId]));
        }

        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task A_failed_realm_step_fails_only_that_tenant_and_exits_1()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var broken = NewTenantId(scenario);
        var sound = NewTenantId(scenario);
        foreach (var id in new[] { broken, sound })
        {
            (await RunAsync(scenario, AdminScenario.CreateArgs(id, $"{id}.example.test"))).AssertExit(0);
            await scenario.SetSchemaVersionAsync(id, OldVersion);
        }

        using var http = new HttpClient(_handler, disposeHandler: false);
        var admin = await TokenAsync(http, "master", KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret);
        using var deleted = await SendAsync(http, admin, HttpMethod.Delete, $"admin/realms/{broken}");
        Assert.True(deleted.IsSuccessStatusCode);

        var result = await RunAsync(scenario, ["migrate"]);

        result.AssertExit(1);
        var failed = Assert.Single(result.Output, line => line.StartsWith($"{broken} ", StringComparison.Ordinal));
        Assert.StartsWith($"{broken} realm failed: ", failed, StringComparison.Ordinal);
        Assert.Equal(OldVersion, (await scenario.RowAsync(broken)).SchemaVersion);
        Assert.Equal(
            _steps.Select(step => $"{sound} {step} ok"),
            result.Output.Where(line => line.StartsWith($"{sound} ", StringComparison.Ordinal)));
        Assert.Equal(TenantSchemaVersion.Current, (await scenario.RowAsync(sound)).SchemaVersion);

        await scenario.AssertNoSecretsAsync();
    }

    private string NewTenantId(AdminScenario scenario)
    {
        var id = scenario.NewTenantId();
        _realms.Add(id);
        return id;
    }

    private Task<AdminResult> RunAsync(AdminScenario scenario, string[] args) =>
        scenario.RunAsync(
            args,
            identityProvider: _handler,
            extra: new Dictionary<string, string?>
            {
                ["IdentityProvider:Url"] = _baseAddress.ToString(),
                ["IdentityProvider:AdminClientId"] = KeycloakFixture.AdminClientId,
                ["IdentityProvider:AdminClientSecret"] = KeycloakFixture.AdminClientSecret,
            });

    private async Task<string> ClientUuidAsync(HttpClient http, string token, string realm, string clientId)
    {
        using var response = await SendAsync(http, token, HttpMethod.Get, $"admin/realms/{realm}/clients?clientId={clientId}");
        var clients = await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken);
        return clients.EnumerateArray().Single().GetProperty("id").GetString()!;
    }

    private async Task<string[]> DefaultScopesAsync(HttpClient http, string token, string realm, string clientUuid)
    {
        using var response = await SendAsync(http, token, HttpMethod.Get, $"admin/realms/{realm}/clients/{clientUuid}/default-client-scopes");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var scopes = await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken);
        return [.. scopes.EnumerateArray().Select(scope => scope.GetProperty("name").GetString()!).Order(StringComparer.Ordinal)];
    }

    private async Task<string> TokenAsync(HttpClient http, string realm, string clientId, string secret)
    {
        using var content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = clientId,
            ["client_secret"] = secret,
        });
        using var response = await http.PostAsync(new Uri(_baseAddress, $"realms/{realm}/protocol/openid-connect/token"), content, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken);
        return body.GetProperty("access_token").GetString()!;
    }

    private async Task<HttpResponseMessage> SendAsync(HttpClient http, string token, HttpMethod method, string path)
    {
        using var request = new HttpRequestMessage(method, new Uri(_baseAddress, path));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await http.SendAsync(request, CancellationToken);
    }
}
