using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Axis.Admin;

namespace Axis.Integration.Tests;

/// <summary>
/// <see cref="TenantRealm"/> creates a tenant's realm in a real Keycloak with its display name, sessions of at most
/// 8 hours and four clients. The activation client has rights over providers and clients but not users, and the users
/// client has rights over users only, and both hold the default client scope <c>kc-admin-api</c>. A second run brings the realm in step and leaves one of each client. A server error from the identity provider
/// makes it read the realm again and repeat, up to three attempts, and any other failed status fails at once.
/// </summary>
public sealed class TenantRealmTests(KeycloakFixture keycloak) : IAsyncLifetime
{
    private static readonly TenantRealmSecrets _secrets = new("platform-secret-1", "activation-secret-1", "users-secret-1", "agent-secret-1");

    private readonly HttpClient _http = new();
    private readonly List<string> _realms = [];
    private Uri _baseAddress = null!;

    public async ValueTask InitializeAsync() => _baseAddress = await keycloak.BaseAddressAsync();

    public async ValueTask DisposeAsync()
    {
        var token = await TokenAsync("master", KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret);
        foreach (var realm in _realms)
        {
            using var response = await SendAsync(token, HttpMethod.Delete, $"admin/realms/{realm}");
            Assert.True(response.IsSuccessStatusCode || response.StatusCode == HttpStatusCode.NotFound,
                $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri} returned {(int)response.StatusCode} {response.StatusCode}.");
        }

        _http.Dispose();
    }

    [Fact]
    public async Task Creates_the_realm_with_its_display_name_session_limit_and_three_clients()
    {
        var realm = NewRealm();
        await EnsureAsync(realm, "Acme Corporation", _secrets);

        var token = await TokenAsync("master", KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret);
        var body = await GetJsonAsync(token, $"admin/realms/{realm}");
        Assert.Equal("Acme Corporation", body.GetProperty("displayName").GetString());
        var lifespan = body.GetProperty("ssoSessionMaxLifespan").GetInt32();
        Assert.InRange(lifespan, 1, TenantRealm.SessionMaxLifespanSeconds);
        var rememberMe = body.GetProperty("ssoSessionMaxLifespanRememberMe").GetInt32();
        Assert.InRange(rememberMe, 1, TenantRealm.SessionMaxLifespanSeconds);

        foreach (var clientId in new[] { "axis", "axis-activation", "axis-users", "axis-agent" })
        {
            Assert.Equal(1, await CountClientsAsync(token, realm, clientId));
        }
    }

    [Fact]
    public async Task The_activation_client_manages_clients_and_not_users()
    {
        var realm = NewRealm();
        await EnsureAsync(realm, "Acme Corporation", _secrets);
        var token = await TokenAsync(realm, "axis-activation", _secrets.Activation);

        using var users = await SendAsync(token, HttpMethod.Get, $"admin/realms/{realm}/users");
        using var clients = await SendAsync(token, HttpMethod.Get, $"admin/realms/{realm}/clients");

        Assert.Equal(HttpStatusCode.Forbidden, users.StatusCode);
        Assert.Equal(HttpStatusCode.OK, clients.StatusCode);
    }

    [Fact]
    public async Task The_users_client_manages_users_and_not_providers_or_clients()
    {
        var realm = NewRealm();
        await EnsureAsync(realm, "Acme Corporation", _secrets);
        var token = await TokenAsync(realm, "axis-users", _secrets.Users);

        var provider = new
        {
            alias = "company",
            providerId = "oidc",
            config = new Dictionary<string, string>
            {
                ["clientId"] = "x",
                ["clientSecret"] = "y",
                ["authorizationUrl"] = "https://idp.example.test/auth",
                ["tokenUrl"] = "https://idp.example.test/token",
            },
        };
        using var createProvider = await SendAsync(token, HttpMethod.Post, $"admin/realms/{realm}/identity-provider/instances", provider);
        using var createClient = await SendAsync(token, HttpMethod.Post, $"admin/realms/{realm}/clients", new { clientId = "other" });
        using var users = await SendAsync(token, HttpMethod.Get, $"admin/realms/{realm}/users");

        Assert.Equal(HttpStatusCode.Forbidden, createProvider.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, createClient.StatusCode);
        Assert.Equal(HttpStatusCode.OK, users.StatusCode);
    }

    [Fact]
    public async Task The_activation_and_users_clients_hold_the_admin_api_scope_as_a_default_client_scope()
    {
        var realm = NewRealm();
        await EnsureAsync(realm, "Acme Corporation", _secrets);

        var token = await TokenAsync("master", KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret);
        foreach (var clientId in new[] { TenantRealm.ActivationClientId, TenantRealm.UsersClientId })
        {
            var clients = await GetJsonAsync(token, $"admin/realms/{realm}/clients?clientId={clientId}");
            var uuid = clients[0].GetProperty("id").GetString();
            var scopes = await GetJsonAsync(token, $"admin/realms/{realm}/clients/{uuid}/default-client-scopes");
            Assert.Contains(scopes.EnumerateArray(), scope => scope.GetProperty("name").GetString() == TenantRealm.AdminApiScope);
        }
    }

    [Fact]
    public async Task A_realm_whose_identity_provider_has_no_admin_api_scope_fails_naming_the_step()
    {
        var realm = NewRealm();
        using var handler = new ScopesHidingHandler();

        var error = await Assert.ThrowsAnyAsync<InvalidOperationException>(() => EnsureWithAsync(handler, realm));

        Assert.Contains("add 'kc-admin-api' to the default client scopes", error.Message);
    }

    [Fact]
    public async Task A_second_run_updates_the_realm_and_leaves_one_of_each_client()
    {
        var realm = NewRealm();
        await EnsureAsync(realm, "Acme Corporation", _secrets);
        var renewed = new TenantRealmSecrets("platform-secret-2", "activation-secret-2", "users-secret-2", "agent-secret-2");
        await EnsureAsync(realm, "Acme Holdings", renewed);

        var token = await TokenAsync("master", KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret);
        var body = await GetJsonAsync(token, $"admin/realms/{realm}");
        Assert.Equal("Acme Holdings", body.GetProperty("displayName").GetString());
        foreach (var clientId in new[] { "axis", "axis-activation", "axis-users", "axis-agent" })
        {
            Assert.Equal(1, await CountClientsAsync(token, realm, clientId));
        }

        Assert.NotEmpty(await TokenAsync(realm, "axis-activation", renewed.Activation));
        Assert.NotEmpty(await TokenAsync(realm, "axis-users", renewed.Users));
        using var stale = await RequestTokenAsync(realm, "axis-activation", _secrets.Activation);
        Assert.Equal(HttpStatusCode.Unauthorized, stale.StatusCode);
    }

    [Fact]
    public async Task A_server_error_on_the_role_grant_reads_the_realm_again_and_completes()
    {
        var realm = NewRealm();
        using var handler = new GrantFailingHandler(HttpStatusCode.InternalServerError, 1);

        await EnsureWithAsync(handler, realm);

        var token = await TokenAsync(realm, "axis-activation", _secrets.Activation);
        using var clients = await SendAsync(token, HttpMethod.Get, $"admin/realms/{realm}/clients");
        Assert.Equal(HttpStatusCode.OK, clients.StatusCode);
        var master = await TokenAsync("master", KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret);
        foreach (var clientId in new[] { "axis", "axis-activation", "axis-users", "axis-agent" })
        {
            Assert.Equal(1, await CountClientsAsync(master, realm, clientId));
        }
    }

    [Fact]
    public async Task A_server_error_on_every_attempt_fails_after_three_attempts_naming_the_step()
    {
        var realm = NewRealm();
        using var handler = new GrantFailingHandler(HttpStatusCode.InternalServerError, int.MaxValue);

        var error = await Assert.ThrowsAnyAsync<InvalidOperationException>(() => EnsureWithAsync(handler, realm));

        Assert.Contains("grant the admin roles", error.Message);
        Assert.Contains("status 500", error.Message);
        Assert.Equal(3, handler.GrantRequests);
    }

    [Fact]
    public async Task A_forbidden_role_grant_fails_at_once_without_a_retry()
    {
        var realm = NewRealm();
        using var handler = new GrantFailingHandler(HttpStatusCode.Forbidden, int.MaxValue);

        var error = await Assert.ThrowsAnyAsync<InvalidOperationException>(() => EnsureWithAsync(handler, realm));

        Assert.Contains("status 403", error.Message);
        Assert.Equal(1, handler.GrantRequests);
    }

    private string NewRealm()
    {
        var realm = $"t{Guid.NewGuid():N}"[..16];
        _realms.Add(realm);
        return realm;
    }

    private Task EnsureAsync(string realm, string displayName, TenantRealmSecrets secrets) =>
        new TenantRealm(_http, new IdentityProviderAdmin(_baseAddress, KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret))
            .EnsureAsync(realm, displayName, secrets, new Dictionary<string, string>(), TestContext.Current.CancellationToken);

    private async Task EnsureWithAsync(HttpMessageHandler handler, string realm)
    {
        using var http = new HttpClient(handler, disposeHandler: false);
        await new TenantRealm(http, new IdentityProviderAdmin(_baseAddress, KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret))
            .EnsureAsync(realm, "Acme Corporation", _secrets, new Dictionary<string, string>(), TestContext.Current.CancellationToken);
    }

    private async Task<int> CountClientsAsync(string token, string realm, string clientId)
    {
        var clients = await GetJsonAsync(token, $"admin/realms/{realm}/clients?clientId={clientId}");
        return clients.GetArrayLength();
    }

    private async Task<JsonElement> GetJsonAsync(string token, string path)
    {
        using var response = await SendAsync(token, HttpMethod.Get, path);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>(TestContext.Current.CancellationToken);
    }

    private async Task<HttpResponseMessage> SendAsync(string token, HttpMethod method, string path, object? body = null)
    {
        using var request = new HttpRequestMessage(method, new Uri(_baseAddress, path));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }

        return await _http.SendAsync(request, TestContext.Current.CancellationToken);
    }

    private async Task<string> TokenAsync(string realm, string clientId, string secret)
    {
        using var response = await RequestTokenAsync(realm, clientId, secret);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(TestContext.Current.CancellationToken);
        return body.GetProperty("access_token").GetString()!;
    }

    private async Task<HttpResponseMessage> RequestTokenAsync(string realm, string clientId, string secret)
    {
        using var content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = clientId,
            ["client_secret"] = secret,
        });
        return await _http.PostAsync(new Uri(_baseAddress, $"realms/{realm}/protocol/openid-connect/token"), content, TestContext.Current.CancellationToken);
    }

    /// <summary>Answers the list of the realm's client scopes with an empty list, as an identity provider without the scope <c>kc-admin-api</c> does.</summary>
    private sealed class ScopesHidingHandler : DelegatingHandler
    {
        public ScopesHidingHandler() : base(new HttpClientHandler())
        {
        }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            if (request.Method == HttpMethod.Get && request.RequestUri!.AbsolutePath.EndsWith("/client-scopes", StringComparison.Ordinal))
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(Array.Empty<object>()) });
            }

            return base.SendAsync(request, cancellationToken);
        }
    }

    /// <summary>Answers the first <c>failures</c> role-grant requests with <c>status</c> without sending them on, and sends everything else on.</summary>
    private sealed class GrantFailingHandler(HttpStatusCode status, int failures) : DelegatingHandler(new HttpClientHandler())
    {
        private int _grantRequests;

        public int GrantRequests => _grantRequests;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            if (request.Method == HttpMethod.Post
                && request.RequestUri!.AbsolutePath.Contains("/role-mappings/clients/", StringComparison.Ordinal)
                && Interlocked.Increment(ref _grantRequests) <= failures)
            {
                return Task.FromResult(new HttpResponseMessage(status));
            }

            return base.SendAsync(request, cancellationToken);
        }
    }
}
