using System.Text.Json;
using System.Text.RegularExpressions;
using Axis.Configuration.Model;
using Axis.Data.Schema;

namespace Axis.Data.Tests;

/// <summary>
/// Compares the column types table in <c>docs/reference/entity-tables.md#column-types</c> with <see cref="ColumnTypes.Render"/>
/// and <see cref="FieldModel.HasColumn"/>, for each entity field type that <c>entity.schema.json</c> lists, so a field type that
/// the code adds, renames or gives another column is documented, and the reverse holds.
/// The table is found by its header under docs/, wherever it sits.
/// </summary>
public sealed class ColumnTypesDocumentationTests
{
    private const string DocPage = "docs/reference/entity-tables.md";

    private static readonly Regex _headerPattern = new(@"^\|\s*Field type\s*\|\s*Column type\s*\|");
    private static readonly Regex _codeFontPattern = new("`([^`]+)`");
    private static readonly Regex _otherwisePattern = new(@"otherwise\s+`([^`]+)`");
    private static readonly Regex _varyingPattern = new(@"^character varying\(\d+\)$");
    private static readonly Regex _numericPattern = new(@"^numeric\(\d*,\d*\)$");

    [Fact]
    public void Column_types_table_matches_ColumnTypes_Render()
    {
        var declared = Declared();

        // The schema gives the field types, so an empty list cannot make the comparison pass with nothing to compare.
        Assert.NotEmpty(declared);

        var problems = ColumnTypeTableProblems(DocsPages(), declared);
        Assert.True(problems.Count == 0, string.Join("\n", problems));
    }

    [Fact]
    public void Column_types_table_reports_a_missing_and_an_extra_field_type()
    {
        string[] rows = ["| `text` | `text` |", "| `extra` | `bigint` |"];
        var declared = new Dictionary<string, SortedSet<string>?>(StringComparer.Ordinal)
        {
            ["text"] = Types("text"),
            ["integer"] = Types("bigint"),
        };

        var problems = ColumnTypeTableProblems([Page(rows)], declared);

        Assert.Equal(2, problems.Count);
        Assert.Single(problems, problem => problem.Contains("'integer'", StringComparison.Ordinal));
        Assert.Single(problems, problem => problem.Contains("'extra'", StringComparison.Ordinal));
    }

    [Fact]
    public void Column_types_table_reports_a_column_type_that_differs()
    {
        string[] rows = ["| `integer` | `integer` |", "| `references` | No column on the owner table. |"];
        var declared = new Dictionary<string, SortedSet<string>?>(StringComparer.Ordinal)
        {
            ["integer"] = Types("bigint"),
            ["references"] = Types("uuid"),
        };

        var problems = ColumnTypeTableProblems([Page(rows)], declared);

        Assert.Equal(2, problems.Count);
        Assert.Single(problems, problem => problem.Contains("'integer'", StringComparison.Ordinal)
            && problem.Contains("integer", StringComparison.Ordinal)
            && problem.Contains("bigint", StringComparison.Ordinal));
        Assert.Single(problems, problem => problem.Contains("'references'", StringComparison.Ordinal));
    }

    // The column type of each entity field type that entity.schema.json lists, each rendered as ColumnTypes.Render gives it.
    // A field type with no column maps to null. Each type is rendered plain and with a length, precision and scale, and the
    // results keep their shape: character varying(n) and numeric(p,s), as the table writes them.
    internal static Dictionary<string, SortedSet<string>?> Declared()
    {
        using var stream = typeof(FieldType).Assembly.GetManifestResourceStream("Axis.Configuration.Schemas.entity.schema.json")!;
        using var document = JsonDocument.Parse(stream);
        var names = document.RootElement.GetProperty("$defs").GetProperty("field").GetProperty("properties").GetProperty("type").GetProperty("enum")
            .EnumerateArray()
            .Select(name => name.GetString()!)
            .ToList();

        var declared = new Dictionary<string, SortedSet<string>?>(StringComparer.Ordinal);
        foreach (var name in names)
        {
            var field = new FieldModel { Name = "f", Type = FieldTypes.Parse(name) };
            if (!field.HasColumn)
            {
                declared[name] = null;
                continue;
            }

            declared[name] = Types(
                Shape(ColumnTypes.Render(field)),
                Shape(ColumnTypes.Render(field with { MaxLength = 255, Precision = 18, Scale = 2 })));
        }

        return declared;
    }

    // The problems between the column types table and the declared types. An empty list means the table matches them.
    // Each row is read as its first type in code font, and the type after "otherwise". A cell that starts with "No column" names no column.
    internal static List<string> ColumnTypeTableProblems(
        IEnumerable<(string Page, string[] Lines)> pages,
        IReadOnlyDictionary<string, SortedSet<string>?> declared)
    {
        var problems = new List<string>();
        var headers = pages
            .SelectMany(page => page.Lines.Select((line, index) => (page.Page, page.Lines, Index: index, Line: line.TrimStart())))
            .Where(entry => _headerPattern.IsMatch(entry.Line))
            .ToList();

        if (headers.Count != 1)
        {
            problems.Add($"Expected one table with header '| Field type | Column type |' under docs/, found {headers.Count}.");
            return problems;
        }

        var (page, lines, headerIndex, _) = headers[0];
        var documented = new Dictionary<string, SortedSet<string>?>(StringComparer.Ordinal);
        foreach (var row in lines.Skip(headerIndex + 2).Select(line => line.Trim()).TakeWhile(line => line.StartsWith('|')))
        {
            var cells = row.Trim('|').Split('|').Select(cell => cell.Trim()).ToArray();
            if (cells.Length < 2)
            {
                problems.Add($"A row of the column types table in {page} has no column type cell: {row}");
                continue;
            }

            var fieldType = cells[0].Trim('`');
            if (documented.ContainsKey(fieldType))
            {
                problems.Add($"'{fieldType}' is listed more than once in the column types table in {page}.");
                continue;
            }

            documented[fieldType] = ColumnTypesOf(cells[1]);
        }

        var missing = declared.Keys.Except(documented.Keys, StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        var unknown = documented.Keys.Except(declared.Keys, StringComparer.Ordinal).Order(StringComparer.Ordinal).ToList();
        foreach (var name in missing)
        {
            problems.Add($"Entity field type '{name}' is missing from the column types table in {page}.");
        }

        foreach (var name in unknown)
        {
            problems.Add($"'{name}' is in the column types table in {page} but is not an entity field type in entity.schema.json.");
        }

        // A reworded row can fail here while the doc is still true, because only the first type in code font and the type after "otherwise" are read.
        foreach (var name in declared.Keys.Intersect(documented.Keys, StringComparer.Ordinal).Order(StringComparer.Ordinal))
        {
            var expected = declared[name];
            var actual = documented[name];
            if (expected is null)
            {
                if (actual is not null)
                {
                    problems.Add($"The column types table in {page} gives '{name}' the column type '{string.Join("', '", actual)}', but the code gives it no column.");
                }
            }
            else if (actual is null)
            {
                problems.Add($"The column types table in {page} says '{name}' has no column, but the code gives it '{string.Join("', '", expected)}'.");
            }
            else if (!expected.SetEquals(actual))
            {
                problems.Add($"The column types table in {page} gives '{name}' the column type '{string.Join("', '", actual)}', but the code gives '{string.Join("', '", expected)}'.");
            }
        }

        return problems;
    }

    // The column types a cell names: the first type in code font, and the one after "otherwise". No types for a cell that starts with "No column".
    private static SortedSet<string>? ColumnTypesOf(string cell)
    {
        if (cell.StartsWith("No column", StringComparison.Ordinal))
        {
            return null;
        }

        var types = Types();
        var first = _codeFontPattern.Match(cell);
        if (first.Success)
        {
            types.Add(first.Groups[1].Value);
        }

        foreach (Match otherwise in _otherwisePattern.Matches(cell))
        {
            types.Add(otherwise.Groups[1].Value);
        }

        return types;
    }

    // Replaces the length, precision and scale of a rendered type with placeholders.
    private static string Shape(string columnType)
    {
        var shaped = _varyingPattern.Replace(columnType, "character varying(n)");
        return _numericPattern.Replace(shaped, "numeric(p,s)");
    }

    private static SortedSet<string> Types(params string[] types) => new(types, StringComparer.Ordinal);

    private static (string Page, string[] Lines) Page(string[] rows)
    {
        string[] header = ["| Field type | Column type |", "| --- | --- |"];
        return (DocPage, [.. header, .. rows]);
    }

    // Every doc under docs/ as (its path relative to the repository, its lines).
    private static List<(string Page, string[] Lines)> DocsPages()
    {
        var root = RepositoryRoot();
        return Directory.EnumerateFiles(Path.Combine(root, "docs"), "*.md", SearchOption.AllDirectories)
            .Select(page => (Page: Path.GetRelativePath(root, page), Lines: File.ReadAllLines(page)))
            .ToList();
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
