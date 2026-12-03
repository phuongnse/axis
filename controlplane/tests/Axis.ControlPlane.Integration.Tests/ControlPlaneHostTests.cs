using System.Globalization;
using System.Net;
using Axis.ControlPlane.Jobs;
using Axis.ControlPlane.SignUp;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Npgsql;

namespace Axis.ControlPlane.Integration.Tests;

/// <summary>
/// The control plane's test hosts, see <c>docs/testing.md#shared-test-services</c>. A host from <see cref="ControlPlaneHost"/> runs
/// no recurring job unless the test passes one in. Each test class instance has a control plane database and a directory database of
/// its own on the run's shared PostgreSQL.
/// </summary>
public sealed class ControlPlaneHostTests(MailpitFixture mailpit) : IAsyncLifetime
{
    private readonly PostgreSqlFixture _postgreSql = new();
    private string _controlPlane = null!;
    private string _directory = null!;
    private NpgsqlDataSource _dataSource = null!;

    public async ValueTask InitializeAsync()
    {
        await _postgreSql.InitializeAsync();
        _controlPlane = await PostgreSqlServer.SuperuserConnectionStringAsync(_postgreSql.ConnectionString);
        _directory = await ControlPlaneDatabase.CreateAsync(_postgreSql, "directory", TestContext.Current.CancellationToken);
        _dataSource = NpgsqlDataSource.Create(_controlPlane);
    }

    public async ValueTask DisposeAsync()
    {
        await _dataSource.DisposeAsync();
        await _postgreSql.DisposeAsync();
    }

    [Fact]
    public async Task A_host_from_the_shared_builder_has_no_recurring_job_its_schedule_queues_none_and_the_jobs_table_stays_empty()
    {
        var token = TestContext.Current.CancellationToken;
        using var factory = await CreateAsync();
        using var client = factory.CreateClient();

        var ready = await client.GetAsync("/health/ready", token);

        Assert.Equal(HttpStatusCode.OK, ready.StatusCode);
        Assert.Empty(factory.Services.GetServices<RecurringJob>());
        var schedule = factory.Services.GetServices<IHostedService>().OfType<JobSchedule>().Single();
        Assert.Equal(0, await schedule.EnqueueDueAsync(token));
        Assert.Equal(0L, await ControlPlaneDatabase.ScalarAsync<long>(_dataSource, "SELECT count(*) FROM control_plane.jobs", token));
    }

    [Fact]
    public async Task A_host_given_the_sign_up_expiry_job_queues_one_expireSignUps_job()
    {
        var token = TestContext.Current.CancellationToken;
        using var factory = await CreateAsync(new RecurringJob(SignUpExpiry.JobKind, TimeSpan.FromMinutes(5)));
        using var client = factory.CreateClient();

        var ready = await client.GetAsync("/health/ready", token);

        Assert.Equal(HttpStatusCode.OK, ready.StatusCode);
        Assert.Equal(SignUpExpiry.JobKind, Assert.Single(factory.Services.GetServices<RecurringJob>()).Kind);

        // The hosted schedule queues the job when the host starts.
        var count = $"SELECT count(*) FROM control_plane.jobs WHERE kind = '{SignUpExpiry.JobKind}'";
        var deadline = DateTime.UtcNow.AddSeconds(30);
        while (await ControlPlaneDatabase.ScalarAsync<long>(_dataSource, count, token) != 1)
        {
            Assert.True(DateTime.UtcNow < deadline, "The schedule queued no expireSignUps job within 30 seconds.");
            await Task.Delay(50, token);
        }

        Assert.Equal(1L, await ControlPlaneDatabase.ScalarAsync<long>(_dataSource, count, token));
    }

    private async Task<WebApplicationFactory<Program>> CreateAsync(params RecurringJob[] recurringJobs)
    {
        var host = await mailpit.SmtpHostAsync();
        var port = await mailpit.SmtpPortAsync();
        return ControlPlaneHost.Create(
            builder =>
            {
                builder.UseSetting("ControlPlane:Region", "vn");
                builder.UseSetting("ControlPlane:TenantDomain", "vn.example.com");
                builder.UseSetting("ControlPlane:ConnectionString", $"{_controlPlane};Timeout=5;Command Timeout=5");
                builder.UseSetting("ControlPlane:DirectoryConnectionString", $"{_directory};Timeout=5;Command Timeout=5");
                builder.UseSetting("ControlPlane:Dns:Provider", "InMemory");
                builder.UseSetting("ControlPlane:MailFrom", "no-reply@vn.example.com");
                builder.UseSetting("ControlPlane:Mail:Host", host);
                builder.UseSetting("ControlPlane:Mail:Port", port.ToString(CultureInfo.InvariantCulture));
                builder.UseSetting("ControlPlane:Mail:UseTls", "false");
            },
            recurringJobs);
    }
}
