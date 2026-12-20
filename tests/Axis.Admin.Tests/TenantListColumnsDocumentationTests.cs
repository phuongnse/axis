using System.Text.RegularExpressions;

namespace Axis.Admin.Tests;

/// <summary>
/// Compares the column table of <c>tenant list</c> in <c>docs/reference/tenant-status-commands.md#tenant-list</c> with
/// <see cref="TenantStatus.ListHeader"/>, the columns that the command prints.
/// </summary>
public sealed class TenantListColumnsDocumentationTests
{
    private const string DocPath = "docs/reference/tenant-status-commands.md";

    [Fact]
    public void The_tenant_list_table_names_exactly_the_columns_the_command_prints()
    {
        var documented = DocumentedColumns();

        var duplicates = documented.GroupBy(column => column, StringComparer.Ordinal).Where(group => group.Count() > 1).Select(group => group.Key).ToList();
        Assert.True(duplicates.Count == 0, $"Listed more than once in the tenant list table: {string.Join(", ", duplicates)}.");

        var problems = Problems(documented, TenantStatus.ListHeader);
        Assert.True(problems.Count == 0, string.Join("\n", problems));
    }

    [Fact]
    public void Problems_names_a_column_that_either_side_lacks()
    {
        var problems = Problems(["id", "extra"], ["id", "status"]);

        Assert.Equal(2, problems.Count);
        Assert.Single(problems, problem => problem.Contains("status", StringComparison.Ordinal) && problem.Contains(DocPath, StringComparison.Ordinal));
        Assert.Single(problems, problem => problem.Contains("extra", StringComparison.Ordinal));
    }

    internal static List<string> Problems(IReadOnlyCollection<string> documented, IReadOnlyCollection<string> declared)
    {
        var listed = documented.ToHashSet(StringComparer.Ordinal);
        var printed = declared.ToHashSet(StringComparer.Ordinal);
        var problems = new List<string>();
        foreach (var column in declared.Where(column => !listed.Contains(column)))
        {
            problems.Add($"Missing from the tenant list table in {DocPath}: {column}.");
        }

        foreach (var column in documented.Where(column => !printed.Contains(column)))
        {
            problems.Add($"Not a column that tenant list prints: {column}.");
        }

        return problems;
    }

    // The column names sit in the first cell of each row of the table, whose header is | Column | Meaning |.
    private static List<string> DocumentedColumns()
    {
        var lines = File.ReadAllLines(Path.Combine(RepositoryRoot(), "docs", "reference", "tenant-status-commands.md"));
        var headers = lines.Select((line, index) => (line, index)).Where(entry => Regex.IsMatch(entry.line, @"^\|\s*Column\s*\|\s*Meaning\s*\|")).ToList();
        Assert.True(headers.Count == 1, $"Expected one table with a Column and Meaning header, found {headers.Count}.");

        var columns = new List<string>();
        foreach (var line in lines.Skip(headers[0].index + 2).TakeWhile(line => line.StartsWith('|')))
        {
            columns.Add(line.Trim('|').Split('|')[0].Trim().Trim('`'));
        }

        return columns;
    }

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
