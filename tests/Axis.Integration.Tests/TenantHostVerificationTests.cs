using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Axis.Admin;
using Axis.Server.Tests;
using Axis.Tenancy.Realms;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Npgsql;
using static Axis.Server.Tests.Polling;

namespace Axis.Integration.Tests;

/// <summary>
/// The publisher checks the pending requests of <c>platform.tenant_host_requests</c> against DNS, here a fake resolver. A record that
/// holds the token adds the host to the tenant, writes the realm's redirect addresses in a real Keycloak and makes the request
/// <c>verified</c>. A request past its seven days becomes <c>expired</c>. A wrong token leaves the request <c>pending</c>. A host
/// that the tenant already holds is not added twice, and a host that another tenant holds stays pending. The certificate of a verified
/// host is written, here by a fake writer, then its route, here by a fake writer too, before the request is marked. A failed write leaves
/// the request pending. A blank route service writes no route, and a route service that the pod cannot reach stops the publisher. A
/// request that a tenant administrator made through <c>POST /api/tenant/hosts</c> is verified the same way, and its <c>tenant host verify</c>
/// record names the administrator, see <c>docs/reference/tenant-lifecycle.md#hosts-by-a-tenant-administrator</c>.
/// </summary>
public sealed class TenantHostVerificationTests(KeycloakFixture keycloak, PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>, IAsyncLifetime
{
    private const string Token = "verification-token";

    private readonly HttpClientHandler _handler = new();
    private readonly List<string> _realms = [];
    private Uri _baseAddress = null!;

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync() => _baseAddress = await keycloak.BaseAddressAsync();

    public async ValueTask DisposeAsync()
    {
        using var http = new HttpClient(_handler, disposeHandler: false);
        var token = await MasterTokenAsync(http);
        foreach (var realm in _realms)
        {
            using var request = new HttpRequestMessage(HttpMethod.Delete, new Uri(_baseAddress, $"admin/realms/{realm}"));
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            using var response = await http.SendAsync(request, CancellationToken);
            Assert.True(response.IsSuccessStatusCode || response.StatusCode == HttpStatusCode.NotFound,
                $"{response.RequestMessage?.Method} {response.RequestMessage?.RequestUri} returned {(int)response.StatusCode} {response.StatusCode}.");
        }

        _handler.Dispose();
    }

    [Fact]
    public async Task A_record_with_the_token_adds_the_host_to_the_tenant_and_the_realm_and_verifies_the_request()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var id = await CreateTenantAsync(scenario);
        var host = $"shop-{id}.example.test";
        await RequestAsync(scenario, id, host, expired: false);
        var resolver = new FakeDnsResolver { [$"_axis-verify.{host}"] = [Token] };
        var certificates = new FakeCertificateWriter();
        var routes = new FakeRouteWriter();

        // A probe request with no record is checked after the host is verified, so a later round has run by then.
        var probe = $"probe-{id}.example.test";
        var probed = false;
        var result = await RunPublisherUntilAsync(
            scenario,
            resolver,
            certificates,
            async () =>
            {
                var hostState = await StateAsync(scenario, id, host);
                if (hostState == "verified" && !probed)
                {
                    await RequestAsync(scenario, id, probe, expired: false);
                    probed = true;
                }

                return (Host: hostState, Probe: hostState == "verified" && await CheckedAsync(scenario, id, probe));
            },
            value => value.Host == "verified" && value.Probe,
            routes: routes);

        result.AssertExit(0);
        Assert.Contains($"{id} host verified: {host}", result.Output);
        Assert.Equal([(id, host)], certificates.Writes);
        Assert.Equal([(id, host)], routes.Writes);
        Assert.Contains(host, await scenario.HostsAsync(id));
        AssertAddresses(await PlatformClientAsync(id), $"{id}.example.test", host);
        var record = Assert.Single(await scenario.AuditRecordsAsync(), record => record.Command == "tenant host verify");
        Assert.Equal(id, record.TenantId);
        Assert.Equal([$"host:{host}"], record.Changed);
        Assert.Equal("operator-1", await TextAsync(scenario, "SELECT actor FROM platform.audit_records WHERE command = 'tenant host verify'"));

        // The publisher adds the host, so the tenant directory records the platform itself, never the operator who asked.
        Assert.Equal("system", await TextAsync(scenario, $"SELECT updated_by FROM platform.tenants WHERE id = '{id}'"));
        await using var server = AdminScenario.CreateServer(scenario.Platform);
        Assert.NotEqual(HttpStatusCode.NotFound, await StatusAsync(server, host));
    }

    [Fact]
    public async Task A_request_made_through_the_administrators_route_is_verified_with_the_administrator_as_the_records_actor()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var id = await CreateTenantAsync(scenario);
        var host = $"shop-{id}.example.test";
        const string role = "tenant-administrator";
        await using var server = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseTestPlatform(scenario.Platform);
            builder.UseSetting("Tenancy:Source", "directory");
            builder.UseSetting("Cell:Id", "test-1");
            builder.UseSetting("Cell:Region", "test");
            builder.UseSetting("Cell:TenantDomain", "example.test");
            builder.UseSetting("Users:AdministratorRole", role);
            builder.UseTestAuthentication(new TestIdentity("admin-1", "Admin", role));
        });
        using var client = server.CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri($"http://{id}.example.test") })
            .SignedInAs("admin-1");
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri("/api/tenant/hosts", UriKind.Relative))
        {
            Content = JsonContent.Create(new { host }),
        };
        request.Headers.Add("X-Axis-Csrf", "1");

        using var response = await client.SendAsync(request, CancellationToken);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var token = (await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken)).GetProperty("token").GetString()!;
        var resolver = new FakeDnsResolver { [$"_axis-verify.{host}"] = [token] };
        var result = await RunPublisherUntilAsync(
            scenario, resolver, new FakeCertificateWriter(), () => StateAsync(scenario, id, host), state => state == "verified");

        result.AssertExit(0);
        Assert.Contains(host, await scenario.HostsAsync(id));
        Assert.Equal("admin-1", await TextAsync(scenario, $"SELECT actor FROM platform.tenant_host_requests WHERE tenant_id = '{id}' AND host = '{host}'"));
        var record = Assert.Single(await scenario.AuditRecordsAsync(), record => record.Command == "tenant host verify");
        Assert.Equal(id, record.TenantId);
        Assert.Equal([$"host:{host}"], record.Changed);
        Assert.Equal("admin-1", await TextAsync(scenario, "SELECT actor FROM platform.audit_records WHERE command = 'tenant host verify'"));
    }

    [Fact]
    public async Task A_pending_request_past_its_seven_days_expires_without_a_lookup_and_its_host_answers_404()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var id = await CreateTenantAsync(scenario);
        var host = $"late-{id}.example.test";
        await RequestAsync(scenario, id, host, expired: true);
        var resolver = new FakeDnsResolver { [$"_axis-verify.{host}"] = [Token] };
        var certificates = new FakeCertificateWriter();
        var routes = new FakeRouteWriter();

        var result = await RunPublisherUntilAsync(scenario, resolver, certificates, () => StateAsync(scenario, id, host), state => state == "expired", routes: routes);

        result.AssertExit(0);
        Assert.Contains($"{id} host expired: {host}", result.Output);
        Assert.Empty(resolver.Names);
        Assert.Empty(certificates.Writes);
        Assert.Empty(routes.Writes);
        Assert.DoesNotContain(host, await scenario.HostsAsync(id));
        await using var server = AdminScenario.CreateServer(scenario.Platform);
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(server, host));
    }

    [Fact]
    public async Task A_record_with_a_wrong_token_or_no_record_or_a_failed_lookup_leaves_the_request_pending_and_its_host_answers_404()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var id = await CreateTenantAsync(scenario);
        var wrong = $"wrong-{id}.example.test";
        var none = $"none-{id}.example.test";
        var broken = $"broken-{id}.example.test";
        foreach (var host in new[] { wrong, none, broken })
        {
            await RequestAsync(scenario, id, host, expired: false);
        }

        var resolver = new FakeDnsResolver { [$"_axis-verify.{wrong}"] = ["another-token"], FailFor = $"_axis-verify.{broken}" };
        var certificates = new FakeCertificateWriter();
        var routes = new FakeRouteWriter();

        var result = await RunPublisherUntilAsync(
            scenario,
            resolver,
            certificates,
            async () => (Wrong: await CheckedAsync(scenario, id, wrong), None: await CheckedAsync(scenario, id, none), Broken: await CheckedAsync(scenario, id, broken)),
            value => value.Wrong && value.None && value.Broken,
            routes: routes);

        result.AssertExit(0);
        foreach (var host in new[] { wrong, none, broken })
        {
            Assert.Equal("pending", await StateAsync(scenario, id, host));
        }

        Assert.Contains($"{id} host check failed: The lookup failed.", result.Output);
        Assert.Empty(certificates.Writes);
        Assert.Empty(routes.Writes);
        Assert.Equal([$"{id}.example.test"], await scenario.HostsAsync(id));
        Assert.DoesNotContain(await scenario.AuditRecordsAsync(), record => record.Command == "tenant host verify");
        await using var server = AdminScenario.CreateServer(scenario.Platform);
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(server, wrong));
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(server, none));
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(server, broken));
    }

    [Fact]
    public async Task A_host_that_the_tenant_holds_is_verified_without_a_second_audit_record_and_a_host_of_another_tenant_stays_pending()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var id = await CreateTenantAsync(scenario);
        var other = await CreateTenantAsync(scenario);
        var held = $"{id}.example.test";
        var taken = $"{other}.example.test";
        await RequestAsync(scenario, id, held, expired: false);
        await RequestAsync(scenario, id, taken, expired: false);
        var resolver = new FakeDnsResolver { [$"_axis-verify.{held}"] = [Token], [$"_axis-verify.{taken}"] = [Token] };
        var certificates = new FakeCertificateWriter();
        var before = (await scenario.AuditRecordsAsync()).Count(record => record.Command == "tenant host verify");

        var result = await RunPublisherUntilAsync(
            scenario,
            resolver,
            certificates,
            async () => (Held: await StateAsync(scenario, id, held), Taken: await CheckedAsync(scenario, id, taken)),
            value => value.Held == "verified" && value.Taken);

        result.AssertExit(0);
        Assert.Equal([(id, held)], certificates.Writes);
        Assert.Equal(0, before);
        Assert.Equal(0, (await scenario.AuditRecordsAsync()).Count(record => record.Command == "tenant host verify"));
        Assert.Equal("pending", await StateAsync(scenario, id, taken));
        Assert.Equal([held], await scenario.HostsAsync(id));
        Assert.Equal([taken], await scenario.HostsAsync(other));
    }

    [Fact]
    public async Task A_blank_certificate_issuer_still_verifies_the_host_and_writes_no_certificate()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var id = await CreateTenantAsync(scenario);
        var host = $"plain-{id}.example.test";
        await RequestAsync(scenario, id, host, expired: false);
        var resolver = new FakeDnsResolver { [$"_axis-verify.{host}"] = [Token] };
        var certificates = new FakeCertificateWriter();

        var result = await RunPublisherUntilAsync(
            scenario,
            resolver,
            certificates,
            () => StateAsync(scenario, id, host),
            state => state == "verified",
            issuer: " ");

        result.AssertExit(0);
        Assert.Contains($"{id} host verified: {host}", result.Output);
        Assert.Empty(certificates.Writes);
    }

    [Fact]
    public async Task A_failed_certificate_write_leaves_the_request_pending_and_writes_a_certificate_failed_line()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var id = await CreateTenantAsync(scenario);
        var host = $"cert-{id}.example.test";
        await RequestAsync(scenario, id, host, expired: false);
        var resolver = new FakeDnsResolver { [$"_axis-verify.{host}"] = [Token] };
        var certificates = new FakeCertificateWriter { Fail = true };

        var result = await RunPublisherUntilAsync(
            scenario,
            resolver,
            certificates,
            async () => (Writes: certificates.Writes.Count, Checked: await CheckedAsync(scenario, id, host)),
            value => value.Writes > 0 && value.Checked);

        result.AssertExit(0);
        Assert.Equal("pending", await StateAsync(scenario, id, host));
        Assert.Contains($"{id} certificate failed: HttpRequestException", result.Output);
        Assert.DoesNotContain($"{id} host verified: {host}", result.Output);
    }

    [Fact]
    public async Task A_blank_route_service_still_verifies_the_host_and_writes_no_route()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var id = await CreateTenantAsync(scenario);
        var host = $"noroute-{id}.example.test";
        await RequestAsync(scenario, id, host, expired: false);
        var resolver = new FakeDnsResolver { [$"_axis-verify.{host}"] = [Token] };
        var routes = new FakeRouteWriter();

        var result = await RunPublisherUntilAsync(
            scenario,
            resolver,
            new FakeCertificateWriter(),
            () => StateAsync(scenario, id, host),
            state => state == "verified",
            routes: routes,
            routeService: " ");

        result.AssertExit(0);
        Assert.Contains($"{id} host verified: {host}", result.Output);
        Assert.Empty(routes.Writes);
    }

    [Fact]
    public async Task A_failed_route_write_leaves_the_request_pending_and_writes_a_route_failed_line()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var id = await CreateTenantAsync(scenario);
        var host = $"route-{id}.example.test";
        await RequestAsync(scenario, id, host, expired: false);
        var resolver = new FakeDnsResolver { [$"_axis-verify.{host}"] = [Token] };
        var certificates = new FakeCertificateWriter();
        var routes = new FakeRouteWriter { Fail = true };

        var result = await RunPublisherUntilAsync(
            scenario,
            resolver,
            certificates,
            async () => (Writes: routes.Writes.Count, Checked: await CheckedAsync(scenario, id, host)),
            value => value.Writes > 0 && value.Checked,
            routes: routes);

        result.AssertExit(0);
        Assert.Equal("pending", await StateAsync(scenario, id, host));
        Assert.Contains($"{id} route failed: HttpRequestException", result.Output);
        Assert.DoesNotContain($"{id} host verified: {host}", result.Output);
    }

    [Fact]
    public async Task A_route_service_without_a_service_account_stops_the_publisher_with_exit_2_and_names_the_setting()
    {
        Assert.SkipWhen(Environment.GetEnvironmentVariable("KUBERNETES_SERVICE_HOST") is not null, "The test host runs in a cluster.");
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var settings = Settings();
        settings["Cell:HostRouteService"] = "axis-server";

        var result = await scenario.RunAsync(["publisher"], extra: settings, identityProvider: _handler);

        result.AssertExit(2);
        Assert.Empty(result.Output);
        var message = Assert.Single(result.Error);
        Assert.Contains("Cell:HostRouteService", message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("not-json")]
    [InlineData("[]")]
    [InlineData("{\"a\":1}")]
    public async Task Route_annotations_that_are_not_a_json_object_of_strings_stop_the_publisher_with_exit_2_and_name_the_setting(string value)
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var settings = Settings();
        settings["Cell:HostRouteService"] = "axis-server";
        settings["Cell:HostRouteAnnotations"] = value;

        // The fake writer stands in for the cluster, so the annotations are read first.
        var result = await scenario.RunAsync(["publisher"], extra: settings, identityProvider: _handler, routeWriter: new FakeRouteWriter());

        result.AssertExit(2);
        Assert.Empty(result.Output);
        var message = Assert.Single(result.Error);
        Assert.Contains("Cell:HostRouteAnnotations", message, StringComparison.Ordinal);
        Assert.DoesNotContain(value, message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_certificate_issuer_without_a_service_account_stops_the_publisher_with_exit_2_and_names_the_setting()
    {
        Assert.SkipWhen(Environment.GetEnvironmentVariable("KUBERNETES_SERVICE_HOST") is not null, "The test host runs in a cluster.");
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var settings = Settings();
        settings["Cell:HostCertificateIssuer"] = "axis-tenant-hosts";

        var result = await scenario.RunAsync(["publisher"], extra: settings, identityProvider: _handler);

        result.AssertExit(2);
        Assert.Empty(result.Output);
        var message = Assert.Single(result.Error);
        Assert.Contains("Cell:HostCertificateIssuer", message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("00:00:00")]
    [InlineData("-00:00:05")]
    [InlineData("soon")]
    public async Task A_check_interval_that_is_not_a_positive_time_span_stops_the_publisher_with_exit_2_and_names_the_setting(string value)
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var settings = Settings();
        settings["Cell:HostCheckInterval"] = value;

        var result = await scenario.RunAsync(["publisher"], extra: settings, identityProvider: _handler);

        result.AssertExit(2);
        Assert.Empty(result.Output);
        var message = Assert.Single(result.Error);
        Assert.Contains("Cell:HostCheckInterval", message, StringComparison.Ordinal);
        Assert.DoesNotContain($"'{value}'", message, StringComparison.Ordinal);
    }

    private Dictionary<string, string?> Settings() => new()
    {
        ["Tenancy:Source"] = "directory",
        ["IdentityProvider:Url"] = _baseAddress.ToString(),
        ["IdentityProvider:AdminClientId"] = KeycloakFixture.AdminClientId,
        ["IdentityProvider:AdminClientSecret"] = KeycloakFixture.AdminClientSecret,
    };

    // Creates the tenant with one host and its realm in the real Keycloak.
    private async Task<string> CreateTenantAsync(AdminScenario scenario)
    {
        var id = scenario.NewTenantId();
        _realms.Add(id);
        var created = await scenario.RunAsync(AdminScenario.CreateArgs(id, $"{id}.example.test"), identityProvider: _handler, extra: Settings());
        created.AssertExit(0);
        return id;
    }

    // Runs the publisher with a one second check interval until the read meets the condition, then stops it and returns its result.
    // A time-out names the last value the read saw, such as the host's state.
    private async Task<AdminResult> RunPublisherUntilAsync<T>(
        AdminScenario scenario,
        FakeDnsResolver resolver,
        FakeCertificateWriter certificates,
        Func<Task<T>> read,
        Func<T, bool> until,
        string issuer = "axis-tenant-hosts",
        FakeRouteWriter? routes = null,
        string routeService = "axis-server")
    {
        var settings = Settings();
        settings["Cell:HostCheckInterval"] = "00:00:01";
        settings["Cell:HostCertificateIssuer"] = issuer;
        settings["Cell:HostRouteService"] = routeService;
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(CancellationToken);
        var run = scenario.RunAsync(["publisher"], stop: stop, extra: settings, identityProvider: _handler, dnsResolver: resolver, certificateWriter: certificates, routeWriter: routes ?? new FakeRouteWriter());
        try
        {
            var last = await WaitForAsync(read, value => run.IsCompleted || until(value), "The publisher did not check the host request in time.", TimeSpan.FromSeconds(120));
            Assert.True(until(last), "The publisher ended before the check.");
        }
        finally
        {
            await stop.CancelAsync();
        }

        return await run;
    }

    private static async Task RequestAsync(AdminScenario scenario, string tenant, string host, bool expired) =>
        await PostgreSqlServer.AdminScalarAsync(
            scenario.Platform,
            $"""
            INSERT INTO platform.tenant_host_requests (tenant_id, host, requested_at, token, state, expires_at, actor)
            VALUES ('{tenant}', '{host}', now() - interval '8 days', '{Token}', 'pending',
                    now() {(expired ? "- interval '1 day'" : "+ interval '7 days'")}, 'operator-1')
            """,
            CancellationToken);

    private static async Task<string> StateAsync(AdminScenario scenario, string tenant, string host) =>
        await TextAsync(scenario, $"SELECT state FROM platform.tenant_host_requests WHERE tenant_id = '{tenant}' AND host = '{host}'");

    private static async Task<bool> CheckedAsync(AdminScenario scenario, string tenant, string host) =>
        (bool)(await PostgreSqlServer.AdminScalarAsync(
            scenario.Platform,
            $"SELECT checked_at IS NOT NULL FROM platform.tenant_host_requests WHERE tenant_id = '{tenant}' AND host = '{host}'",
            CancellationToken))!;

    private static async Task<string> TextAsync(AdminScenario scenario, string sql) =>
        (string)(await PostgreSqlServer.AdminScalarAsync(scenario.Platform, sql, CancellationToken))!;

    // A server that starts after the check reads the tenant directory as it is then.
    private static async Task<HttpStatusCode> StatusAsync(WebApplicationFactory<Program> server, string host)
    {
        using var client = server.CreateClient(new WebApplicationFactoryClientOptions { HandleCookies = false, AllowAutoRedirect = false });
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri("/api/me", UriKind.Relative));
        request.Headers.Host = host;
        using var response = await client.SendAsync(request, CancellationToken);
        return response.StatusCode;
    }

    // The client holds exactly the addresses of the hosts, in ordinal order.
    private static void AssertAddresses(JsonElement client, params string[] hosts)
    {
        var (redirectUris, webOrigins, postLogout) = RealmSync.PlatformAddresses(hosts);
        string[] Read(string name) => [.. client.GetProperty(name).EnumerateArray().Select(item => item.GetString()!).Order(StringComparer.Ordinal)];
        var attribute = RealmClientProfile.ReadAttributes(client).GetValueOrDefault("post.logout.redirect.uris", "");
        Assert.Equal(redirectUris, Read("redirectUris"));
        Assert.Equal(webOrigins, Read("webOrigins"));
        string[] actualPostLogout = [.. attribute.Split("##", StringSplitOptions.RemoveEmptyEntries).Order(StringComparer.Ordinal)];
        Assert.Equal(postLogout, actualPostLogout);
    }

    // The client as the admin API shows it, read with the master realm's admin client.
    private async Task<JsonElement> PlatformClientAsync(string realm)
    {
        using var http = new HttpClient(_handler, disposeHandler: false);
        var token = await MasterTokenAsync(http);
        var clientId = RealmClientProfile.PlatformClientId;
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(_baseAddress, $"admin/realms/{realm}/clients?clientId={clientId}"));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        using var response = await http.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken)).EnumerateArray().Single(client => client.GetProperty("clientId").GetString() == clientId);
    }

    private async Task<string> MasterTokenAsync(HttpClient http)
    {
        using var content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = KeycloakFixture.AdminClientId,
            ["client_secret"] = KeycloakFixture.AdminClientSecret,
        });
        using var response = await http.PostAsync(new Uri(_baseAddress, "realms/master/protocol/openid-connect/token"), content, CancellationToken);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(CancellationToken);
        return body.GetProperty("access_token").GetString()!;
    }

    // Answers from a dictionary of name to values. A name with no entry has no record, and FailFor throws.
    private sealed class FakeDnsResolver : IDnsTxtResolver
    {
        private readonly Dictionary<string, string[]> _records = [];
        private readonly List<string> _names = [];

        public string? FailFor { get; init; }

        public string[] this[string name]
        {
            set => _records[name] = value;
        }

        public IReadOnlyList<string> Names
        {
            get
            {
                lock (_names)
                {
                    return [.. _names];
                }
            }
        }

        public Task<IReadOnlyList<string>> ResolveAsync(string name, CancellationToken cancellationToken)
        {
            lock (_names)
            {
                _names.Add(name);
            }

            if (name == FailFor)
            {
                throw new InvalidOperationException("The lookup failed.");
            }

            return Task.FromResult<IReadOnlyList<string>>(_records.GetValueOrDefault(name) ?? []);
        }
    }

    // Records each write, and throws when Fail is set. The record comes first, so a failed write is counted too.
    private sealed class FakeCertificateWriter : ICertificateWriter
    {
        private readonly List<(string Tenant, string Host)> _writes = [];

        public bool Fail { get; init; }

        public IReadOnlyList<(string Tenant, string Host)> Writes
        {
            get
            {
                lock (_writes)
                {
                    return [.. _writes];
                }
            }
        }

        public Task WriteAsync(string tenantId, string host, CancellationToken cancellationToken)
        {
            lock (_writes)
            {
                _writes.Add((tenantId, host));
            }

            return Fail ? throw new HttpRequestException("The write failed.") : Task.CompletedTask;
        }

        public Task DeleteAsync(string host, CancellationToken cancellationToken) => Task.CompletedTask;
    }

    // Records each write, and throws when Fail is set. The record comes first, so a failed write is counted too.
    private sealed class FakeRouteWriter : IRouteWriter
    {
        private readonly List<(string Tenant, string Host)> _writes = [];

        public bool Fail { get; init; }

        public IReadOnlyList<(string Tenant, string Host)> Writes
        {
            get
            {
                lock (_writes)
                {
                    return [.. _writes];
                }
            }
        }

        public Task WriteAsync(string tenantId, string host, CancellationToken cancellationToken)
        {
            lock (_writes)
            {
                _writes.Add((tenantId, host));
            }

            return Fail ? throw new HttpRequestException("The write failed.") : Task.CompletedTask;
        }

        public Task DeleteAsync(string host, CancellationToken cancellationToken) => throw new NotSupportedException("The verification never deletes a route.");
    }
}
