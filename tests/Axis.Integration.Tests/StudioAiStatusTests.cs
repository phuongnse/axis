using System.Buffers.Text;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Axis.Configuration.Tests;
using Axis.Server.Tests;
using Axis.Tenancy.Keys;
using Axis.Tenancy.Realms;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Axis.Integration.Tests;

/// <summary>
/// <c>GET /api/studio/ai</c> answers <c>{ connected, mcp }</c> to an author, see <c>docs/reference/authoring-requests.md#routes</c> (AI status),
/// with real PostgreSQL and Keycloak. Tenant <c>a</c> is served at <c>localhost</c> in a cell, and the default binding has a <c>KeyFile</c>,
/// so the author needs a usable AI connection to be connected. The rest of the rule is in <see cref="StudioAiTests"/>.
/// </summary>
public sealed class StudioAiStatusTests(PostgreSqlFixture database, KeycloakFixture keycloak) : IClassFixture<PostgreSqlFixture>
{
    private static readonly byte[] _info = "axis person secret v1"u8.ToArray();

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Only_an_author_with_a_session_reads_the_status_and_it_holds_exactly_connected_and_the_server_built_mcp_address()
    {
        using var applications = new TemporaryFolder();
        await using var factory = await StartAsync(applications.Path);
        using var anonymous = factory.CreateClient();
        using var member = factory.CreateClient().SignedInAs("member");
        using var ana = factory.CreateClient().SignedInAs("ana");

        using var withoutSession = await anonymous.GetAsync(new Uri("/api/studio/ai", UriKind.Relative), CancellationToken);
        using var withoutRole = await member.GetAsync(new Uri("/api/studio/ai", UriKind.Relative), CancellationToken);
        using var author = await ana.GetAsync(new Uri("/api/studio/ai", UriKind.Relative), CancellationToken);

        Assert.Equal(HttpStatusCode.Unauthorized, withoutSession.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, withoutRole.StatusCode);
        Assert.Equal(HttpStatusCode.OK, author.StatusCode);
        using var document = JsonDocument.Parse(await author.Content.ReadAsStringAsync(CancellationToken));
        Assert.Equal(["connected", "mcp"], document.RootElement.EnumerateObject().Select(property => property.Name));
        Assert.Equal(McpProtocol.Url("localhost").AbsoluteUri, document.RootElement.GetProperty("mcp").GetString());
    }

    [Fact]
    public async Task An_author_is_connected_only_with_a_connection_that_names_no_secret_or_a_secret_that_exists()
    {
        using var applications = new TemporaryFolder();
        await using var factory = await StartAsync(applications.Path);
        using var ana = factory.CreateClient().SignedInAs("ana");
        using var ben = factory.CreateClient().SignedInAs("ben");

        Assert.False(await ConnectedAsync(ana));

        using var missing = await SendAsync(ana, HttpMethod.Post, "/api/me/ai-connections", new { name = "Work", provider = "anthropic", secretName = "MISSING" });
        Assert.Equal(HttpStatusCode.Created, missing.StatusCode);
        Assert.False(await ConnectedAsync(ana));

        // Another person's secret of that name does not make the connection usable.
        using var agent = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        using var othersSecret = await SendAsync(ben, HttpMethod.Post, "/api/me/secrets", new { name = "MISSING", sealedValue = Seal(agent, "ben", "MISSING") });
        Assert.Equal(HttpStatusCode.Created, othersSecret.StatusCode);
        Assert.False(await ConnectedAsync(ana));

        using var mine = await SendAsync(ana, HttpMethod.Post, "/api/me/secrets", new { name = "MISSING", sealedValue = Seal(agent, "ana", "MISSING") });
        Assert.Equal(HttpStatusCode.Created, mine.StatusCode);
        Assert.True(await ConnectedAsync(ana));

        using var removed = await SendAsync(ana, HttpMethod.Delete, "/api/me/secrets/MISSING");
        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.False(await ConnectedAsync(ana));

        using var local = await SendAsync(ana, HttpMethod.Post, "/api/me/ai-connections", new { name = "Local", provider = "openai-compatible", endpoint = "http://localhost:11434" });
        Assert.Equal(HttpStatusCode.Created, local.StatusCode);
        Assert.True(await ConnectedAsync(ana));
    }

    private static async Task<bool> ConnectedAsync(HttpClient client)
    {
        using var response = await client.GetAsync(new Uri("/api/studio/ai", UriKind.Relative), CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
        return document.RootElement.GetProperty("connected").GetBoolean();
    }

    private static string Seal(ECDiffieHellman agent, string userId, string name) =>
        Base64Url.EncodeToString(
            Hpke.Seal(agent.ExportParameters(false), _info, Encoding.UTF8.GetBytes($"{userId}\0{name}"), Encoding.UTF8.GetBytes("sk-value")));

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

    private async Task<WebApplicationFactory<Program>> StartAsync(string applicationsPath)
    {
        var authority = await keycloak.StartAsync();
        var platform = await CellTestPlatform.CreateAsync(database, authority, CancellationToken);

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
            builder.UseSetting("Studio:ApplicationsPath", applicationsPath);
            builder.UseSetting("Studio:AuthorRole", "author");
            builder.UseSetting("Ai:DefaultBinding", "main");
            builder.UseSetting("Ai:Bindings:main:KeyFile", "/run/secrets/main");
            builder.UseTestAuthentication(
                new TestIdentity("ana", "Ana", "author"),
                new TestIdentity("ben", "Ben", "author"),
                new TestIdentity("member", "Member"));
        });
    }
}
