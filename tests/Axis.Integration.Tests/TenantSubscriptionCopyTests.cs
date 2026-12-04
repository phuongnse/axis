using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Axis.Admin;
using Axis.Server.Tests;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// The cell's copy of a tenant's subscription: <c>PUT /api/cell/tenants/{id}/subscription</c> stores it and <c>GET /api/tenant/usage</c>
/// answers it as <c>subscription</c>, see <c>docs/reference/tenant-lifecycle.md#routes</c> and
/// <c>docs/reference/subscriptions.md#what-a-tenant-administrator-sees</c>, with real PostgreSQL and Keycloak. Each test makes the
/// realm of a tenant served at <c>{id}.vn.example.test</c>, with the realm's users client, which the usage route needs, and deletes it at
/// the end. The operator calls the provisioning API on the console host with a bearer token of a realm made for the test.
/// </summary>
public sealed class TenantSubscriptionCopyTests(PostgreSqlFixture database, KeycloakFixture keycloak) : IClassFixture<PostgreSqlFixture>, IAsyncLifetime
{
    private const string AdministratorRole = "tenant-administrator";
    private const string OperatorRole = "cell-operator";
    private const string ClientId = "subscription-caller";
    private const string ClientSecret = "subscription-development-secret";
    private const string NextAt = "2026-12-16T00:00:00Z";

    private static readonly Uri _console = new("http://console.test/");

    private readonly HttpClient _http = new();
    private readonly string _operatorRealm = $"sub-{Guid.NewGuid():N}"[..16];
    private Uri _baseAddress = null!;
    private string _platform = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync()
    {
        _baseAddress = await keycloak.BaseAddressAsync();
        var admin = await TokenAsync("master", KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret);
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(_baseAddress, "admin/realms"));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", admin);
        request.Content = JsonContent.Create(new
        {
            realm = _operatorRealm,
            enabled = true,
            roles = new { realm = new[] { new { name = OperatorRole } } },
            clients = new[]
            {
                new
                {
                    clientId = ClientId,
                    enabled = true,
                    publicClient = false,
                    secret = ClientSecret,
                    serviceAccountsEnabled = true,
                    standardFlowEnabled = false,
                    directAccessGrantsEnabled = false,
                },
            },
            users = new[]
            {
                new
                {
                    username = $"service-account-{ClientId}",
                    enabled = true,
                    serviceAccountClientId = ClientId,
                    realmRoles = new[] { OperatorRole },
                },
            },
        });
        using var response = await _http.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
    }

    public async ValueTask DisposeAsync()
    {
        await DeleteRealmAsync(_operatorRealm);
        _http.Dispose();
    }

    [Fact]
    public async Task A_tenant_with_no_copy_answers_null_and_after_the_put_the_usage_route_answers_the_copy_and_a_repeat_writes_the_same_row()
    {
        var id = await AddRealmTenantAsync("active");
        try
        {
            await using var factory = Start();
            using var administrator = TenantClient(factory, id).SignedInAs("admin");
            using var console = ConsoleClient(factory);
            var token = await TokenAsync(_operatorRealm, ClientId, ClientSecret);

            var before = await UsageAsync(administrator);
            Assert.Equal(JsonValueKind.Null, before.GetProperty("subscription").ValueKind);

            using var first = await PutAsync(console, token, id, "trialing");
            var after = await UsageAsync(administrator);
            var rows = await RowsAsync(id);
            using var second = await PutAsync(console, token, id, "trialing");
            var repeated = await UsageAsync(administrator);

            Assert.Equal(HttpStatusCode.OK, first.StatusCode);
            var stored = await first.Content.ReadFromJsonAsync<JsonElement>(CancellationToken);
            Assert.Equal("Team", stored.GetProperty("planName").GetProperty("en").GetString());
            Assert.Equal("trialing", stored.GetProperty("state").GetString());
            var subscription = after.GetProperty("subscription");
            Assert.Equal("Team", subscription.GetProperty("planName").GetProperty("en").GetString());
            Assert.Equal("Nhóm", subscription.GetProperty("planName").GetProperty("vi").GetString());
            Assert.Equal("trialing", subscription.GetProperty("state").GetString());
            Assert.Equal(DateTimeOffset.Parse(NextAt, null, System.Globalization.DateTimeStyles.AssumeUniversal), subscription.GetProperty("nextAt").GetDateTimeOffset());
            Assert.Equal(HttpStatusCode.OK, second.StatusCode);
            Assert.Equal(subscription.GetRawText(), repeated.GetProperty("subscription").GetRawText());
            Assert.Single(rows);
            Assert.Equal(rows, await RowsAsync(id));
            Assert.Equal(0, await CountAsync("SELECT count(*) FROM platform.audit_records WHERE tenant_id = @id", id));
        }
        finally
        {
            await DeleteRealmAsync(id);
        }
    }

    [Fact]
    public async Task While_the_tenants_status_is_read_only_the_usage_route_answers_the_state_read_only()
    {
        var id = await AddRealmTenantAsync("readOnly");
        try
        {
            await using var factory = Start();
            using var administrator = TenantClient(factory, id).SignedInAs("admin");
            using var console = ConsoleClient(factory);
            var token = await TokenAsync(_operatorRealm, ClientId, ClientSecret);

            using var put = await PutAsync(console, token, id, "active");
            var usage = await UsageAsync(administrator);

            Assert.Equal(HttpStatusCode.OK, put.StatusCode);
            var subscription = usage.GetProperty("subscription");
            Assert.Equal("readOnly", subscription.GetProperty("state").GetString());
            Assert.Equal("Team", subscription.GetProperty("planName").GetProperty("en").GetString());
            Assert.Equal("active", (await RowsAsync(id))[0].Split('|')[2]);
        }
        finally
        {
            await DeleteRealmAsync(id);
        }
    }

    private static async Task<HttpResponseMessage> PutAsync(HttpClient client, string token, string tenant, string state)
    {
        using var request = new HttpRequestMessage(HttpMethod.Put, new Uri($"/api/cell/tenants/{tenant}/subscription", UriKind.Relative))
        {
            Content = JsonContent.Create(new { planName = new { en = "Team", vi = "Nhóm" }, state, nextAt = NextAt }),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await client.SendAsync(request, CancellationToken);
    }

    private static async Task<JsonElement> UsageAsync(HttpClient client)
    {
        using var response = await client.GetAsync(new Uri("/api/tenant/usage", UriKind.Relative), CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken);
    }

    private static HttpClient TenantClient(WebApplicationFactory<Program> factory, string id) =>
        factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri($"http://{id}.vn.example.test") });

    private static HttpClient ConsoleClient(WebApplicationFactory<Program> factory) =>
        factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = _console, AllowAutoRedirect = false });

    private WebApplicationFactory<Program> Start()
    {
        var platform = _platform;
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseTestPlatform(platform);
            builder.UseSetting("Tenancy:Source", "directory");

            // An hour, so the timer never races a refresh.
            builder.UseSetting("Tenancy:RefreshInterval", "01:00:00");
            builder.UseSetting("Cell:Id", "vn-1");
            builder.UseSetting("Cell:Region", "vn");
            builder.UseSetting("Cell:TenantDomain", "vn.example.test");
            builder.UseSetting("Cell:ConsoleHost", _console.Host);
            builder.UseSetting("Cell:OperatorRealm", _operatorRealm);
            builder.UseSetting("Cell:OperatorRole", OperatorRole);
            builder.UseSetting("IdentityProvider:Url", _baseAddress.ToString());
            builder.UseSetting("Users:AdministratorRole", AdministratorRole);
            builder.UseTestAuthentication(new TestIdentity("admin", "Admin", AdministratorRole));
        });
    }

    // The tenant and its realm exist before the server starts, as the directory loads at start.
    private async Task<string> AddRealmTenantAsync(string status)
    {
        _platform = await CellTestPlatform.CreateAsync(database, new Uri(_baseAddress, "realms/axis"), CancellationToken);
        var id = $"sc-{Guid.NewGuid():N}"[..16];
        const string usersSecret = "users-secret-1";
        await new TenantRealm(_http, new IdentityProviderAdmin(_baseAddress, KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret))
            .EnsureAsync(id, "Acme", new TenantRealmSecrets("platform-secret-1", "activation-secret-1", usersSecret, "agent-secret-1"), new Dictionary<string, string>(), CancellationToken);
        try
        {
            await CellTestPlatform.AddRealmTenantAsync(
                database, _platform, id, status, _baseAddress, usersSecret, CancellationToken, "activation-secret-1", $"{id}.vn.example.test");
        }
        catch
        {
            await DeleteRealmAsync(id);
            throw;
        }

        return id;
    }

    // The plan names, the state and the next date of each row of the tenant, as one text.
    private async Task<List<string>> RowsAsync(string id)
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand(
            "SELECT plan_name_en || '|' || plan_name_vi || '|' || state || '|' || next_at::text FROM platform.tenant_subscriptions WHERE tenant_id = @id",
            connection);
        command.Parameters.AddWithValue("id", id);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var rows = new List<string>();
        while (await reader.ReadAsync(CancellationToken))
        {
            rows.Add(reader.GetString(0));
        }

        return rows;
    }

    private async Task<long> CountAsync(string sql, string id)
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand(sql, connection);
        command.Parameters.AddWithValue("id", id);
        return (long)(await command.ExecuteScalarAsync(CancellationToken))!;
    }

    private async Task<string> TokenAsync(string realm, string clientId, string secret)
    {
        using var content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = clientId,
            ["client_secret"] = secret,
        });
        using var response = await _http.PostAsync(new Uri(_baseAddress, $"realms/{realm}/protocol/openid-connect/token"), content, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken)).GetProperty("access_token").GetString()!;
    }

    private async Task DeleteRealmAsync(string realm)
    {
        var admin = await TokenAsync("master", KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret);
        using var request = new HttpRequestMessage(HttpMethod.Delete, new Uri(_baseAddress, $"admin/realms/{realm}"));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", admin);
        using var response = await _http.SendAsync(request, CancellationToken);
        Assert.True(response.IsSuccessStatusCode || response.StatusCode == HttpStatusCode.NotFound,
            $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri} returned {(int)response.StatusCode} {response.StatusCode}.");
    }
}
