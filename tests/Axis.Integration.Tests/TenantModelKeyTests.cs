using System.Net;
using System.Net.Http.Json;
using Axis.Server.Tests;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// The tenant model key routes are gone: a tenant has no model key, see <c>docs/reference/user-administration.md#the-tenants-model-key</c>.
/// They run with real PostgreSQL and Keycloak. Tenant <c>a</c> is served at <c>localhost</c> in a cell.
/// </summary>
public sealed class TenantModelKeyTests(PostgreSqlFixture database, KeycloakFixture keycloak) : IClassFixture<PostgreSqlFixture>
{
    private const string AdministratorRole = "tenant-administrator";
    private const string ModelKeyPath = "/api/tenant/model-key";
    private const string UnknownPath = "/api/no-such-route";

    private string _platform = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_routes_are_no_longer_mapped_with_the_setting_on_and_nothing_is_written()
    {
        await using var factory = await StartAsync(allow: true);
        using var administrator = factory.CreateClient().SignedInAs("admin");
        var version = await VersionAsync();

        foreach (var method in new[] { HttpMethod.Get, HttpMethod.Put, HttpMethod.Delete })
        {
            using var modelKey = await SendAsync(administrator, method, ModelKeyPath);
            using var unknown = await SendAsync(administrator, method, UnknownPath);

            // The route answers what any unknown /api path answers to the same verb.
            Assert.Equal(unknown.StatusCode, modelKey.StatusCode);
            Assert.False(modelKey.IsSuccessStatusCode, $"{method} {ModelKeyPath} answered {(int)modelKey.StatusCode}.");
            if (method == HttpMethod.Get)
            {
                Assert.Equal(HttpStatusCode.NotFound, modelKey.StatusCode);
            }
        }

        Assert.Equal(0, await CountAsync("platform.audit_records"));
        Assert.Equal(0, await CountAsync("platform.tenants WHERE model_key IS NOT NULL"));
        Assert.Equal(version, await VersionAsync());
    }

    private static async Task<HttpResponseMessage> SendAsync(HttpClient client, HttpMethod method, string path)
    {
        using var request = new HttpRequestMessage(method, new Uri(path, UriKind.Relative));
        if (method != HttpMethod.Get)
        {
            request.Headers.Add("X-Axis-Csrf", "1");
        }

        if (method == HttpMethod.Put)
        {
            request.Content = JsonContent.Create(new { key = "sk-first-key-1234567890" });
        }

        return await client.SendAsync(request, CancellationToken);
    }

    private async Task<long> VersionAsync()
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand("SELECT version FROM platform.tenants WHERE id = 'a'", connection);
        return (long)(await command.ExecuteScalarAsync(CancellationToken))!;
    }

    private async Task<long> CountAsync(string from)
    {
        await using var connection = new NpgsqlConnection(_platform);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand($"SELECT count(*) FROM {from}", connection);
        return (long)(await command.ExecuteScalarAsync(CancellationToken))!;
    }

    private async Task<WebApplicationFactory<Program>> StartAsync(bool allow)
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
            builder.UseSetting("Users:AdministratorRole", AdministratorRole);
            builder.UseSetting("Ai:AllowTenantKeys", allow ? "true" : "false");
            builder.UseTestAuthentication(new TestIdentity("admin", "Admin", AdministratorRole), new TestIdentity("member", "Member"));
        });
    }
}
