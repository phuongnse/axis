using Axis.Data.Records;
using Axis.Processes.Instances;

namespace Axis.Processes.Tests;

/// <summary>
/// Compares the Kind column of the work item kinds table in <c>docs/reference/process-tables.md#work-items</c> with the
/// work item kinds that the code defines, so a kind that the code adds or renames is documented, and the reverse holds.
/// The table is found by its header under docs/, wherever it sits, as rule 7 of <c>docs/writing-docs.md#how-the-docs-stay-correct</c> says.
/// </summary>
public sealed class WorkItemKindsDocumentationTests
{
    [Fact]
    public void The_work_item_kinds_table_lists_exactly_the_kinds_the_code_defines()
    {
        var (page, documented) = Table();
        var relativePath = Path.GetRelativePath(RepositoryRoot(), page);
        var code = WorkItemKinds.InCode();

        // The search finds the kinds, so an empty search cannot make the test pass with no kind to compare.
        Assert.Contains(ProcessStarts.StepWorkItemKind, code);
        Assert.Contains(ComputedBackfill.WorkItemKind, code);

        var duplicates = documented.GroupBy(kind => kind, StringComparer.Ordinal).Where(group => group.Count() > 1).Select(group => group.Key).Order(StringComparer.Ordinal).ToList();
        Assert.True(duplicates.Count == 0, $"Listed more than once in the work item kinds table in {relativePath}: {string.Join(", ", duplicates)}.");

        // Both directions are reported in one failure, so a renamed kind shows its old and its new name at once.
        var missing = code.Except(documented, StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        var unknown = documented.Except(code, StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        var problems = new List<string>();
        if (missing.Count > 0)
        {
            problems.Add($"Defined by the code but missing from the work item kinds table in {relativePath}: {string.Join(", ", missing)}.");
        }

        if (unknown.Count > 0)
        {
            problems.Add($"Listed in the work item kinds table in {relativePath} but not defined by the code: {string.Join(", ", unknown)}.");
        }

        Assert.True(problems.Count == 0, string.Join("\n", problems));
    }

    // The one table under docs/ whose header starts with | Kind | Its own columns |, and the kinds in its Kind column.
    private static (string Page, List<string> Kinds) Table()
    {
        var headers = Directory.EnumerateFiles(Path.Combine(RepositoryRoot(), "docs"), "*.md", SearchOption.AllDirectories)
            .SelectMany(page => File.ReadAllLines(page).Select((line, index) => (Page: page, Index: index, Line: line.TrimStart())))
            .Where(entry => entry.Line.StartsWith("| Kind | Its own columns |", StringComparison.Ordinal))
            .ToList();

        Assert.True(headers.Count == 1, $"Expected one table with header '| Kind | Its own columns | What it does |' under docs/, found {headers.Count}.");
        var (page, index, _) = headers[0];

        var kinds = File.ReadAllLines(page)
            .Skip(index + 2)
            .TakeWhile(line => line.TrimStart().StartsWith('|'))
            .Select(line => line.Trim().Trim('|').Split('|')[0].Trim().Trim('`'))
            .ToList();
        return (page, kinds);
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
