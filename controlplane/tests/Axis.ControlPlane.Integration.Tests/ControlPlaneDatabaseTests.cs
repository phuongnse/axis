using System.Net;
using Axis.ControlPlane.Storage;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Axis.ControlPlane.Integration.Tests;

/// <summary>
/// The control plane against a real PostgreSQL. Each test class instance has a database of its own on the run's shared PostgreSQL, because a test drops it.
/// </summary>
public sealed class ControlPlaneDatabaseTests(MailpitFixture mailpit) : IAsyncLifetime
{
    private readonly PostgreSqlFixture _postgreSql = new();
    private string _connectionString = null!;

    public async ValueTask InitializeAsync()
    {
        await _postgreSql.InitializeAsync();
        _connectionString = await PostgreSqlServer.SuperuserConnectionStringAsync(_postgreSql.ConnectionString);
    }

    public async ValueTask DisposeAsync() => await _postgreSql.DisposeAsync();

    [Fact]
    public async Task The_start_applies_the_migrations_and_ready_answers_healthy()
    {
        using var factory = CreateFactory();
        using var client = factory.CreateClient();

        var response = await client.GetAsync("/health/ready", TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("""{"status":"Healthy"}""", await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        var applied = await AppliedMigrationsAsync();
        Assert.Contains(applied, migration => migration.EndsWith("_CreateControlPlaneSchema", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Ready_answers_unhealthy_when_the_database_is_dropped()
    {
        using var factory = CreateFactory();
        using var client = factory.CreateClient();
        var healthy = await client.GetAsync("/health/ready", TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.OK, healthy.StatusCode);

        await PostgreSqlServer.DropDatabaseAsync(new NpgsqlConnectionStringBuilder(_connectionString).Database!, TestContext.Current.CancellationToken);

        var response = await client.GetAsync("/health/ready", TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("""{"status":"Unhealthy"}""", await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));

        var live = await client.GetAsync("/health/live", TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.OK, live.StatusCode);
    }

    [Fact]
    public async Task Ready_answers_unhealthy_when_the_mail_relay_does_not_accept_a_connection_and_live_stays_healthy()
    {
        using var factory = CreateFactory(mailPort: 1);
        using var client = factory.CreateClient();

        var response = await client.GetAsync("/health/ready", TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("""{"status":"Unhealthy"}""", await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        var live = await client.GetAsync("/health/live", TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.OK, live.StatusCode);
    }

    private string ConnectionString => $"{_connectionString};Timeout=2;Command Timeout=2";

    private WebApplicationFactory<Program> CreateFactory(int? mailPort = null)
    {
        var host = mailpit.SmtpHostAsync().GetAwaiter().GetResult();
        var port = mailPort ?? mailpit.SmtpPortAsync().GetAwaiter().GetResult();
        return ControlPlaneHost.Create(builder =>
        {
            builder.UseSetting("ControlPlane:Region", "vn");
            builder.UseSetting("ControlPlane:TenantDomain", "vn.example.com");
            builder.UseSetting("ControlPlane:ConnectionString", ConnectionString);
            builder.UseSetting("ControlPlane:MailFrom", "no-reply@vn.example.com");
            builder.UseSetting("ControlPlane:Mail:Host", host);
            builder.UseSetting("ControlPlane:Mail:Port", port.ToString(System.Globalization.CultureInfo.InvariantCulture));
            builder.UseSetting("ControlPlane:Mail:UseTls", "false");
        });
    }

    private async Task<IReadOnlyList<string>> AppliedMigrationsAsync()
    {
        var options = new DbContextOptionsBuilder<ControlPlaneDbContext>()
            .UseNpgsql(new NpgsqlConnectionStringBuilder(ConnectionString) { Pooling = false }.ConnectionString)
            .Options;
        await using var context = new ControlPlaneDbContext(options);
        return [.. await context.Database.GetAppliedMigrationsAsync(TestContext.Current.CancellationToken)];
    }
}
