using System.Net;
using System.Text.Json.Nodes;
using Axis.ControlPlane.Cells;
using Axis.ControlPlane.Jobs;
using Axis.ControlPlane.RegionDirectory;
using Axis.ControlPlane.SignUp;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace Axis.ControlPlane.Integration.Tests;

/// <summary>
/// The sync of the operator's terms with the cells on a real PostgreSQL against a cell that <see cref="CellStub"/> stands in for, see
/// <c>docs/reference/sign-up.md#terms-acceptance</c>. The region <c>vn</c> has the terms <c>2026-02</c>, the data processing agreement <c>2026-01</c>
/// and the Privacy policy <c>2026-01</c>, and each tenant signed up to <c>2026-01</c> of both documents. Each test class instance has a database
/// of its own, with the cell <c>vn-1</c> that the control plane reaches and the cell <c>vn-9</c> that it does not.
/// </summary>
public sealed class OperatorTermsSyncTests : IAsyncLifetime
{
    private const string TenantA = "terms-4172903856";
    private const string TenantB = "terms-5938162047";
    private const string DeletingTenant = "terms-7305182946";
    private const string Administrator = "administrator-user-1";

    private static readonly DateTimeOffset _signedUpAt = new(2026, 11, 1, 9, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset _acceptedAt = new(2026, 12, 1, 10, 15, 30, TimeSpan.Zero);
    private static readonly Guid _acceptanceId = Guid.Parse("5c1f0a52-3a4e-4a35-9f58-0d3c7c1a9b11");

    private readonly PostgreSqlFixture _postgreSql = new();
    private string _connectionString = null!;
    private readonly CellStub _cell = new();
    private readonly ILoggerFactory _loggers = LoggerFactory.Create(_ => { });
    private NpgsqlDataSource _dataSource = null!;
    private CellClients _clients = null!;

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
        await Execute("INSERT INTO directory.cells (id, region_code, internal_url, cap, tenant_count) VALUES ('vn-1', 'vn', 'https://vn-1.test', 100, 3)");
        await Execute("INSERT INTO directory.cells (id, region_code, internal_url, cap, tenant_count) VALUES ('vn-9', 'vn', 'https://vn-9.test', 100, 0)");

        var controlPlane = Options(documents: true);
        controlPlane.Cells.Add(new CellOptions { Id = "vn-1", InternalUrl = "https://vn-1.test", TokenUrl = "https://vn-1.test/token", ClientId = "axis-controlplane" });
        controlPlane.CellSecrets["vn-1"] = "cell-secret";
        _clients = new CellClients(controlPlane, new StubHttpClientFactory(_cell), new CellClientOptions(), TimeProvider.System);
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
    public async Task A_run_sends_the_current_versions_with_the_accepted_ones_and_appends_the_cells_acceptance_once()
    {
        await SeedAsync(TenantA, "vn-1", "active");
        _cell.Acceptances[TenantA] = [Acceptance(_acceptanceId, "terms", "2026-02")];

        await RunAsync();

        var put = Assert.Single(_cell.OperatorTermsPuts);
        Assert.Equal(TenantA, put.TenantId);
        var body = JsonNode.Parse(put.Body)!.AsObject();
        Assert.Equal(
            """{"version":"2026-02","urls":{"en":"https://legal.example/en/terms","vi":"https://legal.example/vi/terms"},"accepted":"2026-01"}""",
            body["terms"]!.ToJsonString());
        Assert.Equal(
            """{"version":"2026-01","urls":{"en":"https://legal.example/en/dpa","vi":"https://legal.example/vi/dpa"},"accepted":"2026-01"}""",
            body["dpa"]!.ToJsonString());
        Assert.Equal(
            """{"version":"2026-01","urls":{"en":"https://legal.example/en/privacy","vi":"https://legal.example/vi/privacy"}}""",
            body["privacy"]!.ToJsonString());

        Assert.Equal(2L, await Scalar<long>($"SELECT count(*) FROM control_plane.terms_acceptances WHERE tenant_id = '{TenantA}' AND cell_acceptance_id IS NULL"));
        var row = Assert.Single(await ReadBackRows(TenantA));
        Assert.Equal(Administrator, row.Account);
        Assert.Equal("terms", row.Document);
        Assert.Equal("2026-02", row.Version);
        Assert.Equal("2026-01", row.PrivacyVersion);
        Assert.Equal(_acceptedAt, row.AcceptedAt);
        Assert.Equal("203.0.113.7", row.Address);
        Assert.Equal("Agent/1.0", row.UserAgent);
        Assert.Equal(_acceptanceId, row.CellAcceptanceId);
        Assert.Equal(0L, await Scalar<long>($"SELECT count(*) FROM control_plane.terms_acceptances WHERE tenant_id = '{TenantA}' AND document = 'dpa' AND version <> '2026-01'"));
        Assert.Equal(3L, await Scalar<long>($"SELECT count(*) FROM control_plane.terms_acceptances WHERE tenant_id = '{TenantA}'"));
    }

    [Fact]
    public async Task A_second_run_appends_nothing_sends_the_new_accepted_version_and_the_row_stays_append_only()
    {
        await SeedAsync(TenantA, "vn-1", "active");
        _cell.Acceptances[TenantA] = [Acceptance(_acceptanceId, "terms", "2026-02")];

        await RunAsync();
        await RunAsync();

        Assert.Equal(3L, await Scalar<long>($"SELECT count(*) FROM control_plane.terms_acceptances WHERE tenant_id = '{TenantA}'"));
        Assert.Equal(2, _cell.OperatorTermsPuts.Count);
        var second = JsonNode.Parse(_cell.OperatorTermsPuts[1].Body)!.AsObject();
        Assert.Equal("2026-02", second["terms"]!["accepted"]!.GetValue<string>());
        Assert.Equal("2026-01", second["dpa"]!["accepted"]!.GetValue<string>());

        foreach (var sql in new[]
        {
            "UPDATE control_plane.terms_acceptances SET version = 'x' WHERE cell_acceptance_id IS NOT NULL",
            "DELETE FROM control_plane.terms_acceptances WHERE cell_acceptance_id IS NOT NULL",
        })
        {
            var exception = await Assert.ThrowsAsync<PostgresException>(() => Execute(sql));
            Assert.Equal(PostgresErrorCodes.RestrictViolation, exception.SqlState);
        }

        Assert.Single(await ReadBackRows(TenantA));
    }

    [Fact]
    public async Task A_tenant_whose_cell_answers_404_gets_no_row_and_the_others_still_get_theirs_and_every_job_succeeds()
    {
        await SeedAsync(TenantA, "vn-1", "active");
        await SeedAsync(TenantB, "vn-1", "active");
        _cell.UnknownTenants[TenantA] = true;
        _cell.Acceptances[TenantA] = [Acceptance(Guid.NewGuid(), "terms", "2026-02")];
        _cell.Acceptances[TenantB] = [Acceptance(_acceptanceId, "terms", "2026-02")];

        await RunAsync();

        Assert.Empty(await ReadBackRows(TenantA));
        Assert.Single(await ReadBackRows(TenantB));
        Assert.Equal(2L, await Scalar<long>("SELECT count(*) FROM control_plane.jobs WHERE kind = 'syncTenantOperatorTerms'"));
        Assert.Equal(2L, await Scalar<long>("SELECT count(*) FROM control_plane.jobs WHERE kind = 'syncTenantOperatorTerms' AND state = 'succeeded'"));
    }

    [Fact]
    public async Task A_deleting_tenant_and_a_tenant_with_no_directory_row_get_no_call()
    {
        await SeedAsync(DeletingTenant, "vn-1", "deleting");
        await SeedAsync(TenantA, "vn-1", "active");
        await Execute($"DELETE FROM directory.tenants WHERE id = '{TenantA}'");

        await RunAsync();

        Assert.Empty(_cell.OperatorTermsPuts);
        Assert.Equal(1L, await Scalar<long>("SELECT count(*) FROM control_plane.jobs WHERE kind = 'syncTenantOperatorTerms'"));
        Assert.Equal(1L, await Scalar<long>("SELECT count(*) FROM control_plane.jobs WHERE kind = 'syncTenantOperatorTerms' AND state = 'succeeded'"));
    }

    [Fact]
    public async Task Without_document_settings_the_sync_queues_nothing_and_a_queued_job_sends_nothing()
    {
        var id = await SeedAsync(TenantA, "vn-1", "active");

        await RunAsync(documents: false);

        Assert.Equal(0L, await Scalar<long>("SELECT count(*) FROM control_plane.jobs"));
        await new TenantOperatorTerms(_dataSource, _dataSource, _clients, Options(documents: false), _loggers.CreateLogger<TenantOperatorTerms>())
            .RunAsync(new ClaimedJob(Guid.NewGuid(), TenantOperatorTerms.JobKind, new JsonObject { ["subscriptionId"] = id.ToString() }, 1), TestContext.Current.CancellationToken);
        Assert.Empty(_cell.OperatorTermsPuts);
    }

    [Fact]
    public async Task An_acceptance_that_cannot_be_stored_fails_the_job_and_appends_none_of_the_batch()
    {
        var id = await SeedAsync(TenantA, "vn-1", "active");
        _cell.Acceptances[TenantA] = [Acceptance(_acceptanceId, "terms", "2026-02"), Acceptance(Guid.NewGuid(), "privacy", "2026-02")];

        await Assert.ThrowsAsync<CellCallException>(() => RunTenantJobAsync(id));

        Assert.Empty(await ReadBackRows(TenantA));
    }

    [Fact]
    public async Task A_tenant_in_a_cell_that_is_not_the_regions_fails_the_job()
    {
        var id = await SeedAsync(TenantA, "vn-9", "active");

        await Assert.ThrowsAsync<InvalidOperationException>(() => RunTenantJobAsync(id));

        Assert.Empty(_cell.OperatorTermsPuts);
    }

    private static object Acceptance(Guid id, string document, string version) => new
    {
        id,
        document,
        version,
        privacyVersion = "2026-01",
        userId = Administrator,
        acceptedAt = _acceptedAt,
        clientAddress = "203.0.113.7",
        userAgent = "Agent/1.0",
    };

    private static ControlPlaneOptions Options(bool documents)
    {
        var options = new ControlPlaneOptions { TenantDomain = "vn.example.com", PublicUrl = "https://account.vn.example.com", MailFrom = "no-reply@vn.example.com" };
        if (documents)
        {
            options.SignUp.Terms = Document("2026-02", "terms");
            options.SignUp.Dpa = Document("2026-01", "dpa");
            options.SignUp.Privacy = Document("2026-01", "privacy");
        }

        return options;
    }

    private static SignUpDocumentOptions Document(string version, string name) => new()
    {
        Version = version,
        Urls = new SignUpTexts { En = $"https://legal.example/en/{name}", Vi = $"https://legal.example/vi/{name}" },
    };

    // Queues the jobs of the sync and runs them, with no backoff.
    private async Task RunAsync(bool documents = true)
    {
        var token = TestContext.Current.CancellationToken;
        var options = Options(documents);
        await new OperatorTermsSync(_dataSource, options).RunAsync(new ClaimedJob(Guid.NewGuid(), OperatorTermsSync.JobKind, [], 1), token);
        var handler = new TenantOperatorTerms(_dataSource, _dataSource, _clients, options, _loggers.CreateLogger<TenantOperatorTerms>());
        var runner = new JobRunner(_dataSource, [handler], new JobRunnerOptions { BaseDelay = TimeSpan.Zero }, _loggers.CreateLogger<JobRunner>());
        while (await runner.RunOnceAsync(token))
        {
        }
    }

    private Task RunTenantJobAsync(Guid subscriptionId) =>
        new TenantOperatorTerms(_dataSource, _dataSource, _clients, Options(documents: true), _loggers.CreateLogger<TenantOperatorTerms>())
            .RunAsync(new ClaimedJob(Guid.NewGuid(), TenantOperatorTerms.JobKind, new JsonObject { ["subscriptionId"] = subscriptionId.ToString() }, 1), TestContext.Current.CancellationToken);

    // A sign-up, a subscription, the tenant's row in the directory and the two acceptances that the sign-up recorded.
    private async Task<Guid> SeedAsync(string tenant, string cell, string state)
    {
        var signUp = Guid.CreateVersion7();
        var id = Guid.CreateVersion7();
        await Execute($"""
            INSERT INTO control_plane.sign_ups (id, full_name, email, normalised_email, business_name, subdomain, language, application, state, expires_at)
            VALUES ('{signUp}', 'An', '{tenant}@example.com', '{tenant}@example.com', 'Acme', '{tenant}', 'en', '', 'verified', now())
            """);
        await Execute($"""
            INSERT INTO control_plane.subscriptions (id, tenant_id, sign_up_id, state, trial_ends_at, step_id, created_at)
            VALUES ('{id}', '{tenant}', '{signUp}', '{state}', now(), '{Guid.CreateVersion7()}', now() - interval '2 days')
            """);
        await Execute($"INSERT INTO directory.tenants (id, region_code, cell_id) VALUES ('{tenant}', 'vn', '{cell}') ON CONFLICT DO NOTHING");
        await using var connection = await _dataSource.OpenConnectionAsync(TestContext.Current.CancellationToken);
        await using var transaction = await connection.BeginTransactionAsync(TestContext.Current.CancellationToken);
        foreach (var document in new[] { TermsAcceptances.Terms, TermsAcceptances.Dpa })
        {
            await TermsAcceptances.AppendAsync(
                transaction, "signed-up-user", tenant, document, "2026-01", "2026-01", IPAddress.Parse("198.51.100.1"), "Browser", TestContext.Current.CancellationToken, _signedUpAt);
        }

        await transaction.CommitAsync(TestContext.Current.CancellationToken);
        return id;
    }

    private sealed record ReadBackRow(
        string Account, string Document, string Version, string PrivacyVersion, DateTimeOffset AcceptedAt, string? Address, string? UserAgent, Guid CellAcceptanceId);

    private async Task<List<ReadBackRow>> ReadBackRows(string tenant)
    {
        var rows = new List<ReadBackRow>();
        await using var command = _dataSource.CreateCommand(
            "SELECT account, document, version, privacy_version, accepted_at, host(client_address), user_agent, cell_acceptance_id FROM control_plane.terms_acceptances WHERE tenant_id = $1 AND cell_acceptance_id IS NOT NULL ORDER BY id");
        command.Parameters.AddWithValue(tenant);
        await using var reader = await command.ExecuteReaderAsync(TestContext.Current.CancellationToken);
        while (await reader.ReadAsync(TestContext.Current.CancellationToken))
        {
            rows.Add(new ReadBackRow(
                reader.GetString(0),
                reader.GetString(1),
                reader.GetString(2),
                reader.GetString(3),
                reader.GetFieldValue<DateTimeOffset>(4),
                reader.IsDBNull(5) ? null : reader.GetString(5),
                reader.IsDBNull(6) ? null : reader.GetString(6),
                reader.GetGuid(7)));
        }

        return rows;
    }

    private async Task Execute(string sql)
    {
        await using var command = _dataSource.CreateCommand(sql);
        await command.ExecuteNonQueryAsync(TestContext.Current.CancellationToken);
    }

    private Task<T> Scalar<T>(string sql) => ControlPlaneDatabase.ScalarAsync<T>(_dataSource, sql, TestContext.Current.CancellationToken);
}
