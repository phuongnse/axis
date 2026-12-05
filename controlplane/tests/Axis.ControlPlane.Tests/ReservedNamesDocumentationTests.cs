using System.Text.RegularExpressions;
using Axis.ControlPlane.SignUp;

namespace Axis.ControlPlane.Tests;

/// <summary>
/// The tenant ids that the region's own hosts use are the names that the subdomain check refuses, see
/// <c>docs/reference/region-directory.md#routing-a-host</c>. The doc and the check must list the same names.
/// </summary>
public sealed partial class ReservedNamesDocumentationTests
{
    [Fact]
    public void The_reserved_names_in_the_doc_are_the_names_the_subdomain_check_refuses()
    {
        var bullet = File.ReadAllLines(Path.Combine(Repository.Root(), "docs", "reference", "region-directory.md"))
            .SkipWhile(line => !line.StartsWith("- **Reserved names.**", StringComparison.Ordinal))
            .TakeWhile((line, index) => index == 0 || line.StartsWith("  ", StringComparison.Ordinal))
            .ToList();
        Assert.NotEmpty(bullet);

        var documented = Backticked().Matches(string.Join(' ', bullet.Select(line => line.Trim())))
            .Select(match => match.Groups[1].Value)
            .ToHashSet(StringComparer.Ordinal);
        Assert.NotEmpty(documented);

        var code = SubdomainCheck.ReservedNames;
        var problems = documented.Except(code).Order(StringComparer.Ordinal)
            .Select(name => $"`{name}` is in the doc but not in SubdomainCheck")
            .Concat(code.Except(documented).Order(StringComparer.Ordinal)
                .Select(name => $"`{name}` is in SubdomainCheck but not in docs/reference/region-directory.md"))
            .ToList();

        Assert.True(problems.Count == 0, string.Join(Environment.NewLine, problems));
    }

    [GeneratedRegex("`([^`]+)`")]
    private static partial Regex Backticked();
}
