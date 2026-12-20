using System.Text.RegularExpressions;
using Axis.Server.Http;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Hosting;

namespace Axis.Server.Tests;

/// <summary>The security header table of docs/reference/headers-and-rate-limits.md lists exactly the headers and values that the server sets.</summary>
public sealed partial class SecurityHeadersDocumentationTests
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task The_header_table_lists_each_header_the_server_sets_with_its_value()
    {
        var lines = File.ReadAllLines(Path.Combine(RepositoryRoot(), "docs", "reference", "headers-and-rate-limits.md"));
        var documented = new List<(string Name, string Value)>();
        var tables = 0;
        for (var i = 0; i < lines.Length; i++)
        {
            if (!TableHeader().IsMatch(lines[i]))
            {
                continue;
            }

            tables++;
            for (var j = i + 1; j < lines.Length && lines[j].StartsWith('|'); j++)
            {
                if (HeaderRow().Match(lines[j]) is { Success: true } row)
                {
                    documented.Add((row.Groups[1].Value, row.Groups[2].Value));
                }
            }
        }

        Assert.True(tables == 1, $"Expected exactly one table with header '| Header | Value | On |' in docs/reference/headers-and-rate-limits.md, found {tables}.");
        Assert.NotEmpty(documented);

        var sent = await ServerHeadersAsync(CancellationToken);
        var documentedKeys = documented.Select(pair => Key(pair.Name, pair.Value)).ToHashSet();
        var sentKeys = sent.Select(pair => Key(pair.Name, pair.Value)).ToHashSet();
        var onlyInCode = sent.Where(pair => !documentedKeys.Contains(Key(pair.Name, pair.Value))).Select(Show).ToList();
        var onlyInDoc = documented.Where(pair => !sentKeys.Contains(Key(pair.Name, pair.Value))).Select(Show).Distinct().ToList();

        var problems = new List<string>();
        if (onlyInCode.Count > 0)
        {
            problems.Add($"The server sets these headers, but the security header table of docs/reference/headers-and-rate-limits.md does not list them: {string.Join(", ", onlyInCode)}.");
        }

        if (onlyInDoc.Count > 0)
        {
            problems.Add($"The security header table of docs/reference/headers-and-rate-limits.md lists these headers, but the server does not set them: {string.Join(", ", onlyInDoc)}.");
        }

        Assert.True(problems.Count == 0, string.Join(" ", problems));
    }

    /// <summary>The headers that <c>UseSecurityHeaders</c> sets on an https answer under <c>/api</c>, and the sign-out <c>Clear-Site-Data</c>.</summary>
    private static async Task<List<(string Name, string Value)>> ServerHeadersAsync(CancellationToken cancellationToken)
    {
        using var host = new HostBuilder().ConfigureWebHost(web => web.UseTestServer().Configure(app =>
        {
            app.UseSecurityHeaders(strictTransportSecurity: true);
            app.Run(_ => Task.CompletedTask);
        })).Build();
        await host.StartAsync(cancellationToken);

        var context = await host.GetTestServer().SendAsync(request =>
        {
            request.Request.Scheme = "https";
            request.Request.Path = "/api/test";
        }, cancellationToken);

        var headers = context.Response.Headers
            .Select(header => (Name: header.Key, Value: header.Value.ToString()))
            .ToList();
        // The sign-out endpoints are not on this server, so their value comes from the same constant they use.
        headers.Add(("Clear-Site-Data", SecurityHeaders.ClearSiteData));
        return headers;
    }

    private static string Key(string name, string value) => $"{name.ToLowerInvariant()}: {value}";

    private static string Show((string Name, string Value) pair) => $"{pair.Name}: {pair.Value}";

    [GeneratedRegex(@"^\|\s*Header\s*\|\s*Value\s*\|\s*On\s*\|")]
    private static partial Regex TableHeader();

    [GeneratedRegex(@"^\|\s*`([A-Za-z-]+)`\s*\|\s*`([^`]+)`\s*\|")]
    private static partial Regex HeaderRow();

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
