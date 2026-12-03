using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Axis.Server.Tenancy;
using Axis.Server.Tests;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.JsonWebTokens;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// A tenant administrator accepting the operator's new terms, and the provisioning API that sets and reads them, see
/// <c>docs/reference/tenant-lifecycle.md#routes</c>, with real PostgreSQL and Keycloak. Tenant <c>a</c> is served at <c>localhost</c> in a
/// cell and its preview tenant <c>a-preview</c> at <c>a-preview.vn.example.test</c>. The operator calls the provisioning API on the console
/// host with a bearer token of a realm made for the test.
/// </summary>
public sealed class OperatorTermsTests(PostgreSqlFixture database, KeycloakFixture keycloak) : IClassFixture<PostgreSqlFixture>, IAsyncLifetime
{
    private const string AdministratorRole = "tenant-administrator";
    private const string OperatorRole = "cell-operator";
    private const string ClientId = "terms-caller";
    private const string ClientSecret = "terms-development-secret";
    private const string ClientAddress = "203.0.113.9";

    private static readonly Uri _console = new("http://console.test/");

    private readonly HttpClient _http = new();
    private readonly string _realm = $"terms-{Guid.NewGuid():N}"[..16];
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
            realm = _realm,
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
        var admin = await TokenAsync("master", KeycloakFixture.AdminClientId, KeycloakFixture.AdminClientSecret);
        using var request = new HttpRequestMessage(HttpMethod.Delete, new Uri(_baseAddress, $"admin/realms/{_realm}"));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", admin);
        using var response = await _http.SendAsync(request, CancellationToken);
        Assert.True(response.IsSuccessStatusCode || response.StatusCode == HttpStatusCode.NotFound,
            $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri} returned {(int)response.StatusCode} {response.StatusCode}.");
        _http.Dispose();
    }

    [Fact]
    public async Task After_a_newer_terms_version_is_set_the_administrator_sees_only_terms_wait_accepts_them_once_and_the_acceptance_is_listed_in_full()
    {
        await using var factory = await StartAsync();
        using var administrator = factory.CreateClient().SignedInAs("admin");
        using var console = CreateConsoleClient(factory);
        var token = await TokenAsync(_realm, ClientId, ClientSecret);
        Assert.Equal(JsonValueKind.Null, (await MeAsync(administrator)).GetProperty("operatorTerms").ValueKind);

        using var set = await PutAsync(console, token, "a", Body(terms: ("2", "1"), dpa: ("1", "1"), privacy: "3"));
        await RefreshAsync(factory);
        var me = await MeAsync(administrator);
        var vietnamese = await MeAsync(administrator, "vi-VN,vi;q=0.9");
        var unknownLanguage = await MeAsync(administrator, "fr-FR");

        Assert.Equal(HttpStatusCode.OK, set.StatusCode);
        var stored = await set.Content.ReadFromJsonAsync<JsonElement>(CancellationToken);
        Assert.Equal("2", stored.GetProperty("terms").GetProperty("version").GetString());
        Assert.Equal("1", stored.GetProperty("terms").GetProperty("accepted").GetString());
        Assert.Equal("https://legal.example.test/terms/2/vi", stored.GetProperty("terms").GetProperty("urls").GetProperty("vi").GetString());
        Assert.Equal("3", stored.GetProperty("privacy").GetProperty("version").GetString());
        Assert.False(stored.GetProperty("privacy").TryGetProperty("accepted", out _));
        var waiting = me.GetProperty("operatorTerms");
        Assert.Equal("2", waiting.GetProperty("terms").GetProperty("version").GetString());
        Assert.Equal("https://legal.example.test/terms/2/en", waiting.GetProperty("terms").GetProperty("url").GetString());
        Assert.Equal(JsonValueKind.Null, waiting.GetProperty("dpa").ValueKind);
        Assert.Equal("3", waiting.GetProperty("privacy").GetProperty("version").GetString());
        Assert.Equal("https://legal.example.test/privacy/3/en", waiting.GetProperty("privacy").GetProperty("url").GetString());
        Assert.Equal("https://legal.example.test/terms/2/vi", vietnamese.GetProperty("operatorTerms").GetProperty("terms").GetProperty("url").GetString());
        Assert.Equal("https://legal.example.test/privacy/3/vi", vietnamese.GetProperty("operatorTerms").GetProperty("privacy").GetProperty("url").GetString());
        Assert.Equal("https://legal.example.test/terms/2/en", unknownLanguage.GetProperty("operatorTerms").GetProperty("terms").GetProperty("url").GetString());

        var userAgent = "AxisTest/1.0 " + new string('x', 600);
        using var accept = await AcceptAsync(administrator, """{"termsVersion":"2","dpaVersion":"1","privacyVersion":"3"}""", userAgent);
        using var after = await ListAsync(console, token, "a");
        var meAfter = await MeAsync(administrator);

        Assert.Equal(HttpStatusCode.NoContent, accept.StatusCode);
        var item = Assert.Single((await after.Content.ReadFromJsonAsync<JsonElement>(CancellationToken)).GetProperty("items").EnumerateArray());
        Assert.True(Guid.TryParse(item.GetProperty("id").GetString(), out var id), item.ToString());
        Assert.NotEqual(Guid.Empty, id);
        Assert.Equal("terms", item.GetProperty("document").GetString());
        Assert.Equal("2", item.GetProperty("version").GetString());
        Assert.Equal("3", item.GetProperty("privacyVersion").GetString());
        Assert.Equal("admin", item.GetProperty("userId").GetString());
        Assert.InRange(item.GetProperty("acceptedAt").GetDateTimeOffset(), DateTimeOffset.UtcNow.AddMinutes(-5), DateTimeOffset.UtcNow.AddMinutes(1));
        Assert.Equal(ClientAddress, item.GetProperty("clientAddress").GetString());
        Assert.Equal(userAgent[..512], item.GetProperty("userAgent").GetString());
        Assert.Equal(JsonValueKind.Null, meAfter.GetProperty("operatorTerms").ValueKind);

        // Nothing waits any more, so a second accept answers 204 and records nothing.
        using var again = await AcceptAsync(administrator, """{"termsVersion":"2","dpaVersion":"1","privacyVersion":"3"}""");
        Assert.Equal(HttpStatusCode.NoContent, again.StatusCode);
        Assert.Equal(1L, await CountAsync("platform.tenant_operator_terms_acceptances"));
    }

    [Fact]
    public async Task A_new_version_of_both_documents_waits_as_two_acceptances_and_a_third_version_waits_again_after_an_accepted_one()
    {
        await using var factory = await StartAsync();
        using var administrator = factory.CreateClient().SignedInAs("admin");
        using var console = CreateConsoleClient(factory);
        var token = await TokenAsync(_realm, ClientId, ClientSecret);

        using var first = await PutAsync(console, token, "a", Body(terms: ("2", null), dpa: ("5", "4"), privacy: "3"));
        await RefreshAsync(factory);
        var both = (await MeAsync(administrator)).GetProperty("operatorTerms");
        using var accept = await AcceptAsync(administrator, """{"termsVersion":"2","dpaVersion":"5","privacyVersion":"3"}""");
        using var newer = await PutAsync(console, token, "a", Body(terms: ("3", null), dpa: ("5", "4"), privacy: "3"));
        await RefreshAsync(factory);
        var waiting = (await MeAsync(administrator)).GetProperty("operatorTerms");
        using var list = await ListAsync(console, token, "a");

        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal("2", both.GetProperty("terms").GetProperty("version").GetString());
        Assert.Equal("5", both.GetProperty("dpa").GetProperty("version").GetString());
        Assert.Equal(HttpStatusCode.NoContent, accept.StatusCode);
        Assert.Equal(HttpStatusCode.OK, newer.StatusCode);
        Assert.Equal("3", waiting.GetProperty("terms").GetProperty("version").GetString());
        Assert.Equal(JsonValueKind.Null, waiting.GetProperty("dpa").ValueKind);
        var items = (await list.Content.ReadFromJsonAsync<JsonElement>(CancellationToken)).GetProperty("items").EnumerateArray().ToArray();
        Assert.Equal(["dpa:5", "terms:2"], items.Select(item => $"{item.GetProperty("document").GetString()}:{item.GetProperty("version").GetString()}").Order(StringComparer.Ordinal).ToArray());
        Assert.Equal(2, items.Select(item => item.GetProperty("id").GetString()).Distinct().Count());
    }

    [Fact]
    public async Task A_person_who_is_not_an_administrator_or_signed_in_cannot_accept_and_is_never_told_of_waiting_terms()
    {
        await using var factory = await StartAsync();
        using var anonymous = factory.CreateClient();
        using var member = factory.CreateClient().SignedInAs("member");
        using var console = CreateConsoleClient(factory);
        var token = await TokenAsync(_realm, ClientId, ClientSecret);
        using var set = await PutAsync(console, token, "a", Body(terms: ("2", "1"), dpa: ("1", "1"), privacy: "3"));
        await RefreshAsync(factory);
        Assert.Equal(HttpStatusCode.OK, set.StatusCode);

        const string body = """{"termsVersion":"2","dpaVersion":"1","privacyVersion":"3"}""";
        using var forbidden = await AcceptAsync(member, body);
        using var unauthorized = await AcceptAsync(anonymous, body);
        var me = await MeAsync(member);
        using var list = await ListAsync(console, token, "a");

        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthorized.StatusCode);
        Assert.Equal(JsonValueKind.Null, me.GetProperty("operatorTerms").ValueKind);
        Assert.Empty((await list.Content.ReadFromJsonAsync<JsonElement>(CancellationToken)).GetProperty("items").EnumerateArray());
        Assert.Equal(0L, await CountAsync("platform.tenant_operator_terms_acceptances"));
    }

    [Fact]
    public async Task Both_provisioning_routes_answer_404_for_an_unknown_tenant_and_a_preview_tenant_and_the_accept_route_for_a_preview_tenant()
    {
        await using var factory = await StartAsync();
        using var console = CreateConsoleClient(factory);
        using var preview = factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri("http://a-preview.vn.example.test") })
            .SignedInAs("admin");
        var token = await TokenAsync(_realm, ClientId, ClientSecret);
        var valid = Body(terms: ("2", "1"), dpa: ("1", "1"), privacy: "3");

        using var putUnknown = await PutAsync(console, token, "nope", valid);
        using var putPreview = await PutAsync(console, token, "a-preview", valid);
        using var listUnknown = await ListAsync(console, token, "nope");
        using var listPreview = await ListAsync(console, token, "a-preview");
        using var acceptPreview = await AcceptAsync(preview, """{"termsVersion":"2","dpaVersion":"1","privacyVersion":"3"}""");
        var previewMe = await MeAsync(preview);

        Assert.Equal(HttpStatusCode.NotFound, putUnknown.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, putPreview.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, listUnknown.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, listPreview.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, acceptPreview.StatusCode);
        Assert.Equal(JsonValueKind.Null, previewMe.GetProperty("operatorTerms").ValueKind);
        Assert.Equal(0L, await CountAsync("platform.tenant_operator_terms"));
        Assert.Equal(0L, await CountAsync("platform.audit_records WHERE command = 'tenant operator-terms set'"));
    }

    [Fact]
    public async Task A_version_that_is_not_current_or_a_tenant_without_terms_is_refused_with_400_and_records_nothing()
    {
        await using var factory = await StartAsync();
        using var administrator = factory.CreateClient().SignedInAs("admin");
        using var console = CreateConsoleClient(factory);
        var token = await TokenAsync(_realm, ClientId, ClientSecret);

        using var unset = await AcceptAsync(administrator, """{"termsVersion":"2","dpaVersion":"1","privacyVersion":"3"}""");
        using var set = await PutAsync(console, token, "a", Body(terms: ("2", "1"), dpa: ("1", "1"), privacy: "3"));
        await RefreshAsync(factory);
        using var stale = await AcceptAsync(administrator, """{"termsVersion":"1","dpaVersion":"1","privacyVersion":"3"}""");
        using var otherCase = await AcceptAsync(administrator, """{"termsVersion":"2","dpaVersion":"1","privacyVersion":"3 "}""");
        using var missing = await AcceptAsync(administrator, """{"termsVersion":"2"}""");
        using var waitingLeftOut = await AcceptAsync(administrator, """{"dpaVersion":"1","privacyVersion":"3"}""");
        using var staleLeftIn = await AcceptAsync(administrator, """{"termsVersion":"2","dpaVersion":"0","privacyVersion":"3"}""");
        using var list = await ListAsync(console, token, "a");

        Assert.Equal(HttpStatusCode.BadRequest, unset.StatusCode);
        Assert.Equal(HttpStatusCode.OK, set.StatusCode);
        Assert.Equal(["/termsVersion"], await ErrorKeysAsync(stale));
        Assert.Equal(["/privacyVersion"], await ErrorKeysAsync(otherCase));
        // The data processing agreement does not wait, so leaving out its version is no fault, but the privacy version is always needed.
        Assert.Equal(["/privacyVersion"], await ErrorKeysAsync(missing));
        Assert.Equal(["/termsVersion"], await ErrorKeysAsync(waitingLeftOut));
        Assert.Equal(["/dpaVersion"], await ErrorKeysAsync(staleLeftIn));
        Assert.Empty((await list.Content.ReadFromJsonAsync<JsonElement>(CancellationToken)).GetProperty("items").EnumerateArray());
        Assert.Equal(JsonValueKind.Object, (await MeAsync(administrator)).GetProperty("operatorTerms").ValueKind);
    }

    [Fact]
    public async Task A_document_that_does_not_wait_may_leave_out_its_version_and_only_the_waiting_one_is_recorded()
    {
        await using var factory = await StartAsync();
        using var administrator = factory.CreateClient().SignedInAs("admin");
        using var console = CreateConsoleClient(factory);
        var token = await TokenAsync(_realm, ClientId, ClientSecret);
        using var set = await PutAsync(console, token, "a", Body(terms: ("2", "1"), dpa: ("1", "1"), privacy: "3"));

        using var accept = await AcceptAsync(administrator, """{"termsVersion":"2","privacyVersion":"3"}""");
        using var list = await ListAsync(console, token, "a");

        Assert.Equal(HttpStatusCode.OK, set.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, accept.StatusCode);
        var item = Assert.Single((await list.Content.ReadFromJsonAsync<JsonElement>(CancellationToken)).GetProperty("items").EnumerateArray());
        Assert.Equal("terms", item.GetProperty("document").GetString());
        Assert.Equal("2", item.GetProperty("version").GetString());
        Assert.Equal(JsonValueKind.Null, (await MeAsync(administrator)).GetProperty("operatorTerms").ValueKind);
    }

    [Fact]
    public async Task An_administrator_of_a_read_only_tenant_accepts_and_the_acceptance_is_listed()
    {
        await using var factory = await StartAsync(tenantStatus: "readOnly");
        using var administrator = factory.CreateClient().SignedInAs("admin");
        using var console = CreateConsoleClient(factory);
        var token = await TokenAsync(_realm, ClientId, ClientSecret);
        using var set = await PutAsync(console, token, "a", Body(terms: ("1", "1"), dpa: ("2", "1"), privacy: "3"));
        await RefreshAsync(factory);

        var me = await MeAsync(administrator);
        using var accept = await AcceptAsync(administrator, """{"termsVersion":"1","dpaVersion":"2","privacyVersion":"3"}""");
        using var list = await ListAsync(console, token, "a");
        using var otherWrite = await SendAsync(administrator, HttpMethod.Post, "/api/tenant/hosts", """{"host":"shop.acme.test"}""");

        Assert.Equal(HttpStatusCode.OK, set.StatusCode);
        Assert.Equal("readOnly", me.GetProperty("tenantStatus").GetString());
        Assert.Equal("2", me.GetProperty("operatorTerms").GetProperty("dpa").GetProperty("version").GetString());
        Assert.Equal(HttpStatusCode.NoContent, accept.StatusCode);
        var item = Assert.Single((await list.Content.ReadFromJsonAsync<JsonElement>(CancellationToken)).GetProperty("items").EnumerateArray());
        Assert.Equal("dpa", item.GetProperty("document").GetString());
        Assert.Equal("2", item.GetProperty("version").GetString());
        Assert.Equal(HttpStatusCode.Forbidden, otherWrite.StatusCode);
    }

    [Fact]
    public async Task A_valid_set_writes_one_audit_record_naming_the_documents_and_the_caller_and_a_bad_body_writes_no_row_and_no_record()
    {
        await using var factory = await StartAsync();
        using var console = CreateConsoleClient(factory);
        var token = await TokenAsync(_realm, ClientId, ClientSecret);

        using var set = await PutAsync(console, token, "a", Body(terms: ("2", "1"), dpa: ("1", "1"), privacy: "3"));
        var rows = await RowsAsync();
        var records = await AuditRecordsAsync();

        Assert.Equal(HttpStatusCode.OK, set.StatusCode);
        Assert.Equal(["dpa:1:1", "privacy:3:", "terms:2:1"], rows);
        Assert.Equal([("tenant operator-terms set", "a", "terms,dpa,privacy", new JsonWebToken(token).Subject)], records);

        // Each of these is refused before the tenant is looked up, and a stored row stays as it was.
        var bodies = new[]
        {
            "null",
            """{"terms":{"version":"9","urls":{"en":null,"vi":null},"accepted":null},"dpa":{"version":"9","urls":{"en":null,"vi":null},"accepted":null}}""",
            """{"terms":{"version":" ","urls":{"en":null,"vi":null},"accepted":null},"dpa":{"version":"9","urls":{"en":null,"vi":null},"accepted":null},"privacy":{"version":"9","urls":{"en":null,"vi":null}}}""",
            """{"terms":{"version":"9","urls":{"en":null},"accepted":null},"dpa":{"version":"9","urls":{"en":null,"vi":null},"accepted":null},"privacy":{"version":"9","urls":{"en":null,"vi":null}}}""",
            """{"terms":{"version":"9","urls":{"en":"http://legal.example.test/terms","vi":null},"accepted":null},"dpa":{"version":"9","urls":{"en":null,"vi":null},"accepted":null},"privacy":{"version":"9","urls":{"en":null,"vi":null}}}""",
            """{"terms":{"version":"9","urls":{"en":"/terms","vi":null},"accepted":null},"dpa":{"version":"9","urls":{"en":null,"vi":null},"accepted":null},"privacy":{"version":"9","urls":{"en":null,"vi":null}}}""",
            """{"terms":{"version":"9","urls":{"en":null,"vi":null},"accepted":null},"dpa":{"version":"9","urls":{"en":null,"vi":null},"accepted":null},"privacy":{"version":"9","urls":{"en":null,"vi":null},"accepted":"8"}}""",
        };
        foreach (var body in bodies)
        {
            using var bad = await PutAsync(console, token, "a", body);
            Assert.Equal(HttpStatusCode.BadRequest, bad.StatusCode);
        }

        Assert.Equal(rows, await RowsAsync());
        Assert.Single(await AuditRecordsAsync());

        // A bad body answers 400 before 404, as the quotas route does.
        using var badUnknown = await PutAsync(console, token, "nope", "null");
        Assert.Equal(HttpStatusCode.BadRequest, badUnknown.StatusCode);
    }

    // A host reads what waits from its tenant catalogue, which it reloads at each directory refresh, so a test refreshes after each set.
    private static Task RefreshAsync(WebApplicationFactory<Program> factory) =>
        factory.Services.GetRequiredService<TenantDirectoryRefresh>().RefreshAsync(CancellationToken);

    private static string Body((string Version, string? Accepted) terms, (string Version, string? Accepted) dpa, string privacy) =>
        JsonSerializer.Serialize(new
        {
            terms = Document("terms", terms.Version, terms.Accepted),
            dpa = Document("dpa", dpa.Version, dpa.Accepted),
            privacy = new { version = privacy, urls = Urls("privacy", privacy) },
        });

    private static object Document(string name, string version, string? accepted) =>
        new { version, urls = Urls(name, version), accepted };

    private static object Urls(string name, string version) => new
    {
        en = $"https://legal.example.test/{name}/{version}/en",
        vi = $"https://legal.example.test/{name}/{version}/vi",
    };

    private static async Task<string[]> ErrorKeysAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken);
        return [.. body.GetProperty("errors").EnumerateObject().Select(property => property.Name).Order(StringComparer.Ordinal)];
    }

    private static async Task<JsonElement> MeAsync(HttpClient client, string? language = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri("/api/me", UriKind.Relative));
        if (language is not null)
        {
            request.Headers.AcceptLanguage.ParseAdd(language);
        }

        using var response = await client.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken);
    }

    private static Task<HttpResponseMessage> AcceptAsync(HttpClient client, string body, string? userAgent = null) =>
        SendAsync(client, HttpMethod.Post, "/api/me/operator-terms", body, userAgent);

    private static async Task<HttpResponseMessage> SendAsync(HttpClient client, HttpMethod method, string path, string body, string? userAgent = null)
    {
        using var request = new HttpRequestMessage(method, new Uri(path, UriKind.Relative))
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json"),
        };
        request.Headers.Add("X-Axis-Csrf", "1");
        if (userAgent is not null)
        {
            request.Headers.TryAddWithoutValidation("User-Agent", userAgent);
        }

        return await client.SendAsync(request, CancellationToken);
    }

    private static async Task<HttpResponseMessage> PutAsync(HttpClient client, string token, string tenant, string body)
    {
        using var request = new HttpRequestMessage(HttpMethod.Put, new Uri($"/api/cell/tenants/{tenant}/operator-terms", UriKind.Relative))
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json"),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await client.SendAsync(request, CancellationToken);
    }

    private static async Task<HttpResponseMessage> ListAsync(HttpClient client, string token, string tenant)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri($"/api/cell/tenants/{tenant}/operator-terms/acceptances", UriKind.Relative));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return await client.SendAsync(request, CancellationToken);
    }

    private static HttpClient CreateConsoleClient(WebApplicationFactory<Program> factory) =>
        factory.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = _console, AllowAutoRedirect = false });

    private async Task<long> CountAsync(string table)
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand($"SELECT count(*) FROM {table}", connection);
        return (long)(await command.ExecuteScalarAsync(CancellationToken))!;
    }

    private async Task<string[]> RowsAsync()
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand(
            "SELECT document || ':' || version || ':' || coalesce(accepted, '') FROM platform.tenant_operator_terms ORDER BY document", connection);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var rows = new List<string>();
        while (await reader.ReadAsync(CancellationToken))
        {
            rows.Add(reader.GetString(0));
        }

        return [.. rows];
    }

    private async Task<List<(string Command, string Tenant, string Changed, string? Actor)>> AuditRecordsAsync()
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand(
            "SELECT command, tenant_id, array_to_string(changed, ','), actor FROM platform.audit_records WHERE command = 'tenant operator-terms set' ORDER BY occurred_at, id", connection);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var records = new List<(string, string, string, string?)>();
        while (await reader.ReadAsync(CancellationToken))
        {
            records.Add((reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.IsDBNull(3) ? null : reader.GetString(3)));
        }

        return records;
    }

    private async Task<string> TokenAsync(string realm, string clientId, string secret)
    {
        using var content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = clientId,
            ["client_secret"] = secret,
        });
        using var response = await _http.PostAsync(
            new Uri(_baseAddress, $"realms/{realm}/protocol/openid-connect/token"), content, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken);
        return body.GetProperty("access_token").GetString()!;
    }

    private async Task<WebApplicationFactory<Program>> StartAsync(string tenantStatus = "active")
    {
        var authority = await keycloak.StartAsync();
        _platform = await CellTestPlatform.CreateAsync(database, authority, CancellationToken);

        // The directory loads at start, so the status is set before the first request. The preview tenant of the shared platform is
        // suspended, which the server withholds, and here it serves its host.
        await using (var connection = new NpgsqlConnection(_platform))
        {
            await connection.OpenAsync(CancellationToken);
            await using var command = new NpgsqlCommand(
                $"""
                UPDATE platform.tenants SET status = '{tenantStatus}' WHERE id = 'a';
                UPDATE platform.tenants SET status = 'active', schema_version = @version WHERE id = 'a-preview'
                """,
                connection);
            command.Parameters.AddWithValue("version", Axis.Processes.Storage.TenantSchemaVersion.Current);
            await command.ExecuteNonQueryAsync(CancellationToken);
        }

        var platform = _platform;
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
            builder.UseSetting("Cell:ConsoleHost", _console.Host);
            builder.UseSetting("Cell:OperatorRealm", _realm);
            builder.UseSetting("Cell:OperatorRole", OperatorRole);
            builder.UseSetting("IdentityProvider:Url", _baseAddress.ToString());
            builder.UseSetting("Users:AdministratorRole", AdministratorRole);
            builder.UseTestAuthentication(new TestIdentity("admin", "Admin", AdministratorRole), new TestIdentity("member", "Member"));

            // The test server gives a request no client address, so every request comes from the same one.
            builder.ConfigureServices(services => services.AddTransient<IStartupFilter, ClientAddressStartupFilter>());
        });
    }

    private sealed class ClientAddressStartupFilter : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (context, nextMiddleware) =>
            {
                context.Connection.RemoteIpAddress = IPAddress.Parse(ClientAddress);
                await nextMiddleware(context);
            });
            next(app);
        };
    }
}
