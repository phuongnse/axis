using System.Buffers.Text;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Axis.Admin;

namespace Axis.Integration.Tests;

/// <summary>
/// The development realm in samples/keycloak issues tokens for the purchase request users, and for
/// the purchasing system that calls the sample's endpoints and the reporting system that calls the record API.
/// </summary>
public sealed class DevelopmentRealmTests(KeycloakFixture keycloak) : IAsyncLifetime
{
    private Uri? _authority;

    public static TheoryData<string, string, string[]> Users => new()
    {
        { "requester", "Requester User", ["employee", "requester"] },
        { "employee", "Employee User", ["employee"] },
        { "manager", "Manager User", ["department-manager"] },
        { "manager-2", "Manager 2 User", ["department-manager"] },
        { "finance-reviewer", "Finance Reviewer User", ["finance-reviewer"] },
        { "operator", "Operator User", ["operator"] },
        { "author", "Author User", ["author", "publisher"] },
        { "agent", "Agent User", ["agent"] },
        { "lead", "Lead User", ["service-desk-lead"] },
        { "approver", "Approver User", ["approver"] },
        { "lead-2", "Lead 2 User", ["service-desk-lead"] },
        { "asset-manager", "Asset Manager User", ["asset-manager"] },
        { "auditor", "Auditor User", ["auditor"] },
        { "administrator", "Administrator User", ["tenant-administrator"] },
        { "platform-operator", "Platform Operator User", ["platform-operator"] },
    };

    public async ValueTask InitializeAsync() => _authority = await keycloak.StartAsync();

    public ValueTask DisposeAsync() => ValueTask.CompletedTask;

    [Theory]
    [MemberData(nameof(Users))]
    public async Task Issues_tokens_with_the_user_id_name_and_roles(string id, string displayName, string[] roles)
    {
        using var response = await RequestTokenAsync(id, KeycloakFixture.Password);
        var body = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.True(response.StatusCode == HttpStatusCode.OK, body);

        using var tokens = JsonDocument.Parse(body);
        foreach (var name in new[] { "id_token", "access_token" })
        {
            using var payload = DecodePayload(tokens.RootElement.GetProperty(name).GetString()!);
            var claims = payload.RootElement;
            Assert.Equal(id, claims.GetProperty("sub").GetString());
            Assert.Equal(displayName, claims.GetProperty("name").GetString());
            Assert.Equal(JsonValueKind.Array, claims.GetProperty("roles").ValueKind);
            // Keycloak does not keep the order of a user's roles.
            Assert.Equal(roles.Order(StringComparer.Ordinal), claims.GetProperty("roles").EnumerateArray().Select(role => role.GetString()).Order(StringComparer.Ordinal));
        }
    }

    [Fact]
    public async Task Refuses_a_wrong_password()
    {
        using var response = await RequestTokenAsync("requester", "wrong");
        var body = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);

        Assert.True(response.StatusCode == HttpStatusCode.BadRequest, body);
        using var error = JsonDocument.Parse(body);
        Assert.Equal("invalid_grant", error.RootElement.GetProperty("error").GetString());
    }

    [Fact]
    public async Task Issues_the_purchasing_system_a_client_credentials_token_for_the_endpoints()
    {
        using var client = new HttpClient();
        using var form = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = KeycloakFixture.PurchasingClientId,
            ["client_secret"] = KeycloakFixture.PurchasingClientSecret,
        });
        using var response = await client.PostAsync(new Uri($"{_authority}/protocol/openid-connect/token"), form, TestContext.Current.CancellationToken);
        var body = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.True(response.StatusCode == HttpStatusCode.OK, body);

        using var tokens = JsonDocument.Parse(body);
        using var payload = DecodePayload(tokens.RootElement.GetProperty("access_token").GetString()!);
        var claims = payload.RootElement;
        Assert.Equal("purchasing-system", claims.GetProperty("sub").GetString());
        Assert.Equal("purchasing-system", claims.GetProperty("azp").GetString());
        Assert.Contains("axis-endpoints", Audiences(claims));
        Assert.Equal(JsonValueKind.Array, claims.GetProperty("roles").ValueKind);
        Assert.Equal(["purchasing-system"], claims.GetProperty("roles").EnumerateArray().Select(role => role.GetString()));
    }

    // Startup activation signs in as this client to add the samples' site clients and brokered providers.
    [Fact]
    public async Task Issues_the_activation_client_a_token_that_lists_the_identity_providers_of_the_realm()
    {
        using var client = new HttpClient();
        using var form = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = KeycloakFixture.ActivationClientId,
            ["client_secret"] = KeycloakFixture.ActivationClientSecret,
        });
        using var tokenResponse = await client.PostAsync(new Uri($"{_authority}/protocol/openid-connect/token"), form, TestContext.Current.CancellationToken);
        var tokenBody = await tokenResponse.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.True(tokenResponse.StatusCode == HttpStatusCode.OK, tokenBody);

        using var tokens = JsonDocument.Parse(tokenBody);
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri($"{await keycloak.BaseAddressAsync()}admin/realms/axis/identity-provider/instances"));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.RootElement.GetProperty("access_token").GetString());
        using var response = await client.SendAsync(request, TestContext.Current.CancellationToken);
        var body = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);

        Assert.True(response.StatusCode == HttpStatusCode.OK, body);
        using var providers = JsonDocument.Parse(body);
        Assert.Equal(JsonValueKind.Array, providers.RootElement.ValueKind);
    }

    [Fact]
    public async Task Issues_the_reporting_system_a_client_credentials_token_for_the_record_api()
    {
        using var client = new HttpClient();
        using var form = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = KeycloakFixture.ReportingClientId,
            ["client_secret"] = KeycloakFixture.ReportingClientSecret,
        });
        using var response = await client.PostAsync(new Uri($"{_authority}/protocol/openid-connect/token"), form, TestContext.Current.CancellationToken);
        var body = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.True(response.StatusCode == HttpStatusCode.OK, body);

        using var tokens = JsonDocument.Parse(body);
        using var payload = DecodePayload(tokens.RootElement.GetProperty("access_token").GetString()!);
        var claims = payload.RootElement;
        Assert.Equal("reporting-system", claims.GetProperty("sub").GetString());
        Assert.Equal("reporting-system", claims.GetProperty("azp").GetString());
        Assert.Contains("axis-services", Audiences(claims));
        Assert.DoesNotContain("axis-endpoints", Audiences(claims));
        Assert.Equal(JsonValueKind.Array, claims.GetProperty("roles").ValueKind);
        Assert.Equal(["reporting-system"], claims.GetProperty("roles").EnumerateArray().Select(role => role.GetString()));
    }

    // The E2E journeys use this token to call an endpoint as a realm user without the
    // purchasing-system role. A token from the sign-in client lacks the endpoint audience.
    [Fact]
    public async Task Issues_a_user_a_password_token_for_the_endpoints_through_the_purchasing_system_client()
    {
        using var client = new HttpClient();
        using var form = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "password",
            ["client_id"] = KeycloakFixture.PurchasingClientId,
            ["client_secret"] = KeycloakFixture.PurchasingClientSecret,
            ["username"] = "requester",
            ["password"] = KeycloakFixture.Password,
            ["otp"] = DevelopmentTotp.Code("requester"),
        });
        using var response = await client.PostAsync(new Uri($"{_authority}/protocol/openid-connect/token"), form, TestContext.Current.CancellationToken);
        var body = await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        Assert.True(response.StatusCode == HttpStatusCode.OK, body);

        using var tokens = JsonDocument.Parse(body);
        using var payload = DecodePayload(tokens.RootElement.GetProperty("access_token").GetString()!);
        var claims = payload.RootElement;
        Assert.Equal("requester", claims.GetProperty("sub").GetString());
        Assert.Contains("axis-endpoints", Audiences(claims));
        Assert.Equal(JsonValueKind.Array, claims.GetProperty("roles").ValueKind);
        Assert.Equal(["employee", "requester"], claims.GetProperty("roles").EnumerateArray().Select(role => role.GetString()).Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task The_fapi_client_accepts_an_update_that_its_client_policy_checks()
    {
        // The policy of the realm makes Keycloak refuse every update of the client that leaves DPoP-bound tokens off, so the legal sync of a realm that holds it would fail.
        var cancellationToken = TestContext.Current.CancellationToken;
        var baseAddress = await keycloak.BaseAddressAsync();
        using var http = new HttpClient { BaseAddress = baseAddress };
        using var tokenForm = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = KeycloakFixture.AdminClientId,
            ["client_secret"] = KeycloakFixture.AdminClientSecret,
        });
        using var tokenResponse = await http.PostAsync(new Uri("realms/master/protocol/openid-connect/token", UriKind.Relative), tokenForm, cancellationToken);
        tokenResponse.EnsureSuccessStatusCode();
        var token = (await tokenResponse.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).GetProperty("access_token").GetString();
        http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var clients = await http.GetFromJsonAsync<JsonElement>($"admin/realms/axis/clients?clientId={KeycloakFixture.FapiClientId}", cancellationToken);
        var client = Assert.Single(clients.EnumerateArray());
        Assert.Equal("true", client.GetProperty("attributes").GetProperty("dpop.bound.access.tokens").GetString());

        using var updated = await http.PutAsJsonAsync($"admin/realms/axis/clients/{client.GetProperty("id").GetString()}", client, cancellationToken);
        Assert.Equal(HttpStatusCode.NoContent, updated.StatusCode);
    }

    // Keeps the development realm in step with the realm that `tenant create` makes, see docs/development-services.md.
    [Fact]
    public async Task The_users_client_holds_the_realm_management_roles_that_tenant_create_gives()
    {
        var cancellationToken = TestContext.Current.CancellationToken;
        var baseAddress = await keycloak.BaseAddressAsync();
        using var http = new HttpClient { BaseAddress = baseAddress };
        using var tokenForm = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = KeycloakFixture.AdminClientId,
            ["client_secret"] = KeycloakFixture.AdminClientSecret,
        });
        using var tokenResponse = await http.PostAsync(new Uri("realms/master/protocol/openid-connect/token", UriKind.Relative), tokenForm, cancellationToken);
        tokenResponse.EnsureSuccessStatusCode();
        var token = (await tokenResponse.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).GetProperty("access_token").GetString();
        http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);

        async Task<string> ClientIdAsync(string clientId)
        {
            var clients = await http.GetFromJsonAsync<JsonElement>($"admin/realms/axis/clients?clientId={clientId}", cancellationToken);
            return Assert.Single(clients.EnumerateArray()).GetProperty("id").GetString()!;
        }

        var usersClient = await ClientIdAsync(KeycloakFixture.UsersClientId);
        var managementClient = await ClientIdAsync("realm-management");
        var serviceAccount = await http.GetFromJsonAsync<JsonElement>($"admin/realms/axis/clients/{usersClient}/service-account-user", cancellationToken);
        var userId = serviceAccount.GetProperty("id").GetString();
        var mappings = await http.GetFromJsonAsync<JsonElement>($"admin/realms/axis/users/{userId}/role-mappings/clients/{managementClient}", cancellationToken);

        Assert.Equal(
            TenantRealm.UsersRoles.Order(StringComparer.Ordinal),
            mappings.EnumerateArray().Select(role => role.GetProperty("name").GetString()!).Order(StringComparer.Ordinal));
    }

    // The password grant gets a token without a login page. Keycloak asks it for the code of a user who has an authenticator.
    private async Task<HttpResponseMessage> RequestTokenAsync(string username, string password)
    {
        using var client = new HttpClient();
        using var form = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "password",
            ["client_id"] = KeycloakFixture.ClientId,
            ["client_secret"] = KeycloakFixture.ClientSecret,
            ["username"] = username,
            ["password"] = password,
            ["otp"] = DevelopmentTotp.Code(username),
            ["scope"] = "openid",
        });
        return await client.PostAsync(new Uri($"{_authority}/protocol/openid-connect/token"), form, TestContext.Current.CancellationToken);
    }

    // Keycloak writes a single audience as a string and several as an array.
    private static List<string?> Audiences(JsonElement claims)
    {
        var audience = claims.GetProperty("aud");
        return audience.ValueKind == JsonValueKind.Array
            ? audience.EnumerateArray().Select(value => value.GetString()).ToList()
            : [audience.GetString()];
    }

    internal static JsonDocument DecodePayload(string token) =>
        JsonDocument.Parse(Base64Url.DecodeFromChars(token.Split('.')[1]));
}
