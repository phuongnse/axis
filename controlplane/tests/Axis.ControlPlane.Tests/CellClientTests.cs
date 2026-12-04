using System.Security.Cryptography.X509Certificates;
using Axis.ControlPlane.Cells;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.ControlPlane.Tests;

/// <summary>The cell client against <see cref="CellTestServer"/>, a Kestrel server that requires a client certificate.</summary>
public sealed class CellClientTests : IAsyncLifetime
{
    private static readonly CellClientOptions _fast = new()
    {
        PollDelay = TimeSpan.FromMilliseconds(10),
        MaxPollDelay = TimeSpan.FromMilliseconds(40),
        FollowTimeout = TimeSpan.FromSeconds(30),
    };

    private readonly List<ServiceProvider> _providers = [];
    private CellTestServer _server = null!;

    public async ValueTask InitializeAsync() => _server = await CellTestServer.StartAsync();

    public async ValueTask DisposeAsync()
    {
        foreach (var provider in _providers)
        {
            await provider.DisposeAsync();
        }

        await _server.DisposeAsync();
    }

    [Fact]
    public async Task The_client_presents_its_certificate_and_a_bearer_token_over_https()
    {
        var clients = Build();
        var cell = clients.Get("vn-1");

        var job = await cell.PostAsync("/api/cell/tenants/acme/suspend", new CellOperation("tenant-suspend", Guid.NewGuid()), null, TestContext.Current.CancellationToken);

        var seen = Assert.Single(_server.Posts);
        Assert.Equal("Bearer token-1", seen.Authorization);
        Assert.NotNull(seen.ClientCertificateThumbprint);
        Assert.Equal(CellJob.Queued, job.State);
        Assert.Equal("acme", job.TenantId);
        Assert.Equal(Guid.Parse("11111111-1111-1111-1111-111111111111"), job.Id);
    }

    [Fact]
    public async Task The_token_request_signs_in_with_client_credentials_and_the_token_is_cached()
    {
        var clients = Build();
        var cell = clients.Get("vn-1");
        var token = TestContext.Current.CancellationToken;

        await cell.PostAsync("/api/cell/tenants/acme/suspend", new CellOperation("tenant-suspend", Guid.NewGuid()), null, token);
        await cell.PostAsync("/api/cell/tenants/acme/suspend", new CellOperation("tenant-suspend", Guid.NewGuid()), null, token);

        Assert.Equal(1, _server.TokenCount);
        var expected = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes("axis-controlplane:cell-secret"));
        Assert.Equal($"Basic {expected}", Assert.Single(_server.TokenRequests));
    }

    [Fact]
    public async Task A_token_that_ends_within_the_refresh_margin_is_not_kept()
    {
        _server.TokenLifetimeSeconds = 30;
        var clients = Build();
        var cell = clients.Get("vn-1");
        var token = TestContext.Current.CancellationToken;

        await cell.PostAsync("/api/cell/tenants/acme/suspend", new CellOperation("tenant-suspend", Guid.NewGuid()), null, token);
        await cell.PostAsync("/api/cell/tenants/acme/suspend", new CellOperation("tenant-suspend", Guid.NewGuid()), null, token);

        Assert.Equal(2, _server.TokenCount);
        Assert.Equal(["Bearer token-1", "Bearer token-2"], _server.Posts.Select(p => p.Authorization));
    }

    [Fact]
    public async Task A_client_without_the_certificate_fails_and_the_endpoint_never_runs()
    {
        // It trusts the server's authority, so the only thing missing is its own certificate.
        var authorities = new X509Certificate2Collection();
        authorities.ImportFromPemFile(_server.CertificateAuthorityPath);
        var policy = new X509ChainPolicy { TrustMode = X509ChainTrustMode.CustomRootTrust, RevocationMode = X509RevocationMode.NoCheck };
        policy.CustomTrustStore.AddRange(authorities);
        using var handler = new SocketsHttpHandler { AllowAutoRedirect = false };
        handler.SslOptions.CertificateChainPolicy = policy;
        using var http = new HttpClient(handler);
        using var cell = new CellClient(Cell(), "cell-secret", () => http, _fast, TimeProvider.System);

        var exception = await Assert.ThrowsAsync<CellCallException>(() =>
            cell.PostAsync("/api/cell/tenants/acme/suspend", new CellOperation("tenant-suspend", Guid.NewGuid()), null, TestContext.Current.CancellationToken));

        Assert.DoesNotContain("cell-secret", exception.Message, StringComparison.Ordinal);
        Assert.Empty(_server.Posts);
        Assert.Equal(0, _server.TokenCount);
    }

    [Fact]
    public async Task A_certificate_of_another_authority_is_not_trusted_when_the_authority_is_set()
    {
        // The chain policy trusts only the region's authority, so a server that chains elsewhere is refused.
        await using var other = await CellTestServer.StartAsync();
        var options = Options(other.InternalUrl, other.TokenUrl, other.CertificatePath, other.KeyPath, _server.CertificateAuthorityPath);
        var cell = Build(options: options).Get("vn-1");

        await Assert.ThrowsAsync<CellCallException>(() =>
            cell.PostAsync("/api/cell/tenants/acme/suspend", new CellOperation("tenant-suspend", Guid.NewGuid()), null, TestContext.Current.CancellationToken));

        Assert.Empty(other.Posts);
    }

    [Fact]
    public void An_http_address_is_never_called()
    {
        using var http = new HttpClient();
        var cell = new CellOptions { Id = "vn-1", InternalUrl = "http://localhost:1", TokenUrl = _server.TokenUrl.ToString(), ClientId = "axis-controlplane" };

        var exception = Assert.Throws<ArgumentException>(() => new CellClient(cell, "cell-secret", () => http, _fast, TimeProvider.System));

        Assert.DoesNotContain("cell-secret", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_path_that_leaves_the_cell_is_refused_before_anything_is_sent()
    {
        var clients = Build();
        var cell = clients.Get("vn-1");

        await Assert.ThrowsAsync<CellCallException>(() =>
            cell.PostAsync("https://other.example/api/cell/tenants/acme/suspend", new CellOperation("tenant-suspend", Guid.NewGuid()), null, TestContext.Current.CancellationToken));

        Assert.Empty(_server.Posts);
        Assert.Equal(0, _server.TokenCount);
    }

    [Fact]
    public async Task A_retried_post_sends_the_same_idempotency_key_and_another_record_sends_another()
    {
        var clients = Build();
        var cell = clients.Get("vn-1");
        var token = TestContext.Current.CancellationToken;
        var record = Guid.NewGuid();
        var body = new { reason = "unpaid" };

        await cell.PostAsync("/api/cell/tenants/acme/suspend", new CellOperation("tenant-suspend", record), body, token);
        await cell.PostAsync("/api/cell/tenants/acme/suspend", new CellOperation("tenant-suspend", record), body, token);
        await cell.PostAsync("/api/cell/tenants/acme/suspend", new CellOperation("tenant-suspend", Guid.NewGuid()), body, token);

        var keys = _server.Posts.Select(p => p.IdempotencyKey).ToList();
        Assert.Equal($"tenant-suspend:{record:D}", keys[0]);
        Assert.Equal(keys[0], keys[1]);
        Assert.NotEqual(keys[0], keys[2]);
        Assert.All(_server.Posts, p => Assert.Equal("{\"reason\":\"unpaid\"}", p.Body));
    }

    [Fact]
    public async Task Following_a_job_returns_it_when_it_succeeds()
    {
        _server.ScriptJob("queued", "running", "succeeded");
        var clients = Build();
        var cell = clients.Get("vn-1");
        var id = Guid.NewGuid();

        var job = await cell.FollowAsync(id, TestContext.Current.CancellationToken);

        Assert.Equal(CellJob.Succeeded, job.State);
        Assert.Equal(id, job.Id);
        Assert.Equal(3, _server.JobReads);
        var step = Assert.Single(job.Steps!);
        Assert.Equal("succeeded", step.State);
        Assert.Null(job.Error);
    }

    [Fact]
    public async Task Following_a_job_returns_it_with_its_steps_and_error_when_it_fails()
    {
        _server.ScriptJob("running", "failed");
        var clients = Build();
        var cell = clients.Get("vn-1");

        var job = await cell.FollowAsync(Guid.NewGuid(), TestContext.Current.CancellationToken);

        Assert.Equal(CellJob.Failed, job.State);
        Assert.Equal("The tenant is still provisioning.", job.Error);
        var step = Assert.Single(job.Steps!);
        Assert.Equal(new CellJobStep("status", "failed", "The tenant is still provisioning."), step);
    }

    [Fact]
    public async Task Following_a_job_that_never_ends_throws_after_the_follow_timeout()
    {
        _server.ScriptJob("running");
        var clients = Build(new CellClientOptions
        {
            PollDelay = TimeSpan.FromMilliseconds(10),
            MaxPollDelay = TimeSpan.FromMilliseconds(20),
            FollowTimeout = TimeSpan.FromMilliseconds(200),
        });
        var cell = clients.Get("vn-1");

        await Assert.ThrowsAsync<TimeoutException>(() => cell.FollowAsync(Guid.NewGuid(), TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task The_tenant_list_holds_each_tenant_id_and_hosts_in_the_order_of_the_cell()
    {
        _server.Tenants = [("acme", ["acme.vn.example.com", "www.acme.example"]), ("beta", [])];
        var cell = Build().Get("vn-1");

        var tenants = await cell.ListTenantsAsync(TestContext.Current.CancellationToken);

        Assert.Equal(["acme", "beta"], tenants.Select(t => t.Id));
        Assert.Equal(["acme.vn.example.com", "www.acme.example"], tenants[0].Hosts);
        Assert.Empty(tenants[1].Hosts);
        Assert.Equal(1, _server.TokenCount);
    }

    [Fact]
    public async Task A_tenant_list_of_250_tenants_is_read_in_three_requests()
    {
        _server.Tenants = [.. Enumerable.Range(0, 250).Select(i => ($"t{i:D3}", (string[])[]))];
        var cell = Build().Get("vn-1");

        var tenants = await cell.ListTenantsAsync(TestContext.Current.CancellationToken);

        Assert.Equal(_server.Tenants.Select(t => t.Id), tenants.Select(t => t.Id));
        Assert.Equal(3, _server.TenantListReads);
    }

    [Fact]
    public async Task A_tenant_total_that_changes_between_pages_throws()
    {
        var all = Enumerable.Range(0, 250).Select(i => ($"t{i:D3}", (string[])[])).ToList();
        _server.TenantsForRead = read => read == 1 ? all : all[..249];
        var cell = Build().Get("vn-1");

        var exception = await Assert.ThrowsAsync<CellCallException>(() => cell.ListTenantsAsync(TestContext.Current.CancellationToken));

        Assert.Contains("vn-1", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_tenant_list_answered_with_an_error_throws_with_the_status_and_no_body()
    {
        _server.TenantListStatus = 500;
        var cell = Build().Get("vn-1");

        var exception = await Assert.ThrowsAsync<CellCallException>(() => cell.ListTenantsAsync(TestContext.Current.CancellationToken));

        Assert.Equal(500, exception.Status);
        Assert.Contains("vn-1", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_delete_sends_the_idempotency_key_and_no_body_and_returns_the_queued_job()
    {
        var cell = Build().Get("vn-1");
        var record = Guid.NewGuid();

        var job = await cell.DeleteAsync("/api/cell/tenants/acme", new CellOperation("delete", record), TestContext.Current.CancellationToken);

        var seen = Assert.Single(_server.Deletes);
        Assert.Equal("Bearer token-1", seen.Authorization);
        Assert.Equal($"delete:{record:D}", seen.IdempotencyKey);
        Assert.Equal(string.Empty, seen.Body);
        Assert.NotNull(seen.ClientCertificateThumbprint);
        Assert.Equal(CellJob.Queued, job.State);
        Assert.Equal("acme", job.TenantId);
    }

    [Fact]
    public async Task A_tenant_read_returns_the_status_and_a_tenant_the_cell_does_not_know_is_null()
    {
        var cell = Build().Get("vn-1");
        var token = TestContext.Current.CancellationToken;
        _server.TenantStatus = "deleting";

        Assert.Equal("deleting", await cell.GetTenantStatusAsync("acme", token));

        _server.TenantStatus = null;
        Assert.Null(await cell.GetTenantStatusAsync("acme", token));
    }

    [Fact]
    public async Task A_tenant_read_returns_the_usage_when_the_body_holds_it_and_none_when_it_does_not()
    {
        var cell = Build().Get("vn-1");
        var token = TestContext.Current.CancellationToken;
        _server.TenantStatus = "active";

        Assert.Null((await cell.GetTenantAsync("acme", token))!.Usage);

        _server.TenantUsage = new
        {
            storage = new { limit = 100L, used = 7L },
            users = new { limit = 25L, used = (long?)null },
            applications = new { limit = 5L, used = 2L },
            emailsPerDay = new { limit = (long?)null, used = 40L },
        };
        var read = await cell.GetTenantAsync("acme", token);

        Assert.Equal("active", read!.Status);
        Assert.Equal(new CellQuotaUse(100, 7), read.Usage!.Storage);
        Assert.Equal(new CellQuotaUse(25, null), read.Usage.Users);
        Assert.Equal(new CellQuotaUse(5, 2), read.Usage.Applications);
        Assert.Equal(new CellQuotaUse(null, 40), read.Usage.EmailsPerDay);
    }

    [Fact]
    public async Task A_tenant_read_answered_with_an_error_throws_with_the_status_and_no_body()
    {
        _server.TenantReadStatus = 500;
        var cell = Build().Get("vn-1");

        var exception = await Assert.ThrowsAsync<CellCallException>(() => cell.GetTenantStatusAsync("acme", TestContext.Current.CancellationToken));

        Assert.Equal(500, exception.Status);
        Assert.Contains("vn-1", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_deleted_tenant_read_returns_the_deleted_at_of_a_tombstone_and_null_for_a_404()
    {
        var cell = Build().Get("vn-1");
        var token = TestContext.Current.CancellationToken;

        Assert.Null(await cell.GetDeletedTenantAsync("acme", token));

        var deletedAt = new DateTimeOffset(2026, 3, 1, 8, 30, 0, TimeSpan.Zero);
        _server.DeletedAt = deletedAt;

        Assert.Equal(deletedAt, await cell.GetDeletedTenantAsync("acme", token));
    }

    [Fact]
    public async Task A_deleted_tenant_read_answered_with_an_error_throws_with_the_status_and_no_body()
    {
        _server.DeletedTenantReadStatus = 500;
        var cell = Build().Get("vn-1");

        var exception = await Assert.ThrowsAsync<CellCallException>(() => cell.GetDeletedTenantAsync("acme", TestContext.Current.CancellationToken));

        Assert.Equal(500, exception.Status);
        Assert.Contains("vn-1", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_administrators_read_returns_each_email_name_and_language_and_a_tenant_the_cell_does_not_know_is_null()
    {
        var cell = Build().Get("vn-1");
        var token = TestContext.Current.CancellationToken;
        _server.Administrators = [("an@example.org", "An", "vi"), ("binh@example.org", null, null)];

        var administrators = await cell.ListAdministratorsAsync("acme", token);

        Assert.Equal([new CellAdministrator("an@example.org", "An", "vi"), new CellAdministrator("binh@example.org", null, null)], administrators);

        _server.Administrators = null;
        Assert.Null(await cell.ListAdministratorsAsync("acme", token));
    }

    [Fact]
    public async Task A_usage_day_read_filters_to_the_day_and_returns_the_row_or_null_for_a_404_and_for_no_item_and_throws_for_a_row_of_another_day()
    {
        var cell = Build().Get("vn-1");
        var token = TestContext.Current.CancellationToken;
        var day = new DateOnly(2026, 11, 22);
        _server.UsageDayItems =
        [
            new { day = "2026-11-22", databaseBytes = 11L, fileBytes = 22L, users = (int?)3, applications = (int?)null, emailsSent = 5, connectorCalls = 66L, workItemsRun = 77L },
        ];

        var usage = await cell.GetUsageDayAsync("acme", day, token);

        Assert.Equal(new CellUsageDay(day, 11, 22, 3, null, 5, 66, 77), usage);
        var filter = Uri.EscapeDataString("""{"all":[{"field":"day","op":"eq","value":"2026-11-22"}]}""");
        Assert.Equal($"?filter={filter}&pageSize=1", _server.UsageDayQuery);

        _server.UsageDayItems = [];
        Assert.Null(await cell.GetUsageDayAsync("acme", day, token));

        _server.UsageDayItems = null;
        Assert.Null(await cell.GetUsageDayAsync("acme", day, token));

        _server.UsageDayItems = [new { day = "2026-11-21", databaseBytes = 1L, fileBytes = 1L, users = 1, applications = 1, emailsSent = 1, connectorCalls = 1L, workItemsRun = 1L }];
        var exception = await Assert.ThrowsAsync<CellCallException>(() => cell.GetUsageDayAsync("acme", day, token));
        Assert.Contains("vn-1", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_operator_terms_call_sends_the_documented_body_with_no_key_and_returns_false_for_a_404()
    {
        var cell = Build().Get("vn-1");
        var token = TestContext.Current.CancellationToken;
        var body = new CellOperatorTermsBody(
            new CellOperatorTermsDocument("2026-02", "https://legal.example/en/terms", "https://legal.example/vi/terms", "2026-01"),
            new CellOperatorTermsDocument("2026-01", "https://legal.example/en/dpa", null, null),
            new CellOperatorTermsPrivacy("2026-01", "https://legal.example/en/privacy", "https://legal.example/vi/privacy"));

        Assert.True(await cell.PutOperatorTermsAsync("acme", body, token));

        var sent = System.Text.Json.Nodes.JsonNode.Parse(_server.OperatorTermsBody!)!.AsObject();
        Assert.Equal(
            """{"terms":{"version":"2026-02","urls":{"en":"https://legal.example/en/terms","vi":"https://legal.example/vi/terms"},"accepted":"2026-01"},"dpa":{"version":"2026-01","urls":{"en":"https://legal.example/en/dpa","vi":null},"accepted":null},"privacy":{"version":"2026-01","urls":{"en":"https://legal.example/en/privacy","vi":"https://legal.example/vi/privacy"}}}""",
            sent.ToJsonString());
        Assert.False(sent["privacy"]!.AsObject().ContainsKey("accepted"));

        _server.OperatorTermsStatus = 404;
        Assert.False(await cell.PutOperatorTermsAsync("acme", body, token));

        _server.OperatorTermsStatus = 500;
        var exception = await Assert.ThrowsAsync<CellCallException>(() => cell.PutOperatorTermsAsync("acme", body, token));
        Assert.Equal(500, exception.Status);
    }

    [Fact]
    public async Task An_acceptances_read_parses_every_field_and_returns_null_for_a_404_and_throws_for_a_bad_body_without_quoting_it()
    {
        var cell = Build().Get("vn-1");
        var token = TestContext.Current.CancellationToken;
        var id = Guid.Parse("5c1f0a52-3a4e-4a35-9f58-0d3c7c1a9b11");
        var second = Guid.Parse("6d2f1b63-4b5f-4b46-8a69-1e4d8d2b0c22");
        _server.AcceptanceItems =
        [
            new { id, document = "terms", version = "2026-02", privacyVersion = "2026-01", userId = "user-1", acceptedAt = "2026-12-01T10:15:30+00:00", clientAddress = "203.0.113.7", userAgent = "Agent/1.0" },
            new { id = second, document = "dpa", version = "2026-01", privacyVersion = "2026-01", userId = "user-2", acceptedAt = "2026-12-01T11:00:00+00:00", clientAddress = (string?)null, userAgent = (string?)null },
        ];

        var acceptances = await cell.ListOperatorTermsAcceptancesAsync("acme", token);

        Assert.NotNull(acceptances);
        Assert.Equal(
            new CellOperatorTermsAcceptance(id, "terms", "2026-02", "2026-01", "user-1", new DateTimeOffset(2026, 12, 1, 10, 15, 30, TimeSpan.Zero), System.Net.IPAddress.Parse("203.0.113.7"), "Agent/1.0"),
            acceptances[0]);
        Assert.Equal(new CellOperatorTermsAcceptance(second, "dpa", "2026-01", "2026-01", "user-2", new DateTimeOffset(2026, 12, 1, 11, 0, 0, TimeSpan.Zero), null, null), acceptances[1]);

        _server.AcceptanceItems = [];
        Assert.Empty((await cell.ListOperatorTermsAcceptancesAsync("acme", token))!);

        _server.AcceptanceItems = null;
        Assert.Null(await cell.ListOperatorTermsAcceptancesAsync("acme", token));

        object[] bad =
        [
            new { id = Guid.Empty, document = "terms", version = "v", privacyVersion = "p", userId = "u", acceptedAt = "2026-12-01T10:15:30+00:00" },
            new { id, document = "privacy", version = "v", privacyVersion = "p", userId = "u", acceptedAt = "2026-12-01T10:15:30+00:00" },
            new { id, document = "terms", version = " ", privacyVersion = "p", userId = "u", acceptedAt = "2026-12-01T10:15:30+00:00" },
            new { id, document = "terms", version = "v", privacyVersion = "p", userId = "u", acceptedAt = "2026-12-01T10:15:30+00:00", clientAddress = "secret-not-an-address" },
        ];
        foreach (var item in bad)
        {
            _server.AcceptanceItems = [item];
            var exception = await Assert.ThrowsAsync<CellCallException>(() => cell.ListOperatorTermsAcceptancesAsync("acme", token));
            Assert.Contains("vn-1", exception.Message, StringComparison.Ordinal);
            Assert.DoesNotContain("secret-not-an-address", exception.Message, StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task An_administrators_read_answered_with_an_error_throws_with_the_status_and_no_body()
    {
        _server.AdministratorsStatus = 500;
        var cell = Build().Get("vn-1");

        var exception = await Assert.ThrowsAsync<CellCallException>(() => cell.ListAdministratorsAsync("acme", TestContext.Current.CancellationToken));

        Assert.Equal(500, exception.Status);
        Assert.Contains("vn-1", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task After_a_401_the_client_gets_one_new_token_and_sends_the_call_again()
    {
        var clients = Build();
        var cell = clients.Get("vn-1");
        _server.RefuseNext(1);

        var job = await cell.PostAsync("/api/cell/tenants/acme/suspend", new CellOperation("tenant-suspend", Guid.NewGuid()), null, TestContext.Current.CancellationToken);

        Assert.Equal(CellJob.Queued, job.State);
        Assert.Equal(2, _server.TokenCount);
        Assert.Equal("Bearer token-2", Assert.Single(_server.Posts).Authorization);
    }

    [Fact]
    public async Task A_second_401_throws_after_one_retry()
    {
        var clients = Build();
        var cell = clients.Get("vn-1");
        _server.RefuseNext(100);

        var exception = await Assert.ThrowsAsync<CellCallException>(() =>
            cell.PostAsync("/api/cell/tenants/acme/suspend", new CellOperation("tenant-suspend", Guid.NewGuid()), null, TestContext.Current.CancellationToken));

        Assert.Equal(401, exception.Status);
        Assert.Contains("vn-1", exception.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("token-", exception.Message, StringComparison.Ordinal);
        Assert.Equal(2, _server.TokenCount);
        Assert.Empty(_server.Posts);
    }

    [Fact]
    public async Task A_409_titled_this_cell_is_full_sets_the_full_flag()
    {
        _server.ConflictTitle = CellClient.FullTitle;
        var cell = Build().Get("vn-1");

        var exception = await Assert.ThrowsAsync<CellCallException>(() =>
            cell.PostAsync("/api/cell/tenants", new CellOperation("tenant-create", Guid.NewGuid()), new { id = "acme" }, TestContext.Current.CancellationToken));

        Assert.Equal(409, exception.Status);
        Assert.True(exception.CellFull);
        Assert.Contains("vn-1", exception.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(CellClient.FullTitle, exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_409_with_another_title_does_not_set_the_full_flag()
    {
        _server.ConflictTitle = "The tenant id is taken.";
        var cell = Build().Get("vn-1");

        var exception = await Assert.ThrowsAsync<CellCallException>(() =>
            cell.PostAsync("/api/cell/tenants", new CellOperation("tenant-create", Guid.NewGuid()), new { id = "acme" }, TestContext.Current.CancellationToken));

        Assert.Equal(409, exception.Status);
        Assert.False(exception.CellFull);
        Assert.DoesNotContain("The tenant id is taken.", exception.Message, StringComparison.Ordinal);
    }

    private CellClients Build(CellClientOptions? clientOptions = null, ControlPlaneOptions? options = null)
    {
        options ??= Options(_server.InternalUrl, _server.TokenUrl, _server.CertificatePath, _server.KeyPath, _server.CertificateAuthorityPath);
        var services = new ServiceCollection().AddSingleton(options).AddSingleton(clientOptions ?? _fast).AddCellClients(options);
        var provider = services.BuildServiceProvider();
        _providers.Add(provider);
        return provider.GetRequiredService<CellClients>();
    }

    private static ControlPlaneOptions Options(Uri internalUrl, Uri tokenUrl, string certificate, string key, string authority)
    {
        var options = new ControlPlaneOptions
        {
            CellClientCertificate = new CellClientCertificateOptions { Path = certificate, KeyPath = key },
            CellCertificateAuthorityPath = authority,
        };
        options.Cells.Add(new CellOptions { Id = "vn-1", InternalUrl = internalUrl.ToString(), TokenUrl = tokenUrl.ToString(), ClientId = "axis-controlplane" });
        options.CellSecrets["vn-1"] = "cell-secret";
        return options;
    }

    private CellOptions Cell() => new() { Id = "vn-1", InternalUrl = _server.InternalUrl.ToString(), TokenUrl = _server.TokenUrl.ToString(), ClientId = "axis-controlplane" };
}
