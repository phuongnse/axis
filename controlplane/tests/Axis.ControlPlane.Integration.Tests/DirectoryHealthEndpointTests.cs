using System.Globalization;
using System.Net;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.Logging;
using Npgsql;

namespace Axis.ControlPlane.Integration.Tests;

/// <summary>
/// The ready check of the control plane against a real region directory, see docs/reference/control-plane.md#health-and-telemetry.
/// Each test class instance has a control plane database and a directory database of its own on the run's shared PostgreSQL, because a test drops the directory's.
/// </summary>
public sealed class DirectoryHealthEndpointTests(MailpitFixture mailpit) : IAsyncLifetime
{
    private readonly PostgreSqlFixture _postgreSql = new();
    private string _controlPlane = null!;
    private string _directory = null!;
    private readonly LogCollector _logs = new();

    public async ValueTask InitializeAsync()
    {
        await _postgreSql.InitializeAsync();
        _controlPlane = await PostgreSqlServer.SuperuserConnectionStringAsync(_postgreSql.ConnectionString);
        _directory = await ControlPlaneDatabase.CreateAsync(_postgreSql, "directory", TestContext.Current.CancellationToken);
    }

    public async ValueTask DisposeAsync() => await _postgreSql.DisposeAsync();

    [Fact]
    public async Task Ready_answers_unhealthy_when_the_directory_is_dropped_and_names_the_directory_check_in_the_logs()
    {
        using var factory = CreateFactory();
        using var client = factory.CreateClient();
        var healthy = await client.GetAsync("/health/ready", TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.OK, healthy.StatusCode);
        Assert.Equal("""{"status":"Healthy"}""", await healthy.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));

        await PostgreSqlServer.DropDatabaseAsync(new NpgsqlConnectionStringBuilder(_directory).Database!, TestContext.Current.CancellationToken);

        var response = await client.GetAsync("/health/ready", TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("""{"status":"Unhealthy"}""", await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        var live = await client.GetAsync("/health/live", TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.OK, live.StatusCode);

        Assert.Contains(_logs.Entries, entry =>
            entry.Level == LogLevel.Error
            && entry.Message.Contains("directory", StringComparison.Ordinal)
            && entry.Message.Contains("The region directory database is unreachable.", StringComparison.Ordinal));
        Assert.DoesNotContain(_logs.Entries, entry => entry.Message.Contains("The control plane database is unreachable.", StringComparison.Ordinal));
    }

    private WebApplicationFactory<Program> CreateFactory()
    {
        var host = mailpit.SmtpHostAsync().GetAwaiter().GetResult();
        var port = mailpit.SmtpPortAsync().GetAwaiter().GetResult();
        var directoryConnectionString = new NpgsqlConnectionStringBuilder($"{_directory};Timeout=2;Command Timeout=2")
        {
            Pooling = false,
        }.ConnectionString;
        return ControlPlaneHost.Create(builder =>
        {
            builder.UseSetting("ControlPlane:Region", "vn");
            builder.UseSetting("ControlPlane:TenantDomain", "vn.example.com");
            builder.UseSetting("ControlPlane:ConnectionString", $"{_controlPlane};Timeout=2;Command Timeout=2");
            builder.UseSetting("ControlPlane:DirectoryConnectionString", directoryConnectionString);
            builder.UseSetting("ControlPlane:Dns:Provider", "InMemory");
            builder.UseSetting("ControlPlane:MailFrom", "no-reply@vn.example.com");
            builder.UseSetting("ControlPlane:Mail:Host", host);
            builder.UseSetting("ControlPlane:Mail:Port", port.ToString(CultureInfo.InvariantCulture));
            builder.UseSetting("ControlPlane:Mail:UseTls", "false");
            builder.ConfigureLogging(logging => logging.AddProvider(_logs));
        });
    }
}
