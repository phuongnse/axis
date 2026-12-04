using System.Net;
using System.Text.Json;
using Axis.Server.Tests;
using Axis.Tenancy.Platform;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Npgsql;
using static Axis.Integration.Tests.AdminTenantRestoreTests;
using static Axis.Integration.Tests.RecordApiFixture;

namespace Axis.Integration.Tests;

/// <summary>
/// After a request commits a work item due now, the server sends <c>NOTIFY axis_work</c> with the tenant id on the platform database,
/// under the directory source only. A test listens on that channel, and a worker under the directory source listens too: a signal
/// for its tenant runs the tenant's work before any poll of that tenant, and the worker listens again when the connection drops.
/// The worker's polls are counted through its own meter, so a check that a signal did the work asserts that no poll ran.
/// </summary>
public sealed class WakeSignalTests(AdminBackupFixture fixture) : IClassFixture<AdminBackupFixture>
{
    private const string App = "/api/apps/PurchaseRequests";

    private const string Waiting = "waiting:managerApproval";

    /// <summary>The longest a test waits for a signal, a state or the listen connection.</summary>
    internal static readonly TimeSpan ReceivedWithin = TimeSpan.FromSeconds(10);

    /// <summary>Longer than any test waits, so no regular poll round of the worker runs during a test: only a wake signal or a poll after a connect can start work.</summary>
    internal static readonly TimeSpan LongPoll = TimeSpan.FromMinutes(5);

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_process_start_through_the_server_on_the_directory_sends_the_wake_signal_for_its_tenant()
    {
        await using var listener = await WorkSignalListener.StartAsync(fixture.Scenario.Platform);
        await using var server = CreateDirectoryServer(fixture.Scenario.Platform);
        await RefreshAsync(server);
        using var requester = server.CreateClient().SignedInAs("requester");
        var subject = await AdminBackupFixture.CreateRequestAsync(requester);

        // Forgets the signals of the setup: those that arrived before the marker.
        await listener.SignalsBeforeMarkerAsync();

        await StartAsync(requester, subject);

        Assert.True(await listener.ReceivesAsync(fixture.TenantId, ReceivedWithin));
    }

    [Fact]
    public async Task A_task_completion_through_the_server_on_the_directory_sends_a_fresh_wake_signal_for_its_tenant()
    {
        await using var server = CreateDirectoryServer(fixture.Scenario.Platform);
        await RefreshAsync(server);
        using var requester = server.CreateClient().SignedInAs("requester");
        var subject = await AdminBackupFixture.CreateRequestAsync(requester);
        var instance = await StartAsync(requester, subject);

        // The server has applied the platform grants that the worker needs.
        var worker = await RestoredTenantWorkTests.BuildWorkerAsync(fixture.Scenario.Platform, fixture.NodeRunner);
        try
        {
            await Polling.WaitForAsync(() => StateAsync(fixture, instance), state => state == "waiting:managerApproval", "The instance did not wait for its manager.");
        }
        finally
        {
            await worker.StopAsync(CancellationToken);
            await worker.DisposeAsync();
        }

        var task = (Guid)(await PostgreSqlServer.AdminScalarAsync(
            await TenantDatabaseAsync(fixture),
            $"SELECT id FROM axis.process_tasks WHERE process_instance_id = '{instance:D}' AND state = 'open'",
            CancellationToken))!;
        await using var listener = await WorkSignalListener.StartAsync(fixture.Scenario.Platform);
        using var manager = server.CreateClient().SignedInAs("manager-2");

        using var complete = await manager.SendAsync(
            Request(HttpMethod.Post, $"{App}/tasks/{task:D}/complete", AdminBackupFixture.Host, """{ "outcome": "approve" }"""),
            CancellationToken);

        Assert.Equal(HttpStatusCode.OK, complete.StatusCode);
        Assert.True(await listener.ReceivesAsync(fixture.TenantId, ReceivedWithin));
    }

    [Fact]
    public async Task A_process_start_through_the_server_on_the_configuration_source_sends_no_wake_signal()
    {
        await using var listener = await WorkSignalListener.StartAsync(fixture.Scenario.Platform);
        using var requester = fixture.CreateClient();
        var subject = await AdminBackupFixture.CreateRequestAsync(requester);

        // Forgets the signals of the setup: those that arrived before the marker.
        await listener.SignalsBeforeMarkerAsync();

        await StartAsync(requester, subject);

        // The marker comes after the start, so every signal that the start sent has arrived before it.
        Assert.DoesNotContain(fixture.TenantId, await listener.SignalsBeforeMarkerAsync());
    }

    [Fact]
    public async Task A_process_start_through_the_server_on_the_directory_runs_its_first_step_before_any_poll_of_its_tenant()
    {
        await using var server = CreateDirectoryServer(fixture.Scenario.Platform);
        await RefreshAsync(server);
        using var requester = server.CreateClient().SignedInAs("requester");
        await using var listening = await StartListeningWorkerAsync(fixture, requester);
        var subject = await AdminBackupFixture.CreateRequestAsync(requester);

        var before = listening.Polls.Count;
        var instance = await StartAsync(requester, subject);

        await Polling.WaitForAsync(() => StateAsync(fixture, instance), state => state == Waiting, "The instance did not wait for its manager.", ReceivedWithin);
        Assert.Equal(before, listening.Polls.Count);
    }

    [Fact]
    public async Task The_worker_listens_again_when_its_connection_is_ended_and_a_later_signal_still_wakes_its_tenant_before_any_poll_of_its_tenant()
    {
        await using var server = CreateDirectoryServer(fixture.Scenario.Platform);
        await RefreshAsync(server);
        using var requester = server.CreateClient().SignedInAs("requester");
        await using var listening = await StartListeningWorkerAsync(fixture, requester);
        var pid = await ListenerPidAsync(fixture);
        var baseline = listening.Polls.Count;
        await PostgreSqlServer.AdminScalarAsync(fixture.Scenario.Platform, $"SELECT pg_terminate_backend({pid})", CancellationToken);
        await Polling.WaitForAsync(() => ReadListenerPidAsync(fixture), now => now is { } current && current != pid, "The worker did not listen again.", ReceivedWithin);

        // A reconnect resets every wait and polls every tenant, so the poll that follows the connect has run once the count has risen.
        await Polling.WaitForAsync(() => listening.Polls.Count, count => count >= baseline + 1, "The worker did not poll after it listened again.", ReceivedWithin);

        var before = listening.Polls.Count;
        var subject = await AdminBackupFixture.CreateRequestAsync(requester);
        var instance = await StartAsync(requester, subject);

        await Polling.WaitForAsync(() => StateAsync(fixture, instance), state => state == Waiting, "The instance did not wait for its manager.", ReceivedWithin);
        Assert.Equal(before, listening.Polls.Count);
    }

    [Fact]
    public async Task A_signal_that_names_an_unknown_tenant_claims_no_work_and_does_not_stop_the_worker()
    {
        await using var server = CreateDirectoryServer(fixture.Scenario.Platform);
        await RefreshAsync(server);
        using var warmUp = server.CreateClient().SignedInAs("requester");
        var logs = new LogCollector();
        await using var listening = await StartListeningWorkerAsync(fixture, warmUp, logs: logs);
        var pid = await ListenerPidAsync(fixture);

        // The configuration-source server sends no signal, so the instance is due and nothing wakes the worker.
        using var requester = fixture.CreateClient();
        var subject = await AdminBackupFixture.CreateRequestAsync(requester);
        var instance = await StartAsync(requester, subject);
        var before = await StateAsync(fixture, instance);
        await PostgreSqlServer.AdminScalarAsync(fixture.Scenario.Platform, "SELECT pg_notify('axis_work', 'no-such-tenant')", CancellationToken);

        // The worker logs at debug level when it has dropped the signal, so the log is the sign that it has handled it.
        await Polling.WaitForAsync(
            () => logs.Entries.FirstOrDefault(entry => entry.Contains("A wake signal named a tenant that is not served", StringComparison.Ordinal)),
            entry => entry is not null,
            "The worker did not handle the unknown signal.",
            ReceivedWithin);

        Assert.Equal(before, await StateAsync(fixture, instance));
        Assert.NotEqual(Waiting, before);
        Assert.Equal(pid, await ReadListenerPidAsync(fixture));
        Assert.False(listening.Worker.Services.GetRequiredService<IHostApplicationLifetime>().ApplicationStopping.IsCancellationRequested);

        var pollsBeforeWake = listening.Polls.Count;
        await PostgreSqlServer.AdminScalarAsync(fixture.Scenario.Platform, $"SELECT pg_notify('axis_work', '{fixture.TenantId}')", CancellationToken);

        await Polling.WaitForAsync(() => StateAsync(fixture, instance), state => state == Waiting, "The instance did not wait for its manager.", ReceivedWithin);
        Assert.Equal(pollsBeforeWake, listening.Polls.Count);
    }

    internal static async Task<Guid> StartAsync(HttpClient client, Guid subject)
    {
        using var request = Request(HttpMethod.Post, $"{App}/processes/PurchaseRequestApproval/instances", AdminBackupFixture.Host, $$"""{ "subjectId": "{{subject:D}}" }""");
        using var response = await client.SendAsync(request, CancellationToken);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync(CancellationToken));
        return body.RootElement.GetProperty("id").GetGuid();
    }

    /// <summary>
    /// Starts a worker on the directory with a long poll interval unless it gets one, waits until it listens, and lets it run one instance,
    /// so its tenant is ready and off the active list. Its poll counter is read from the host's own meter.
    /// </summary>
    internal static async Task<ListeningWorker> StartListeningWorkerAsync(
        AdminBackupFixture fixture,
        HttpClient requester,
        TimeSpan? pollInterval = null,
        TimeSpan? idlePollCeiling = null,
        LogCollector? logs = null)
    {
        var worker = await RestoredTenantWorkTests.BuildWorkerAsync(fixture.Scenario.Platform, fixture.NodeRunner, pollInterval ?? LongPoll, idlePollCeiling, logs);
        var polls = new WorkerPolls(worker.Services);
        var listening = new ListeningWorker(worker, polls);
        try
        {
            await ListenerPidAsync(fixture);
            var instance = await StartAsync(requester, await AdminBackupFixture.CreateRequestAsync(requester));
            await Polling.WaitForAsync(() => StateAsync(fixture, instance), state => state == Waiting, "The first instance did not wait for its manager.", ReceivedWithin);

            // The tenant has left the active list, so no work runs for it without a poll or a signal.
            await Polling.WaitForAsync(() => polls.ActiveTenants, active => active == 0, "The tenant stayed on the active list.", ReceivedWithin);
            return listening;
        }
        catch
        {
            await listening.DisposeAsync();
            throw;
        }
    }

    /// <summary>The process id of the worker's listening connection, waiting until it listens. It is at most <see cref="ReceivedWithin"/>.</summary>
    internal static Task<int?> ListenerPidAsync(AdminBackupFixture fixture) =>
        Polling.WaitForAsync<int?>(() => ReadListenerPidAsync(fixture), pid => pid is not null, "The worker did not listen.", ReceivedWithin);

    /// <summary>The process id of the worker's listening connection now, or null when it does not listen.</summary>
    internal static async Task<int?> ReadListenerPidAsync(AdminBackupFixture fixture)
    {
        var database = new NpgsqlConnectionStringBuilder(fixture.Scenario.Platform).Database;
        var sql = $"SELECT pid FROM pg_stat_activity WHERE application_name = 'axis-worker-listen' AND datname = '{database}' AND query = 'LISTEN axis_work'";
        return await PostgreSqlServer.AdminScalarAsync(fixture.Scenario.Platform, sql, CancellationToken) is int pid ? pid : null;
    }

    internal static async Task<string?> StateAsync(AdminBackupFixture fixture, Guid instance) =>
        (string?)await PostgreSqlServer.AdminScalarAsync(
            await TenantDatabaseAsync(fixture),
            $"SELECT state || ':' || step FROM axis.process_instances WHERE id = '{instance:D}'",
            CancellationToken);

    internal static async Task<string> TenantDatabaseAsync(AdminBackupFixture fixture) =>
        new NpgsqlConnectionStringBuilder(fixture.Scenario.Platform) { Database = (await fixture.Scenario.RowAsync(fixture.TenantId)).DatabaseName }.ConnectionString;

    /// <summary>A worker that listens for wake signals, with the poll counter of its host. Disposing it stops the worker.</summary>
    internal sealed class ListeningWorker(WebApplication worker, WorkerPolls polls) : IAsyncDisposable
    {
        public WebApplication Worker { get; } = worker;

        public WorkerPolls Polls { get; } = polls;

        public async ValueTask DisposeAsync()
        {
            Polls.Dispose();
            await Worker.StopAsync(CancellationToken);
            await Worker.DisposeAsync();
        }
    }
}
