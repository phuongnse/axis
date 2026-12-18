using System.Text.RegularExpressions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Logging.Console;
using Microsoft.Extensions.Options;

namespace Axis.Server.Tests;

/// <summary>
/// The server, the worker and the agent host write console entries with the same formatter settings, read from each host's
/// appsettings.json. Each entry is one line that starts with a UTC timestamp, and a line feed in a message becomes a space.
/// The rule is in docs/reference/telemetry.md#logs. The test writes to a string with the console formatter that each host's
/// settings select.
/// </summary>
public sealed partial class ConsoleFormatSettingsTests
{
    [GeneratedRegex(@"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z ")]
    private static partial Regex TimestampPattern();

    [Theory]
    [InlineData("Axis.Server")]
    [InlineData("Axis.Worker")]
    [InlineData("Axis.Agent")]
    public void A_console_entry_of_each_host_is_one_line_with_a_utc_timestamp_and_its_scope(string host)
    {
        var configuration = new ConfigurationBuilder()
            .AddJsonFile(Path.Combine(RepositoryRoot(), "src", host, "appsettings.json"))
            .Build();
        using var services = new ServiceCollection()
            .AddLogging(logging => logging.AddConfiguration(configuration.GetSection("Logging")).AddConsole())
            .BuildServiceProvider();
        var name = services.GetRequiredService<IOptionsMonitor<ConsoleLoggerOptions>>().CurrentValue.FormatterName
            ?? ConsoleFormatterNames.Simple;
        var formatter = services.GetServices<ConsoleFormatter>().Single(f => f.Name == name);
        var scopes = new LoggerExternalScopeProvider();
        using var scope = scopes.Push("TenantId:default");
        using var writer = new StringWriter();

        formatter.Write(
            new LogEntry<string>(LogLevel.Warning, "Axis.Test", default, "first\nsecond", null, (state, _) => state),
            scopes,
            writer);

        var lines = writer.ToString().Split('\n').SkipLast(1).Select(line => line.TrimEnd('\r')).ToList();
        var line = Assert.Single(lines);
        Assert.Matches(TimestampPattern(), line);
        Assert.Contains("=> TenantId:default", line, StringComparison.Ordinal);
        Assert.Contains("first second", line, StringComparison.Ordinal);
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
