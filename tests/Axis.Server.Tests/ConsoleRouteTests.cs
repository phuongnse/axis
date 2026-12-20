using Axis.Server.Authentication;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.Server.Tests;

/// <summary>
/// The operator console only reads, apart from the operator commands: discard and redeliver a dead letter, and retry,
/// cancel and resolve on an instance. The routes come from the server's endpoint
/// data source, so a route added to the console later is checked without anyone adding it here.
/// The API table of <c>docs/reference/operator-console.md</c> must list the mapped console routes, apart from the
/// planned ones, so a route added or removed on one side fails here. See <c>docs/writing-docs.md#how-the-docs-stay-correct</c>.
/// </summary>
public sealed class ConsoleRouteTests
{
    // Port 1 on loopback refuses connections immediately, and these tests never reach the database.
    private const string UnreachableDatabase = "Host=127.0.0.1;Port=1;Database=axis;Username=axis;Password=axis;Timeout=2";

    private static readonly string[] _writeRoutes =
    [
        "POST /api/console/dead-letters/{id}/discard",
        "POST /api/console/dead-letters/{id}/redeliver",
        "POST /api/console/instances/{id}/calls/{callId}/resolve",
        "POST /api/console/instances/{id}/cancel",
        "POST /api/console/instances/{id}/retry",
    ];

    [Fact]
    public async Task The_console_has_no_write_route_except_the_operator_commands()
    {
        await using var factory = CreateFactory();

        var writes = ConsoleRoutes(factory).Where(name => !name.StartsWith("GET ", StringComparison.Ordinal));

        Assert.Equal(_writeRoutes, writes.Order(StringComparer.Ordinal).ToArray());
    }

    [Fact]
    public async Task The_console_has_no_route_that_publishes_activates_or_rolls_back()
    {
        await using var factory = CreateFactory();

        var routes = ConsoleRoutes(factory).ToList();

        Assert.NotEmpty(routes);
        Assert.DoesNotContain(routes, name => name.Contains("rollback", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(routes, name => name.Contains("activate", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(
            routes.Where(name => !name.StartsWith("GET ", StringComparison.Ordinal)),
            name => name.Contains("publish", StringComparison.OrdinalIgnoreCase) || name.Contains("release", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task The_console_reads_the_publishing_of_an_application()
    {
        await using var factory = CreateFactory();

        Assert.Contains("GET /api/console/applications/{id}/publishing", ConsoleRoutes(factory));
    }

    [Fact]
    public async Task The_API_table_of_the_operator_console_page_lists_exactly_the_mapped_console_routes()
    {
        await using var factory = CreateFactory();
        var path = Path.Combine(RouteTableDocTests.RepositoryRoot(), "docs", "reference", "operator-console.md");
        Assert.True(File.Exists(path), $"{path} is missing. The API table must stay on that page.");

        var mapped = ConsoleRoutes(factory).Select(NormalizedRoute).ToHashSet(StringComparer.Ordinal);
        var documented = RouteTableDocTests.DocumentedRoutes(File.ReadAllLines(path))
            .Where(route => route.Route.Contains(" /api/console/", StringComparison.Ordinal))
            .ToList();
        Assert.NotEmpty(mapped);
        Assert.NotEmpty(documented);

        var differences = TableDifferences(mapped, documented);
        Assert.True(differences.Count == 0, string.Join(Environment.NewLine, differences));
    }

    [Fact]
    public void A_route_on_one_side_only_is_named_in_the_table_differences()
    {
        var differences = TableDifferences(
            new HashSet<string>(["GET /api/console/a", "GET /api/console/b"], StringComparer.Ordinal),
            [("GET /api/console/a", 31), ("GET /api/console/c", 40)]);

        string[] expected =
        [
            "GET /api/console/b is mapped but not in the API table of docs/reference/operator-console.md",
            "GET /api/console/c at docs/reference/operator-console.md:40 is not a mapped console route",
        ];
        Assert.Equal(expected, differences);
    }

    [Fact]
    public void A_planned_row_of_the_API_table_is_not_a_documented_route()
    {
        string[] lines =
        [
            "| Route | What it does |",
            "| ----- | ------------ |",
            "| `GET /api/console/tenant` | Answers the tenant of the host. |",
            "| `POST /api/console/instances/{id}/paths/{pathId}/cancel` _(planned for later)_ | Runs the cancel. |",
        ];

        string[] expected = ["GET /api/console/tenant"];
        Assert.Equal(expected, RouteTableDocTests.DocumentedRoutes(lines).Select(route => route.Route).ToArray());
    }

    internal static List<string> TableDifferences(ISet<string> mapped, IEnumerable<(string Route, int Line)> documented)
    {
        const string page = "docs/reference/operator-console.md";
        var documentedRoutes = documented.Select(entry => entry.Route).ToHashSet(StringComparer.Ordinal);
        var unlisted = mapped.Where(route => !documentedRoutes.Contains(route))
            .Select(route => $"{route} is mapped but not in the API table of {page}");
        var unmapped = documented.Where(entry => !mapped.Contains(entry.Route))
            .Select(entry => $"{entry.Route} at {page}:{entry.Line} is not a mapped console route");
        return unlisted.Concat(unmapped).Order(StringComparer.Ordinal).ToList();
    }

    // The endpoint's route text, such as "GET /api/console/instances/{id}", with its parameters written {} as the docs' rows are.
    private static string NormalizedRoute(string route)
    {
        var space = route.IndexOf(' ', StringComparison.Ordinal);
        return $"{route[..space]} {RouteTableDocTests.Normalize(route[(space + 1)..])}";
    }

    private static IEnumerable<string> ConsoleRoutes(WebApplicationFactory<Program> factory) =>
        factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Where(route => route.RoutePattern.RawText?.StartsWith("/api/console", StringComparison.Ordinal) == true)
            .SelectMany(route => (route.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["*"])
                .Select(method => $"{method} {route.RoutePattern.RawText}"));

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
}
