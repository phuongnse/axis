using System.Buffers.Text;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Axis.Server.Tests;
using Axis.Tenancy.Keys;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// A person's own AI connections on the tenant's own host, see <c>docs/reference/user-administration.md#a-persons-secrets-and-ai-connections</c>,
/// with real PostgreSQL and Keycloak. Tenant <c>a</c> is served at <c>localhost</c> in a cell.
/// </summary>
public sealed class OwnAiConnectionsTests(PostgreSqlFixture database, KeycloakFixture keycloak) : IClassFixture<PostgreSqlFixture>
{
    private static readonly byte[] _info = "axis person secret v1"u8.ToArray();

    private string _platform = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_person_adds_lists_updates_and_removes_connections_sorted_by_name_and_a_name_in_another_case_is_a_409()
    {
        await using var factory = await StartAsync();
        using var ana = factory.CreateClient().SignedInAs("ana");
        using var ben = factory.CreateClient().SignedInAs("ben");

        using var work = await SendAsync(ana, HttpMethod.Post, "/api/me/ai-connections", new { name = "  work  ", provider = "anthropic", endpoint = (string?)null, secretName = "anthropic_key" });
        using var local = await SendAsync(ana, HttpMethod.Post, "/api/me/ai-connections", new { name = "Alpha", provider = "openai-compatible", endpoint = " https://llm.example.test/v1 ", secretName = "" });
        using var again = await SendAsync(ana, HttpMethod.Post, "/api/me/ai-connections", new { name = "WORK", provider = "anthropic" });
        using var list = await SendAsync(ana, HttpMethod.Get, "/api/me/ai-connections");
        using var othersList = await SendAsync(ben, HttpMethod.Get, "/api/me/ai-connections");

        Assert.Equal(HttpStatusCode.Created, work.StatusCode);
        Assert.StartsWith("/api/me/ai-connections/", work.Headers.Location?.OriginalString, StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.Created, local.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
        Assert.Equal(HttpStatusCode.OK, list.StatusCode);
        using var document = JsonDocument.Parse(await list.Content.ReadAsStringAsync(CancellationToken));
        Assert.Equal(["connections"], document.RootElement.EnumerateObject().Select(property => property.Name));
        var connections = document.RootElement.GetProperty("connections").EnumerateArray().ToList();
        Assert.Equal(["Alpha", "work"], connections.Select(connection => connection.GetProperty("name").GetString()));
        Assert.All(connections, connection =>
        {
            Assert.Equal(
                ["id", "name", "provider", "endpoint", "secretName", "updatedAt", "lastUsedAt"],
                connection.EnumerateObject().Select(property => property.Name));
            Assert.True(Guid.TryParse(connection.GetProperty("id").GetString(), out _));
            Assert.Equal(JsonValueKind.Null, connection.GetProperty("lastUsedAt").ValueKind);
            Assert.True(connection.GetProperty("updatedAt").GetDateTimeOffset() > DateTimeOffset.UtcNow.AddMinutes(-5));
        });
        Assert.Equal("openai-compatible", connections[0].GetProperty("provider").GetString());
        Assert.Equal("https://llm.example.test/v1", connections[0].GetProperty("endpoint").GetString());
        Assert.Equal(JsonValueKind.Null, connections[0].GetProperty("secretName").ValueKind);
        Assert.Equal("anthropic", connections[1].GetProperty("provider").GetString());
        Assert.Equal(JsonValueKind.Null, connections[1].GetProperty("endpoint").ValueKind);
        Assert.Equal("ANTHROPIC_KEY", connections[1].GetProperty("secretName").GetString());
        Assert.Equal("""{"connections":[]}""", await othersList.Content.ReadAsStringAsync(CancellationToken));
        Assert.Equal(2, await CountAsync("platform.person_ai_connections"));

        // Another person has a connection of the same name of their own.
        using var othersAdd = await SendAsync(ben, HttpMethod.Post, "/api/me/ai-connections", new { name = "Alpha", provider = "anthropic" });
        Assert.Equal(HttpStatusCode.Created, othersAdd.StatusCode);

        var workId = connections[1].GetProperty("id").GetString();
        var before = await UpdatedAtAsync("ana", "work");
        using var changed = await SendAsync(ana, HttpMethod.Put, $"/api/me/ai-connections/{workId}", new { name = "Renamed", provider = "openai-compatible", endpoint = "http://localhost:11434", secretName = (string?)null });
        using var clash = await SendAsync(ana, HttpMethod.Put, $"/api/me/ai-connections/{workId}", new { name = "ALPHA", provider = "anthropic" });
        using var same = await SendAsync(ana, HttpMethod.Put, $"/api/me/ai-connections/{workId}", new { name = "renamed", provider = "openai-compatible", endpoint = "http://localhost:11434" });
        Assert.Equal(HttpStatusCode.NoContent, changed.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, clash.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, same.StatusCode);
        Assert.True(await UpdatedAtAsync("ana", "renamed") >= before);
        var (name, provider, endpoint, secretName) = await StoredAsync(workId!);
        Assert.Equal(("renamed", "openai-compatible", "http://localhost:11434", null), (name, provider, endpoint, secretName));

        using var removed = await SendAsync(ana, HttpMethod.Delete, $"/api/me/ai-connections/{workId}");
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Equal(1, await CountAsync("platform.person_ai_connections WHERE user_id = 'ana'"));
        using var gone = await SendAsync(ana, HttpMethod.Delete, $"/api/me/ai-connections/{workId}");
        Assert.Equal(HttpStatusCode.NotFound, gone.StatusCode);
    }

    [Fact]
    public async Task A_bad_provider_endpoint_name_secret_name_or_body_is_a_400_and_nothing_is_stored_or_changed()
    {
        await using var factory = await StartAsync();
        using var client = factory.CreateClient().SignedInAs("ana");
        using var added = await SendAsync(client, HttpMethod.Post, "/api/me/ai-connections", new { name = "Work", provider = "anthropic" });
        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        var id = await IdOfAsync("Work");

        var bodies = new object[]
        {
            new { name = "Bad", provider = "openai" },
            new { name = "Bad", provider = "Anthropic" },
            new { name = "Bad" },
            new { name = "Bad", provider = "anthropic", endpoint = "ftp://llm.example.test" },
            new { name = "Bad", provider = "anthropic", endpoint = "not a url" },
            new { name = "Bad", provider = "anthropic", endpoint = "/relative/path" },
            new { name = "  ", provider = "anthropic" },
            new { provider = "anthropic" },
            new { name = "Bad", provider = "anthropic", secretName = "1KEY" },
            new { name = "Bad", provider = "anthropic", secretName = "A-B" },
        };
        foreach (var body in bodies)
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await SendAsync(client, HttpMethod.Post, "/api/me/ai-connections", body)).StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, (await SendAsync(client, HttpMethod.Put, $"/api/me/ai-connections/{id}", body)).StatusCode);
        }

        Assert.Equal(HttpStatusCode.BadRequest, (await SendAsync(client, HttpMethod.Post, "/api/me/ai-connections")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await SendAsync(client, HttpMethod.Put, $"/api/me/ai-connections/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await SendRawAsync(client, HttpMethod.Post, "/api/me/ai-connections", "not json")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await SendRawAsync(client, HttpMethod.Put, $"/api/me/ai-connections/{id}", "{")).StatusCode);

        Assert.Equal(1, await CountAsync("platform.person_ai_connections"));
        Assert.Equal(("Work", "anthropic", null, null), await StoredAsync(id));
    }

    [Fact]
    public async Task A_request_with_no_session_or_with_a_bearer_token_is_a_401_and_nothing_is_stored()
    {
        await using var factory = await StartAsync();
        using var anonymous = factory.CreateClient();
        using var bearer = factory.CreateClient();
        bearer.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "not-a-session-token");
        var id = Guid.NewGuid();

        foreach (var client in new[] { anonymous, bearer })
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(client, HttpMethod.Get, "/api/me/ai-connections")).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(client, HttpMethod.Post, "/api/me/ai-connections", new { name = "Work", provider = "anthropic" })).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(client, HttpMethod.Put, $"/api/me/ai-connections/{id}", new { name = "Work", provider = "anthropic" })).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(client, HttpMethod.Delete, $"/api/me/ai-connections/{id}")).StatusCode);
        }

        Assert.Equal(0, await CountAsync("platform.person_ai_connections"));
    }

    [Fact]
    public async Task Another_persons_replace_or_remove_or_an_unknown_id_is_a_404_and_the_row_is_unchanged()
    {
        await using var factory = await StartAsync();
        using var ana = factory.CreateClient().SignedInAs("ana");
        using var ben = factory.CreateClient().SignedInAs("ben");
        using var added = await SendAsync(ana, HttpMethod.Post, "/api/me/ai-connections", new { name = "Work", provider = "anthropic", secretName = "KEY" });
        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        var id = await IdOfAsync("Work");
        var updated = await UpdatedAtAsync("ana", "Work");

        var body = new { name = "Taken over", provider = "openai-compatible", endpoint = "https://evil.example.test" };
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(ben, HttpMethod.Put, $"/api/me/ai-connections/{id}", body)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(ben, HttpMethod.Delete, $"/api/me/ai-connections/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(ana, HttpMethod.Put, $"/api/me/ai-connections/{Guid.NewGuid()}", body)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(ana, HttpMethod.Delete, $"/api/me/ai-connections/{Guid.NewGuid()}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(ana, HttpMethod.Put, "/api/me/ai-connections/nope", body)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(ana, HttpMethod.Delete, "/api/me/ai-connections/nope")).StatusCode);

        Assert.Equal(1, await CountAsync("platform.person_ai_connections"));
        Assert.Equal(("Work", "anthropic", null, "KEY"), await StoredAsync(id));
        Assert.Equal(updated, await UpdatedAtAsync("ana", "Work"));
    }

    [Fact]
    public async Task Removing_a_connection_leaves_its_secret_and_removing_the_secret_leaves_the_connection_listing_its_name()
    {
        await using var factory = await StartAsync();
        using var client = factory.CreateClient().SignedInAs("ana");
        using var agent = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var sealedValue = Base64Url.EncodeToString(
            Hpke.Seal(agent.ExportParameters(false), _info, Encoding.UTF8.GetBytes("ana\0API_KEY"), Encoding.UTF8.GetBytes("sk-value")));
        using var secret = await SendAsync(client, HttpMethod.Post, "/api/me/secrets", new { name = "API_KEY", sealedValue });
        using var added = await SendAsync(client, HttpMethod.Post, "/api/me/ai-connections", new { name = "Work", provider = "anthropic", secretName = "api_key" });
        Assert.Equal(HttpStatusCode.Created, secret.StatusCode);
        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        var id = await IdOfAsync("Work");

        using var removed = await SendAsync(client, HttpMethod.Delete, $"/api/me/ai-connections/{id}");
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Equal(0, await CountAsync("platform.person_ai_connections"));
        Assert.Equal(1, await CountAsync("platform.person_secrets"));
        Assert.Equal(1, await CountAsync("platform.person_secret_keys"));

        using var again = await SendAsync(client, HttpMethod.Post, "/api/me/ai-connections", new { name = "Work", provider = "anthropic", secretName = "API_KEY" });
        Assert.Equal(HttpStatusCode.Created, again.StatusCode);
        using var secretRemoved = await SendAsync(client, HttpMethod.Delete, "/api/me/secrets/API_KEY");
        Assert.Equal(HttpStatusCode.NoContent, secretRemoved.StatusCode);
        Assert.Equal(0, await CountAsync("platform.person_secrets"));

        using var list = await SendAsync(client, HttpMethod.Get, "/api/me/ai-connections");
        using var document = JsonDocument.Parse(await list.Content.ReadAsStringAsync(CancellationToken));
        var connection = Assert.Single(document.RootElement.GetProperty("connections").EnumerateArray());
        Assert.Equal("API_KEY", connection.GetProperty("secretName").GetString());
    }

    [Fact]
    public async Task A_tenant_with_no_directory_row_or_that_is_a_preview_tenant_answers_404_on_every_route_and_nothing_is_stored()
    {
        await using var factory = await StartAsync();
        using var client = factory.CreateClient().SignedInAs("ana");
        using var added = await SendAsync(client, HttpMethod.Post, "/api/me/ai-connections", new { name = "Work", provider = "anthropic" });
        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        var id = await IdOfAsync("Work");

        // The tenant catalog was loaded at start, so its entry stays while the directory row changes under the host.
        await ExecuteAsync("UPDATE platform.tenants SET preview_of = 'b' WHERE id = 'a'");
        await AssertNotFoundAsync(client, id);
        Assert.Equal(1, await CountAsync("platform.person_ai_connections"));

        await ExecuteAsync("UPDATE platform.tenants SET preview_of = NULL WHERE id = 'a'");
        using var back = await SendAsync(client, HttpMethod.Get, "/api/me/ai-connections");
        Assert.Equal(HttpStatusCode.OK, back.StatusCode);

        // A tenant's connections go with its directory row.
        await ExecuteAsync("DELETE FROM platform.tenants WHERE id IN ('a-preview', 'a')");
        Assert.Equal(0, await CountAsync("platform.person_ai_connections"));
        await AssertNotFoundAsync(client, id);
        Assert.Equal(0, await CountAsync("platform.person_ai_connections"));
    }

    private static async Task AssertNotFoundAsync(HttpClient client, Guid id)
    {
        var body = new { name = "Other", provider = "anthropic" };
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(client, HttpMethod.Get, "/api/me/ai-connections")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(client, HttpMethod.Post, "/api/me/ai-connections", body)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(client, HttpMethod.Put, $"/api/me/ai-connections/{id}", body)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(client, HttpMethod.Delete, $"/api/me/ai-connections/{id}")).StatusCode);
    }

    // A null body sends none.
    private static async Task<HttpResponseMessage> SendAsync(HttpClient client, HttpMethod method, string path, object? body = null)
    {
        using var request = new HttpRequestMessage(method, new Uri(path, UriKind.Relative));
        if (method != HttpMethod.Get)
        {
            request.Headers.Add("X-Axis-Csrf", "1");
        }

        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }

        return await client.SendAsync(request, CancellationToken);
    }

    private static async Task<HttpResponseMessage> SendRawAsync(HttpClient client, HttpMethod method, string path, string json)
    {
        using var request = new HttpRequestMessage(method, new Uri(path, UriKind.Relative));
        request.Headers.Add("X-Axis-Csrf", "1");
        request.Content = new StringContent(json, Encoding.UTF8, "application/json");
        return await client.SendAsync(request, CancellationToken);
    }

    private async Task ExecuteAsync(string sql)
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync(CancellationToken);
    }

    private async Task<long> CountAsync(string from)
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand($"SELECT count(*) FROM {from}", connection);
        return (long)(await command.ExecuteScalarAsync(CancellationToken))!;
    }

    private async Task<Guid> IdOfAsync(string name)
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand("SELECT id FROM platform.person_ai_connections WHERE tenant_id = 'a' AND user_id = 'ana' AND name = @name", connection);
        command.Parameters.AddWithValue("name", name);
        return (Guid)(await command.ExecuteScalarAsync(CancellationToken))!;
    }

    private async Task<DateTimeOffset> UpdatedAtAsync(string userId, string name)
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand("SELECT updated_at FROM platform.person_ai_connections WHERE user_id = @user AND lower(name) = lower(@name)", connection);
        command.Parameters.AddWithValue("user", userId);
        command.Parameters.AddWithValue("name", name);
        return new DateTimeOffset((DateTime)(await command.ExecuteScalarAsync(CancellationToken))!);
    }

    private Task<(string Name, string Provider, string? Endpoint, string? SecretName)> StoredAsync(string id) => StoredAsync(Guid.Parse(id));

    private async Task<(string Name, string Provider, string? Endpoint, string? SecretName)> StoredAsync(Guid id)
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand("SELECT name, provider, endpoint, secret_name FROM platform.person_ai_connections WHERE id = @id", connection);
        command.Parameters.AddWithValue("id", id);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        Assert.True(await reader.ReadAsync(CancellationToken));
        return (reader.GetString(0), reader.GetString(1), reader.IsDBNull(2) ? null : reader.GetString(2), reader.IsDBNull(3) ? null : reader.GetString(3));
    }

    private async Task<WebApplicationFactory<Program>> StartAsync()
    {
        var authority = await keycloak.StartAsync();
        _platform = await CellTestPlatform.CreateAsync(database, authority, CancellationToken);

        var platform = _platform;
        return new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseTestPlatform(platform);
            builder.UseSetting("Tenancy:Source", "directory");
            builder.UseSetting("Cell:Id", "vn-1");
            builder.UseSetting("Cell:Region", "vn");
            builder.UseSetting("Cell:TenantDomain", "vn.example.test");
            builder.UseSetting("Cell:ConsoleHost", "console.test");
            builder.UseSetting("Cell:OperatorRealm", "operator");
            builder.UseSetting("Cell:OperatorRole", "cell-operator");
            builder.UseSetting("IdentityProvider:Url", authority.ToString());
            builder.UseTestAuthentication(new TestIdentity("ana", "Ana"), new TestIdentity("ben", "Ben"));
        });
    }
}
