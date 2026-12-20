using System.Text.Json;
using System.Text.RegularExpressions;

namespace Axis.Admin.Tests;

/// <summary>The field tables of docs/reference/tenant-backup-and-restore.md list the fields of <c>BackupManifest</c> and <c>ManifestDirectory</c>, no more and no fewer.</summary>
public sealed partial class BackupManifestDocumentationTests
{
    [Fact]
    public void The_manifest_table_lists_each_field_of_BackupManifest()
    {
        AssertTableListsFields("Manifest field", typeof(BackupManifest));
    }

    [Fact]
    public void The_directory_table_lists_each_field_of_ManifestDirectory()
    {
        AssertTableListsFields("Directory field", typeof(ManifestDirectory));
    }

    private static void AssertTableListsFields(string header, Type record)
    {
        var (documented, file) = DocumentedFields(header);
        // The JSON names that the backup writes with the web defaults, as TenantBackup._json does.
        var declared = JsonSerializerOptions.Web.GetTypeInfo(record).Properties.Select(property => property.Name).ToList();
        Assert.True(declared.Count > 0, $"{record.Name} declares no JSON property.");

        var missing = declared.Except(documented).ToList();
        Assert.True(missing.Count == 0, $"Missing from the {header} table in {file}: {string.Join(", ", missing)}.");

        var extra = documented.Except(declared).ToList();
        Assert.True(extra.Count == 0, $"Not a field of {record.Name}: {string.Join(", ", extra)}.");

        var repeated = documented.GroupBy(name => name).Where(group => group.Count() > 1).Select(group => group.Key).ToList();
        Assert.True(repeated.Count == 0, $"The {header} table in {file} lists a field twice: {string.Join(", ", repeated)}.");
    }

    // The names in the first cell of each row of the one table under the header, in order. A cell may hold two names, as `hosts`, `sites` does.
    private static (List<string> Names, string File) DocumentedFields(string header)
    {
        var root = RepositoryRoot();
        var heading = new Regex($@"^\|\s*{Regex.Escape(header)}\s*\|\s*Meaning\s*\|");
        var tables = new List<(string Path, string[] Lines, int Header)>();
        foreach (var path in Directory.EnumerateFiles(Path.Combine(root, "docs"), "*.md", SearchOption.AllDirectories).Order(StringComparer.Ordinal))
        {
            var lines = File.ReadAllLines(path);
            for (var i = 0; i < lines.Length; i++)
            {
                if (heading.IsMatch(lines[i]))
                {
                    tables.Add((path, lines, i));
                }
            }
        }

        Assert.True(tables.Count == 1, $"Expected exactly one table with header '| {header} | Meaning |' in docs/, found {tables.Count}.");
        var (tablePath, rows, start) = tables[0];
        var names = new List<string>();
        for (var j = start + 2; j < rows.Length && rows[j].StartsWith('|'); j++)
        {
            var cells = rows[j].Split('|');
            names.AddRange(BacktickedName().Matches(cells[1]).Select(match => match.Groups[1].Value));
        }

        var relativePath = Path.GetRelativePath(root, tablePath);
        Assert.True(names.Count > 0, $"The {header} table in {relativePath} lists no field.");
        return (names, relativePath);
    }

    [GeneratedRegex(@"`([A-Za-z]+)`")]
    private static partial Regex BacktickedName();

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
