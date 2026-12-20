using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http.Metadata;
using Microsoft.AspNetCore.Routing;

namespace Axis.PurchasingStub.Tests;

public sealed partial class PurchasingStubDocumentationTests
{
    [Fact]
    public async Task The_test_switches_table_of_the_docs_matches_the_stub_routes()
    {
        await using var app = PurchasingStubApp.Create([]);
        var routes = ((IEndpointRouteBuilder)app).DataSources
            .SelectMany(source => source.Endpoints)
            .OfType<RouteEndpoint>()
            .Where(endpoint => endpoint.RoutePattern.RawText?.StartsWith("/test/", StringComparison.Ordinal) == true)
            .SelectMany(endpoint => (endpoint.Metadata.GetMetadata<IHttpMethodMetadata>()?.HttpMethods ?? []).Select(method => $"{method} {endpoint.RoutePattern.RawText}"))
            .ToHashSet(StringComparer.Ordinal);

        Assert.NotEmpty(routes);

        var lines = File.ReadAllLines(Path.Combine(RepositoryRoot(), "docs", "testing.md"));
        var headers = Enumerable.Range(0, lines.Length).Where(index => SwitchesTableHeader().IsMatch(lines[index])).ToList();
        Assert.True(headers.Count == 1, $"Expected exactly one table with header '| Stub route | Effect |' in docs/testing.md, found {headers.Count}.");

        var documented = new HashSet<string>(StringComparer.Ordinal);
        var problems = new List<string>();
        // The line after the header is the separator row, not a route.
        for (var i = headers[0] + 2; i < lines.Length && lines[i].StartsWith('|'); i++)
        {
            var cells = lines[i].Split('|');
            var match = SwitchRouteCell().Match(cells.Length > 1 ? cells[1].Trim() : string.Empty);
            if (!match.Success)
            {
                problems.Add($"A row of the test switches table in docs/testing.md has no route: {lines[i].Trim()}");
                continue;
            }

            var route = match.Groups[1].Value;
            if (!documented.Add(route))
            {
                problems.Add($"'{route}' is in the test switches table of docs/testing.md more than once.");
            }
        }

        foreach (var route in routes.Where(route => !documented.Contains(route)).Order(StringComparer.Ordinal))
        {
            problems.Add($"Missing from the test switches table in docs/testing.md: {route}.");
        }

        foreach (var route in documented.Where(route => !routes.Contains(route)).Order(StringComparer.Ordinal))
        {
            problems.Add($"In the test switches table of docs/testing.md but not mapped by PurchasingStubApp: {route}.");
        }

        Assert.True(problems.Count == 0, string.Join(" ", problems));
    }

    [GeneratedRegex(@"^\|\s*Stub route\s*\|\s*Effect\s*\|")]
    private static partial Regex SwitchesTableHeader();

    [GeneratedRegex(@"^`(POST /test/[^`]+)`$")]
    private static partial Regex SwitchRouteCell();

    private static string RepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "Axis.slnx")))
        {
            directory = directory.Parent;
        }

        return directory?.FullName ?? throw new InvalidOperationException("Axis.slnx was not found above the test output folder.");
    }
}
