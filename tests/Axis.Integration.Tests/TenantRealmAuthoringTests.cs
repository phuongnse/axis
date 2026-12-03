using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Web;
using Axis.Admin;
using Axis.Server.Tests;
using Axis.Tenancy;
using Axis.Tenancy.Realms;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Axis.Integration.Tests;

/// <summary>
/// The realm that <see cref="TenantRealm"/> makes in a real Keycloak lets an outside MCP client sign a person in and call <c>/mcp</c>
/// (<c>docs/reference/mcp-server.md#sign-in</c>): a public client gets a token for <c>https://localhost/mcp</c> through the code flow with
/// PKCE <c>S256</c> and the scope <c>axis:authoring</c>, the realm refuses an authorization request without the challenge, access tokens last 5 minutes,
/// a refresh token works once, and the <c>resource</c> parameter of RFC 8707 does not change the audience. An outside client registers itself at the realm
/// without a token (<c>docs/reference/mcp-server.md#client-registration</c>): it becomes a public client that requires consent, the consent screen names it,
/// and the realm refuses a registration of a confidential client, of the implicit or password flow, of an <c>http</c> redirect address that is not a loopback address
/// and of a scope other than <c>axis:authoring</c> and the realm's default scopes. The tenant's <c>Ai:OutsideClients</c> switch decides who may register and who gets a token:
/// under <c>none</c> registration answers <c>403</c> and every outside client is off, under <c>allowList</c> only the listed clients are on, under <c>all</c> registration is open,
/// and the clients of Axis stay on under every value. The registration rules check redirect addresses with Axis's executor <c>axis-redirect-addresses</c>, and a rerun of <c>tenant create</c> switches an older realm to it. The same rules reach a client that Keycloak makes from a Client ID Metadata Document, which Keycloak's feature allows in every Keycloak that Axis starts.
/// The realm's client policy <c>axis-mcp-metadata-documents</c> lets a client sign in by its document under <c>all</c>: a Development realm fetches over <c>http</c> from loopback, a document on an unlisted <c>https</c> host
/// or over <c>http</c> from a listed host gets no code, and so does any document under <c>none</c> and in a realm not set up in Development. A realm without the policy is skipped by the sync. A client's first <c>/mcp</c> call for a person after the consent writes one platform audit record
/// and a call with a token of <c>axis-agent</c> writes none (<c>docs/reference/mcp-server.md#audit</c>).
/// </summary>
public sealed class TenantRealmAuthoringTests(KeycloakFixture keycloak, PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>, IAsyncLifetime
{
    private const string ClientId = "mcp-public-test";
    private const string AdministratorRole = "tenant-administrator";
    private const string RedirectUri = "http://localhost/callback";
    private const string LoopbackRedirectUri = "http://127.0.0.1/callback";
    private const string DraftHelper = "Draft helper";
    private const string Username = "pat";
    private const string Password = "a-long-enough-password";
    private const string Host = "localhost";
    private const string McpUrl = "https://localhost/mcp";
    private const string PlatformRedirectUri = "https://localhost/api/auth/callback";
    private const string TokenExchangeGrant = RealmAgentTokens.TokenExchangeGrant;
    private const string AccessTokenType = RealmAgentTokens.AccessTokenType;
    private const string RefreshTokenType = RealmAgentTokens.RefreshTokenType;

    // The mapper stands in for the roles that tenant realms do not yet put into MCP tokens.
    private static readonly Dictionary<string, object> _rolesMapper = new()
    {
        ["name"] = "roles",
        ["protocol"] = "openid-connect",
        ["protocolMapper"] = "oidc-hardcoded-claim-mapper",
        ["config"] = new Dictionary<string, string>
        {
            ["claim.name"] = "roles",
            ["claim.value"] = "author",
            ["jsonType.label"] = "String",
            ["access.token.claim"] = "true",
            ["id.token.claim"] = "false",
            ["userinfo.token.claim"] = "false",
        },
    };

    private static readonly JsonElement _olderRedirectExecutor = JsonDocument.Parse(
        """{"executor":"secure-client-uris-pattern","configuration":{"client-uri-fields":["redirectUris"],"allowed-patterns":["^https://[^\\s*]+$"]}}""").RootElement.Clone();
    private static readonly TenantRealmSecrets _secrets = new("platform-secret-1", "activation-secret-1", "users-secret-1", "agent-secret-1");

    private readonly HttpClient _http = new(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false });
    private readonly List<string> _realms = [];
    private Uri _baseAddress = null!;
    private string _token = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync()
    {
        _baseAddress = await keycloak.BaseAddressAsync();
        _token = await MasterTokenAsync();
    }

    public async ValueTask DisposeAsync()
    {
        foreach (var realm in _realms)
        {
            using var response = await SendAsync(HttpMethod.Delete, $"admin/realms/{realm}");
            Assert.True(response.IsSuccessStatusCode || response.StatusCode == HttpStatusCode.NotFound,
                $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri} returned {(int)response.StatusCode} {response.StatusCode}.");
        }

        _http.Dispose();
    }

    [Fact]
    public async Task The_identity_provider_lists_the_axis_redirect_addresses_executor()
    {
        // Axis's Keycloak provider is loaded from /opt/keycloak/providers, see docs/reference/identity-provider.md#axiss-keycloak-provider.
        var info = await GetJsonAsync("admin/serverinfo");
        var executors = info.GetProperty("componentTypes")
            .GetProperty("org.keycloak.services.clientpolicy.executor.ClientPolicyExecutorProvider");

        Assert.Contains(executors.EnumerateArray(), executor => executor.GetProperty("id").GetString() == "axis-redirect-addresses");
    }

    [Fact]
    public async Task The_registration_profile_checks_redirect_addresses_with_axis_redirect_addresses_and_a_rerun_switches_an_older_profile()
    {
        // The registration rules use Axis's executor, see docs/reference/identity-provider.md#axiss-keycloak-provider.
        var (realm, _) = await NewRealmAsync();
        var profilesPath = $"admin/realms/{realm}/client-policies/profiles";

        var executors = await RegistrationExecutorsAsync(profilesPath);
        Assert.Contains("axis-redirect-addresses", executors);
        Assert.Contains("secure-redirect-uris-enforcer", executors);
        Assert.DoesNotContain("secure-client-uris-pattern", executors);

        // An older realm holds the executor that Keycloak ships, which a rerun replaces.
        var profiles = (await GetJsonAsync(profilesPath)).GetProperty("profiles").EnumerateArray().Select(profile =>
        {
            var copy = profile.Deserialize<Dictionary<string, JsonElement>>()!;
            if (profile.GetProperty("name").GetString() == TenantRealm.RegistrationPolicy)
            {
                copy["executors"] = JsonSerializer.SerializeToElement(profile.GetProperty("executors").EnumerateArray().Select(executor =>
                    executor.GetProperty("executor").GetString() == "axis-redirect-addresses"
                        ? _olderRedirectExecutor
                        : executor).ToList());
            }

            return copy;
        }).ToList();
        using (var put = await SendAsync(HttpMethod.Put, profilesPath, new Dictionary<string, object> { ["profiles"] = profiles }))
        {
            Assert.Equal(HttpStatusCode.NoContent, put.StatusCode);
        }

        var older = await RegistrationExecutorsAsync(profilesPath);
        Assert.Contains("secure-client-uris-pattern", older);
        Assert.DoesNotContain("axis-redirect-addresses", older);

        var admin = new IdentityProviderAdmin(_baseAddress, KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret);
        await new TenantRealm(_http, admin).EnsureAsync(realm, "Acme Corporation", _secrets, new Dictionary<string, string>(), CancellationToken);

        var repaired = await RegistrationExecutorsAsync(profilesPath);
        Assert.Contains("axis-redirect-addresses", repaired);
        Assert.DoesNotContain("secure-client-uris-pattern", repaired);
    }

    private async Task<string[]> RegistrationExecutorsAsync(string profilesPath) =>
        (await GetJsonAsync(profilesPath)).GetProperty("profiles").EnumerateArray()
            .Single(profile => profile.GetProperty("name").GetString() == TenantRealm.RegistrationPolicy)
            .GetProperty("executors").EnumerateArray().Select(executor => executor.GetProperty("executor").GetString()!).ToArray();

    [Fact]
    public async Task A_public_client_signs_a_person_in_with_pkce_and_the_scope_and_gets_a_session_from_initialize_on_mcp()
    {
        var (realm, secret) = await NewRealmAsync();
        var tokens = await SignInAsync(realm, secret);
        var response = await InitializeMcpAsync(realm, tokens.Tokens.GetProperty("access_token").GetString());

        Assert.True(response.Status == HttpStatusCode.OK, response.Body);
        Assert.False(string.IsNullOrEmpty(response.SessionId));
    }

    [Fact]
    public async Task A_client_registered_dynamically_is_public_requires_consent_and_opens_an_mcp_session_and_its_two_calls_write_one_consent_record()
    {
        var (realm, secret) = await NewRealmAsync();

        var (status, registered) = await RegisterAsync(realm, []);

        Assert.True(status == HttpStatusCode.Created, registered.GetRawText());
        var registeredId = registered.GetProperty("client_id").GetString()!;
        var client = (await GetJsonAsync($"admin/realms/{realm}/clients?clientId={Uri.EscapeDataString(registeredId)}")).EnumerateArray().Single();
        Assert.True(client.GetProperty("publicClient").GetBoolean());
        Assert.True(client.GetProperty("consentRequired").GetBoolean());
        Assert.False(client.GetProperty("implicitFlowEnabled").GetBoolean());
        Assert.False(client.GetProperty("directAccessGrantsEnabled").GetBoolean());
        Assert.False(client.GetProperty("serviceAccountsEnabled").GetBoolean());
        Assert.False(client.GetProperty("fullScopeAllowed").GetBoolean());
        using (var mapped = await SendAsync(
            HttpMethod.Post, $"admin/realms/{realm}/clients/{client.GetProperty("id").GetString()}/protocol-mappers/models", _rolesMapper))
        {
            Assert.Equal(HttpStatusCode.Created, mapped.StatusCode);
        }

        string? consentFor = null;
        var tokens = await SignInAsync(realm, secret, registeredId, LoopbackRedirectUri, onConsent: name => consentFor = name);

        Assert.Equal(DraftHelper, consentFor);
        var access = tokens.Tokens.GetProperty("access_token").GetString()!;
        await using var server = await StartMcpAsync(realm, administrator: false);
        var response = await server.InitializeAsync(access);
        var again = await server.InitializeAsync(access);
        Assert.True(response.Status == HttpStatusCode.OK, response.Body);
        Assert.False(string.IsNullOrEmpty(response.SessionId));
        Assert.True(again.Status == HttpStatusCode.OK, again.Body);
        Assert.Equal([$"{Subject(access)} client:{registeredId}"], await ConsentRecordsAsync(server));
    }

    [Fact]
    public async Task A_revoke_removes_the_consent_writes_both_records_and_refuses_the_clients_earlier_tokens()
    {
        var (realm, secret) = await NewRealmAsync();
        var (status, registered) = await RegisterAsync(realm, []);
        Assert.True(status == HttpStatusCode.Created, registered.GetRawText());
        var registeredId = registered.GetProperty("client_id").GetString()!;
        var client = (await GetJsonAsync($"admin/realms/{realm}/clients?clientId={Uri.EscapeDataString(registeredId)}")).EnumerateArray().Single();
        using (var mapped = await SendAsync(
            HttpMethod.Post, $"admin/realms/{realm}/clients/{client.GetProperty("id").GetString()}/protocol-mappers/models", _rolesMapper))
        {
            Assert.Equal(HttpStatusCode.Created, mapped.StatusCode);
        }

        var tokens = (await SignInAsync(realm, secret, registeredId, LoopbackRedirectUri)).Tokens;
        var access = tokens.GetProperty("access_token").GetString()!;
        var refresh = tokens.GetProperty("refresh_token").GetString()!;
        var userId = Subject(access);
        await using var server = await StartMcpAsync(realm, administrator: true);
        var before = await server.InitializeAsync(access);
        Assert.True(before.Status == HttpStatusCode.OK, before.Body);
        Assert.Equal([$"{userId} client:{registeredId}"], await ConsentRecordsAsync(server));

        var revoked = await server.PostAsAdministratorAsync($"/api/tenant/connected-apps/{Uri.EscapeDataString(registeredId)}/revoke");

        Assert.Equal(HttpStatusCode.NoContent, revoked);
        var after = await server.InitializeAsync(access);
        Assert.Equal(HttpStatusCode.Unauthorized, after.Status);
        Assert.Single(await ConsentRecordsAsync(server));
        var refreshed = await RefreshAsync(realm, refresh, registeredId);
        Assert.Equal(HttpStatusCode.BadRequest, refreshed.Status);
        Assert.False(refreshed.Body.TryGetProperty("access_token", out _));
        var consents = await GetJsonAsync($"admin/realms/{realm}/users/{userId}/consents");
        Assert.DoesNotContain(consents.EnumerateArray(), consent => consent.GetProperty("clientId").GetString() == registeredId);
        var tenantRecord = (string)(await PostgreSqlServer.AdminScalarAsync(
            database.ConnectionString,
            $"SELECT details::text FROM axis.audit_records WHERE action = 'mcp.consentRevoked' AND details->>'clientId' = '{registeredId}'",
            CancellationToken))!;
        using (var details = JsonDocument.Parse(tenantRecord))
        {
            Assert.Equal([userId], details.RootElement.GetProperty("userIds").EnumerateArray().Select(id => id.GetString()).ToArray());
        }

        Assert.Equal(
            "admin consent",
            await PostgreSqlServer.AdminScalarAsync(
                server.Platform,
                "SELECT actor || ' ' || array_to_string(changed, ',') FROM platform.audit_records WHERE command = 'tenant connected-app revoke'",
                CancellationToken));
        Assert.Equal(
            1L,
            await PostgreSqlServer.AdminScalarAsync(
                server.Platform, "SELECT count(*) FROM platform.audit_records WHERE command = 'tenant connected-app revoke'", CancellationToken));

        // The person consents again, and the client's next call is recorded as a new consent.
        await WaitForNextAuthenticatorPeriodAsync();
        var again = (await SignInAsync(realm, secret, registeredId, LoopbackRedirectUri)).Tokens.GetProperty("access_token").GetString()!;
        var consented = await server.InitializeAsync(again);
        Assert.True(consented.Status == HttpStatusCode.OK, consented.Body);
        Assert.Equal(2, (await ConsentRecordsAsync(server)).Count);
    }

    [Fact]
    public async Task Under_none_registration_is_refused_and_a_client_registered_earlier_gets_no_code()
    {
        var (realm, _) = await NewRealmAsync();
        var (created, registered) = await RegisterAsync(realm, []);
        Assert.True(created == HttpStatusCode.Created, registered.GetRawText());
        var registeredId = registered.GetProperty("client_id").GetString()!;

        await SwitchAsync(realm, TenantOutsideClients.None);

        var (status, refusal) = await RegisterAsync(realm, []);
        Assert.True(status == HttpStatusCode.Forbidden, refusal.GetRawText());
        await AssertNoCodeAsync(realm, registeredId, LoopbackRedirectUri);
        Assert.False((await OutsideClientAsync(realm, registeredId)).GetProperty("enabled").GetBoolean());
    }

    [Fact]
    public async Task Under_allow_list_only_the_listed_client_gets_a_token()
    {
        var (realm, secret) = await NewRealmAsync();
        var (firstStatus, first) = await RegisterAsync(realm, []);
        var (secondStatus, second) = await RegisterAsync(realm, []);
        Assert.True(firstStatus == HttpStatusCode.Created && secondStatus == HttpStatusCode.Created, $"{first.GetRawText()} {second.GetRawText()}");
        var listedId = first.GetProperty("client_id").GetString()!;
        var otherId = second.GetProperty("client_id").GetString()!;

        await SwitchAsync(realm, TenantOutsideClients.AllowList, null, listedId);

        var tokens = await SignInAsync(realm, secret, listedId, LoopbackRedirectUri);
        Assert.False(string.IsNullOrEmpty(tokens.Tokens.GetProperty("access_token").GetString()));
        await AssertNoCodeAsync(realm, otherId, LoopbackRedirectUri);
        Assert.False((await OutsideClientAsync(realm, otherId)).GetProperty("enabled").GetBoolean());
        var (status, refusal) = await RegisterAsync(realm, []);
        Assert.True(status == HttpStatusCode.Forbidden, refusal.GetRawText());
    }

    [Fact]
    public async Task Under_all_a_newly_registered_client_gets_a_token()
    {
        var (realm, secret) = await NewRealmAsync();
        await SwitchAsync(realm, TenantOutsideClients.None);
        var (refused, _) = await RegisterAsync(realm, []);
        Assert.Equal(HttpStatusCode.Forbidden, refused);

        await SwitchAsync(realm, TenantOutsideClients.All);

        var (status, registered) = await RegisterAsync(realm, []);
        Assert.True(status == HttpStatusCode.Created, registered.GetRawText());
        var tokens = await SignInAsync(realm, secret, registered.GetProperty("client_id").GetString()!, LoopbackRedirectUri);
        Assert.False(string.IsNullOrEmpty(tokens.Tokens.GetProperty("access_token").GetString()));
        Assert.True((await OutsideClientAsync(realm, ClientId)).GetProperty("enabled").GetBoolean());
    }

    [Theory]
    [InlineData(TenantOutsideClients.All)]
    [InlineData(TenantOutsideClients.AllowList)]
    [InlineData(TenantOutsideClients.None)]
    public async Task The_clients_of_axis_stay_on_under_every_value_of_the_switch(string mode)
    {
        var (realm, _) = await NewRealmAsync();

        await SwitchAsync(realm, mode, null, "client-that-is-not-axis");

        foreach (var clientId in new[] { TenantRealm.PlatformClientId, "axis-activation", "axis-users" })
        {
            Assert.True((await OutsideClientAsync(realm, clientId)).GetProperty("enabled").GetBoolean(), $"{clientId} under {mode}");
        }
    }

    [Fact]
    public async Task An_unknown_value_of_the_switch_changes_nothing_and_is_refused()
    {
        var (realm, _) = await NewRealmAsync();

        await Assert.ThrowsAsync<ArgumentException>(() => SwitchAsync(realm, "some"));

        var (status, registered) = await RegisterAsync(realm, []);
        Assert.True(status == HttpStatusCode.Created, registered.GetRawText());
    }

    [Theory]
    [InlineData("http://127.0.0.1:8123/callback")]
    [InlineData("http://[::1]:8123/callback")]
    [InlineData("https://client.example/callback")]
    public async Task The_realm_accepts_a_dynamic_registration_with_an_https_or_a_loopback_redirect_address(string redirectUri)
    {
        var (realm, _) = await NewRealmAsync();

        var (status, registered) = await RegisterAsync(realm, new() { ["redirect_uris"] = new[] { redirectUri } });

        Assert.True(status == HttpStatusCode.Created, registered.GetRawText());
    }

    public static TheoryData<string, string> Refusals => new()
    {
        { "a confidential client", """{"token_endpoint_auth_method":"client_secret_basic"}""" },
        { "the implicit flow", """{"grant_types":["implicit"],"response_types":["token"]}""" },
        { "the password flow", """{"grant_types":["password"]}""" },
        { "an http redirect address that is not a loopback address", """{"redirect_uris":["http://client.example/callback"]}""" },
        { "localhost", """{"redirect_uris":["http://localhost:8123/callback"]}""" },
        { "a redirect address with a wildcard", """{"redirect_uris":["https://*.example/callback"]}""" },
        { "a scope other than the authoring scope", """{"scope":"phone"}""" },
    };

    [Theory]
    [MemberData(nameof(Refusals))]
    public async Task The_realm_refuses_a_dynamic_registration_that_asks_for_more(string asks, string overrides)
    {
        var (realm, _) = await NewRealmAsync();
        var before = (await GetJsonAsync($"admin/realms/{realm}/clients")).GetArrayLength();
        using var document = JsonDocument.Parse(overrides);

        var (status, refusal) = await RegisterAsync(realm, document.RootElement.EnumerateObject().ToDictionary(property => property.Name, property => (object?)property.Value));

        Assert.True(status == HttpStatusCode.Forbidden, $"{asks}: {refusal.GetRawText()}");
        Assert.Equal(before, (await GetJsonAsync($"admin/realms/{realm}/clients")).GetArrayLength());
    }

    [Theory]
    [MemberData(nameof(Refusals))]
    public async Task The_realm_refuses_the_same_asks_in_an_update_with_the_registration_access_token(string asks, string overrides)
    {
        var (realm, _) = await NewRealmAsync();
        var (status, registered) = await RegisterAsync(realm, []);
        Assert.True(status == HttpStatusCode.Created, registered.GetRawText());
        var registeredId = registered.GetProperty("client_id").GetString()!;
        var update = registered.EnumerateObject().ToDictionary(property => property.Name, property => (object?)property.Value);
        using var document = JsonDocument.Parse(overrides);
        foreach (var property in document.RootElement.EnumerateObject())
        {
            update[property.Name] = property.Value;
        }

        using var request = new HttpRequestMessage(HttpMethod.Put, new Uri(_baseAddress, new Uri(registered.GetProperty("registration_client_uri").GetString()!).AbsolutePath))
        {
            Content = JsonContent.Create(update),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", registered.GetProperty("registration_access_token").GetString());
        using var response = await _http.SendAsync(request, CancellationToken);

        Assert.True(response.StatusCode == HttpStatusCode.Forbidden, $"{asks}: {response.StatusCode} {await response.Content.ReadAsStringAsync(CancellationToken)}");
        var client = (await GetJsonAsync($"admin/realms/{realm}/clients?clientId={Uri.EscapeDataString(registeredId)}")).EnumerateArray().Single();
        Assert.True(client.GetProperty("publicClient").GetBoolean());
        Assert.False(client.GetProperty("implicitFlowEnabled").GetBoolean());
        Assert.False(client.GetProperty("directAccessGrantsEnabled").GetBoolean());
        Assert.Equal([LoopbackRedirectUri], client.GetProperty("redirectUris").EnumerateArray().Select(uri => uri.GetString()));
    }

    [Fact]
    public async Task A_client_made_from_a_metadata_document_gets_the_registration_rules_and_one_with_an_http_redirect_on_another_host_gets_no_code()
    {
        // Keycloak runs with its Client ID Metadata Document feature on, and the registration rules reach a client that it makes from a document,
        // see docs/reference/identity-provider.md#installation and docs/reference/mcp-server.md#client-registration.
        const int port = 8091;
        const string goodRedirect = "http://127.0.0.1:8123/callback";
        const string badRedirect = "http://client.example/callback";
        var goodUrl = $"http://127.0.0.1:{port}/good.json";
        var badUrl = $"http://127.0.0.1:{port}/bad.json";
        var (realm, secret) = await NewRealmAsync(development: true);
        await using var server = await keycloak.ServeOnKeycloakLoopbackAsync(port, new Dictionary<string, string>
        {
            ["good.json"] = MetadataDocument(goodUrl, goodRedirect),
            ["bad.json"] = MetadataDocument(badUrl, badRedirect),
        });

        string? consentFor = null;
        await SignInAsync(realm, secret, goodUrl, goodRedirect, onConsent: name => consentFor = name, scope: "openid");
        Assert.Equal(DraftHelper, consentFor);
        var stored = await OutsideClientAsync(realm, goodUrl);
        Assert.True(stored.GetProperty("publicClient").GetBoolean());
        Assert.True(stored.GetProperty("consentRequired").GetBoolean());
        Assert.False(stored.GetProperty("fullScopeAllowed").GetBoolean());

        await AssertNoCodeAsync(realm, badUrl, badRedirect, "openid");
        Assert.Equal(0, (await GetJsonAsync($"admin/realms/{realm}/clients?clientId={Uri.EscapeDataString(badUrl)}")).GetArrayLength());
    }

    private static string MetadataDocument(string url, string redirectUri) =>
        JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["client_id"] = url,
            ["client_name"] = DraftHelper,
            ["redirect_uris"] = new[] { redirectUri },
            ["token_endpoint_auth_method"] = "none",
            ["grant_types"] = _documentGrants,
            ["response_types"] = _documentResponses,
        });

    private static readonly string[] _documentGrants = ["authorization_code", "refresh_token"];
    private static readonly string[] _documentResponses = ["code"];
    // The realm's own policy serves the test, see docs/reference/mcp-server.md#client-registration. A Development realm fetches over http from loopback.
    private async Task<(string Realm, string Secret)> NewDocumentRealmAsync(string mode = TenantOutsideClients.All, string[]? domains = null)
    {
        var (realm, secret) = await NewRealmAsync(development: true);
        await SwitchAsync(realm, mode, domains);
        return (realm, secret);
    }

    [Fact]
    public async Task A_development_realm_under_all_signs_a_person_in_by_a_loopback_document_and_refuses_an_unlisted_https_host_and_http_on_a_listed_domain()
    {
        const int port = 8092;
        const string redirect = "http://127.0.0.1:8123/callback";
        var goodUrl = $"http://127.0.0.1:{port}/good.json";
        var listedUrl = $"http://localhost:{port}/listed.json";
        const string unlistedUrl = "https://unlisted.example/doc.json";
        var (realm, secret) = await NewDocumentRealmAsync(domains: ["localhost"]);
        await using var server = await keycloak.ServeOnKeycloakLoopbackAsync(port, new Dictionary<string, string>
        {
            ["good.json"] = MetadataDocument(goodUrl, redirect),
            ["listed.json"] = MetadataDocument(listedUrl, redirect),
        });

        string? consentFor = null;
        await SignInAsync(realm, secret, goodUrl, redirect, onConsent: name => consentFor = name, scope: "openid");
        Assert.Equal(DraftHelper, consentFor);

        await AssertNoCodeAsync(realm, unlistedUrl, redirect, "openid");
        await AssertNoCodeAsync(realm, listedUrl, redirect, "openid");
        Assert.Equal(0, (await GetJsonAsync($"admin/realms/{realm}/clients?clientId={Uri.EscapeDataString(listedUrl)}")).GetArrayLength());
    }

    [Fact]
    public async Task While_the_metadata_documents_policy_is_on_a_registered_client_and_the_platform_client_still_sign_in()
    {
        // The policy applies to a client id that is a URL on a trusted domain alone, so a client with any other id never meets the document executor,
        // see docs/reference/mcp-server.md#client-registration.
        var (realm, secret) = await NewDocumentRealmAsync(domains: ["apps.example.com"]);
        Assert.True(await MetadataDocumentsPolicyEnabledAsync(realm));

        var (status, registered) = await RegisterAsync(realm, []);
        Assert.True(status == HttpStatusCode.Created, registered.GetRawText());
        var tokens = await SignInAsync(realm, secret, registered.GetProperty("client_id").GetString()!, LoopbackRedirectUri);
        Assert.False(string.IsNullOrEmpty(tokens.Tokens.GetProperty("access_token").GetString()));
        await WaitForNextAuthenticatorPeriodAsync();
        Assert.False(string.IsNullOrEmpty(await PlatformAccessTokenAsync(realm, secret)));
    }

    private async Task<bool> MetadataDocumentsPolicyEnabledAsync(string realm) =>
        (await GetJsonAsync($"admin/realms/{realm}/client-policies/policies")).GetProperty("policies").EnumerateArray()
            .Single(entry => entry.GetProperty("name").GetString() == RealmSync.MetadataDocumentsPolicy).GetProperty("enabled").GetBoolean();

    [Fact]
    public async Task Under_none_and_in_a_realm_not_set_up_in_development_a_valid_loopback_document_gets_no_code()
    {
        const int port = 8093;
        const string redirect = "http://127.0.0.1:8123/callback";
        var url = $"http://127.0.0.1:{port}/good.json";
        var (none, _) = await NewDocumentRealmAsync(TenantOutsideClients.None);
        var (production, _) = await NewRealmAsync();
        await SwitchAsync(production, TenantOutsideClients.All, ["localhost"]);
        await using var server = await keycloak.ServeOnKeycloakLoopbackAsync(port, new Dictionary<string, string> { ["good.json"] = MetadataDocument(url, redirect) });

        await AssertNoCodeAsync(none, url, redirect, "openid");
        await AssertNoCodeAsync(production, url, redirect, "openid");
    }

    [Fact]
    public async Task A_realm_without_the_metadata_documents_policy_is_skipped_by_the_sync_and_gets_none()
    {
        var (realm, _) = await NewRealmAsync(development: true);
        var profilesPath = $"admin/realms/{realm}/client-policies/profiles";
        var policiesPath = $"admin/realms/{realm}/client-policies/policies";
        await RemoveClientPolicyEntryAsync(profilesPath, "profiles", RealmSync.MetadataDocumentsPolicy);
        await RemoveClientPolicyEntryAsync(policiesPath, "policies", RealmSync.MetadataDocumentsPolicy);

        await SwitchAsync(realm, TenantOutsideClients.All, ["apps.example.com"]);

        Assert.DoesNotContain(RealmSync.MetadataDocumentsPolicy, await ClientPolicyNamesAsync(profilesPath, "profiles"));
        Assert.DoesNotContain(RealmSync.MetadataDocumentsPolicy, await ClientPolicyNamesAsync(policiesPath, "policies"));
    }

    private async Task<string[]> ClientPolicyNamesAsync(string path, string property) =>
        (await GetJsonAsync(path)).GetProperty(property).EnumerateArray().Select(entry => entry.GetProperty("name").GetString()!).ToArray();

    private async Task RemoveClientPolicyEntryAsync(string path, string property, string name)
    {
        var kept = (await GetJsonAsync(path)).GetProperty(property).EnumerateArray().Where(entry => entry.GetProperty("name").GetString() != name).Select(entry => (object)entry).ToList();
        using var put = await SendAsync(HttpMethod.Put, path, new Dictionary<string, object> { [property] = kept });
        Assert.Equal(HttpStatusCode.NoContent, put.StatusCode);
    }

    [Fact]
    public async Task A_rerun_repairs_the_registration_rules_that_were_changed_by_hand()
    {
        var (realm, _) = await NewRealmAsync();
        var components = $"admin/realms/{realm}/components?type={Uri.EscapeDataString(RealmSync.RegistrationPolicyType)}";
        var scopes = (await GetJsonAsync(components)).EnumerateArray()
            .Single(component => component.GetProperty("subType").GetString() == "anonymous" && component.GetProperty("providerId").GetString() == "allowed-client-templates");
        var widened = scopes.Deserialize<Dictionary<string, JsonElement>>()!;
        widened["config"] = JsonSerializer.SerializeToElement(new Dictionary<string, string[]>
        {
            ["allowed-client-scopes"] = [RealmSync.AuthoringScope, "phone"],
            ["allow-default-scopes"] = ["true"],
        });
        using (var put = await SendAsync(HttpMethod.Put, $"admin/realms/{realm}/components/{scopes.GetProperty("id").GetString()}", widened))
        {
            Assert.Equal(HttpStatusCode.NoContent, put.StatusCode);
        }

        var (widenedStatus, _) = await RegisterAsync(realm, new() { ["scope"] = "phone" });
        Assert.Equal(HttpStatusCode.Created, widenedStatus);

        var admin = new IdentityProviderAdmin(_baseAddress, KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret);
        await new TenantRealm(_http, admin).EnsureAsync(realm, "Acme Corporation", _secrets, new Dictionary<string, string>(), CancellationToken);
        await new RealmSync(_http, _baseAddress).SyncPlatformAddressesAsync(realm, _secrets.Activation, [Host], CancellationToken);

        var (repairedStatus, _) = await RegisterAsync(realm, new() { ["scope"] = "phone" });
        Assert.Equal(HttpStatusCode.Forbidden, repairedStatus);
        var (allowedStatus, _) = await RegisterAsync(realm, []);
        Assert.Equal(HttpStatusCode.Created, allowedStatus);
        Assert.Equal(1, (await GetJsonAsync(components)).EnumerateArray().Count(component =>
            component.GetProperty("subType").GetString() == "anonymous" && component.GetProperty("providerId").GetString() == "allowed-client-templates"));
    }

    [Fact]
    public async Task The_realm_refuses_an_authorization_request_from_a_public_client_that_has_no_pkce_challenge()
    {
        var (realm, _) = await NewRealmAsync();
        var pkce = Pkce.New();

        foreach (var query in new[]
        {
            string.Empty,
            "&code_challenge_method=S256",
            $"&code_challenge={pkce.Challenge}&code_challenge_method=plain",
        })
        {
            using var response = await _http.GetAsync(new Uri(_baseAddress, AuthorizePath(realm) + query), CancellationToken);

            // Keycloak sends the error to the client's redirect address, so no code is issued and no sign-in page is shown.
            Assert.Equal(HttpStatusCode.Found, response.StatusCode);
            var location = response.Headers.Location!;
            Assert.StartsWith(RedirectUri, location.AbsoluteUri, StringComparison.Ordinal);
            var values = HttpUtility.ParseQueryString(location.Query);
            Assert.Null(values["code"]);
            Assert.Equal("invalid_request", values["error"]);
        }
    }

    [Fact]
    public async Task A_refresh_token_works_once_and_the_access_token_is_for_the_mcp_url_and_lasts_five_minutes()
    {
        var (realm, secret) = await NewRealmAsync();
        var tokens = (await SignInAsync(realm, secret)).Tokens;
        var first = tokens.GetProperty("refresh_token").GetString()!;
        var access = tokens.GetProperty("access_token").GetString()!;
        // Keycloak counts the time left when it builds the response, so a second may have passed since the token was issued.
        Assert.InRange(tokens.GetProperty("expires_in").GetInt32(), TenantRealm.AccessTokenLifespanSeconds - 1, TenantRealm.AccessTokenLifespanSeconds);
        using (var claims = Claims(access))
        {
            // Keycloak rounds iat and exp to whole seconds on their own, so the gap can be a second more than the lifespan.
            Assert.InRange(claims.RootElement.GetProperty("exp").GetInt64() - claims.RootElement.GetProperty("iat").GetInt64(), TenantRealm.AccessTokenLifespanSeconds, TenantRealm.AccessTokenLifespanSeconds + 1);
        }
        Assert.Contains(McpUrl, Audiences(access));

        var refreshed = await RefreshAsync(realm, first);
        Assert.Equal(HttpStatusCode.OK, refreshed.Status);
        var second = refreshed.Body.GetProperty("refresh_token").GetString()!;
        Assert.NotEqual(first, second);
        Assert.Contains(McpUrl, Audiences(refreshed.Body.GetProperty("access_token").GetString()!));

        var reused = await RefreshAsync(realm, first);
        Assert.Equal(HttpStatusCode.BadRequest, reused.Status);
        Assert.Equal("invalid_grant", reused.Body.GetProperty("error").GetString());
    }

    [Fact]
    public async Task The_resource_parameter_does_not_change_the_audience_of_the_token()
    {
        var (realm, secret) = await NewRealmAsync();

        var tokens = (await SignInAsync(realm, secret, resource: "https://elsewhere.example/mcp")).Tokens;

        var audiences = Audiences(tokens.GetProperty("access_token").GetString()!);
        Assert.Contains(McpUrl, audiences);
        Assert.DoesNotContain("https://elsewhere.example/mcp", audiences);
        Assert.Equal(TenantRealm.AccessTokenLifespanSeconds, (await GetJsonAsync($"admin/realms/{realm}")).GetProperty("accessTokenLifespan").GetInt32());
        var optional = (await GetJsonAsync($"admin/realms/{realm}/default-optional-client-scopes")).EnumerateArray()
            .Select(scope => scope.GetProperty("name").GetString()).ToList();
        Assert.Contains(RealmSync.AuthoringScope, optional);
        Assert.DoesNotContain("offline_access", optional);
    }

    [Fact]
    public async Task Each_host_write_gives_the_authoring_scope_its_consent_text_even_when_the_text_was_removed()
    {
        var (realm, _) = await NewRealmAsync();

        var scope = await AuthoringScopeAsync(realm);
        Assert.Equal("${axisAuthoringScopeConsentText}", Attribute(scope, "consent.screen.text"));
        Assert.Equal("true", Attribute(scope, "display.on.consent.screen"));

        var stripped = scope.Deserialize<Dictionary<string, JsonElement>>()!;
        var attributes = scope.GetProperty("attributes").Deserialize<Dictionary<string, JsonElement>>()!;
        // Keycloak keeps an attribute that an update leaves out, so the text is emptied.
        attributes["consent.screen.text"] = JsonSerializer.SerializeToElement(string.Empty);
        stripped["attributes"] = JsonSerializer.SerializeToElement(attributes);
        using (var removed = await SendAsync(HttpMethod.Put, $"admin/realms/{realm}/client-scopes/{scope.GetProperty("id").GetString()}", stripped))
        {
            Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        }

        Assert.NotEqual("${axisAuthoringScopeConsentText}", Attribute(await AuthoringScopeAsync(realm), "consent.screen.text"));

        await new RealmSync(_http, _baseAddress).SyncPlatformAddressesAsync(realm, _secrets.Activation, [Host], CancellationToken);

        var repaired = await AuthoringScopeAsync(realm);
        Assert.Equal("${axisAuthoringScopeConsentText}", Attribute(repaired, "consent.screen.text"));
        Assert.Equal("true", Attribute(repaired, "include.in.token.scope"));
    }

    [Fact]
    public async Task The_agent_client_exchanges_an_authors_token_for_one_whose_audience_is_the_mcp_url_and_that_token_opens_an_mcp_session()
    {
        var (realm, secret) = await NewRealmAsync();
        var subject = await PlatformAccessTokenAsync(realm, secret);

        var exchanged = await ExchangeAsync(realm, subject);

        Assert.True(exchanged.Status == HttpStatusCode.OK, exchanged.Body.GetRawText());
        var access = exchanged.Body.GetProperty("access_token").GetString()!;
        Assert.Equal(Subject(subject), Subject(access));
        Assert.Equal([McpUrl], Audiences(access));
        await using var server = await StartMcpAsync(realm, administrator: false);
        var response = await server.InitializeAsync(access);
        Assert.True(response.Status == HttpStatusCode.OK, response.Body);
        Assert.False(string.IsNullOrEmpty(response.SessionId));
        Assert.Empty(await ConsentRecordsAsync(server));
    }

    [Fact]
    public async Task An_exchange_that_asks_for_another_audience_is_refused_and_gives_no_token()
    {
        var (realm, secret) = await NewRealmAsync();
        var subject = await PlatformAccessTokenAsync(realm, secret);

        var refused = await ExchangeAsync(realm, subject, audience: TenantRealm.PlatformClientId);

        Assert.Equal(HttpStatusCode.BadRequest, refused.Status);
        Assert.False(refused.Body.TryGetProperty("access_token", out _), refused.Body.GetRawText());
        Assert.Equal("invalid_request", refused.Body.GetProperty("error").GetString());
    }

    [Fact]
    public async Task Realm_sync_turns_token_exchange_back_on_for_the_agent_client()
    {
        var (realm, secret) = await NewRealmAsync();
        var subject = await PlatformAccessTokenAsync(realm, secret);
        var client = await AgentClientAsync(realm);
        await SetAgentAttributeAsync(realm, client, RealmAgentClient.TokenExchangeAttribute, "false");

        var refused = await ExchangeAsync(realm, subject);

        Assert.NotEqual(HttpStatusCode.OK, refused.Status);
        Assert.False(refused.Body.TryGetProperty("access_token", out _), refused.Body.GetRawText());

        await new RealmSync(_http, _baseAddress).SyncAsync(realm, _secrets.Activation, new RealmState([], []), CancellationToken);

        Assert.Equal("true", Attribute(await AgentClientAsync(realm), RealmAgentClient.TokenExchangeAttribute));
        var exchanged = await ExchangeAsync(realm, subject);
        Assert.True(exchanged.Status == HttpStatusCode.OK, exchanged.Body.GetRawText());
    }

    [Fact]
    public async Task The_refresh_token_of_an_exchange_works_while_the_authors_session_lasts_and_not_after_an_admin_logs_the_author_out()
    {
        var (realm, secret) = await NewRealmAsync();
        var exchanged = await ExchangeAsync(realm, await PlatformAccessTokenAsync(realm, secret));
        Assert.True(exchanged.Status == HttpStatusCode.OK, exchanged.Body.GetRawText());
        var access = exchanged.Body.GetProperty("access_token").GetString()!;

        var refreshed = await RefreshAsAgentAsync(realm, exchanged.Body.GetProperty("refresh_token").GetString()!);

        Assert.True(refreshed.Status == HttpStatusCode.OK, refreshed.Body.GetRawText());
        Assert.Equal(Subject(access), Subject(refreshed.Body.GetProperty("access_token").GetString()!));
        var author = (await GetJsonAsync($"admin/realms/{realm}/users?username={Username}&exact=true")).EnumerateArray().Single().GetProperty("id").GetString();
        using (var loggedOut = await SendAsync(HttpMethod.Post, $"admin/realms/{realm}/users/{author}/logout"))
        {
            Assert.Equal(HttpStatusCode.NoContent, loggedOut.StatusCode);
        }

        var ended = await RefreshAsAgentAsync(realm, refreshed.Body.GetProperty("refresh_token").GetString()!);

        Assert.Equal(HttpStatusCode.BadRequest, ended.Status);
        Assert.Equal("invalid_grant", ended.Body.GetProperty("error").GetString());
    }

    private async Task<string> PlatformAccessTokenAsync(string realm, string secret) =>
        (await SignInAsync(realm, secret, TenantRealm.PlatformClientId, PlatformRedirectUri, scope: "openid", clientSecret: _secrets.Platform))
            .Tokens.GetProperty("access_token").GetString()!;

    // Standard token exchange (RFC 8693): the agent client trades the author's token for one that it holds a refresh token for. It names the scope and no audience,
    // because the realm's audience parameter takes only client ids and the scope's mappers put the MCP URL into the token.
    private Task<(HttpStatusCode Status, JsonElement Body)> ExchangeAsync(string realm, string subjectToken, string? audience = null, string? agentSecret = null)
    {
        var form = new Dictionary<string, string>
        {
            ["grant_type"] = TokenExchangeGrant,
            ["client_id"] = RealmAgentClient.ClientId,
            ["client_secret"] = agentSecret ?? _secrets.Agent,
            ["subject_token"] = subjectToken,
            ["subject_token_type"] = AccessTokenType,
            ["requested_token_type"] = RefreshTokenType,
            ["scope"] = RealmSync.AuthoringScope,
        };
        if (audience is not null)
        {
            form["audience"] = audience;
        }

        return TokenAsync(realm, form);
    }

    private Task<(HttpStatusCode Status, JsonElement Body)> RefreshAsAgentAsync(string realm, string refreshToken) =>
        TokenAsync(realm, new Dictionary<string, string>
        {
            ["grant_type"] = "refresh_token",
            ["client_id"] = RealmAgentClient.ClientId,
            ["client_secret"] = _secrets.Agent,
            ["refresh_token"] = refreshToken,
        });

    private async Task<JsonElement> AgentClientAsync(string realm) =>
        (await GetJsonAsync($"admin/realms/{realm}/clients?clientId={RealmAgentClient.ClientId}")).EnumerateArray().Single();

    private async Task SetAgentAttributeAsync(string realm, JsonElement client, string name, string value)
    {
        var representation = client.Deserialize<Dictionary<string, JsonElement>>()!;
        var attributes = client.GetProperty("attributes").Deserialize<Dictionary<string, JsonElement>>()!;
        attributes[name] = JsonSerializer.SerializeToElement(value);
        representation["attributes"] = JsonSerializer.SerializeToElement(attributes);
        using var updated = await SendAsync(HttpMethod.Put, $"admin/realms/{realm}/clients/{client.GetProperty("id").GetString()}", representation);
        Assert.Equal(HttpStatusCode.NoContent, updated.StatusCode);
    }

    private async Task<JsonElement> AuthoringScopeAsync(string realm) =>
        (await GetJsonAsync($"admin/realms/{realm}/client-scopes")).EnumerateArray()
            .Single(scope => scope.GetProperty("name").GetString() == RealmSync.AuthoringScope);

    private static string? Attribute(JsonElement scope, string name) =>
        scope.TryGetProperty("attributes", out var attributes) && attributes.TryGetProperty(name, out var value) ? value.GetString() : null;

    // One realm for each test, because Keycloak refuses an authenticator code that was already used in its period.
    // A realm set up in Development also fetches a metadata document over http from loopback.
    private async Task<(string Realm, string Secret)> NewRealmAsync(bool development = false)
    {
        var realm = $"t{Guid.NewGuid():N}"[..16];
        _realms.Add(realm);
        var admin = new IdentityProviderAdmin(_baseAddress, KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret, development);
        await new TenantRealm(_http, admin).EnsureAsync(realm, "Acme Corporation", _secrets, new Dictionary<string, string>(), CancellationToken);
        await new RealmSync(_http, _baseAddress).SyncPlatformAddressesAsync(realm, _secrets.Activation, [Host], CancellationToken);

        // Most tests here use an outside client, so the realm starts open.
        await SwitchAsync(realm, TenantOutsideClients.All);

        // The client names no scope, so the test shows that the realm's default makes the scope available.
        using var created = await SendAsync(HttpMethod.Post, $"admin/realms/{realm}/clients", new
        {
            clientId = ClientId,
            publicClient = true,
            standardFlowEnabled = true,
            redirectUris = new[] { RedirectUri },
            protocolMappers = new[] { _rolesMapper },
        });
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);

        // The agent client gets the same stand-in, because its tokens call /mcp like any other client's.
        using var agentMapped = await SendAsync(
            HttpMethod.Post, $"admin/realms/{realm}/clients/{(await AgentClientAsync(realm)).GetProperty("id").GetString()}/protocol-mappers/models", _rolesMapper);
        Assert.Equal(HttpStatusCode.Created, agentMapped.StatusCode);

        const string secret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
        using var user = await SendAsync(HttpMethod.Post, $"admin/realms/{realm}/users", new
        {
            username = Username,
            enabled = true,
            emailVerified = true,
            email = $"{Username}@example.test",
            firstName = "Pat",
            lastName = "Example",
            credentials = new object[]
            {
                new { type = "password", value = Password, temporary = false },
                new
                {
                    type = "otp",
                    secretData = $$"""{"value":"{{secret}}"}""",
                    credentialData = """{"subType":"totp","digits":6,"counter":0,"period":30,"algorithm":"HmacSHA1","secretEncoding":"BASE32"}""",
                },
            },
        });
        Assert.Equal(HttpStatusCode.Created, user.StatusCode);
        return (realm, secret);
    }

    private Task SwitchAsync(string realm, string mode, string[]? domains = null, params string[] allowed) =>
        new RealmSync(_http, _baseAddress).SyncOutsideClientsAsync(realm, _secrets.Activation, mode, allowed, domains ?? [], CancellationToken);

    private async Task<JsonElement> OutsideClientAsync(string realm, string clientId) =>
        (await GetJsonAsync($"admin/realms/{realm}/clients?clientId={Uri.EscapeDataString(clientId)}")).EnumerateArray().Single();

    // A client that is off gets no code: Keycloak answers its authorization request with an error page and never with a redirect that carries a code.
    private async Task AssertNoCodeAsync(string realm, string clientId, string redirectUri, string scope = $"openid {RealmSync.AuthoringScope}")
    {
        using var response = await _http.GetAsync(new Uri(_baseAddress, AuthorizePath(realm, clientId, redirectUri, scope) + Pkce.New().Query), CancellationToken);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Null(response.Headers.Location);
    }

    private static string AuthorizePath(string realm, string clientId = ClientId, string redirectUri = RedirectUri, string scope = $"openid {RealmSync.AuthoringScope}") =>
        $"realms/{realm}/protocol/openid-connect/auth?client_id={Uri.EscapeDataString(clientId)}&redirect_uri={Uri.EscapeDataString(redirectUri)}&response_type=code&scope={Uri.EscapeDataString(scope)}";

    /// <summary>
    /// Signs the person in at the realm as a browser does, with the code flow and PKCE <c>S256</c>, and returns the token response. A client that
    /// requires consent gets the consent page, which the person allows. <paramref name="onConsent"/> sees the client name that the page shows.
    /// </summary>
    private async Task<(JsonElement Tokens, string? ConsentFor)> SignInAsync(
        string realm, string secret, string clientId = ClientId, string redirectUri = RedirectUri, string? resource = null, Action<string>? onConsent = null,
        string scope = $"openid {RealmSync.AuthoringScope}", string? clientSecret = null)
    {
        var pkce = Pkce.New();
        var query = pkce.Query;
        if (resource is not null)
        {
            query += $"&resource={Uri.EscapeDataString(resource)}";
        }

        var authorize = new Uri(_baseAddress, AuthorizePath(realm, clientId, redirectUri, scope) + query);
        var (password, cookies) = await KeycloakSignIn.SubmitPasswordAsync(_http, authorize, Username, Password);
        var passwordCookies = WithCookies(cookies, password);
        var login = await KeycloakSignIn.SubmitCodeAsync(_http, password, cookies, Username, DevelopmentTotp.CodeFromSecret(secret));
        string? consentFor = null;
        var cookieHeader = WithCookies(passwordCookies, login);
        // Keycloak sends the browser on to the consent step at its own address.
        if (login.StatusCode == HttpStatusCode.Found && login.Headers.Location!.AbsoluteUri.StartsWith(_baseAddress.AbsoluteUri, StringComparison.Ordinal))
        {
            using var step = new HttpRequestMessage(HttpMethod.Get, login.Headers.Location);
            step.Headers.Add("Cookie", cookieHeader);
            login = await _http.SendAsync(step, CancellationToken);
            cookieHeader = WithCookies(cookieHeader, login);
        }

        if (login.StatusCode == HttpStatusCode.OK)
        {
            var html = await login.Content.ReadAsStringAsync(CancellationToken);
            Assert.Equal("consent", KeycloakSignIn.Page(html));
            consentFor = KeycloakSignIn.Property(html, "clientName")!;
            onConsent?.Invoke(consentFor);
            using var accepted = new HttpRequestMessage(HttpMethod.Post, new Uri(_baseAddress, KeycloakSignIn.Property(html, "oauthAction")))
            {
                Content = new FormUrlEncodedContent(new Dictionary<string, string>
                {
                    ["code"] = KeycloakSignIn.Property(html, "code")!,
                    ["accept"] = "yes",
                }),
            };
            accepted.Headers.Add("Cookie", cookieHeader);
            login = await _http.SendAsync(accepted, CancellationToken);
        }

        Assert.True(login.StatusCode == HttpStatusCode.Found, await login.Content.ReadAsStringAsync(CancellationToken));
        var location = login.Headers.Location!;
        Assert.StartsWith(redirectUri, location.AbsoluteUri, StringComparison.Ordinal);
        var code = HttpUtility.ParseQueryString(location.Query)["code"];
        Assert.False(string.IsNullOrEmpty(code), location.AbsoluteUri);

        var form = new Dictionary<string, string>
        {
            ["grant_type"] = "authorization_code",
            ["client_id"] = clientId,
            ["code"] = code,
            ["redirect_uri"] = redirectUri,
            ["code_verifier"] = pkce.Verifier,
        };
        if (clientSecret is not null)
        {
            form["client_secret"] = clientSecret;
        }

        var response = await TokenAsync(realm, form);
        Assert.True(response.Status == HttpStatusCode.OK, response.Body.GetRawText());
        return (response.Body, consentFor);
    }

    // The Cookie header that the browser sends after a response: a cookie that the response sets again replaces the one the browser held.
    private static string WithCookies(string cookieHeader, HttpResponseMessage response)
    {
        var cookies = cookieHeader.Split("; ").ToDictionary(cookie => cookie.Split('=', 2)[0], cookie => cookie);
        if (response.Headers.TryGetValues("Set-Cookie", out var setCookies))
        {
            foreach (var cookie in setCookies.Select(setCookie => setCookie.Split(';')[0]))
            {
                cookies[cookie.Split('=', 2)[0]] = cookie;
            }
        }

        return string.Join("; ", cookies.Values);
    }

    /// <summary>Registers a client at the realm without a token, as an outside MCP client does. The <paramref name="overrides"/> replace the fields of a valid registration.</summary>
    private async Task<(HttpStatusCode Status, JsonElement Body)> RegisterAsync(string realm, Dictionary<string, object?> overrides)
    {
        var registration = new Dictionary<string, object?>
        {
            ["client_name"] = DraftHelper,
            ["redirect_uris"] = new[] { LoopbackRedirectUri },
            ["grant_types"] = new[] { "authorization_code", "refresh_token" },
            ["response_types"] = new[] { "code" },
            ["token_endpoint_auth_method"] = "none",
            ["scope"] = RealmSync.AuthoringScope,
        };
        foreach (var (name, value) in overrides)
        {
            registration[name] = value;
        }

        using var response = await _http.PostAsJsonAsync(
            new Uri(_baseAddress, $"realms/{realm}/clients-registrations/openid-connect"), registration, CancellationToken);
        return (response.StatusCode, await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken));
    }

    /// <summary>The platform audit records of a consent on the server's platform database, each as the actor, a space and what changed.</summary>
    private static async Task<List<string>> ConsentRecordsAsync(McpServer server) =>
        [.. ((string)(await PostgreSqlServer.AdminScalarAsync(
            server.Platform,
            """
            SELECT coalesce(string_agg(actor || ' ' || array_to_string(changed, ','), '|' ORDER BY occurred_at), '')
            FROM platform.audit_records WHERE command = 'tenant connected-app consent'
            """,
            CancellationToken))!).Split('|', StringSplitOptions.RemoveEmptyEntries)];

    // The realm refuses a code it has seen, and a token issued in the same second as a revoke is refused, so the next sign-in waits for a new 30-second period.
    private static async Task WaitForNextAuthenticatorPeriodAsync()
    {
        var period = DateTimeOffset.UtcNow.ToUnixTimeSeconds() / 30;
        while (true)
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            if (now / 30 > period && now % 30 < 27)
            {
                return;
            }

            await Task.Delay(TimeSpan.FromMilliseconds(500), CancellationToken);
        }
    }

    private async Task<McpInitialize> InitializeMcpAsync(string realm, string? accessToken)
    {
        await using var server = await StartMcpAsync(realm, administrator: false);
        return await server.InitializeAsync(accessToken);
    }

    /// <summary>
    /// Starts the Axis server on the tenant <c>a</c> at <see cref="Host"/> over the realm, with the shared tenant database and a new platform
    /// database. With <paramref name="administrator"/> it also has the realm details and the users client, and a test sign-in of the tenant administrator
    /// <c>admin</c>, so the connected apps routes work.
    /// </summary>
    private async Task<McpServer> StartMcpAsync(string realm, bool administrator)
    {
        var applications = Directory.CreateTempSubdirectory("axis-mcp-realm-").FullName;
        var platform = await database.CreateDatabaseAsync("mcp_realm", CancellationToken);
        await DataDatabaseFixture.MigrateTenantAsync(database.ConnectionString, CancellationToken);
        var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseTestPlatform(platform);
            builder.UseSetting("Tenants:a:Hosts:0", Host);
            builder.UseSetting("Tenants:a:ConnectionString", PostgreSqlServer.RuntimeConnectionString(database.ConnectionString));
            builder.UseSetting("Tenants:a:SchemaConnectionString", database.ConnectionString);
            builder.UseSetting("Tenants:a:Oidc:Authority", new Uri(_baseAddress, $"realms/{realm}").ToString());
            builder.UseSetting("Tenants:a:Oidc:ClientId", TenantRealm.PlatformClientId);
            builder.UseSetting("Tenants:a:Oidc:ClientSecret", _secrets.Platform);
            builder.UseSetting("Studio:AuthorRole", "author");
            builder.UseSetting("Studio:ApplicationsPath", applications);
            if (administrator)
            {
                builder.UseSetting("Tenants:a:Realm:Name", realm);
                builder.UseSetting("Tenants:a:Realm:ActivationClientSecret", _secrets.Activation);
                builder.UseSetting("Tenants:a:Oidc:UsersClientSecret", _secrets.Users);
                builder.UseSetting("Users:AdministratorRole", AdministratorRole);
                builder.UseTestAuthentication(new TestIdentity("admin", "Admin", AdministratorRole));
            }
        });
        var client = factory.CreateClient(new WebApplicationFactoryClientOptions
        {
            BaseAddress = new Uri("https://localhost"),
            AllowAutoRedirect = false,
            HandleCookies = false,
        });
        return new McpServer(factory, client, applications, platform);
    }

    private sealed class McpServer(WebApplicationFactory<Program> factory, HttpClient client, string applications, string platform) : IAsyncDisposable
    {
        /// <summary>The connection string of the platform database that the server uses.</summary>
        public string Platform { get; } = platform;

        public async Task<McpInitialize> InitializeAsync(string? accessToken)
        {
            using var response = await McpTestCalls.PostAsync(client, Host, accessToken, McpTestCalls.Initialize("2025-11-25"), null, null, null, CancellationToken);
            return new McpInitialize(
                response.StatusCode,
                await response.Content.ReadAsStringAsync(CancellationToken),
                response.Headers.TryGetValues("Mcp-Session-Id", out var sessions) ? Assert.Single(sessions) : null);
        }

        /// <summary>Sends a request as the tenant administrator <c>admin</c> with the header that every write needs.</summary>
        public async Task<HttpStatusCode> PostAsAdministratorAsync(string path)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(path, UriKind.Relative));
            request.Headers.Add(TestAuthentication.Header, "admin");
            request.Headers.Add("X-Axis-Csrf", "1");
            using var response = await client.SendAsync(request, CancellationToken);
            return response.StatusCode;
        }

        public async ValueTask DisposeAsync()
        {
            client.Dispose();
            await factory.DisposeAsync();
            Directory.Delete(applications, recursive: true);
        }
    }

    private sealed record McpInitialize(HttpStatusCode Status, string Body, string? SessionId);

    private Task<(HttpStatusCode Status, JsonElement Body)> RefreshAsync(string realm, string refreshToken, string clientId = ClientId) =>
        TokenAsync(realm, new Dictionary<string, string>
        {
            ["grant_type"] = "refresh_token",
            ["client_id"] = clientId,
            ["refresh_token"] = refreshToken,
        });

    private async Task<(HttpStatusCode Status, JsonElement Body)> TokenAsync(string realm, Dictionary<string, string> form)
    {
        using var content = new FormUrlEncodedContent(form);
        using var response = await _http.PostAsync(new Uri(_baseAddress, $"realms/{realm}/protocol/openid-connect/token"), content, CancellationToken);
        return (response.StatusCode, await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken));
    }

    // The claims of an access token, read from its payload without checking the signature, which the MCP server checks.
    private static JsonDocument Claims(string accessToken)
    {
        var payload = accessToken.Split('.')[1].Replace('-', '+').Replace('_', '/');
        payload = payload.PadRight(payload.Length + ((4 - (payload.Length % 4)) % 4), '=');
        return JsonDocument.Parse(Convert.FromBase64String(payload));
    }

    private static string Subject(string accessToken)
    {
        using var claims = Claims(accessToken);
        return claims.RootElement.GetProperty("sub").GetString()!;
    }

    private static List<string> Audiences(string accessToken)
    {
        using var claims = Claims(accessToken);
        var audience = claims.RootElement.GetProperty("aud");
        return audience.ValueKind == JsonValueKind.Array
            ? [.. audience.EnumerateArray().Select(item => item.GetString()!)]
            : [audience.GetString()!];
    }

    private async Task<JsonElement> GetJsonAsync(string path)
    {
        using var response = await SendAsync(HttpMethod.Get, path);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken);
    }

    private async Task<HttpResponseMessage> SendAsync(HttpMethod method, string path, object? body = null)
    {
        using var request = new HttpRequestMessage(method, new Uri(_baseAddress, path));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _token);
        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }

        return await _http.SendAsync(request, CancellationToken);
    }

    private async Task<string> MasterTokenAsync()
    {
        using var content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = KeycloakFixture.AdminClientId,
            ["client_secret"] = KeycloakFixture.AdminClientSecret,
        });
        using var response = await _http.PostAsync(new Uri(_baseAddress, "realms/master/protocol/openid-connect/token"), content, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken);
        return body.GetProperty("access_token").GetString()!;
    }
}
