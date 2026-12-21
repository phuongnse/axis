using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using Axis.Configuration.Compilation;
using Axis.Configuration.Diagnostics;
using Axis.Configuration.Loading;
using Axis.Configuration.Resources;
using Axis.Configuration.Storage;
using Axis.Expressions.Diagnostics;
using Axis.Expressions.Functions;
using Microsoft.EntityFrameworkCore;

namespace Axis.Configuration.Tests;

/// <summary>
/// Compares facts stated in the docs with the code. The docs are found by heading or table
/// header anywhere under docs/, so sections may move between files.
/// </summary>
public sealed class DocumentationTests
{
    private const string SchemaResourcePrefix = "Axis.Configuration.Schemas.";
    private const string SchemaResourceSuffix = ".schema.json";

    [Fact]
    public void Diagnostic_code_tables_match_DiagnosticCodes()
    {
        // Configuration and expression codes share one number range and the same tables.
        var declared = Constants(typeof(DiagnosticCodes)).Concat(Constants(typeof(ExpressionDiagnosticCodes))).ToList();
        var duplicates = declared.GroupBy(code => code).Where(group => group.Count() > 1).Select(group => group.Key).ToList();

        Assert.True(duplicates.Count == 0, $"Declared more than once: {string.Join(", ", duplicates)}.");
        var problems = DiagnosticCodeTableProblems(DocsPages(), declared);
        Assert.True(problems.Count == 0, string.Join("\n", problems));
    }

    [Fact]
    public void Diagnostic_code_tables_report_a_declared_code_on_no_page()
    {
        var pages = new[] { ("reference/diagnostic-codes-resources.md", DiagnosticCodeTable("| `AXC0001` | The file is not valid JSON. |")) };

        var problems = DiagnosticCodeTableProblems(pages, new List<string> { "AXC0001", "AXC0002" });

        Assert.Single(problems);
        Assert.Contains("AXC0002", problems[0], StringComparison.Ordinal);
    }

    [Fact]
    public void Diagnostic_code_tables_report_a_code_on_two_pages()
    {
        var pages = new[]
        {
            ("reference/diagnostic-codes-resources.md", DiagnosticCodeTable("| `AXC0001` | The file is not valid JSON. |")),
            ("reference/diagnostic-codes-expressions.md", DiagnosticCodeTable("| `AXC0001` | The file is not valid JSON. |")),
        };

        var problems = DiagnosticCodeTableProblems(pages, new List<string> { "AXC0001" });

        Assert.Single(problems);
        Assert.Contains("AXC0001", problems[0], StringComparison.Ordinal);
        Assert.Contains("reference/diagnostic-codes-resources.md", problems[0], StringComparison.Ordinal);
        Assert.Contains("reference/diagnostic-codes-expressions.md", problems[0], StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Publish requests", "publish_requests")]
    [InlineData("Release history", "release_activations")]
    public void Column_table_matches_the_columns_of_ConfigurationDbContext(string heading, string table)
    {
        const string docs = "docs/reference/publish-request-storage.md";
        var page = DocsFiles().Single(file => file.EndsWith(Path.Combine("reference", "publish-request-storage.md"), StringComparison.Ordinal));
        using var context = new ConfigurationDbContext(new DbContextOptionsBuilder<ConfigurationDbContext>().UseNpgsql("Host=unused").Options);
        var declared = context.Model.GetEntityTypes().Single(type => type.GetTableName() == table).GetProperties().Select(property => property.GetColumnName()!).ToList();

        var problems = ColumnTableProblems(docs, File.ReadAllLines(page), heading, table, declared);
        Assert.True(problems.Count == 0, string.Join("\n", problems));
    }

    [Fact]
    public void Column_table_reports_a_column_that_one_side_lacks()
    {
        var page = new[] { "### Things", "", "| Column | Type | Meaning |", "| --- | --- | --- |", "| `id` | `uuid` | Key |", "| `extra` | `text` | Gone |" };

        var problems = ColumnTableProblems("docs/reference/things.md", page, "Things", "things", new List<string> { "id", "added" });

        Assert.Equal(2, problems.Count);
        Assert.Single(problems, problem => problem.Contains("added", StringComparison.Ordinal));
        Assert.Single(problems, problem => problem.Contains("extra", StringComparison.Ordinal));
    }

    [Fact]
    public void Reserved_site_paths_match_SitePaths_Reserved()
    {
        var problems = ReservedSitePathProblems(DocsPages(), SitePaths.Reserved);

        Assert.True(problems.Count == 0, string.Join("\n", problems));
    }

    [Fact]
    public void Reserved_site_paths_report_a_path_that_one_side_lacks()
    {
        // The planned bullet names 'audit', which is not compared, so it must not be reported.
        var page = new[]
        {
            "### Sites",
            "",
            "- **Path.** A path reserved by the platform (`api` and",
            "  `extra`), or one that an earlier site uses, is `AXC0024`.",
            "- **History and recovery paths** _(planned)_. `audit` is reserved too.",
        };

        var problems = ReservedSitePathProblems(new[] { ("reference/sites.md", page) }, new List<string> { "api", "added" });

        Assert.Equal(2, problems.Count);
        Assert.Single(problems, problem => problem.Contains("added", StringComparison.Ordinal));
        Assert.Single(problems, problem => problem.Contains("extra", StringComparison.Ordinal));
        Assert.DoesNotContain(problems, problem => problem.Contains("audit", StringComparison.Ordinal));
    }

    [Fact]
    public void Reserved_site_paths_report_a_missing_Sites_section()
    {
        var page = new[] { "### Things", "", "- **Path.** A path reserved by the platform (`api`)." };

        var problems = ReservedSitePathProblems(new[] { ("reference/things.md", page) }, new List<string> { "api" });

        Assert.Single(problems);
    }

    [Fact]
    public void System_tables_table_matches_the_tables_of_ConfigurationDbContext()
    {
        var documented = new List<string>();
        var tables = 0;
        foreach (var lines in DocsFiles().Select(File.ReadAllLines))
        {
            for (var i = 0; i < lines.Length; i++)
            {
                if (!Regex.IsMatch(lines[i], @"^\|\s*Table\s*\|\s*Module\s*\|\s*One row is\s*\|"))
                {
                    continue;
                }

                tables++;
                for (var j = i + 1; j < lines.Length && lines[j].StartsWith('|'); j++)
                {
                    var cells = lines[j].Split('|');
                    if (cells.Length > 3 && cells[2].Trim() == "`Axis.Configuration`")
                    {
                        documented.AddRange(Regex.Matches(cells[1], @"`axis\.([a-z_]+)`").Select(match => match.Groups[1].Value));
                    }
                }
            }
        }

        Assert.True(tables == 1, $"Expected exactly one table with header '| Table | Module | One row is |' under docs/, found {tables}.");
        using var context = new ConfigurationDbContext(new DbContextOptionsBuilder<ConfigurationDbContext>().UseNpgsql("Host=unused").Options);
        var declared = context.Model.GetEntityTypes().Select(type => type.GetTableName()!).ToList();

        Assert.True(!declared.Except(documented).Any(), $"Missing from the System tables table in docs/reference/storage.md: {string.Join(", ", declared.Except(documented))}.");
        Assert.True(!documented.Except(declared).Any(), $"Not a table of ConfigurationDbContext: {string.Join(", ", documented.Except(declared))}.");
        Assert.Equal(documented.Count, documented.Distinct().Count());
    }

    [Fact]
    public void System_tables_diagram_matches_the_foreign_keys_of_ConfigurationDbContext()
    {
        var drawn = ErDiagramRelationships("System tables");
        using var context = new ConfigurationDbContext(new DbContextOptionsBuilder<ConfigurationDbContext>().UseNpgsql("Host=unused").Options);
        var tables = context.Model.GetEntityTypes().Select(type => type.GetTableName()!).ToList();
        var foreignKeys = context.Model.GetEntityTypes()
            .SelectMany(type => type.GetForeignKeys())
            .Select(key => (Principal: key.PrincipalEntityType.GetTableName()!, Dependent: key.DeclaringEntityType.GetTableName()!))
            .ToList();
        var drawnTables = drawn.SelectMany(relationship => new[] { relationship.Principal, relationship.Dependent }).Distinct().ToList();

        Assert.True(!drawnTables.Except(tables).Any(), $"Not a table of ConfigurationDbContext: {string.Join(", ", drawnTables.Except(tables))}.");
        Assert.True(!drawn.Except(foreignKeys).Any(), $"Drawn in docs/reference/storage.md but not a foreign key: {string.Join(", ", drawn.Except(foreignKeys))}.");
        var missing = foreignKeys.Where(key => drawnTables.Contains(key.Principal) && drawnTables.Contains(key.Dependent)).Except(drawn).ToList();
        Assert.True(missing.Count == 0, $"Foreign keys between drawn tables missing from the diagram in docs/reference/storage.md: {string.Join(", ", missing)}.");
    }

    [Fact]
    public void List_keys_table_matches_the_keyed_lists_of_ListKeys()
    {
        var documented = new List<string>();
        var tables = 0;
        foreach (var lines in DocsFiles().Select(File.ReadAllLines))
        {
            for (var i = 0; i < lines.Length; i++)
            {
                if (!Regex.IsMatch(lines[i], @"^\|\s*Kind\s*\|\s*List\s*\|\s*Key\s*\|"))
                {
                    continue;
                }

                tables++;
                for (var j = i + 1; j < lines.Length && lines[j].StartsWith('|'); j++)
                {
                    var cells = lines[j].Split('|');
                    var kind = cells.Length > 3 ? Regex.Match(cells[1], @"`([A-Za-z]+)`") : Match.Empty;
                    if (!kind.Success)
                    {
                        continue;
                    }

                    var key = Regex.Match(cells[3], @"`([A-Za-z]+)`").Groups[1].Value;
                    foreach (Match list in Regex.Matches(cells[2], @"`([A-Za-z.]+)`"))
                    {
                        var property = list.Groups[1].Value;
                        documented.Add($"{kind.Groups[1].Value}.{property[(property.LastIndexOf('.') + 1)..]} by {key}");
                    }
                }
            }
        }

        Assert.True(tables == 1, $"Expected exactly one table with header '| Kind | List | Key |' under docs/, found {tables}.");
        var declared = ListKeys.Entries
            .Where(entry => entry.Value.Mode == ListKeyMode.Keyed)
            .Select(entry => $"{entry.Key.Kind}.{entry.Key.Property} by {entry.Value.Key}")
            .ToList();

        Assert.True(!declared.Except(documented).Any(), $"Missing from the list keys table in docs/reference/customization-layers.md: {string.Join(", ", declared.Except(documented))}.");
        Assert.True(!documented.Except(declared).Any(), $"Not a keyed list of ListKeys: {string.Join(", ", documented.Except(declared))}. Each backticked word in the List cell must name a keyed list property of its kind.");
        Assert.Equal(documented.Count, documented.Distinct().Count());
    }

    [Fact]
    public void Reference_relation_table_matches_ReferenceRelations()
    {
        var documented = new List<string>();
        var tables = 0;
        foreach (var lines in DocsFiles().Select(File.ReadAllLines))
        {
            for (var i = 0; i < lines.Length; i++)
            {
                if (!Regex.IsMatch(lines[i], @"^\|\s*Relation\s*\|\s*From\s*\|\s*Path\s*\|\s*To\s*\|"))
                {
                    continue;
                }

                tables++;
                for (var j = i + 1; j < lines.Length && lines[j].StartsWith('|'); j++)
                {
                    // A relation may have one row for each source, such as navigate page from a page and from a process.
                    var match = Regex.Match(lines[j], @"^\|\s*`([a-z ]+)`\s*\|");
                    if (match.Success)
                    {
                        documented.Add(match.Groups[1].Value);
                    }
                }
            }
        }

        Assert.True(tables == 1, $"Expected exactly one table with header '| Relation | From | Path | To |' under docs/, found {tables}.");
        var declared = Constants(typeof(ReferenceRelations));
        var duplicates = declared.GroupBy(name => name).Where(group => group.Count() > 1).Select(group => group.Key).ToList();
        var distinct = documented.Distinct().ToList();

        Assert.True(duplicates.Count == 0, $"Declared more than once: {string.Join(", ", duplicates)}.");
        Assert.True(!declared.Except(distinct).Any(), $"Missing from the reference index relation table in docs/reference/configuration.md: {string.Join(", ", declared.Except(distinct))}.");
        Assert.True(!distinct.Except(declared).Any(), $"Not a relation of ReferenceRelations: {string.Join(", ", distinct.Except(declared))}.");
    }

    [Fact]
    public void Function_tables_SQL_column_matches_ExpressionFunctions()
    {
        const string docs = "docs/reference/expressions.md";
        var sqlRows = new List<(string Name, string Sql)>();
        var found = 0;
        foreach (var lines in DocsFiles().Select(File.ReadAllLines))
        {
            for (var i = 0; i < lines.Length; i++)
            {
                if (!Regex.IsMatch(lines[i], @"^\|\s*Function\s*\|.*\|\s*SQL\s*\|\s*$"))
                {
                    continue;
                }

                found++;
                for (var j = i + 1; j < lines.Length && lines[j].StartsWith('|'); j++)
                {
                    var match = Regex.Match(lines[j], @"^\|\s*`([A-Za-z]+)\(");
                    if (match.Success)
                    {
                        sqlRows.Add((match.Groups[1].Value, lines[j].Split('|')[^2].Trim()));
                    }
                }
            }
        }

        Assert.True(found == 1, $"Expected exactly one table with header '| Function | … | SQL |' under docs/, found {found}.");
        var invalid = sqlRows.Where(row => row.Sql is not ("Yes" or "No")).Select(row => row.Name).ToList();
        Assert.True(invalid.Count == 0, $"The SQL column in {docs} must be Yes or No, but it is not for: {string.Join(", ", invalid)}.");

        var documented = sqlRows.Where(row => row.Sql == "Yes").Select(row => row.Name).Order().ToList();
        var declared = ExpressionFunctions.Names.Where(ExpressionFunctions.IsInSqlSubset).Order().ToList();
        Assert.True(
            documented.SequenceEqual(declared),
            $"The SQL column in {docs} says Yes for [{string.Join(", ", documented)}], but ExpressionFunctions marks [{string.Join(", ", declared)}] as in the SQL subset.");
    }

    [Fact]
    public void Load_step_kinds_match_ResourceKinds_and_schema_files()
    {
        var loadSteps = new List<string>();
        foreach (var lines in DocsFiles().Select(File.ReadAllLines))
        {
            for (var i = 0; i < lines.Length; i++)
            {
                var heading = Regex.Match(lines[i], @"^(#{1,6})\s+Configuration pipeline\s*$");
                if (!heading.Success)
                {
                    continue;
                }

                var level = heading.Groups[1].Length;
                for (var j = i + 1; j < lines.Length && !IsHeadingAtOrAbove(lines[j], level); j++)
                {
                    if (!Regex.IsMatch(lines[j], @"^\s*1\.\s+\*\*Load\.\*\*"))
                    {
                        continue;
                    }

                    var step = new List<string> { lines[j] };
                    for (var k = j + 1; k < lines.Length && !Regex.IsMatch(lines[k], @"^\s*\d+\.\s"); k++)
                    {
                        step.Add(lines[k]);
                    }

                    loadSteps.Add(string.Join(' ', step));
                    break;
                }
            }
        }

        Assert.True(loadSteps.Count == 1, $"Expected exactly one Load step under a 'Configuration pipeline' heading in docs/, found {loadSteps.Count}.");
        var kindList = Regex.Match(loadSteps[0], @"`kind`\s*\(([^)]*)\)");
        Assert.True(kindList.Success, "The Load step no longer names the kinds as: for its `kind` (`application`, ... or `seed`).");
        var documented = Regex.Matches(kindList.Groups[1].Value, "`([A-Za-z]+)`").Select(match => match.Groups[1].Value).ToList();
        var declared = Constants(typeof(ResourceKinds));

        Assert.Equal(declared.Order().ToArray(), documented.Order().ToArray());

        var assembly = typeof(ResourceKinds).Assembly;
        var schemaKinds = assembly.GetManifestResourceNames()
            .Where(name => name.StartsWith(SchemaResourcePrefix, StringComparison.Ordinal) && name.EndsWith(SchemaResourceSuffix, StringComparison.Ordinal))
            .Select(name => name[SchemaResourcePrefix.Length..^SchemaResourceSuffix.Length])
            .ToList();

        Assert.Equal(declared.Order().ToArray(), schemaKinds.Order().ToArray());
        foreach (var kind in declared)
        {
            using var stream = assembly.GetManifestResourceStream($"{SchemaResourcePrefix}{kind}{SchemaResourceSuffix}")!;
            using var schema = JsonDocument.Parse(stream);
            Assert.Equal(kind, schema.RootElement.GetProperty("properties").GetProperty("kind").GetProperty("const").GetString());
        }
    }

    private static string DocsFolder => Path.Combine(AppContext.BaseDirectory, "Docs");

    private static IEnumerable<string> DocsFiles() =>
        Directory.EnumerateFiles(DocsFolder, "*.md", SearchOption.AllDirectories);

    // Every doc under docs/ as (its path relative to docs/, its lines).
    private static List<(string Page, string[] Lines)> DocsPages() =>
        DocsFiles().Select(file => (Page: Path.GetRelativePath(DocsFolder, file), Lines: File.ReadAllLines(file))).ToList();

    // A page with one diagnostic code table of the given rows.
    private static string[] DiagnosticCodeTable(params string[] rows) =>
        ["| Code | Meaning |", "| --- | --- |", .. rows];

    // What is wrong with the diagnostic code tables of the pages, given the declared codes. A table is one that
    // starts with the header '| Code | Meaning |'; the pages may hold several.
    internal static List<string> DiagnosticCodeTableProblems(IEnumerable<(string Page, string[] Lines)> pages, IReadOnlyCollection<string> declared)
    {
        var rows = new List<(string Code, string Page, bool Planned)>();
        var tables = 0;
        foreach (var (page, lines) in pages)
        {
            for (var i = 0; i < lines.Length; i++)
            {
                // Other tables, such as the form condition checks, also begin with a Code column but are not this table.
                if (!Regex.IsMatch(lines[i], @"^\|\s*Code\s*\|\s*Meaning\s*\|"))
                {
                    continue;
                }

                tables++;
                for (var j = i + 1; j < lines.Length && lines[j].StartsWith('|'); j++)
                {
                    var match = Regex.Match(lines[j], @"^\|\s*`(AXC\d{4})`\s*\|");
                    if (match.Success)
                    {
                        // A row marked _(planned for Mx)_ is not built yet, so it is listed apart from the built codes.
                        var isPlanned = Regex.IsMatch(lines[j], @"^\|[^|]*\|\s*_\(planned for M\d+\)_");
                        rows.Add((match.Groups[1].Value, page, isPlanned));
                    }
                }
            }
        }

        var problems = new List<string>();
        if (tables == 0)
        {
            problems.Add("Expected a table with header '| Code | Meaning |' under docs/, found none.");
        }

        var documented = rows.Select(row => row.Code).ToHashSet();
        var built = rows.Where(row => !row.Planned).Select(row => row.Code).ToList();
        var planned = rows.Where(row => row.Planned).Select(row => row.Code).ToList();

        var missing = declared.Except(documented).ToList();
        if (missing.Count > 0)
        {
            problems.Add($"Missing from the diagnostic code tables under docs/: {string.Join(", ", missing)}.");
        }

        foreach (var group in rows.GroupBy(row => row.Code).Where(group => group.Count() > 1))
        {
            problems.Add($"{group.Key} is on more than one row, on {string.Join(", ", group.Select(row => row.Page))}.");
        }

        var plannedDeclared = planned.Intersect(declared).ToList();
        if (plannedDeclared.Count > 0)
        {
            problems.Add($"Marked planned in the docs but already declared: {string.Join(", ", plannedDeclared)}.");
        }

        var undeclared = built.Except(declared).ToList();
        if (undeclared.Count > 0)
        {
            problems.Add($"Not in DiagnosticCodes or ExpressionDiagnosticCodes: {string.Join(", ", undeclared)}. Mark the row _(planned for Mx)_ or declare the code.");
        }

        return problems;
    }

    // What is wrong with one column table of a page, given the declared columns of its table. The table is the one
    // '| Column | Type | Meaning |' table under the '### {heading}' section. Each column that only one side has is one problem.
    internal static List<string> ColumnTableProblems(string page, string[] lines, string heading, string table, IReadOnlyCollection<string> declared)
    {
        var problems = new List<string>();
        var start = Array.IndexOf(lines, $"### {heading}");
        if (start < 0)
        {
            problems.Add($"Expected a '### {heading}' heading in {page}.");
            return problems;
        }

        var section = lines.Skip(start + 1).TakeWhile(line => !IsHeadingAtOrAbove(line, 3)).ToArray();
        var headers = Enumerable.Range(0, section.Length)
            .Where(i => Regex.IsMatch(section[i], @"^\|\s*Column\s*\|\s*Type\s*\|\s*Meaning\s*\|"))
            .ToList();
        if (headers.Count != 1)
        {
            problems.Add($"Expected one table with header '| Column | Type | Meaning |' under '### {heading}' in {page}, found {headers.Count}.");
            return problems;
        }

        // The separator row '| --- |' has no backticked name in its first cell, so it is skipped.
        var documented = new List<string>();
        for (var i = headers[0] + 1; i < section.Length && section[i].StartsWith('|'); i++)
        {
            var match = Regex.Match(section[i].Split('|')[1], @"^\s*`([a-z_]+)`\s*$");
            if (match.Success)
            {
                documented.Add(match.Groups[1].Value);
            }
        }

        foreach (var column in declared.Except(documented))
        {
            problems.Add($"Missing from the column table under '### {heading}' in {page}: {column}.");
        }

        foreach (var column in documented.Except(declared))
        {
            problems.Add($"Not a column of {table} in ConfigurationDbContext: {column}.");
        }

        foreach (var column in documented.GroupBy(name => name).Where(group => group.Count() > 1).Select(group => group.Key))
        {
            problems.Add($"{column} is on more than one row under '### {heading}' in {page}.");
        }

        return problems;
    }

    // What is wrong with the reserved site paths of the pages, given the reserved paths. The list is the backticked words
    // in 'reserved by the platform (...)' of the '**Path.**' bullet under a 'Sites' heading. The bullet may wrap onto
    // following lines, up to the next bullet or blank line.
    internal static List<string> ReservedSitePathProblems(IEnumerable<(string Page, string[] Lines)> pages, IReadOnlyCollection<string> declared)
    {
        var bullets = new List<(string Page, string Text)>();
        foreach (var (page, lines) in pages)
        {
            for (var i = 0; i < lines.Length; i++)
            {
                var heading = Regex.Match(lines[i], @"^(#{1,6})\s+Sites\s*$");
                if (!heading.Success)
                {
                    continue;
                }

                var level = heading.Groups[1].Length;
                var section = lines.Skip(i + 1).TakeWhile(line => !IsHeadingAtOrAbove(line, level)).ToArray();
                for (var j = 0; j < section.Length; j++)
                {
                    if (!Regex.IsMatch(section[j], @"^\s*-\s+\*\*Path\.\*\*"))
                    {
                        continue;
                    }

                    var text = new List<string> { section[j] };
                    for (var k = j + 1; k < section.Length && !Regex.IsMatch(section[k], @"^\s*-\s") && !string.IsNullOrWhiteSpace(section[k]); k++)
                    {
                        text.Add(section[k]);
                    }

                    bullets.Add((page, string.Join(' ', text)));
                }
            }
        }

        var problems = new List<string>();
        if (bullets.Count != 1)
        {
            problems.Add($"Expected one '**Path.**' bullet under a 'Sites' heading in docs/, found {bullets.Count}.");
            return problems;
        }

        var (listPage, bullet) = bullets[0];
        var list = Regex.Match(bullet, @"reserved by the platform\s*\(([^)]*)\)");
        if (!list.Success)
        {
            problems.Add($"The '**Path.**' bullet under 'Sites' in docs/{listPage} no longer says 'reserved by the platform (...)' with the reserved paths in backticks.");
            return problems;
        }

        var documented = Regex.Matches(list.Groups[1].Value, @"`([a-z][a-z0-9-]*)`").Select(match => match.Groups[1].Value).ToList();
        foreach (var path in declared.Except(documented))
        {
            problems.Add($"Missing from the reserved site paths in the Sites section of docs/{listPage}: {path}.");
        }

        foreach (var path in documented.Except(declared))
        {
            problems.Add($"Not in SitePaths.Reserved: {path}.");
        }

        foreach (var path in documented.GroupBy(name => name).Where(group => group.Count() > 1).Select(group => group.Key))
        {
            problems.Add($"{path} is listed more than once in the reserved site paths in docs/{listPage}.");
        }

        return problems;
    }

    // The relationships of the one erDiagram under a '## ' heading of storage.md, as (principal table, dependent table).
    private static List<(string Principal, string Dependent)> ErDiagramRelationships(string heading)
    {
        var storage = DocsFiles().Single(file => file.EndsWith(Path.Combine("reference", "storage.md"), StringComparison.Ordinal));
        var lines = File.ReadAllLines(storage);
        var start = Array.IndexOf(lines, $"## {heading}");
        Assert.True(start >= 0, $"Expected a '## {heading}' heading in docs/reference/storage.md.");
        var section = string.Join('\n', lines.Skip(start + 1).TakeWhile(line => !line.StartsWith("## ", StringComparison.Ordinal)));
        var diagrams = Regex.Matches(section, @"```mermaid\n(.*?)```", RegexOptions.Singleline).Select(match => match.Groups[1].Value).ToList();

        Assert.True(diagrams.Count == 1 && diagrams[0].TrimStart().StartsWith("erDiagram", StringComparison.Ordinal), $"Expected one erDiagram under '## {heading}' in docs/reference/storage.md, found {diagrams.Count} mermaid block(s).");
        return Regex.Matches(diagrams[0], @"^\s*([a-z_]+)\s+[|}][o|](?:--|\.\.)[o|][|{]\s+([a-z_]+)\s*:", RegexOptions.Multiline)
            .Select(match => (Principal: match.Groups[1].Value, Dependent: match.Groups[2].Value))
            .ToList();
    }

    private static bool IsHeadingAtOrAbove(string line, int level)
    {
        var heading = Regex.Match(line, @"^(#{1,6})\s");
        return heading.Success && heading.Groups[1].Length <= level;
    }

    private static List<string> Constants(Type type) =>
        type.GetFields(BindingFlags.Public | BindingFlags.Static)
            .Where(field => field.IsLiteral && field.FieldType == typeof(string))
            .Select(field => (string)field.GetRawConstantValue()!)
            .ToList();
}
