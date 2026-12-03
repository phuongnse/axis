using System.Globalization;
using Axis.ControlPlane.Cells;
using Axis.ControlPlane.Jobs;
using Axis.ControlPlane.RegionDirectory;
using Axis.ControlPlane.Subscriptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace Axis.ControlPlane.Integration.Tests;

/// <summary>
/// The write of the cell's copy of a subscription, on a real PostgreSQL against <see cref="CellStub"/>, see
/// <c>docs/reference/subscriptions.md#what-a-tenant-administrator-sees</c>. Each test class instance has a database of its own on the run's shared PostgreSQL, with the region
/// <c>vn</c> and the cell <c>vn-1</c>. A tenant is in the region directory unless a test says it is not.
/// </summary>
public sealed class SubscriptionCopyTests : IAsyncLifetime
{
    private const string Trial = "copy-trial-4172903856";
    private const string Paid = "copy-paid-5938162047";
    private const string Cancelled = "copy-cancelled-6203918475";
    private const string Deleting = "copy-deleting-7305182946";
    private const string Deleted = "copy-deleted-8260413975";
    private const string NoRow = "copy-norow-3849201756";

    private readonly PostgreSqlFixture _postgreSql = new();
    private string _connectionString = null!;
    private readonly LogCollector _logs = new();
    private readonly CellStub _cell = new();
    private NpgsqlDataSource _dataSource = null!;
    private ILoggerFactory _loggers = null!;
    private CellClients _clients = null!;
    private JobRunner _runner = null!;
    private QuotaSync _sync = null!;

    public async ValueTask InitializeAsync()
    {
        var token = TestContext.Current.CancellationToken;
        await _postgreSql.InitializeAsync();
        _connectionString = await PostgreSqlServer.SuperuserConnectionStringAsync(_postgreSql.ConnectionString);
        var options = new DbContextOptionsBuilder<DirectoryDbContext>()
            .UseNpgsql(new NpgsqlConnectionStringBuilder(_connectionString) { Pooling = false }.ConnectionString)
            .Options;
        await using (var context = new DirectoryDbContext(options))
        {
            await context.Database.MigrateAsync(token);
        }

        await ControlPlaneDatabase.MigrateAsync(_connectionString, token);
        _dataSource = NpgsqlDataSource.Create(_connectionString);
        await Execute("INSERT INTO directory.regions (code, tenant_domain, api_url) VALUES ('vn', 'vn.example.com', 'https://api.vn.example.com')");
        await Execute("INSERT INTO directory.cells (id, region_code, internal_url, cap, tenant_count) VALUES ('vn-1', 'vn', 'https://vn-1.test', 100, 5)");
        foreach (var tenant in new[] { Trial, Paid, Cancelled, Deleting, Deleted })
        {
            await Execute($"INSERT INTO directory.tenants (id, region_code, cell_id) VALUES ('{tenant}', 'vn', 'vn-1')");
        }

        var controlPlane = new ControlPlaneOptions
        {
            TenantDomain = "vn.example.com",
            PublicUrl = "https://account.vn.example.com",
            MailFrom = "no-reply@vn.example.com",
        };
        controlPlane.Cells.Add(new CellOptions { Id = "vn-1", InternalUrl = "https://vn-1.test", TokenUrl = "https://vn-1.test/token", ClientId = "axis-controlplane" });
        controlPlane.CellSecrets["vn-1"] = "cell-secret";
        _clients = new CellClients(controlPlane, new StubHttpClientFactory(_cell), new CellClientOptions(), TimeProvider.System);
        _loggers = LoggerFactory.Create(builder => builder.AddProvider(_logs));
        var catalogue = BillingSeed.Catalogue();
        var quotas = new SubscriptionQuotas(_dataSource, _dataSource, _clients, catalogue, TimeProvider.System, _loggers.CreateLogger<SubscriptionQuotas>());
        var copy = new SubscriptionCopy(_dataSource, _dataSource, _clients, catalogue, _loggers.CreateLogger<SubscriptionCopy>());
        _sync = new QuotaSync(_dataSource);
        _runner = new JobRunner(_dataSource, [_sync, quotas, copy], new JobRunnerOptions(), _loggers.CreateLogger<JobRunner>());
    }

    public async ValueTask DisposeAsync()
    {
        _clients.Dispose();
        _loggers.Dispose();
        _cell.Dispose();
        await _dataSource.DisposeAsync();
        await _postgreSql.DisposeAsync();
    }

    [Fact]
    public async Task The_nightly_sync_sends_the_copy_of_each_trialing_active_and_cancelled_subscription_and_none_of_a_deleting_or_deleted_one_and_writes_no_audit_record()
    {
        var trialEnd = new DateTimeOffset(2026, 12, 20, 9, 30, 0, TimeSpan.Zero);
        await SeedAsync(Trial, "trialing", trialEnd, pinned: false);
        await SeedAsync(Paid, "active", new DateTimeOffset(2026, 12, 31, 0, 0, 0, TimeSpan.Zero), pinned: true, paidThrough: "2026-12-30");
        await SeedAsync(Cancelled, "cancelled", new DateTimeOffset(2026, 12, 29, 0, 0, 0, TimeSpan.Zero), pinned: true, paidThrough: "2026-12-28");
        await SeedAsync(Deleting, "deleting", trialEnd, pinned: false);
        await SeedAsync(Deleted, "deleted", null, pinned: false);

        await _sync.RunAsync(new ClaimedJob(Guid.NewGuid(), QuotaSync.JobKind, [], 1), TestContext.Current.CancellationToken);
        await DrainAsync();

        var puts = _cell.SubscriptionPuts.OrderBy(put => put.TenantId, StringComparer.Ordinal).ToList();
        Assert.Equal(3, puts.Count);
        Assert.Equal(new SubscriptionPut(Cancelled, "Team", "Nhóm", "cancelled", new DateTimeOffset(2026, 12, 29, 0, 0, 0, TimeSpan.Zero)), puts[0]);
        Assert.Equal(new SubscriptionPut(Paid, "Team", "Nhóm", "active", new DateTimeOffset(2026, 12, 30, 0, 0, 0, TimeSpan.Zero)), puts[1]);
        Assert.Equal(new SubscriptionPut(Trial, "Trial", "Dùng thử", "trialing", trialEnd), puts[2]);
        Assert.DoesNotContain(puts, put => put.TenantId is Deleting or Deleted);
        Assert.Equal(0L, await ScalarAsync<long>("SELECT count(*) FROM control_plane.audit_records"));
        Assert.Equal(0L, await ScalarAsync<long>("SELECT count(*) FROM control_plane.jobs WHERE state <> 'succeeded'"));
    }

    [Fact]
    public async Task A_cell_that_answers_500_leaves_the_job_queued_with_one_attempt_and_a_later_retry_and_the_warning_names_the_subscription_and_the_cell_not_the_tenant()
    {
        var id = await SeedAsync(Trial, "trialing", DateTimeOffset.UtcNow.AddDays(3), pinned: false);
        _cell.FailSubscriptionPuts = true;
        await EnqueueAsync(id);

        Assert.True(await _runner.RunOnceAsync(TestContext.Current.CancellationToken));

        Assert.Single(_cell.SubscriptionPuts);
        Assert.Equal("queued", await ScalarAsync<string>("SELECT state FROM control_plane.jobs WHERE kind = 'writeSubscription'"));
        Assert.Equal(1, await ScalarAsync<int>("SELECT attempts FROM control_plane.jobs WHERE kind = 'writeSubscription'"));
        Assert.True(await ScalarAsync<bool>("SELECT next_attempt_at > now() FROM control_plane.jobs WHERE kind = 'writeSubscription'"));
        var warning = Assert.Single(_logs.Entries, entry => entry.Level == LogLevel.Warning && entry.Message.Contains(id.ToString(), StringComparison.Ordinal));
        Assert.Contains("vn-1", warning.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(Trial, warning.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(_logs.Entries, entry => entry.Message.Contains(Trial, StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_tenant_with_no_directory_row_gets_no_call_and_the_job_succeeds()
    {
        var id = await SeedAsync(NoRow, "trialing", DateTimeOffset.UtcNow.AddDays(3), pinned: false);
        await EnqueueAsync(id);

        await DrainAsync();

        Assert.Empty(_cell.SubscriptionPuts);
        Assert.Equal("succeeded", await ScalarAsync<string>("SELECT state FROM control_plane.jobs WHERE kind = 'writeSubscription'"));
    }

    [Fact]
    public async Task A_deleting_subscription_gets_no_call_and_the_job_succeeds()
    {
        var id = await SeedAsync(Deleting, "deleting", DateTimeOffset.UtcNow.AddDays(3), pinned: false);
        await EnqueueAsync(id);

        await DrainAsync();

        Assert.Empty(_cell.SubscriptionPuts);
        Assert.Equal("succeeded", await ScalarAsync<string>("SELECT state FROM control_plane.jobs WHERE kind = 'writeSubscription'"));
    }

    private async Task EnqueueAsync(Guid id)
    {
        await using var connection = await _dataSource.OpenConnectionAsync(TestContext.Current.CancellationToken);
        await SubscriptionCopy.EnqueueAsync(connection, null, id, TestContext.Current.CancellationToken);
    }

    private async Task DrainAsync()
    {
        while (await _runner.RunOnceAsync(TestContext.Current.CancellationToken))
        {
        }
    }

    // A subscription of a verified sign-up. A pinned one has version 1 of the team plan.
    private async Task<Guid> SeedAsync(string tenant, string state, DateTimeOffset? nextAt, bool pinned, string? paidThrough = null)
    {
        var signUp = Guid.CreateVersion7();
        var id = Guid.CreateVersion7();
        await Execute($"""
            INSERT INTO control_plane.sign_ups (id, full_name, email, normalised_email, business_name, subdomain, language, application, state, expires_at)
            VALUES ('{signUp}', 'An', '{tenant}@example.com', '{tenant}@example.com', 'Acme', '{tenant}', 'en', '', 'verified', now())
            """);
        var next = nextAt is { } at ? $"'{at.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture)}'::timestamptz" : "NULL";
        await Execute($"""
            INSERT INTO control_plane.subscriptions
                (id, tenant_id, sign_up_id, state, trial_ends_at, next_at, step_id{(pinned ? ", plan_code, plan_version" : "")}{(paidThrough is null ? "" : ", paid_through")})
            VALUES ('{id}', '{tenant}', '{signUp}', '{state}', {(nextAt is null ? "now()" : next)}, {next}, '{Guid.CreateVersion7()}'{(pinned ? ", 'team', 1" : "")}{(paidThrough is null ? "" : $", '{paidThrough}'")})
            """);
        return id;
    }

    private Task<int> Execute(string sql) => ControlPlaneDatabase.ExecuteAsync(_dataSource, sql, TestContext.Current.CancellationToken);

    private Task<T> ScalarAsync<T>(string sql) => ControlPlaneDatabase.ScalarAsync<T>(_dataSource, sql, TestContext.Current.CancellationToken);
}
