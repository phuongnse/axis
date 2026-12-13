using System.Net;
using System.Text;
using Axis.Server.Mcp;
using Axis.Tenancy;
using Microsoft.Extensions.Logging.Abstractions;

namespace Axis.Server.Tests;

/// <summary>
/// The registered name of an outside app comes from the tenant's realm, see docs/reference/mcp-server.md#tools: the name of the realm's outside client with the
/// caller's client id, and null when the tenant has no realm details, the realm fails or the client has no name.
/// </summary>
public sealed class McpAppNamesTests
{
    private const string Clients =
        """
        [
          {"id":"u1","clientId":"axis-mcp","name":"Axis MCP","publicClient":true,"enabled":true},
          {"id":"u2","clientId":"nameless","publicClient":true,"enabled":true},
          {"id":"u3","clientId":"axis","name":"Axis platform","publicClient":false,"enabled":true}
        ]
        """;

    private static readonly TenantRealmAccess _realm = new(new Uri("https://idp.example.test/"), "r", new SecretValue("activation-secret"));

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_name_is_the_one_the_realm_registered_the_client_with()
    {
        using var handler = new RealmHandler(HttpStatusCode.OK, Clients);
        using var http = new HttpClient(handler);

        var name = await McpAppNames.FindAsync(_realm, http, "axis-mcp", NullLogger.Instance, CancellationToken);

        Assert.Equal("Axis MCP", name);
        Assert.Equal("POST /realms/r/protocol/openid-connect/token", handler.Requests[0]);
        Assert.StartsWith("GET /admin/realms/r/clients?", handler.Requests[1], StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("nameless")]
    [InlineData("axis")]
    [InlineData("unknown")]
    public async Task A_client_with_no_name_or_that_is_not_an_outside_client_has_no_name(string clientId)
    {
        using var handler = new RealmHandler(HttpStatusCode.OK, Clients);
        using var http = new HttpClient(handler);

        Assert.Null(await McpAppNames.FindAsync(_realm, http, clientId, NullLogger.Instance, CancellationToken));
    }

    [Fact]
    public async Task A_realm_that_fails_gives_no_name()
    {
        using var handler = new RealmHandler(HttpStatusCode.InternalServerError, "[]");
        using var http = new HttpClient(handler);

        Assert.Null(await McpAppNames.FindAsync(_realm, http, "axis-mcp", NullLogger.Instance, CancellationToken));
    }

    [Fact]
    public async Task A_tenant_with_no_realm_details_gives_no_name_and_calls_nothing()
    {
        using var handler = new RealmHandler(HttpStatusCode.OK, Clients);
        using var http = new HttpClient(handler);

        Assert.Null(await McpAppNames.FindAsync(null, http, "axis-mcp", NullLogger.Instance, CancellationToken));
        Assert.Empty(handler.Requests);
    }

    // Answers the activation token, then the clients' list with the status and body given.
    private sealed class RealmHandler(HttpStatusCode clientsStatus, string clients) : HttpMessageHandler
    {
        public List<string> Requests { get; } = [];

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var path = request.RequestUri!.PathAndQuery;
            Requests.Add($"{request.Method.Method} {path}");
            return Task.FromResult(path.EndsWith("/token", StringComparison.Ordinal)
                ? Json(HttpStatusCode.OK, """{"access_token":"t"}""")
                : Json(clientsStatus, clients));
        }

        private static HttpResponseMessage Json(HttpStatusCode status, string body) =>
            new(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
    }
}
