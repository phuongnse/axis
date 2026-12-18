using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using Axis.Server.Users;

namespace Axis.Server.Tests;

/// <summary>The GET /api/me table of docs/reference/authoring.md (section 'Settings') lists exactly the Studio fields of <c>CurrentUserMeResponse</c>, no more and no fewer.</summary>
public sealed partial class CurrentUserMeStudioFieldsDocumentationTests
{
    [Fact]
    public void The_GET_api_me_table_lists_each_Studio_field_of_the_answer()
    {
        var lines = File.ReadAllLines(Path.Combine(RepositoryRoot(), "docs", "reference", "authoring.md"));
        var documented = new List<string>();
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
                if (FieldRow().Match(lines[j]) is { Success: true } row)
                {
                    documented.Add(row.Groups[1].Value);
                }
            }
        }

        Assert.True(tables == 1, $"Expected exactly one table with header '| Field | Value | Studio uses it to |' in docs/reference/authoring.md, found {tables}.");
        Assert.NotEmpty(documented);

        var declared = typeof(CurrentUserMeResponse)
            .GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Select(property => property.Name)
            .Where(name => name.StartsWith("Studio", StringComparison.Ordinal))
            .Select(JsonNamingPolicy.CamelCase.ConvertName)
            .ToList();
        Assert.NotEmpty(declared);

        Assert.True(!declared.Except(documented).Any(), $"Missing from the GET /api/me table in docs/reference/authoring.md: {string.Join(", ", declared.Except(documented))}.");
        Assert.True(!documented.Except(declared).Any(), $"Not a Studio field of CurrentUserMeResponse: {string.Join(", ", documented.Except(declared))}.");
        Assert.True(documented.Distinct().Count() == documented.Count, "The GET /api/me table in docs/reference/authoring.md lists a field twice.");
    }

    [GeneratedRegex(@"^\|\s*Field\s*\|\s*Value\s*\|\s*Studio uses it to\s*\|")]
    private static partial Regex TableHeader();

    [GeneratedRegex(@"^\|\s*`([A-Za-z]+)`\s*\|")]
    private static partial Regex FieldRow();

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
