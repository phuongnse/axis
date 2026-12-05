using System.Buffers.Text;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Axis.Agent;
using Axis.Server.Tests;
using Axis.Tenancy.Keys;
using Axis.Tenancy.Platform;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// A person's own secrets on the tenant's own host, see <c>docs/reference/user-administration.md#a-persons-secrets-and-ai-connections</c>,
/// with real PostgreSQL and Keycloak. Tenant <c>a</c> is served at <c>localhost</c> in a cell. Each value is sealed with
/// <see cref="Hpke"/> for a test key pair, which stands for the agent host's.
/// </summary>
public sealed class OwnSecretsTests(PostgreSqlFixture database, KeycloakFixture keycloak) : IClassFixture<PostgreSqlFixture>
{
    private static readonly byte[] _info = "axis person secret v1"u8.ToArray();

    private static readonly TenantSecretCipher _installation = TenantSecretCipher.FromKey(Convert.FromBase64String(TestPlatform.SecretKey));

    private string _platform = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_person_adds_secrets_and_lists_them_in_upper_case_by_name_with_no_value_and_a_name_in_another_case_is_a_409()
    {
        await using var factory = await StartAsync();
        using var client = factory.CreateClient().SignedInAs("ana");
        using var other = factory.CreateClient().SignedInAs("ben");
        using var agent = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var key = Seal(agent, "ana", "API_KEY", "sk-secret-value-1");
        var beta = Seal(agent, "ana", "BETA", "beta-value");

        using var addedKey = await SendAsync(client, HttpMethod.Post, "/api/me/secrets", new { name = "api_key", sealedValue = key });
        using var addedBeta = await SendAsync(client, HttpMethod.Post, "/api/me/secrets", new { name = "Beta", sealedValue = beta });
        using var again = await SendAsync(client, HttpMethod.Post, "/api/me/secrets", new { name = "API_key", sealedValue = key });
        using var list = await SendAsync(client, HttpMethod.Get, "/api/me/secrets");
        using var othersList = await SendAsync(other, HttpMethod.Get, "/api/me/secrets");

        Assert.Equal(HttpStatusCode.Created, addedKey.StatusCode);
        Assert.Equal("/api/me/secrets/API_KEY", addedKey.Headers.Location?.OriginalString);
        Assert.Equal(HttpStatusCode.Created, addedBeta.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
        Assert.Equal(HttpStatusCode.OK, list.StatusCode);
        var body = await list.Content.ReadAsStringAsync(CancellationToken);
        using var document = JsonDocument.Parse(body);
        var root = document.RootElement;
        Assert.Equal(["secrets"], root.EnumerateObject().Select(property => property.Name));
        var secrets = root.GetProperty("secrets").EnumerateArray().ToList();
        Assert.Equal(["API_KEY", "BETA"], secrets.Select(secret => secret.GetProperty("name").GetString()));
        Assert.All(secrets, secret =>
        {
            Assert.Equal(["name", "updatedAt", "lastUsedAt"], secret.EnumerateObject().Select(property => property.Name));
            Assert.Equal(JsonValueKind.Null, secret.GetProperty("lastUsedAt").ValueKind);
            Assert.True(secret.GetProperty("updatedAt").GetDateTimeOffset() > DateTimeOffset.UtcNow.AddMinutes(-5));
        });
        Assert.DoesNotContain(key, body, StringComparison.Ordinal);
        Assert.DoesNotContain("sk-secret-value-1", body, StringComparison.Ordinal);
        Assert.Equal("""{"secrets":[]}""", await othersList.Content.ReadAsStringAsync(CancellationToken));
        Assert.Equal(2, await CountAsync("platform.person_secrets"));
        Assert.Equal(2, await CountAsync("platform.person_secret_keys"));
        Assert.Equal(2, await CountAuditAsync());

        // Another person has a secret of the same name of their own.
        using var othersAdd = await SendAsync(other, HttpMethod.Post, "/api/me/secrets", new { name = "API_KEY", sealedValue = Seal(agent, "ben", "API_KEY", "ben-value") });
        Assert.Equal(HttpStatusCode.Created, othersAdd.StatusCode);
    }

    [Fact]
    public async Task The_stored_value_is_not_the_posted_one_and_opens_only_after_the_data_key_unwraps_and_the_server_holds_no_agent_host_key()
    {
        await using var factory = await StartAsync();
        using var client = factory.CreateClient().SignedInAs("ana");
        using var agent = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var posted = SealBytes(agent, "ana", "API_KEY", "sk-secret-value-1");
        using var added = await SendAsync(client, HttpMethod.Post, "/api/me/secrets", new { name = "API_KEY", sealedValue = Base64Url.EncodeToString(posted) });
        Assert.Equal(HttpStatusCode.Created, added.StatusCode);

        var (stored, wrappedKey, keyId) = await StoredAsync("API_KEY");

        Assert.NotEqual(posted, stored);
        Assert.Equal(posted.Length + TenantSecretCipher.NonceSize + TenantSecretCipher.TagSize, stored.Length);
        Assert.False(stored.AsSpan().IndexOf(posted) >= 0);
        var aad = Encoding.UTF8.GetBytes("ana\0API_KEY");

        // The data key unwraps with the installation key, bound to the tenant and its own id.
        Assert.Throws<InvalidOperationException>(() => _installation.Decrypt("b", TenantSecretFields.PersonSecretKey(keyId), wrappedKey));
        Assert.Throws<InvalidOperationException>(() => _installation.Decrypt("a", TenantSecretFields.PersonSecretKey(Guid.NewGuid()), wrappedKey));
        var dataKey = Convert.FromBase64String(_installation.Decrypt("a", TenantSecretFields.PersonSecretKey(keyId), wrappedKey).Reveal());
        Assert.Equal(TenantSecretCipher.KeySize, dataKey.Length);
        var dataCipher = TenantSecretCipher.FromKey(dataKey);
        Assert.Throws<InvalidOperationException>(() => dataCipher.DecryptBytes("a", TenantSecretFields.PersonSecretValue("ben", "API_KEY"), stored));
        var unwrapped = dataCipher.DecryptBytes("a", TenantSecretFields.PersonSecretValue("ana", "API_KEY"), stored);

        Assert.Equal(posted, unwrapped);
        Assert.Equal("sk-secret-value-1", Encoding.UTF8.GetString(Hpke.Open(agent, _info, aad, unwrapped)));
        Assert.ThrowsAny<CryptographicException>(() => Hpke.Open(agent, _info, aad, stored));
        Assert.Null(factory.Services.GetService<AgentHostKey>());
    }

    [Fact]
    public async Task A_replace_makes_a_new_data_key_and_deletes_the_old_one_a_remove_deletes_both_rows_and_each_writes_one_tenant_audit_record_with_the_name_only()
    {
        await using var factory = await StartAsync();
        using var client = factory.CreateClient().SignedInAs("ana");
        using var agent = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var first = Seal(agent, "ana", "API_KEY", "first-value");
        var second = Seal(agent, "ana", "API_KEY", "second-value");

        using var added = await SendAsync(client, HttpMethod.Post, "/api/me/secrets", new { name = "API_KEY", sealedValue = first });
        var (firstStored, _, firstKey) = await StoredAsync("API_KEY");
        var firstUpdated = await UpdatedAtAsync("API_KEY");
        using var changed = await SendAsync(client, HttpMethod.Put, "/api/me/secrets/api_key", new { sealedValue = second });
        var (secondStored, secondWrapped, secondKey) = await StoredAsync("API_KEY");

        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, changed.StatusCode);
        Assert.NotEqual(firstKey, secondKey);
        Assert.NotEqual(firstStored, secondStored);
        Assert.True(await UpdatedAtAsync("API_KEY") >= firstUpdated);
        Assert.Equal(0, await CountAsync($"platform.person_secret_keys WHERE id = '{firstKey}'"));
        Assert.Equal(1, await CountAsync("platform.person_secret_keys"));
        Assert.Equal(1, await CountAsync("platform.person_secrets"));
        var dataKey = Convert.FromBase64String(_installation.Decrypt("a", TenantSecretFields.PersonSecretKey(secondKey), secondWrapped).Reveal());
        Assert.Equal(
            "second-value",
            Encoding.UTF8.GetString(Hpke.Open(
                agent,
                _info,
                Encoding.UTF8.GetBytes("ana\0API_KEY"),
                TenantSecretCipher.FromKey(dataKey).DecryptBytes("a", TenantSecretFields.PersonSecretValue("ana", "API_KEY"), secondStored))));

        using var removed = await SendAsync(client, HttpMethod.Delete, "/api/me/secrets/API_KEY");

        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Equal(0, await CountAsync("platform.person_secrets"));
        Assert.Equal(0, await CountAsync("platform.person_secret_keys"));
        Assert.Equal(
            [
                ("secret.added", "ana", """{"name": "API_KEY"}"""),
                ("secret.changed", "ana", """{"name": "API_KEY"}"""),
                ("secret.removed", "ana", """{"name": "API_KEY"}"""),
            ],
            await AuditAsync());
        foreach (var value in new[] { first, second, "first-value", "second-value" })
        {
            Assert.Equal(0, await CountAuditContainingAsync(value));
        }
    }

    [Fact]
    public async Task A_request_with_no_session_or_with_a_bearer_token_is_a_401_and_nothing_is_stored()
    {
        await using var factory = await StartAsync();
        using var anonymous = factory.CreateClient();
        using var bearer = factory.CreateClient();
        bearer.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "not-a-session-token");
        using var agent = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var sealedValue = Seal(agent, "ana", "API_KEY", "value");

        foreach (var client in new[] { anonymous, bearer })
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(client, HttpMethod.Get, "/api/me/secrets")).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(client, HttpMethod.Post, "/api/me/secrets", new { name = "API_KEY", sealedValue })).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(client, HttpMethod.Put, "/api/me/secrets/API_KEY", new { sealedValue })).StatusCode);
            Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(client, HttpMethod.Delete, "/api/me/secrets/API_KEY")).StatusCode);
        }

        await AssertNothingStoredAsync();
    }

    [Fact]
    public async Task A_bad_name_or_sealed_value_is_a_400_and_nothing_is_stored()
    {
        await using var factory = await StartAsync();
        using var client = factory.CreateClient().SignedInAs("ana");
        using var agent = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var good = Seal(agent, "ana", "API_KEY", "value");
        using var added = await SendAsync(client, HttpMethod.Post, "/api/me/secrets", new { name = "API_KEY", sealedValue = good });
        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        var rows = await CountAsync("platform.person_secrets");
        var audit = await CountAuditAsync();
        var (storedBefore, _, _) = await StoredAsync("API_KEY");

        var shortValue = Base64Url.EncodeToString(Shaped(81, 0x04));
        var longValue = Base64Url.EncodeToString(Shaped(8193, 0x04));
        var notAPoint = Base64Url.EncodeToString(Shaped(82, 0x05));
        var padded = Convert.ToBase64String(Shaped(83, 0x04));
        foreach (var name in new[] { "1KEY", "_KEY", "A-B", "A B", "", "É" })
        {
            using var response = await SendAsync(client, HttpMethod.Post, "/api/me/secrets", new { name, sealedValue = good });
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }

        using var noName = await SendAsync(client, HttpMethod.Post, "/api/me/secrets", new { sealedValue = good });
        Assert.Equal(HttpStatusCode.BadRequest, noName.StatusCode);
        foreach (var sealedValue in new[] { null, "", "!!not-base64url!!", shortValue, longValue, notAPoint, padded, good + "=" })
        {
            using var post = await SendAsync(client, HttpMethod.Post, "/api/me/secrets", new { name = "OTHER", sealedValue });
            using var put = await SendAsync(client, HttpMethod.Put, "/api/me/secrets/API_KEY", new { sealedValue });
            Assert.Equal(HttpStatusCode.BadRequest, post.StatusCode);
            Assert.Equal(HttpStatusCode.BadRequest, put.StatusCode);
            var problem = await post.Content.ReadAsStringAsync(CancellationToken);
            if (!string.IsNullOrEmpty(sealedValue))
            {
                Assert.DoesNotContain(sealedValue, problem, StringComparison.Ordinal);
            }
        }

        using var badRouteName = await SendAsync(client, HttpMethod.Put, "/api/me/secrets/1KEY", new { sealedValue = good });
        using var badDeleteName = await SendAsync(client, HttpMethod.Delete, "/api/me/secrets/1KEY");
        using var noBody = await SendAsync(client, HttpMethod.Post, "/api/me/secrets");
        using var notJson = await SendRawAsync(client, HttpMethod.Post, "{ not json");
        Assert.Equal(HttpStatusCode.BadRequest, badRouteName.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, badDeleteName.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, noBody.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, notJson.StatusCode);

        Assert.Equal(rows, await CountAsync("platform.person_secrets"));
        Assert.Equal(rows, await CountAsync("platform.person_secret_keys"));
        Assert.Equal(audit, await CountAuditAsync());
        Assert.Equal(storedBefore, (await StoredAsync("API_KEY")).Stored);
    }

    [Fact]
    public async Task A_replace_or_remove_of_an_unknown_name_or_of_another_persons_name_is_a_404_and_nothing_changes()
    {
        await using var factory = await StartAsync();
        using var ana = factory.CreateClient().SignedInAs("ana");
        using var ben = factory.CreateClient().SignedInAs("ben");
        using var agent = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        using var added = await SendAsync(ana, HttpMethod.Post, "/api/me/secrets", new { name = "API_KEY", sealedValue = Seal(agent, "ana", "API_KEY", "ana-value") });
        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        var (storedBefore, _, keyBefore) = await StoredAsync("API_KEY");
        var audit = await CountAuditAsync();

        var mine = Seal(agent, "ben", "API_KEY", "ben-value");
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(ben, HttpMethod.Put, "/api/me/secrets/API_KEY", new { sealedValue = mine })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(ben, HttpMethod.Delete, "/api/me/secrets/API_KEY")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(ana, HttpMethod.Put, "/api/me/secrets/NOPE", new { sealedValue = Seal(agent, "ana", "NOPE", "x") })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(ana, HttpMethod.Delete, "/api/me/secrets/NOPE")).StatusCode);

        Assert.Equal(1, await CountAsync("platform.person_secrets"));
        Assert.Equal(1, await CountAsync("platform.person_secret_keys"));
        var (storedAfter, _, keyAfter) = await StoredAsync("API_KEY");
        Assert.Equal(storedBefore, storedAfter);
        Assert.Equal(keyBefore, keyAfter);
        Assert.Equal(audit, await CountAuditAsync());
    }

    [Fact]
    public async Task A_tenant_with_no_directory_row_or_that_is_a_preview_tenant_answers_404_on_every_route_and_nothing_is_stored()
    {
        await using var factory = await StartAsync();
        using var client = factory.CreateClient().SignedInAs("ana");
        using var agent = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        var sealedValue = Seal(agent, "ana", "API_KEY", "value");
        using var added = await SendAsync(client, HttpMethod.Post, "/api/me/secrets", new { name = "API_KEY", sealedValue });
        Assert.Equal(HttpStatusCode.Created, added.StatusCode);
        var rows = await CountAsync("platform.person_secrets");
        var audit = await CountAuditAsync();

        // The tenant catalog was loaded at start, so its entry stays while the directory row changes under the host.
        await ExecuteAsync("UPDATE platform.tenants SET preview_of = 'b' WHERE id = 'a'");
        await AssertNotFoundAsync(client, sealedValue);
        Assert.Equal(rows, await CountAsync("platform.person_secrets"));

        await ExecuteAsync("UPDATE platform.tenants SET preview_of = NULL WHERE id = 'a'");
        using var back = await SendAsync(client, HttpMethod.Get, "/api/me/secrets");
        Assert.Equal(HttpStatusCode.OK, back.StatusCode);

        await using var tenantDatabase = await OpenTenantAsync();
        await ExecuteAsync("DELETE FROM platform.person_secrets");
        await ExecuteAsync("DELETE FROM platform.person_secret_keys");
        await ExecuteAsync("DELETE FROM platform.tenants WHERE id IN ('a-preview', 'a')");
        await AssertNotFoundAsync(client, sealedValue);
        Assert.Equal(0, await CountAsync("platform.person_secrets"));
        Assert.Equal(0, await CountAsync("platform.person_secret_keys"));
        await using var count = new NpgsqlCommand("SELECT count(*) FROM axis.audit_records WHERE action LIKE 'secret.%'", tenantDatabase);
        Assert.Equal(audit, (long)(await count.ExecuteScalarAsync(CancellationToken))!);
    }

    private static async Task AssertNotFoundAsync(HttpClient client, string sealedValue)
    {
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(client, HttpMethod.Get, "/api/me/secrets")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(client, HttpMethod.Post, "/api/me/secrets", new { name = "OTHER", sealedValue })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(client, HttpMethod.Put, "/api/me/secrets/API_KEY", new { sealedValue })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await SendAsync(client, HttpMethod.Delete, "/api/me/secrets/API_KEY")).StatusCode);
    }

    private async Task ExecuteAsync(string sql)
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync(CancellationToken);
    }

    private async Task AssertNothingStoredAsync()
    {
        Assert.Equal(0, await CountAsync("platform.person_secrets"));
        Assert.Equal(0, await CountAsync("platform.person_secret_keys"));
        Assert.Equal(0, await CountAuditAsync());
    }

    private static byte[] Shaped(int length, byte first)
    {
        var bytes = new byte[length];
        RandomNumberGenerator.Fill(bytes);
        bytes[0] = first;
        return bytes;
    }

    private static byte[] SealBytes(ECDiffieHellman agent, string userId, string name, string value) =>
        Hpke.Seal(agent.ExportParameters(false), _info, Encoding.UTF8.GetBytes(userId + "\0" + name), Encoding.UTF8.GetBytes(value));

    private static string Seal(ECDiffieHellman agent, string userId, string name, string value) =>
        Base64Url.EncodeToString(SealBytes(agent, userId, name, value));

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

    private static async Task<HttpResponseMessage> SendRawAsync(HttpClient client, HttpMethod method, string json)
    {
        using var request = new HttpRequestMessage(method, new Uri("/api/me/secrets", UriKind.Relative));
        request.Headers.Add("X-Axis-Csrf", "1");
        request.Content = new StringContent(json, Encoding.UTF8, "application/json");
        return await client.SendAsync(request, CancellationToken);
    }

    private async Task<(byte[] Stored, byte[] WrappedKey, Guid KeyId)> StoredAsync(string name)
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand(
            "SELECT s.sealed_value, k.key, k.id FROM platform.person_secrets s JOIN platform.person_secret_keys k ON k.id = s.data_key_id WHERE s.tenant_id = 'a' AND s.user_id = 'ana' AND s.name = @name",
            connection);
        command.Parameters.AddWithValue("name", name);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        Assert.True(await reader.ReadAsync(CancellationToken));
        return ((byte[])reader[0], (byte[])reader[1], reader.GetGuid(2));
    }

    private async Task<DateTimeOffset> UpdatedAtAsync(string name)
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand("SELECT updated_at FROM platform.person_secrets WHERE name = @name", connection);
        command.Parameters.AddWithValue("name", name);
        return new DateTimeOffset((DateTime)(await command.ExecuteScalarAsync(CancellationToken))!);
    }

    private async Task<long> CountAsync(string from)
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand($"SELECT count(*) FROM {from}", connection);
        return (long)(await command.ExecuteScalarAsync(CancellationToken))!;
    }

    // Tenant a's own database, where the audit records of a person's secrets go.
    private async Task<NpgsqlConnection> OpenTenantAsync()
    {
        string name;
        await using (var platform = new NpgsqlConnection(_platform))
        {
            await platform.OpenAsync(CancellationToken);
            await using var command = new NpgsqlCommand("SELECT database_name FROM platform.tenants WHERE id = 'a'", platform);
            name = (string)(await command.ExecuteScalarAsync(CancellationToken))!;
        }

        var builder = new NpgsqlConnectionStringBuilder(PostgreSqlServer.RuntimeConnectionString(_platform)) { Database = name, Pooling = false };
        var connection = new NpgsqlConnection(builder.ConnectionString);
        await connection.OpenAsync(CancellationToken);
        return connection;
    }

    private async Task<long> CountAuditAsync()
    {
        await using var connection = await OpenTenantAsync();
        await using var command = new NpgsqlCommand("SELECT count(*) FROM axis.audit_records WHERE action LIKE 'secret.%'", connection);
        return (long)(await command.ExecuteScalarAsync(CancellationToken))!;
    }

    private async Task<long> CountAuditContainingAsync(string text)
    {
        await using var connection = await OpenTenantAsync();
        await using var command = new NpgsqlCommand("SELECT count(*) FROM axis.audit_records t WHERE position(@text in t::text) > 0", connection);
        command.Parameters.AddWithValue("text", text);
        return (long)(await command.ExecuteScalarAsync(CancellationToken))!;
    }

    private async Task<List<(string Action, string Actor, string Details)>> AuditAsync()
    {
        await using var connection = await OpenTenantAsync();
        await using var command = new NpgsqlCommand(
            "SELECT action, actor, details::text FROM axis.audit_records WHERE action LIKE 'secret.%' ORDER BY occurred_at, id",
            connection);
        await using var reader = await command.ExecuteReaderAsync(CancellationToken);
        var records = new List<(string, string, string)>();
        while (await reader.ReadAsync(CancellationToken))
        {
            records.Add((reader.GetString(0), reader.GetString(1), reader.GetString(2)));
        }

        return records;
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
