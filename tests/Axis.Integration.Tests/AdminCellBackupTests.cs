using System.Collections.Concurrent;
using System.Diagnostics.Metrics;
using System.Globalization;
using System.Security.Cryptography;
using Amazon.S3;
using Amazon.S3.Model;
using Axis.Admin;
using Axis.Configuration.Tests;
using Axis.Core.Telemetry;
using Axis.Tenancy;
using Axis.Tenancy.Platform;
using Microsoft.EntityFrameworkCore;

namespace Axis.Integration.Tests;

/// <summary>
/// <c>cell backup</c> backs up every active, read-only and suspended tenant of a cell with the tenant's own backup key and uploads
/// <c>&lt;tenant id&gt;/&lt;date&gt;.axisbak</c> to an object-locked bucket. A failed tenant is tried twice and the others still go
/// up. Each tenant gets one platform audit record. A tenant's last success is stored and recorded as the gauge
/// <c>axis.backup.last_success</c>. Outside a cell, or with a missing setting, the command uploads nothing.
/// </summary>
public sealed class AdminCellBackupTests(PostgreSqlFixture database, MinioFixture minio) : IClassFixture<PostgreSqlFixture>, IClassFixture<MinioFixture>, IDisposable
{
    private const string Command = "cell backup";

    private readonly string _cellKeyFile = Path.Combine(Path.GetTempPath(), $"axis-cell-key-{Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(6))}.key");

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public void Dispose()
    {
        File.Delete(_cellKeyFile);
    }

    [Fact]
    public async Task Every_active_read_only_and_suspended_tenant_gets_one_archive_that_opens_with_its_own_key_and_a_provisioning_tenant_gets_none()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        using var tools = await PostgresClientTools.CreateAsync();
        var cellKey = WriteCellKey();
        var bucket = await NewBucketAsync();
        var cell = CellSettings(bucket);
        var (a, b, readOnly, provisioning) = (scenario.NewTenantId(), scenario.NewTenantId(), scenario.NewTenantId(), scenario.NewTenantId());
        foreach (var id in new[] { a, b, readOnly, provisioning })
        {
            (await scenario.RunAsync(AdminScenario.CreateArgs(id, $"{id}.example.test"), extra: cell)).AssertExit(0);
        }

        (await scenario.RunAsync(["tenant", "suspend", b], extra: cell)).AssertExit(0);
        (await scenario.RunAsync(["tenant", "read-only", readOnly], extra: cell)).AssertExit(0);
        await scenario.SetStatusAsync(provisioning, "provisioning");

        using var gauge = new GaugeCapture(a, b, readOnly, provisioning);
        var result = await scenario.RunAsync(["cell", "backup"], path: tools.PathSetting, extra: cell);

        result.AssertExit(0);
        Assert.Empty(result.Error);
        var keys = await KeysAsync(bucket);
        Assert.Equal(Sorted(a, b, readOnly), keys.Select(key => key.Split('/')[0]).Order(StringComparer.Ordinal));
        // The command writes the date of its own clock into each key, so the test reads the date from the key, see docs/testing.md#rules-for-tests.
        foreach (var id in new[] { a, b, readOnly })
        {
            var archive = Assert.Single(keys, name => name.StartsWith($"{id}/", StringComparison.Ordinal));
            Assert.Matches($"^{id}/[0-9]{{4}}-[0-9]{{2}}-[0-9]{{2}}\\.axisbak$", archive);
            var date = archive[(id.Length + 1)..^".axisbak".Length];
            Assert.True(DateOnly.TryParseExact(date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _), date);
            Assert.Contains($"{id} upload ok", result.Output);
        }

        // One run uses one date for every archive it uploads.
        Assert.Single(keys.Select(name => name.Split('/')[1]).Distinct());

        Assert.DoesNotContain(result.Output, line => line.StartsWith(provisioning, StringComparison.Ordinal));

        var keyOfA = await UnwrapAsync(scenario, a, cellKey);
        var keyOfB = await UnwrapAsync(scenario, b, cellKey);
        var keyOfReadOnly = await UnwrapAsync(scenario, readOnly, cellKey);
        foreach (var (id, key) in new[] { (a, keyOfA), (b, keyOfB), (readOnly, keyOfReadOnly) })
        {
            await DecryptAsync(bucket, keys.Single(name => name.StartsWith($"{id}/", StringComparison.Ordinal)), key);
        }

        await Assert.ThrowsAsync<BackupArchiveException>(
            () => DecryptAsync(bucket, keys.Single(name => name.StartsWith($"{a}/", StringComparison.Ordinal)), keyOfB));

        Assert.Equal(Sorted(a, b, readOnly), (await AuditedAsync(scenario)).Order(StringComparer.Ordinal));

        // A read-only tenant has a stored time and a gauge point, so the stale-backup alert can fire for it. A provisioning tenant has neither.
        var stored = await StoredAsync(scenario);
        Assert.Equal(Sorted(a, b, readOnly), stored.Keys.Order(StringComparer.Ordinal));
        Assert.Equal(stored[readOnly].ToUnixTimeSeconds(), gauge.Points[readOnly]);
        Assert.False(gauge.Points.ContainsKey(provisioning));
        Assert.DoesNotContain(result.Output.Concat(result.Error), line => line.Contains(minio.SecretKey, StringComparison.Ordinal));
        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task A_tenant_whose_database_is_gone_fails_twice_the_others_are_uploaded_and_each_tenant_has_one_audit_record()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        using var tools = await PostgresClientTools.CreateAsync();
        WriteCellKey();
        var bucket = await NewBucketAsync();
        var cell = CellSettings(bucket);
        var (a, b, c) = (scenario.NewTenantId(), scenario.NewTenantId(), scenario.NewTenantId());
        foreach (var id in new[] { a, b, c })
        {
            (await scenario.RunAsync(AdminScenario.CreateArgs(id, $"{id}.example.test"), extra: cell)).AssertExit(0);
        }

        await PostgreSqlServer.DropDatabaseAsync($"axis_{b}", CancellationToken);

        var result = await scenario.RunAsync(["cell", "backup"], path: tools.PathSetting, extra: cell);

        result.AssertExit(1);
        Assert.Empty(result.Error);
        Assert.Equal(2, result.Output.Count(line => line.StartsWith($"{b} dump failed:", StringComparison.Ordinal)));
        Assert.DoesNotContain(result.Output, line => line.StartsWith($"{b} upload", StringComparison.Ordinal));
        Assert.Equal(Sorted(a, c), (await KeysAsync(bucket)).Select(key => key.Split('/')[0]).Order(StringComparer.Ordinal));
        foreach (var id in new[] { a, c })
        {
            Assert.Contains($"{id} upload ok", result.Output);
            Assert.DoesNotContain(result.Output, line => line.StartsWith($"{id}", StringComparison.Ordinal) && line.Contains("failed", StringComparison.Ordinal));
        }

        // The retry writes no second record.
        Assert.Equal(Sorted(a, b, c), (await AuditedAsync(scenario)).Order(StringComparer.Ordinal));
        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task A_failed_upload_is_tried_twice_and_names_the_error_code_and_never_the_address_or_the_secret()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        using var tools = await PostgresClientTools.CreateAsync();
        WriteCellKey();
        var id = scenario.NewTenantId();
        var cell = CellSettings($"missing-{Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(6))}");
        (await scenario.RunAsync(AdminScenario.CreateArgs(id, $"{id}.example.test"), extra: cell)).AssertExit(0);

        var result = await scenario.RunAsync(["cell", "backup"], path: tools.PathSetting, extra: cell);

        result.AssertExit(1);
        Assert.Equal(2, result.Output.Count(line => line == $"{id} upload failed: NoSuchBucket"));
        Assert.Equal([id], await AuditedAsync(scenario));
        var text = string.Join('\n', result.Output.Concat(result.Error));
        Assert.DoesNotContain(minio.SecretKey, text, StringComparison.Ordinal);
        Assert.DoesNotContain(minio.ServiceUrl, text, StringComparison.Ordinal);
        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task The_gauge_has_a_point_for_each_succeeded_tenant_equal_to_its_stored_time_and_none_for_the_tenant_that_failed()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        using var tools = await PostgresClientTools.CreateAsync();
        WriteCellKey();
        var bucket = await NewBucketAsync();
        var cell = CellSettings(bucket);
        var (a, b, c) = (scenario.NewTenantId(), scenario.NewTenantId(), scenario.NewTenantId());
        foreach (var id in new[] { a, b, c })
        {
            (await scenario.RunAsync(AdminScenario.CreateArgs(id, $"{id}.example.test"), extra: cell)).AssertExit(0);
        }

        await PostgreSqlServer.DropDatabaseAsync($"axis_{b}", CancellationToken);

        using var gauge = new GaugeCapture(a, b, c);
        var result = await scenario.RunAsync(["cell", "backup"], path: tools.PathSetting, extra: cell);

        result.AssertExit(1);
        var stored = await StoredAsync(scenario);
        Assert.Equal(Sorted(a, c), stored.Keys.Order(StringComparer.Ordinal));
        Assert.Equal(Sorted(a, c), gauge.Points.Keys.Order(StringComparer.Ordinal));
        foreach (var id in new[] { a, c })
        {
            Assert.Equal(stored[id].ToUnixTimeSeconds(), gauge.Points[id]);
        }

        Assert.False(gauge.Points.ContainsKey(b));
        Assert.False(stored.ContainsKey(b));
        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task A_tenant_that_fails_in_a_later_run_keeps_the_stored_time_and_the_gauge_value_of_its_last_success()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        using var tools = await PostgresClientTools.CreateAsync();
        WriteCellKey();
        var bucket = await NewBucketAsync();
        var cell = CellSettings(bucket);
        var (a, b) = (scenario.NewTenantId(), scenario.NewTenantId());
        foreach (var id in new[] { a, b })
        {
            (await scenario.RunAsync(AdminScenario.CreateArgs(id, $"{id}.example.test"), extra: cell)).AssertExit(0);
        }

        (await scenario.RunAsync(["cell", "backup"], path: tools.PathSetting, extra: cell)).AssertExit(0);
        var first = await StoredAsync(scenario);
        Assert.Equal(Sorted(a, b), first.Keys.Order(StringComparer.Ordinal));

        await PostgreSqlServer.DropDatabaseAsync($"axis_{b}", CancellationToken);
        using var gauge = new GaugeCapture(a, b);
        var second = await scenario.RunAsync(["cell", "backup"], path: tools.PathSetting, extra: cell);

        second.AssertExit(1);
        var stored = await StoredAsync(scenario);
        Assert.Equal(first[b], stored[b]);
        Assert.True(stored[a] >= first[a]);
        Assert.Equal(first[b].ToUnixTimeSeconds(), gauge.Points[b]);
        Assert.Equal(stored[a].ToUnixTimeSeconds(), gauge.Points[a]);
    }

    [Fact]
    public async Task An_http_otlp_endpoint_outside_development_makes_the_command_exit_2_name_the_setting_and_upload_nothing()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        using var tools = await PostgresClientTools.CreateAsync();
        WriteCellKey();
        var bucket = await NewBucketAsync();
        var cell = CellSettings(bucket);
        var id = scenario.NewTenantId();
        (await scenario.RunAsync(AdminScenario.CreateArgs(id, $"{id}.example.test"), extra: cell)).AssertExit(0);

        var result = await scenario.RunAsync(
            ["cell", "backup"],
            path: tools.PathSetting,
            extra: new Dictionary<string, string?>(cell) { ["OTEL_EXPORTER_OTLP_ENDPOINT"] = "http://collector.example.test:4318" });

        result.AssertExit(2);
        Assert.Equal(["'OTEL_EXPORTER_OTLP_ENDPOINT' must be an https URL outside Development."], result.Error);
        Assert.Empty(result.Output);
        Assert.Empty(await KeysAsync(bucket));
        Assert.Empty(await AuditedAsync(scenario));
        Assert.Empty(await StoredAsync(scenario));
    }

    [Fact]
    public async Task Outside_a_cell_or_with_a_missing_setting_the_command_exits_2_uploads_nothing_and_writes_no_audit_record()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        using var tools = await PostgresClientTools.CreateAsync();
        WriteCellKey();
        var bucket = await NewBucketAsync();
        var cell = CellSettings(bucket);
        var id = scenario.NewTenantId();
        (await scenario.RunAsync(AdminScenario.CreateArgs(id, $"{id}.example.test"), extra: cell)).AssertExit(0);
        var empty = Directory.CreateTempSubdirectory("axis-no-tools-");
        try
        {
            var storage = CellSettings(bucket).Where(pair => pair.Key.StartsWith("Cell:BackupStorage:", StringComparison.Ordinal)).ToDictionary();
            var outside = await scenario.RunAsync(["cell", "backup"], path: tools.PathSetting, extra: storage);
            var noBucket = await scenario.RunAsync(["cell", "backup"], path: tools.PathSetting, extra: new Dictionary<string, string?>(cell) { ["Cell:BackupStorage:Bucket"] = null });
            var noSecret = await scenario.RunAsync(["cell", "backup"], path: tools.PathSetting, extra: new Dictionary<string, string?>(cell) { ["Cell:BackupStorage:SecretAccessKey"] = "" });
            var noPgDump = await scenario.RunAsync(["cell", "backup"], path: empty.FullName, extra: cell);
            var extraArgument = await scenario.RunAsync(["cell", "backup", "now"], path: tools.PathSetting, extra: cell);

            Assert.Equal(["This command runs only in a cell: Cell:Id is not set."], outside.Error);
            Assert.Equal(["The setting Cell:BackupStorage:Bucket is required."], noBucket.Error);
            Assert.Equal(["The setting Cell:BackupStorage:SecretAccessKey is required."], noSecret.Error);
            Assert.Equal([$"pg_dump was not found in the directories of {AdminCommands.PathSetting}."], noPgDump.Error);
            Assert.StartsWith("Usage:", extraArgument.Error[0], StringComparison.Ordinal);
            foreach (var refused in new[] { outside, noBucket, noSecret, noPgDump, extraArgument })
            {
                refused.AssertExit(2);
                Assert.Empty(refused.Output);
            }
        }
        finally
        {
            empty.Delete(recursive: true);
        }

        Assert.Empty(await KeysAsync(bucket));
        Assert.Empty(await AuditedAsync(scenario));
        await scenario.AssertNoSecretsAsync();
    }

    private static string[] Sorted(params string[] ids) => [.. ids.Order(StringComparer.Ordinal)];

    private Dictionary<string, string?> CellSettings(string bucket) => new()
    {
        ["Tenancy:Source"] = "directory",
        ["Cell:Id"] = "vn-1",
        ["Cell:Region"] = "vn",
        ["Cell:TenantDomain"] = "vn.example.test",
        ["Cell:BackupKeyFile"] = _cellKeyFile,
        ["Cell:BackupStorage:ServiceUrl"] = minio.ServiceUrl,
        ["Cell:BackupStorage:Region"] = "us-east-1",
        ["Cell:BackupStorage:Bucket"] = bucket,
        ["Cell:BackupStorage:AccessKeyId"] = minio.AccessKey,
        ["Cell:BackupStorage:SecretAccessKey"] = minio.SecretKey,
    };

    /// <summary>Writes a new random cell key to a file and returns the key. The file holds the base64 text.</summary>
    private byte[] WriteCellKey()
    {
        var key = RandomNumberGenerator.GetBytes(32);
        File.WriteAllText(_cellKeyFile, Convert.ToBase64String(key) + "\n");
        return key;
    }

    /// <summary>A bucket with object lock and a default compliance retention, as the backup storage of a cell has.</summary>
    private async Task<string> NewBucketAsync()
    {
        var bucket = $"backups-{Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(6))}";
        await minio.CreateBucketAsync(bucket, CancellationToken, retentionDays: 1);
        return bucket;
    }

    private Task<List<string>> KeysAsync(string bucket) =>
        minio.ListKeysAsync(bucket, CancellationToken);

    /// <summary>Reads the whole archive with the key. A wrong key or a damaged chunk throws.</summary>
    private async Task DecryptAsync(string bucket, string key, byte[] backupKey)
    {
        var bytes = await minio.ReadObjectAsync(bucket, key, CancellationToken);
        await using var plain = BackupArchive.Decrypt(new MemoryStream(bytes), backupKey);
        await plain.CopyToAsync(Stream.Null, CancellationToken);
    }

    /// <summary>The tenant of each <c>cell backup</c> audit record, one entry for each record.</summary>
    private static async Task<List<string>> AuditedAsync(AdminScenario scenario) =>
        [.. (await scenario.AuditRecordsAsync()).Where(record => record.Command == Command).Select(record => record.TenantId ?? "")];

    /// <summary>The stored last success of each tenant of the scenario, by tenant id.</summary>
    private static async Task<Dictionary<string, DateTimeOffset>> StoredAsync(AdminScenario scenario)
    {
        await using var context = new PlatformDbContext(new DbContextOptionsBuilder<PlatformDbContext>().UseNpgsql(scenario.Platform).Options);
        return await context.TenantBackups.AsNoTracking().ToDictionaryAsync(row => row.TenantId, row => row.LastSuccessAt, CancellationToken);
    }

    /// <summary>
    /// Collects the points of the gauge <see cref="AxisMetrics.BackupLastSuccess"/> for the given tenants. Other tests that run at the
    /// same time record on the same meter, so points of other tenants are left out.
    /// </summary>
    private sealed class GaugeCapture : IDisposable
    {
        private readonly MeterListener _listener = new();

        public GaugeCapture(params string[] tenants)
        {
            _listener.InstrumentPublished = (instrument, listener) =>
            {
                if (instrument.Meter.Name == AxisMetrics.MeterName && instrument.Name == AxisMetrics.BackupLastSuccess)
                {
                    listener.EnableMeasurementEvents(instrument);
                }
            };
            _listener.SetMeasurementEventCallback<long>((_, value, tags, _) =>
            {
                foreach (var tag in tags)
                {
                    if (tag.Key == AxisTelemetry.TenantTag && tag.Value is string tenant && tenants.Contains(tenant))
                    {
                        Points[tenant] = value;
                    }
                }
            });
            _listener.Start();
        }

        public ConcurrentDictionary<string, long> Points { get; } = new();

        public void Dispose() => _listener.Dispose();
    }

    /// <summary>The tenant's backup key, unwrapped with the cell's key.</summary>
    private static async Task<byte[]> UnwrapAsync(AdminScenario scenario, string id, byte[] cellKey)
    {
        await using var context = new PlatformDbContext(new DbContextOptionsBuilder<PlatformDbContext>().UseNpgsql(scenario.Platform).Options);
        var stored = await context.TenantBackupKeys.AsNoTracking().Where(row => row.TenantId == id).Select(row => row.Key).SingleAsync(CancellationToken);
        return Convert.FromBase64String(TenantSecretCipher.FromKey(cellKey).Decrypt(id, TenantSecretFields.BackupKey, stored).Reveal());
    }
}
