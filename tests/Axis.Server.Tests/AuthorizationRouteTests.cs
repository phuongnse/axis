using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Axis.Hosting.Problems;
using Axis.Server.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.AspNetCore.Routing.Patterns;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.Server.Tests;

/// <summary>
/// Every route of the server is either on the open list or refuses a request without a session or a token (D137). The
/// routes come from the server's endpoint data source, so a route added later is checked without anyone adding it here.
/// The requests here use the tenant host <c>localhost</c>, and a tenant host answers <c>404</c> for every path under
/// <c>/api/cell/</c> before any sign-in work, so those routes expect a <c>404</c> problem instead of <c>401</c> or <c>403</c>.
/// <c>CellRouteTests</c> and the cell provisioning API integration tests cover their own authorization.
/// </summary>
public sealed partial class AuthorizationRouteTests
{
    // Port 1 on loopback refuses connections immediately, so the database is unreachable.
    private const string UnreachableDatabase = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis;Timeout=2";

    // The routes that need no session, as the docs list them: the health probes, the site, the texts, the MCP server's metadata,
    // sign-in, sign-out, the cell console's sign-in and sign-out, and the SPA's pages.
    private static readonly string[] _openRoutes =
    [
        "GET /.well-known/oauth-protected-resource/mcp",
        "* /health/live",
        "* /health/ready",
        "GET /api/site",
        "GET /api/texts/{locale}",
        "GET /api/auth/sign-in",
        "POST /api/auth/sign-out",
        "GET /api/cell/auth/sign-in",
        "POST /api/cell/auth/sign-out",
        "GET {*path:nonfile}",
        "HEAD {*path:nonfile}",
    ];

    [Fact]
    public async Task The_open_routes_are_exactly_the_documented_ones()
    {
        await using var factory = CreateFactory();

        var open = Routes(factory)
            .Where(route => route.Metadata.GetMetadata<IAllowAnonymous>() is not null)
            .SelectMany(Names);

        Assert.Equal([.. _openRoutes.Order(StringComparer.Ordinal)], [.. open.Order(StringComparer.Ordinal)]);
    }

    [Fact]
    public async Task Every_open_route_answers_an_anonymous_request()
    {
        await using var factory = CreateFactory();
        using var client = factory.CreateClient(new() { AllowAutoRedirect = false });

        var routes = Routes(factory)
            .Where(route => route.Metadata.GetMetadata<IAllowAnonymous>() is not null)
            .SelectMany(route => Names(route).Select(name => (Name: name, Route: route)))
            .ToList();
        Assert.NotEmpty(routes);

        var refused = new List<string>();
        foreach (var (name, route) in routes)
        {
            var method = name[..name.IndexOf(' ', StringComparison.Ordinal)];
            var path = ParameterPattern().Replace(route.RoutePattern.RawText ?? string.Empty, "x");
            path = path.StartsWith('/') ? path : "/" + path;
            using var request = new HttpRequestMessage(new HttpMethod(method == "*" ? "GET" : method), path);
            request.Headers.Add("X-Axis-Csrf", "1");

            using var response = await client.SendAsync(request, TestContext.Current.CancellationToken);

            if (response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
            {
                refused.Add($"{name} -> {(int)response.StatusCode}");
            }
        }

        Assert.True(refused.Count == 0, string.Join(Environment.NewLine, refused));
    }

    [Fact]
    public async Task Every_other_route_refuses_a_request_without_a_session_or_a_token()
    {
        await using var factory = CreateFactory();
        using var client = factory.CreateClient(new() { AllowAutoRedirect = false });

        var routes = Routes(factory)
            .SelectMany(route => Names(route).Select(name => (Name: name, Route: route)))
            .Where(entry => !_openRoutes.Contains(entry.Name, StringComparer.Ordinal))
            .ToList();
        Assert.NotEmpty(routes);

        // The tenant database is unreachable, so a route that reached it would answer 500.
        var failures = new List<string>();
        foreach (var (name, route) in routes)
        {
            var method = name[..name.IndexOf(' ', StringComparison.Ordinal)];
            var path = ParameterPattern().Replace(route.RoutePattern.RawText ?? string.Empty, "x");
            path = path.StartsWith('/') ? path : "/" + path;
            using var request = new HttpRequestMessage(new HttpMethod(method == "*" ? "GET" : method), path);
            request.Headers.Add("X-Axis-Csrf", "1");

            using var response = await client.SendAsync(request, TestContext.Current.CancellationToken);

            var contentType = response.Content.Headers.ContentType?.MediaType;
            var type = await ReadProblemType(response);
            var refused = response.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden
                && contentType == "application/problem+json";
            if (new PathString(path).StartsWithSegments("/api/cell", StringComparison.OrdinalIgnoreCase))
            {
                refused = response.StatusCode == HttpStatusCode.NotFound && contentType == "application/problem+json";
            }
            else if (route.Metadata.GetMetadata<McpRoute>() is not null)
            {
                refused = refused
                    && response.StatusCode == HttpStatusCode.Unauthorized
                    && response.Headers.WwwAuthenticate.ToString().StartsWith("Bearer resource_metadata=", StringComparison.Ordinal);
            }
            else if (route.Metadata.GetMetadata<PackageRunnerRoute>() is not null)
            {
                refused = refused
                    && response.StatusCode == HttpStatusCode.Unauthorized
                    && response.Headers.WwwAuthenticate.ToString().StartsWith("Bearer", StringComparison.Ordinal);
            }
            else if (EndpointCaller.IsEndpointPath(path))
            {
                refused = refused
                    && response.StatusCode == HttpStatusCode.Unauthorized
                    && response.Headers.WwwAuthenticate.ToString().StartsWith("Bearer", StringComparison.Ordinal);
            }

            // Every refusal names its kind of problem with a type of the catalog, see docs/reference/problem-types.md.
            refused = refused && ProblemTypes.IsKnown(type);
            if (!refused)
            {
                failures.Add($"{name} -> {(int)response.StatusCode} {contentType} {type}");
            }
        }

        Assert.True(failures.Count == 0, string.Join(Environment.NewLine, failures));
    }

    private static async Task<string?> ReadProblemType(HttpResponseMessage response)
    {
        if (response.Content.Headers.ContentType?.MediaType != "application/problem+json")
        {
            return null;
        }

        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        return body.RootElement.TryGetProperty("type", out var type) ? type.GetString() : null;
    }

    // A pattern can be mapped for several methods, so a route is named by its method and pattern.
    private static IEnumerable<string> Names(RouteEndpoint route) =>
        (route.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["*"])
            .Select(method => $"{method} {route.RoutePattern.RawText}");

    private static IEnumerable<RouteEndpoint> Routes(WebApplicationFactory<Program> factory) =>
        factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>();

    private static WebApplicationFactory<Program> CreateFactory() =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseTestPlatform();
            builder.UseSetting("Tenants:default:Hosts:0", "localhost");
            builder.UseSetting("Tenants:default:ConnectionString", UnreachableDatabase);
            builder.UseSetting("Tenants:default:SchemaConnectionString", UnreachableDatabase);
            builder.UseTestOidc("default");
        });

    [GeneratedRegex(@"\{[^}]*\}")]
    private static partial Regex ParameterPattern();
}
