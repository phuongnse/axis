using Axis.Server.Tests;
using static Axis.Integration.Tests.AdminTenantRestoreTests;
using static Axis.Integration.Tests.RecordApiFixture;

namespace Axis.Integration.Tests;

/// <summary>
/// A bound on time for a wake signal, which only the performance workflow runs, see <see cref="PerformanceTiming"/>. A worker whose
/// listen connection ended still polls an idle tenant within its ceiling, so a signal-free start is found in time. The other wake
/// checks are counts and stay in <see cref="WakeSignalTests"/>, see docs/testing.md#rules-for-tests.
/// </summary>
[Collection(PerformanceTiming.Name)]
public sealed class WakeSignalPerformanceTests(AdminBackupFixture fixture) : IClassFixture<AdminBackupFixture>
{
    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task With_its_listen_connection_ended_the_worker_still_runs_new_work_within_the_ceiling_and_listens_again()
    {
        var pollInterval = TimeSpan.FromSeconds(0.5);
        var ceiling = TimeSpan.FromSeconds(3);
        await using var server = CreateDirectoryServer(fixture.Scenario.Platform);
        await RefreshAsync(server);
        using var requester = server.CreateClient().SignedInAs("requester");
        await using var listening = await WakeSignalTests.StartListeningWorkerAsync(fixture, requester, pollInterval, ceiling);
        var pid = await WakeSignalTests.ListenerPidAsync(fixture);
        var beforeTerminate = listening.Polls.Count;
        await PostgreSqlServer.AdminScalarAsync(fixture.Scenario.Platform, $"SELECT pg_terminate_backend({pid})", CancellationToken);
        await Polling.WaitForAsync(() => WakeSignalTests.ReadListenerPidAsync(fixture), now => now is { } current && current != pid, "The worker did not listen again.", WakeSignalTests.ReceivedWithin);

        // The connect polls the tenant, then the wait of the idle tenant doubles up to the ceiling. Three polls after the connect take it there.
        await Polling.WaitForAsync(() => listening.Polls.Count, count => count >= beforeTerminate + 3, "The worker did not poll the idle tenant three times after it listened again.");

        // The configuration-source server sends no signal, so only a poll can find the instance.
        using var unsignalled = fixture.CreateClient();
        var subject = await AdminBackupFixture.CreateRequestAsync(unsignalled);
        var instance = await WakeSignalTests.StartAsync(unsignalled, subject);

        await Polling.WaitForAsync(() => WakeSignalTests.StateAsync(fixture, instance), state => state == "waiting:managerApproval", "The instance did not wait for its manager within the ceiling.", ceiling + TimeSpan.FromSeconds(1));
    }
}
