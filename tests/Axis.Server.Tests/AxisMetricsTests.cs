using System.Diagnostics.Metrics;
using System.Text.RegularExpressions;
using Axis.Core.Telemetry;
using Axis.Server.Health;
using Axis.Server.Http;
using Axis.Server.Telemetry;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.Server.Tests;

/// <summary>
/// Each instrument of the <c>Axis</c> meter records only the attribute keys that the
/// <see href="../../docs/reference/process-execution.md#worker-metrics">worker metrics</see> table lists for it, or the
/// <see href="../../docs/reference/health-checks.md">health checks</see> section for the server's gauge, or the
/// <see href="../../docs/reference/tenant-backup-and-restore.md#backups-in-a-cell">backups in a cell</see> section for the backup gauge, or
/// <see href="../../docs/reference/publisher.md#publisher">the publisher</see> for its round counter. The
/// <see href="../../docs/reference/worker-scheduling.md#metrics">metrics table</see> of the worker scheduling page is read from the doc
/// each run and compared with the instruments that the meter publishes and the keys they record.
/// </summary>
public sealed partial class AxisMetricsTests
{
    // The table in docs/reference/process-execution.md and the health checks section of docs/architecture.md and the backups in a cell section of docs/reference/tenant-backup-and-restore.md and docs/reference/publisher.md#publisher, as metric name to the attribute keys it may carry. The metrics table of docs/reference/worker-scheduling.md#metrics is not copied here: the test below reads it from the doc.
    private static readonly Dictionary<string, string[]> _allowed = new(StringComparer.Ordinal)
    {
        ["axis.work_items.duration"] = ["axis.tenant", "axis.work_item.kind", "axis.outcome"],
        ["axis.process.instances.ended"] = ["axis.tenant", "axis.application", "axis.process", "axis.outcome"],
        ["axis.work_items.claim_delay"] = ["axis.tenant", "axis.work_item.kind"],
        ["axis.work_items.due"] = ["axis.tenant", "axis.work_item.kind"],
        ["axis.work_items.oldest_due_age"] = ["axis.tenant", "axis.work_item.kind"],
        ["axis.computed.pending_fields"] = ["axis.tenant", "axis.application"],
        ["axis.tenant.database.available"] = ["axis.tenant"],
        ["axis.queries.timeouts"] = ["axis.tenant", "axis.application"],
        ["axis.rate_limits.refused"] = ["axis.partition"],
        ["axis.calls.attempts"] = ["axis.tenant", "axis.application", "axis.connector", "axis.package", "axis.operation", "axis.outcome"],
        ["axis.dead_letters.created"] = ["axis.tenant", "axis.work_item.kind"],
        ["axis.backup.last_success"] = ["axis.tenant"],
        ["axis.worker.active_tenants"] = [],
        ["axis.worker.polls"] = ["axis.poll.found"],
        ["axis.publisher.rounds"] = ["axis.publisher.loop"],
        ["axis.backup.restore_check"] = ["axis.tenant"],
    };

    [Fact]
    public void Each_instrument_records_only_the_attribute_keys_the_design_lists_for_it()
    {
        var (published, keys) = RecordAll();

        Assert.Equal([.. _allowed.Keys.Order(StringComparer.Ordinal)], [.. published.Order(StringComparer.Ordinal)]);
        Assert.Equal([.. _allowed.Keys.Order(StringComparer.Ordinal)], [.. keys.Keys.Order(StringComparer.Ordinal)]);
        foreach (var (metric, recorded) in keys)
        {
            Assert.Empty(recorded.Except(_allowed[metric], StringComparer.Ordinal));
        }
    }

    [Fact]
    public void The_worker_scheduling_metrics_table_lists_each_worker_metric_and_the_attribute_keys_it_records()
    {
        var (page, rows) = MetricsTable();
        var relativePath = Path.GetRelativePath(RouteTableDocTests.RepositoryRoot(), page);
        var (published, keys) = RecordAll();

        // The recording finds the worker metrics, so an empty recording cannot make the test pass with nothing to compare.
        Assert.Contains(AxisMetrics.WorkerActiveTenants, published);
        Assert.Contains(AxisMetrics.WorkerPolls, published);

        var duplicates = rows.Select(row => row.Metric).GroupBy(metric => metric, StringComparer.Ordinal).Where(group => group.Count() > 1).Select(group => group.Key).Order(StringComparer.Ordinal).ToList();
        Assert.True(duplicates.Count == 0, $"Listed more than once in the worker metrics table in {relativePath}: {string.Join(", ", duplicates)}.");

        // Every problem is reported in one failure, so a renamed metric or key shows its old and its new name at once.
        var listed = rows.Select(row => row.Metric).ToHashSet(StringComparer.Ordinal);
        var problems = new List<string>();
        foreach (var metric in listed.Except(published, StringComparer.Ordinal).Order(StringComparer.Ordinal))
        {
            problems.Add($"{metric} is listed in the worker metrics table in {relativePath} but the Axis meter does not publish it.");
        }

        foreach (var metric in published.Where(name => name.StartsWith("axis.worker.", StringComparison.Ordinal)).Except(listed, StringComparer.Ordinal).Order(StringComparer.Ordinal))
        {
            problems.Add($"{metric} is published by the Axis meter but has no row in the worker metrics table in {relativePath}.");
        }

        foreach (var (metric, documentedKeys) in rows.Where(row => published.Contains(row.Metric)))
        {
            var recorded = keys.GetValueOrDefault(metric) ?? [];
            foreach (var key in documentedKeys.Except(recorded, StringComparer.Ordinal).Order(StringComparer.Ordinal))
            {
                problems.Add($"{metric} lists the attribute {key} in {relativePath}, but the code does not record it.");
            }

            foreach (var key in recorded.Except(documentedKeys, StringComparer.Ordinal).Order(StringComparer.Ordinal))
            {
                problems.Add($"{metric} records the attribute {key}, but {relativePath} does not list it.");
            }
        }

        Assert.True(problems.Count == 0, string.Join(Environment.NewLine, problems));
    }

    [Fact]
    public void A_call_attempt_names_its_target_by_the_connector_or_package_tag_only()
    {
        Assert.Throws<ArgumentException>(() => AxisMetrics.RecordCallAttempt("default", null, "axis.step", "x", "y", "succeeded"));
    }

    // Records one measurement of every instrument of the Axis meter. It returns the names of the instruments the meter publishes, and
    // the attribute keys that each one records. The listener, the gauges and the services are disposed before it returns.
    private static (HashSet<string> Published, Dictionary<string, HashSet<string>> Keys) RecordAll()
    {
        var keys = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
        var published = new HashSet<string>(StringComparer.Ordinal);
        using var listener = new MeterListener();
        listener.InstrumentPublished = (instrument, meterListener) =>
        {
            if (instrument.Meter.Name == AxisMetrics.MeterName)
            {
                lock (keys)
                {
                    published.Add(instrument.Name);
                }

                meterListener.EnableMeasurementEvents(instrument);
            }
        };
        listener.SetMeasurementEventCallback<long>(Record);
        listener.SetMeasurementEventCallback<double>(Record);
        listener.Start();
        using var gauges = new AxisGauges();
        using var services = new ServiceCollection().AddMetrics().BuildServiceProvider();
        var tenantDatabases = new TenantDatabaseGauge(services.GetRequiredService<IMeterFactory>());
        var rateLimitRefusals = new RateLimitRefusals(services.GetRequiredService<IMeterFactory>());
        var workerPolls = new WorkerPollMetrics(services.GetRequiredService<IMeterFactory>());
        var publisherRounds = new PublisherRoundMetrics(services.GetRequiredService<IMeterFactory>());

        void Record<T>(Instrument instrument, T measurement, ReadOnlySpan<KeyValuePair<string, object?>> tags, object? state)
            where T : struct
        {
            lock (keys)
            {
                if (!keys.TryGetValue(instrument.Name, out var set))
                {
                    keys[instrument.Name] = set = new HashSet<string>(StringComparer.Ordinal);
                }

                foreach (var tag in tags)
                {
                    set.Add(tag.Key);
                }
            }
        }

        AxisMetrics.RecordWorkItem("default", "process.step", "completed", TimeSpan.FromMilliseconds(5));
        AxisMetrics.RecordClaimDelay("default", "process.step", TimeSpan.FromSeconds(2));
        AxisMetrics.RecordInstanceEnded("default", "PurchaseRequests", "PurchaseRequestApproval", "completed");
        AxisMetrics.RecordInstanceEnded("default", null, null, "failed");
        AxisMetrics.RecordCallAttempt("default", "PurchaseRequests", AxisTelemetry.ConnectorTag, "PurchasingSystem", "createOrder", "succeeded");
        AxisMetrics.RecordCallAttempt("default", null, AxisTelemetry.PackageTag, "PaymentReferences", "reserve", "retryable");
        AxisMetrics.RecordQueryTimeout("default", "PurchaseRequests");
        AxisMetrics.RecordQueryTimeout("default", null);
        AxisMetrics.RecordDeadLetter("default", "event.deliver");
        AxisMetrics.RecordBackupLastSuccess("default", DateTimeOffset.UtcNow);
        AxisMetrics.RecordBackupRestoreCheck("default", true);

        gauges.Publish("default", [new WorkItemGauge("process.step", 3, 12.5)], [new PendingFieldsGauge("PurchaseRequests", 2)]);
        tenantDatabases.Record("default", true);
        rateLimitRefusals.Record(Partition.Session);
        workerPolls.ObserveActiveTenants(() => 2);
        workerPolls.RecordPoll(true);
        workerPolls.RecordPoll(false);
        publisherRounds.RecordRound(false);
        publisherRounds.RecordRound(true);
        listener.RecordObservableInstruments();

        // Copies taken under the lock, so a recording from a parallel test that is still running cannot change what the test reads.
        lock (keys)
        {
            return (
                new HashSet<string>(published, StringComparer.Ordinal),
                keys.ToDictionary(pair => pair.Key, pair => new HashSet<string>(pair.Value, StringComparer.Ordinal), StringComparer.Ordinal));
        }
    }

    // The one table under docs/ whose header is | Metric | Instrument | Attributes | What it shows |. It returns the page, and for each row
    // the metric name and the attribute keys in its Attributes column. Only backticked axis. names are keys, so None gives no keys and
    // true or false, which are values, are skipped.
    private static (string Page, List<(string Metric, HashSet<string> Keys)> Rows) MetricsTable()
    {
        var headers = Directory.EnumerateFiles(Path.Combine(RouteTableDocTests.RepositoryRoot(), "docs"), "*.md", SearchOption.AllDirectories)
            .SelectMany(page => File.ReadAllLines(page).Select((line, index) => (Page: page, Index: index, Line: line.TrimStart())))
            .Where(entry => entry.Line.StartsWith("| Metric | Instrument | Attributes | What it shows |", StringComparison.Ordinal))
            .ToList();

        Assert.True(headers.Count == 1, $"Expected one table with header '| Metric | Instrument | Attributes | What it shows |' under docs/, found {headers.Count}.");
        var (page, index, _) = headers[0];

        var rows = File.ReadAllLines(page)
            .Skip(index + 2)
            .TakeWhile(line => line.TrimStart().StartsWith('|'))
            .Select(line => line.Trim().Trim('|').Split('|').Select(cell => cell.Trim()).ToArray())
            .Select(cells => (
                Metric: cells[0].Trim('`'),
                Keys: AttributeKey().Matches(cells[2]).Select(match => match.Groups[1].Value).ToHashSet(StringComparer.Ordinal)))
            .ToList();
        return (page, rows);
    }

    [GeneratedRegex("""`(axis\.[a-z0-9_.]+)`""")]
    private static partial Regex AttributeKey();
}
