using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authentication.OpenIdConnect;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.Server.Tests;

/// <summary>
/// The server signs people in only through each tenant's identity provider, and checks machine
/// callers', service accounts' and MCP callers' bearer tokens only against it. It registers the session cookie scheme,
/// one OpenID Connect scheme and three JWT bearer schemes per tenant, and the four policy schemes that
/// choose between them, and nothing else. The default scheme picks the bearer token on endpoint paths,
/// the person's token on the MCP route, the service account's token on a record route with a bearer token, and the
/// session everywhere else. A cell host also registers the cell console's schemes, see <c>CellConsoleSignInTests</c>.
/// </summary>
public sealed class AuthenticationSchemeTests
{
    // Port 1 on loopback refuses connections immediately, so the database is unreachable.
    private const string UnreachableDatabase = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis;Timeout=2";

    [Fact]
    public async Task A_production_host_without_a_cell_registers_only_the_session_cookie_and_the_tenant_oidc_and_bearer_schemes()
    {
        await using var factory = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Production");
            builder.UseTestPlatform();
            builder.UseTestKeyService(TestPlatform.SecretKey);
            builder.UseSetting("Tenants:default:Hosts:0", "localhost");
            builder.UseSetting("Tenants:default:ConnectionString", UnreachableDatabase);
            builder.UseSetting("Tenants:default:SchemaConnectionString", UnreachableDatabase);
            builder.UseTestOidc("default");
        });
        // Creating a client starts the host.
        using var client = factory.CreateClient();

        var provider = factory.Services.GetRequiredService<IAuthenticationSchemeProvider>();
        var schemes = (await provider.GetAllSchemesAsync()).OrderBy(scheme => scheme.Name, StringComparer.Ordinal).ToList();

        Assert.Collection(
            schemes,
            scheme =>
            {
                Assert.Equal("Axis.EndpointCaller", scheme.Name);
                Assert.Equal(typeof(PolicySchemeHandler), scheme.HandlerType);
            },
            scheme =>
            {
                Assert.Equal("Axis.McpCaller", scheme.Name);
                Assert.Equal(typeof(PolicySchemeHandler), scheme.HandlerType);
            },
            scheme =>
            {
                Assert.Equal("Axis.PackageRunner", scheme.Name);
                Assert.Equal(typeof(PolicySchemeHandler), scheme.HandlerType);
            },
            scheme =>
            {
                Assert.Equal("Axis.Request", scheme.Name);
                Assert.Equal(typeof(PolicySchemeHandler), scheme.HandlerType);
            },
            scheme =>
            {
                Assert.Equal("Axis.ServiceAccount", scheme.Name);
                Assert.Equal(typeof(PolicySchemeHandler), scheme.HandlerType);
            },
            scheme =>
            {
                Assert.Equal("Axis.Session", scheme.Name);
                Assert.Equal(typeof(CookieAuthenticationHandler), scheme.HandlerType);
            },
            scheme =>
            {
                Assert.Equal("endpoint-default", scheme.Name);
                Assert.Equal(typeof(JwtBearerHandler), scheme.HandlerType);
            },
            scheme =>
            {
                Assert.Equal("mcp-default", scheme.Name);
                Assert.Equal(typeof(JwtBearerHandler), scheme.HandlerType);
            },
            scheme =>
            {
                Assert.Equal("oidc-default", scheme.Name);
                Assert.Equal(typeof(OpenIdConnectHandler), scheme.HandlerType);
            },
            scheme =>
            {
                Assert.Equal("runner-default", scheme.Name);
                Assert.Equal(typeof(JwtBearerHandler), scheme.HandlerType);
            },
            scheme =>
            {
                Assert.Equal("service-default", scheme.Name);
                Assert.Equal(typeof(JwtBearerHandler), scheme.HandlerType);
            });
        Assert.Equal("Axis.Request", (await provider.GetDefaultAuthenticateSchemeAsync())?.Name);
    }
}
