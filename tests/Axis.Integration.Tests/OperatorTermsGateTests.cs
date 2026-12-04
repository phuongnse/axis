using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Axis.Admin;
using Axis.Server.Tenancy;
using Axis.Server.Tests;
using Axis.Tenancy;
using Axis.Tenancy.Platform;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.Integration.Tests;

/// <summary>
/// While the operator's new terms wait, the cell refuses a tenant administrator's other API calls with a <c>403</c> whose <c>reason</c> is
/// <c>operator-terms-pending</c>, see <c>docs/reference/security.md#the-operators-new-terms</c>, with real PostgreSQL and Keycloak. Each
/// test makes the realm of a tenant served at <c>{id}.vn.example.test</c>, with the realm's users client, and deletes it at the end. The
/// terms are stored in the platform database and the host reads them at a directory refresh, which the test triggers itself.
/// </summary>
public sealed class OperatorTermsGateTests(PostgreSqlFixture database, KeycloakFixture keycloak) : IClassFixture<PostgreSqlFixture>, IDisposable
{
    private const string AdministratorRole = "tenant-administrator";
    private const string ActivationSecret = "activation-secret-1";
    private const string Reason = "operator-terms-pending";
    private const string Users = "/api/users";
    private const string Records = "/api/apps/AnyApp/entities/Item/records";
    private const string Accept = """{"termsVersion":"2","dpaVersion":"1","privacyVersion":"3"}""";

    private readonly HttpClient _http = new();
    private Uri _baseAddress = null!;
    private string _platform = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public void Dispose() => _http.Dispose();

    [Fact]
    public async Task While_a_version_waits_an_administrators_other_calls_answer_403_with_the_reason_and_the_open_calls_answer()
    {
        var id = await AddRealmTenantAsync();
        try
        {
            await using var factory = Start();
            using var administrator = Client(factory, id).SignedInAs("admin");
            await SetTermsAsync(factory, id);

            using var users = await SendAsync(administrator, HttpMethod.Get, Users);
            using var write = await SendAsync(administrator, HttpMethod.Post, Records, "{}");
            using var unrouted = await SendAsync(administrator, HttpMethod.Get, "/api/nothing-is-here");

            Assert.True(await IsRefusedAsync(users), "GET /api/users");
            Assert.True(await IsRefusedAsync(write), "a record write");
            Assert.True(await IsRefusedAsync(unrouted), "a path with no route");
            Assert.Equal(HttpStatusCode.Forbidden, users.StatusCode);
            using var problem = JsonDocument.Parse(await users.Content.ReadAsStringAsync(CancellationToken));
            Assert.Equal("Accept the new terms to go on.", problem.RootElement.GetProperty("title").GetString());

            // Each open route exists, so the open list names no route that is gone.
            var routes = ApiRoutes.From(factory.Services).Select(route => route.Name).ToHashSet(StringComparer.Ordinal);
            Assert.All(OperatorTermsGate.OpenRoutes, key => Assert.Contains(key, routes));

            // The acceptance comes last but one, since it ends the wait, and sign-out last.
            foreach (var (method, path, body) in new[]
            {
                (HttpMethod.Get, "/api/me", null),
                (HttpMethod.Get, "/api/licences", null),
                (HttpMethod.Get, "/api/site", null),
                (HttpMethod.Get, "/api/texts/en", null),
                (HttpMethod.Post, "/api/auth/sign-out", "{}"),
                (HttpMethod.Post, "/api/me/operator-terms", Accept),
            })
            {
                using var response = await SendAsync(administrator, method, path, body);
                Assert.False(await IsRefusedAsync(response), $"{method} {path} answered the refusal.");
            }
        }
        finally
        {
            await DeleteRealmAsync(id);
        }
    }

    [Fact]
    public async Task A_person_who_is_not_an_administrator_gets_the_same_answers_as_when_nothing_waits()
    {
        var id = await AddRealmTenantAsync();
        try
        {
            await using var factory = Start();
            using var member = Client(factory, id).SignedInAs("member");
            using var anonymous = Client(factory, id);
            var calls = new[] { (HttpMethod.Get, Users, (string?)null), (HttpMethod.Post, Records, "{}") };

            var before = new List<HttpStatusCode>();
            foreach (var (method, path, body) in calls)
            {
                using var response = await SendAsync(member, method, path, body);
                before.Add(response.StatusCode);
            }

            await SetTermsAsync(factory, id);
            var after = new List<HttpStatusCode>();
            foreach (var (method, path, body) in calls)
            {
                using var response = await SendAsync(member, method, path, body);
                Assert.False(await IsRefusedAsync(response), $"{method} {path} answered the refusal.");
                after.Add(response.StatusCode);
            }

            using var anonymousUsers = await SendAsync(anonymous, HttpMethod.Get, Users);

            Assert.Equal(before, after);
            Assert.Equal(HttpStatusCode.Forbidden, after[0]);
            Assert.Equal(HttpStatusCode.Unauthorized, anonymousUsers.StatusCode);
            Assert.False(await IsRefusedAsync(anonymousUsers));
        }
        finally
        {
            await DeleteRealmAsync(id);
        }
    }

    [Fact]
    public async Task After_the_acceptance_the_administrators_next_call_answers_200_on_the_same_host_without_a_refresh()
    {
        var id = await AddRealmTenantAsync();
        try
        {
            await using var factory = Start();
            using var administrator = Client(factory, id).SignedInAs("admin");
            using var before = await SendAsync(administrator, HttpMethod.Get, Users);
            await SetTermsAsync(factory, id);
            using var refused = await SendAsync(administrator, HttpMethod.Get, Users);

            using var accept = await SendAsync(administrator, HttpMethod.Post, "/api/me/operator-terms", Accept);
            using var after = await SendAsync(administrator, HttpMethod.Get, Users);

            Assert.Equal(HttpStatusCode.OK, before.StatusCode);
            Assert.True(await IsRefusedAsync(refused));
            Assert.Equal(HttpStatusCode.NoContent, accept.StatusCode);
            Assert.Equal(HttpStatusCode.OK, after.StatusCode);

            // A refresh that read the tenant before the acceptance would put the waiting state back, so this host still lets the person through.
            await using (var context = Platform())
            {
                await context.Database.ExecuteSqlAsync(
                    $"DELETE FROM platform.tenant_operator_terms_acceptances WHERE tenant_id = {id}", CancellationToken);
            }

            await factory.Services.GetRequiredService<TenantDirectoryRefresh>().RefreshAsync(CancellationToken);
            using var stale = await SendAsync(administrator, HttpMethod.Get, Users);
            Assert.Equal(HttpStatusCode.OK, stale.StatusCode);
        }
        finally
        {
            await DeleteRealmAsync(id);
        }
    }

    private static async Task<bool> IsRefusedAsync(HttpResponseMessage response)
    {
        if (response.StatusCode != HttpStatusCode.Forbidden)
        {
            return false;
        }

        try
        {
            using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
            return body.RootElement.TryGetProperty("reason", out var reason) && reason.GetString() == Reason;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static async Task<HttpResponseMessage> SendAsync(HttpClient client, HttpMethod method, string path, string? body = null)
    {
        using var request = new HttpRequestMessage(method, new Uri(path, UriKind.Relative));
        if (body is not null)
        {
            request.Content = new StringContent(body, Encoding.UTF8, "application/json");
        }

        if (method != HttpMethod.Get)
        {
            request.Headers.Add("X-Axis-Csrf", "1");
        }

        return await client.SendAsync(request, CancellationToken);
    }

    // Terms 2 waits (the tenant accepted 1), the data processing agreement 1 does not, and the Privacy policy is 3. The host reads
    // them at its next directory refresh.
    private async Task SetTermsAsync(WebApplicationFactory<Program> factory, string id)
    {
        await using (var context = Platform())
        {
            context.TenantOperatorTerms.AddRange(
                Row(id, "terms", "2", "1"),
                Row(id, "dpa", "1", "1"),
                Row(id, "privacy", "3", null));
            await context.SaveChangesAsync(CancellationToken);
        }

        await factory.Services.GetRequiredService<TenantDirectoryRefresh>().RefreshAsync(CancellationToken);
    }

    private static TenantOperatorTermsRow Row(string id, string document, string version, string? accepted) => new()
    {
        TenantId = id,
        Document = document,
        Version = version,
        UrlEn = $"https://legal.example.test/{document}/{version}/en",
        UrlVi = $"https://legal.example.test/{document}/{version}/vi",
        Accepted = accepted,
        UpdatedAt = DateTimeOffset.UtcNow,
    };

    private PlatformDbContext Platform() => new(new DbContextOptionsBuilder<PlatformDbContext>().UseNpgsql(_platform).Options);

    private static HttpClient Client(WebApplicationFactory<Program> factory, string id) =>
        factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri($"http://{id}.vn.example.test") });

    private WebApplicationFactory<Program> Start()
    {
        var platform = _platform;
        var authority = new Uri(_baseAddress, "realms/axis");
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseTestPlatform(platform);
            builder.UseSetting("Tenancy:Source", "directory");

            // An hour, so the timer never races the refresh that a test triggers itself.
            builder.UseSetting("Tenancy:RefreshInterval", "01:00:00");
            builder.UseSetting("Cell:Id", "vn-1");
            builder.UseSetting("Cell:Region", "vn");
            builder.UseSetting("Cell:TenantDomain", "vn.example.test");
            builder.UseSetting("Cell:ConsoleHost", "console.test");
            builder.UseSetting("Cell:OperatorRealm", "operator");
            builder.UseSetting("Cell:OperatorRole", "cell-operator");
            builder.UseSetting("IdentityProvider:Url", authority.ToString());
            builder.UseSetting("Users:AdministratorRole", AdministratorRole);
            builder.UseTestAuthentication(new TestIdentity("admin", "Admin", AdministratorRole), new TestIdentity("member", "Member"));
        });
    }

    // The tenant and its realm exist before the server starts, as the directory loads at start.
    private async Task<string> AddRealmTenantAsync()
    {
        _baseAddress = await keycloak.BaseAddressAsync();
        _platform = await CellTestPlatform.CreateAsync(database, new Uri(_baseAddress, "realms/axis"), CancellationToken);
        var id = $"ot-{Guid.NewGuid():N}"[..16];
        const string usersSecret = "users-secret-1";
        await new TenantRealm(_http, new IdentityProviderAdmin(_baseAddress, KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret))
            .EnsureAsync(id, "Acme", new TenantRealmSecrets("platform-secret-1", ActivationSecret, usersSecret, "agent-secret-1"), new Dictionary<string, string>(), CancellationToken);
        try
        {
            await CellTestPlatform.AddRealmTenantAsync(
                database, _platform, id, "active", _baseAddress, usersSecret, CancellationToken, ActivationSecret, $"{id}.vn.example.test");
        }
        catch
        {
            await DeleteRealmAsync(id);
            throw;
        }

        return id;
    }

    private async Task DeleteRealmAsync(string realm)
    {
        using var content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = KeycloakFixture.AdminClientId,
            ["client_secret"] = KeycloakFixture.AdminClientSecret,
        });
        using var token = await _http.PostAsync(new Uri(_baseAddress, "realms/master/protocol/openid-connect/token"), content, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, token.StatusCode);
        var access = (await token.Content.ReadFromJsonAsync<JsonElement>(CancellationToken)).GetProperty("access_token").GetString()!;
        using var request = new HttpRequestMessage(HttpMethod.Delete, new Uri(_baseAddress, $"admin/realms/{realm}"));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", access);
        using var response = await _http.SendAsync(request, CancellationToken);
        Assert.True(response.IsSuccessStatusCode || response.StatusCode == HttpStatusCode.NotFound,
            $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri} returned {(int)response.StatusCode} {response.StatusCode}.");
    }
}
