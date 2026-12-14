using System.Net;
using System.Text.Json;
using Axis.Configuration.Tests;
using Axis.Server.Tests;
using Axis.Tenancy;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Axis.Integration.Tests;

/// <summary>
/// <c>GET /api/tenant/usage</c> answers an administrator the tenant's quotas with their use and its day rows of the last 30
/// days, or of a range of days when it is asked for one. The server reads the users from the real <c>axis</c> realm and the usage
/// from a real platform database. The test host treats the role <c>author</c> as the administrator role, and <see cref="StorageQuotaHost.InCell"/> makes it part of a cell.
/// </summary>
public sealed class TenantUsageRouteTests(KeycloakFixture keycloak) : IAsyncLifetime
{
    private const string HostA = StudioPublishTests.HostA;

    private const long StorageLimit = 1_000_000;

    private readonly PostgreSqlFixture _database = new();

    // The host's clock. It stays at the time the test started, so the route and the test agree on today.
    private readonly ManualClock _clock = new();

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync() => await _database.InitializeAsync();

    public async ValueTask DisposeAsync() => await _database.DisposeAsync();

    [Fact]
    public async Task An_administrator_gets_every_quota_with_its_use_and_only_the_tenants_own_days_of_the_last_30()
    {
        using var folder = StudioPublishTests.NewFolder();
        var main = await _database.CreateDatabaseAsync("tenant_usage_read", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, main, inCell: true);
        using var author = factory.CreateClient().SignedInAs("author");

        // Creating the client started the server. Seeding the first sample migrates the platform tables.
        await StorageQuotaHost.SeedUsageAsync(main, "a", 100, 20, CancellationToken);
        await StorageQuotaHost.SeedUsageAsync(main, "b", 1, 1, CancellationToken);
        var today = DateOnly.FromDateTime(_clock.GetUtcNow().UtcDateTime);
        await InsertDayAsync(main, "a", today, databaseBytes: 100, fileBytes: 20, emailsSent: 7, connectorCalls: 3, workItemsRun: 5);
        await InsertDayAsync(main, "a", today.AddDays(-3), databaseBytes: 90, fileBytes: 10, emailsSent: 2, connectorCalls: 0, workItemsRun: 1);
        await InsertDayAsync(main, "a", today.AddDays(-40), databaseBytes: 1, fileBytes: 1, emailsSent: 0, connectorCalls: 0, workItemsRun: 0);
        await InsertDayAsync(main, "b", today, databaseBytes: 1, fileBytes: 1, emailsSent: 99, connectorCalls: 99, workItemsRun: 99);
        await InsertCounterAsync(main, "a", today, "emails", 7);
        await InsertCounterAsync(main, "b", today, "emails", 99);
        await InsertCounterAsync(main, "a", today, "packageCpuSeconds", 42);
        await InsertCounterAsync(main, "b", today, "packageCpuSeconds", 99);

        using var usage = await StudioPublishTests.GetJsonAsync(author, "/api/tenant/usage", HostA);

        var quotas = usage.RootElement.GetProperty("quotas");
        Assert.Equal(QuotaKeys.All.Order(StringComparer.Ordinal), quotas.EnumerateObject().Select(quota => quota.Name).Order(StringComparer.Ordinal));
        var storage = quotas.GetProperty(QuotaKeys.Storage);
        Assert.Equal(StorageLimit, storage.GetProperty("limit").GetInt64());
        Assert.Equal(120, storage.GetProperty("used").GetInt64());
        Assert.True(quotas.GetProperty(QuotaKeys.Users).GetProperty("used").GetInt64() > 0);
        Assert.True(quotas.GetProperty(QuotaKeys.Applications).GetProperty("used").GetInt64() > 0);
        Assert.Equal(7, quotas.GetProperty(QuotaKeys.EmailsPerDay).GetProperty("used").GetInt64());
        var packageCpu = quotas.GetProperty(QuotaKeys.PackageCpuSecondsPerDay);
        Assert.Equal(0, packageCpu.GetProperty("limit").GetInt64());
        Assert.Equal(42, packageCpu.GetProperty("used").GetInt64());
        foreach (var key in new[]
        {
            QuotaKeys.ConcurrentImports,
            QuotaKeys.ConcurrentConnectorCalls,
            QuotaKeys.ConcurrentQueries,
            QuotaKeys.WorkerWeight,
        })
        {
            Assert.Equal(JsonValueKind.Null, quotas.GetProperty(key).GetProperty("used").ValueKind);
        }

        // Axis counts no authoring requests, so there is no such quota to list.
        Assert.False(quotas.TryGetProperty("authoringRequests", out _));

        var days = usage.RootElement.GetProperty("days").EnumerateArray().ToList();
        Assert.Equal(2, days.Count);
        Assert.Equal(today.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), days[0].GetProperty("day").GetString());
        Assert.Equal(100, days[0].GetProperty("databaseBytes").GetInt64());
        Assert.Equal(20, days[0].GetProperty("fileBytes").GetInt64());
        Assert.Equal(7, days[0].GetProperty("emailsSent").GetInt32());
        Assert.Equal(3, days[0].GetProperty("connectorCalls").GetInt64());
        Assert.Equal(5, days[0].GetProperty("workItemsRun").GetInt64());
        Assert.Equal(JsonValueKind.Null, days[0].GetProperty("users").ValueKind);
        Assert.Equal(today.AddDays(-3).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), days[1].GetProperty("day").GetString());
        Assert.Equal(90, days[1].GetProperty("databaseBytes").GetInt64());
    }

    [Fact]
    public async Task An_administrator_gets_only_the_tenants_own_days_of_the_range_newest_first()
    {
        using var folder = StudioPublishTests.NewFolder();
        var main = await _database.CreateDatabaseAsync("tenant_usage_range", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, main, inCell: true);
        using var author = factory.CreateClient().SignedInAs("author");

        await StorageQuotaHost.SeedUsageAsync(main, "a", 100, 20, CancellationToken);
        await StorageQuotaHost.SeedUsageAsync(main, "b", 1, 1, CancellationToken);
        var today = Today();
        foreach (var offset in new[] { 0, -3, -10, -40 })
        {
            await InsertDayAsync(main, "a", today.AddDays(offset), databaseBytes: 10, fileBytes: 1, emailsSent: 0, connectorCalls: 0, workItemsRun: 0);
        }

        await InsertDayAsync(main, "b", today.AddDays(-5), databaseBytes: 1, fileBytes: 1, emailsSent: 99, connectorCalls: 99, workItemsRun: 99);

        using var usage = await StudioPublishTests.GetJsonAsync(
            author, $"/api/tenant/usage?from={Iso(today.AddDays(-12))}&to={Iso(today.AddDays(-2))}", HostA);

        Assert.Equal(
            [Iso(today.AddDays(-3)), Iso(today.AddDays(-10))],
            usage.RootElement.GetProperty("days").EnumerateArray().Select(day => day.GetProperty("day").GetString()));
    }

    // One server for every case: a theory would start a server and a Keycloak realm for each.
    [Fact]
    public async Task A_bad_range_answers_400_problem_details_and_the_oldest_kept_day_answers_200()
    {
        using var folder = StudioPublishTests.NewFolder();
        var main = await _database.CreateDatabaseAsync("tenant_usage_bad_range", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, main, inCell: true);
        using var author = factory.CreateClient().SignedInAs("author");
        await StorageQuotaHost.SeedUsageAsync(main, "a", 100, 20, CancellationToken);
        var today = Today();
        await InsertDayAsync(main, "a", today.AddMonths(-13), databaseBytes: 10, fileBytes: 1, emailsSent: 0, connectorCalls: 0, workItemsRun: 0);

        foreach (var query in new[]
        {
            $"?from={Iso(today)}",
            $"?to={Iso(today)}",
            $"?from=2026-02-30&to={Iso(today)}",
            $"?from=not-a-date&to={Iso(today)}",
            "?from=&to=",
            $"?from={Iso(today)}&to={Iso(today.AddDays(-1))}",
            $"?from={Iso(today.AddMonths(-13).AddDays(-1))}&to={Iso(today)}",
            $"?from={Iso(today)}&to={Iso(today.AddDays(1))}",
        })
        {
            using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Get, $"/api/tenant/usage{query}", HostA);

            Assert.True(HttpStatusCode.BadRequest == response.StatusCode, query);
            Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        }

        using var oldest = await StudioPublishTests.GetJsonAsync(
            author, $"/api/tenant/usage?from={Iso(today.AddMonths(-13))}&to={Iso(today)}", HostA);
        Assert.Equal(
            [Iso(today.AddMonths(-13))],
            oldest.RootElement.GetProperty("days").EnumerateArray().Select(day => day.GetProperty("day").GetString()));
    }

    [Fact]
    public async Task A_person_without_the_administrator_role_gets_403_and_nobody_signed_in_gets_401_whatever_the_range()
    {
        using var folder = StudioPublishTests.NewFolder();
        var main = await _database.CreateDatabaseAsync("tenant_usage_denied", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, main, inCell: true);
        using var requester = factory.CreateClient().SignedInAs("requester");
        using var nobody = factory.CreateClient();

        using var forbidden = await StudioPublishTests.SendAsync(requester, HttpMethod.Get, "/api/tenant/usage", HostA);
        using var unauthorized = await StudioPublishTests.SendAsync(nobody, HttpMethod.Get, "/api/tenant/usage", HostA);
        var badRange = $"/api/tenant/usage?from={Iso(Today())}&to={Iso(Today().AddDays(-1))}";
        using var forbiddenRange = await StudioPublishTests.SendAsync(requester, HttpMethod.Get, badRange, HostA);
        using var unauthorizedRange = await StudioPublishTests.SendAsync(nobody, HttpMethod.Get, badRange, HostA);

        Assert.Equal(HttpStatusCode.Forbidden, forbidden.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthorized.StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, forbiddenRange.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, unauthorizedRange.StatusCode);
    }

    [Fact]
    public async Task An_administrator_gets_404_on_a_host_outside_a_cell()
    {
        using var folder = StudioPublishTests.NewFolder();
        var main = await _database.CreateDatabaseAsync("tenant_usage_no_cell", CancellationToken);
        await using var factory = await NewFactoryAsync(folder.Path, main, inCell: false);
        using var author = factory.CreateClient().SignedInAs("author");

        using var response = await StudioPublishTests.SendAsync(author, HttpMethod.Get, "/api/tenant/usage", HostA);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    private DateOnly Today() => DateOnly.FromDateTime(_clock.GetUtcNow().UtcDateTime);

    private static string Iso(DateOnly day) => day.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);

    // A server whose tenant "a" signs in at the real axis realm and holds the secret of its axis-users client.
    private async Task<Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program>> NewFactoryAsync(string folder, string main, bool inCell)
    {
        var authority = await keycloak.StartAsync();
        return StudioPublishTests.NewFactory(folder, [("a", HostA, main)]).WithWebHostBuilder(builder =>
        {
            builder.ConfigureTestServices(services => services.AddSingleton<TimeProvider>(_clock));
            builder.UseSetting("Tenants:a:Oidc:Authority", authority.ToString());
            builder.UseSetting("Tenants:a:Oidc:UsersClientSecret", KeycloakFixture.UsersClientSecret);
            builder.UseSetting("Users:AdministratorRole", "author");
            if (inCell)
            {
                builder.InCell(StorageLimit);
            }
        });
    }

    private static async Task InsertDayAsync(
        string connectionString, string tenant, DateOnly day, long databaseBytes, long fileBytes, int emailsSent, long connectorCalls, long workItemsRun)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO platform.tenant_usage (tenant_id, day, database_bytes, file_bytes, emails_sent, connector_calls, work_items_run)
            VALUES (@tenant, @day, @database, @files, @emails, @calls, @items)
            """,
            connection);
        command.Parameters.AddWithValue("tenant", tenant);
        command.Parameters.AddWithValue("day", day);
        command.Parameters.AddWithValue("database", databaseBytes);
        command.Parameters.AddWithValue("files", fileBytes);
        command.Parameters.AddWithValue("emails", emailsSent);
        command.Parameters.AddWithValue("calls", connectorCalls);
        command.Parameters.AddWithValue("items", workItemsRun);
        await command.ExecuteNonQueryAsync(CancellationToken);
    }

    private static async Task InsertCounterAsync(string connectionString, string tenant, DateOnly day, string counter, long value)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync(CancellationToken);
        await using var command = new NpgsqlCommand(
            "INSERT INTO platform.tenant_daily_counters (tenant_id, day, counter, value) VALUES (@tenant, @day, @counter, @value)",
            connection);
        command.Parameters.AddWithValue("tenant", tenant);
        command.Parameters.AddWithValue("day", day);
        command.Parameters.AddWithValue("counter", counter);
        command.Parameters.AddWithValue("value", value);
        await command.ExecuteNonQueryAsync(CancellationToken);
    }
}
