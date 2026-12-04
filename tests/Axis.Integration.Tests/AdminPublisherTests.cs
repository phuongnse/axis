using System.Diagnostics.Metrics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Axis.Admin;
using Axis.Configuration.Storage;
using Axis.Configuration.Tests;
using Axis.Core.Telemetry;
using Axis.Data.Storage;
using Axis.Processes.Storage;
using Axis.Server.Tests;
using Axis.Tenancy.Platform;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using static Axis.Server.Tests.Polling;

namespace Axis.Integration.Tests;

public sealed class AdminPublisherTests(PostgreSqlFixture database) : IClassFixture<PostgreSqlFixture>
{
    private const string UrlBinding = "PurchasingSystemUrl";

    private static readonly string _sample = Path.Combine(AppContext.BaseDirectory, "Samples", "purchase-requests");

    private static readonly string[] _steps = ["version", "contracts", "compile", "activate", "seed", "indexes"];

    private static readonly Dictionary<string, string?> _directory = new() { ["Tenancy:Source"] = "directory" };

    private static CancellationToken CancellationToken => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_queued_publish_makes_its_release_active_for_that_tenant_only_and_the_request_succeeds()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var request = await QueueAsync(scenario, ids[0], await SnapshotAsync(null));

        var result = await RunPublisherAsync(scenario, ids[0], request);

        result.AssertExit(0);
        Assert.Empty(result.Error);
        Assert.Equal($"{ids[0]} claim ok", result.Output[0]);
        Assert.Equal(_steps.Select(step => $"{ids[0]} {step} ok"), WithoutScenarioLines(result.Output, ids[0]).Skip(1));
        Assert.Equal("succeeded", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        var release = await ScalarAsync(scenario, ids[0], $"SELECT release_id FROM axis.publish_requests WHERE id = '{request}'");
        Assert.NotNull(release);
        Assert.Equal(release, await ScalarAsync(scenario, ids[0], "SELECT release_id FROM axis.active_releases"));
        Assert.Equal(1, await ScalarAsync(scenario, ids[0], $"SELECT claims FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Equal(0L, await ScalarAsync(scenario, ids[1], "SELECT count(*) FROM axis.active_releases"));
        Assert.Equal(0L, await ScalarAsync(scenario, ids[1], "SELECT count(*) FROM axis.releases"));
        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task With_application_packages_off_a_publish_of_a_manifest_only_customer_hosted_package_runs_only_the_usual_steps()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var request = await QueueAsync(
            scenario,
            ids[0],
            await SnapshotAsync(
                null,
                ("packages/tools/axis-package.json", """
                { "id": "tools", "version": "1.0.0", "label": "Tools", "language": "python", "runner": "customer",
                  "adapter": "adapter.py", "lock": "requirements.txt",
                  "operations": [ { "name": "sum", "type": "adapter.sum", "idempotent": true } ] }
                """)));

        var result = await RunPublisherAsync(scenario, ids[0], request);

        result.AssertExit(0);
        Assert.Empty(result.Error);
        Assert.Equal($"{ids[0]} claim ok", result.Output[0]);
        Assert.Equal(_steps.Select(step => $"{ids[0]} {step} ok"), WithoutScenarioLines(result.Output, ids[0]).Skip(1));
        Assert.Equal("succeeded", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        var release = await ScalarAsync(scenario, ids[0], "SELECT release_id FROM axis.active_releases");
        Assert.Equal(
            "packages/tools/axis-package.json",
            await ScalarAsync(scenario, ids[0], $"SELECT string_agg(path, ',' ORDER BY path) FROM axis.release_resources WHERE release_id = '{release}' AND path LIKE 'packages/%'"));
    }

    [Fact]
    public async Task A_publish_sends_the_wake_signal_only_when_a_schedule_trigger_is_already_past_due()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        await using var listener = await WorkSignalListener.StartAsync(scenario.Platform);
        var snapshot = await SnapshotAsync(
            null,
            ("triggers/wake-test.json", $$"""
            {
              "id": "{{Guid.NewGuid()}}",
              "kind": "trigger",
              "name": "WakeTest",
              "formatVersion": 1,
              "type": "schedule",
              "schedule": "0 6 * * *",
              "timeZone": "UTC",
              "dataSource": "WakeTestRequests",
              "process": "PurchaseRequestApproval"
            }
            """),
            ("data-sources/wake-test-requests.json", $$"""
            {
              "id": "{{Guid.NewGuid()}}",
              "kind": "dataSource",
              "name": "WakeTestRequests",
              "formatVersion": 1,
              "entity": "PurchaseRequest",
              "fields": [{ "name": "title", "path": "title" }]
            }
            """));

        // The next occurrence is in the future, so the publish adds nothing that is due.
        var first = await QueueAsync(scenario, ids[0], snapshot);
        (await RunPublisherAsync(scenario, ids[0], first)).AssertExit(0);
        Assert.Equal("succeeded", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{first}'"));
        Assert.False(await listener.ReceivesAsync(ids[0], TimeSpan.FromSeconds(2)));

        // A trigger with the same schedule keeps its stored occurrence, which is now past.
        await ScalarAsync(scenario, ids[0], "UPDATE axis.trigger_schedules SET next_occurrence_at = now() - interval '1 hour'");
        var second = await QueueAsync(scenario, ids[0], snapshot);
        (await RunPublisherAsync(scenario, ids[0], second)).AssertExit(0);
        Assert.Equal("succeeded", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{second}'"));
        Assert.True(await listener.ReceivesAsync(ids[0], TimeSpan.FromSeconds(10)));
        Assert.False(await listener.ReceivesAsync(ids[1], TimeSpan.FromSeconds(1)));
    }

    [Fact]
    public async Task A_publish_that_does_not_compile_fails_with_the_diagnostic_and_keeps_the_active_release()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        (await scenario.RunAsync(["activate", _sample, "--tenant", ids[0]])).AssertExit(0);
        var before = await ScalarAsync(scenario, ids[0], "SELECT release_id FROM axis.active_releases");
        Assert.NotNull(before);
        var request = await QueueAsync(scenario, ids[0], await SnapshotAsync("\"name\": \"title\", \"type\": \"nonsense\""));

        var result = await RunPublisherAsync(scenario, ids[0], request);

        result.AssertExit(0);
        Assert.Equal("failed", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Contains(result.Output, line => Regex.IsMatch(line, $@"^{ids[0]} compile failed: AXC\d{{4}} entities/purchase-request.json "));
        Assert.DoesNotContain(result.Output, line => line.Contains(" activate ", StringComparison.Ordinal) || line.Contains(" seed ", StringComparison.Ordinal));
        var diagnostics = JsonNode.Parse((string)(await ScalarAsync(scenario, ids[0], $"SELECT diagnostics::text FROM axis.publish_requests WHERE id = '{request}'"))!)!.AsArray();
        var error = Assert.Single(diagnostics, item => item!["file"]!.GetValue<string>() == "entities/purchase-request.json" && item["severity"]!.GetValue<string>() == "error")!;
        Assert.Matches(@"^AXC\d{4}$", error["code"]!.GetValue<string>());
        Assert.Equal(before, await ScalarAsync(scenario, ids[0], "SELECT release_id FROM axis.active_releases"));
        Assert.Null(await ScalarAsync(scenario, ids[0], $"SELECT release_id FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Equal(1L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action = 'release.publishFailed'"));
        Assert.Equal(0L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action = 'release.published'"));
        var details = JsonNode.Parse((string)(await ScalarAsync(scenario, ids[0], "SELECT details::text FROM axis.audit_records WHERE action = 'release.publishFailed'"))!)!;
        Assert.Null(details["releaseId"]);
        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task A_successful_publish_writes_one_audit_record_for_the_requesting_user_the_application_and_the_release()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var request = await QueueAsync(scenario, ids[0], await SnapshotAsync(null));

        (await RunPublisherAsync(scenario, ids[0], request)).AssertExit(0);

        Assert.Equal(1L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action LIKE 'release.%'"));
        Assert.Equal(1L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action = 'release.published'"));
        Assert.Equal("author", await ScalarAsync(scenario, ids[0], "SELECT actor FROM axis.audit_records WHERE action = 'release.published'"));
        Assert.Equal(1L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action = 'release.published' AND actor_name IS NULL"));
        Assert.Equal(await ApplicationIdAsync(), await ScalarAsync(scenario, ids[0], "SELECT application_id::text FROM axis.audit_records WHERE action = 'release.published'"));
        var details = JsonNode.Parse((string)(await ScalarAsync(scenario, ids[0], "SELECT details::text FROM axis.audit_records WHERE action = 'release.published'"))!)!;
        Assert.Equal(request.ToString("D"), details["requestId"]!.GetValue<string>());
        var release = ((Guid)(await ScalarAsync(scenario, ids[0], "SELECT release_id FROM axis.active_releases"))!).ToString("D");
        Assert.Equal(release, details["releaseId"]!.GetValue<string>());
        Assert.Equal(1, details["number"]!.GetValue<int>());
        Assert.Equal(1L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.release_activations"));
        Assert.Equal("author", await ScalarAsync(scenario, ids[0], "SELECT actor FROM axis.release_activations"));
        Assert.Equal(1L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.release_activations WHERE actor = 'author' AND actor_name IS NULL"));
        Assert.Equal(request, await ScalarAsync(scenario, ids[0], "SELECT request_id FROM axis.release_activations"));
        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task A_request_of_a_suspended_tenant_stays_queued_while_another_tenants_request_runs()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var snapshot = await SnapshotAsync(null);
        var served = await QueueAsync(scenario, ids[0], snapshot);
        var suspended = await QueueAsync(scenario, ids[1], snapshot);
        await scenario.SetStatusAsync(ids[1], "suspended");

        var result = await RunPublisherAsync(scenario, ids[0], served);

        result.AssertExit(0);
        Assert.Equal("succeeded", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{served}'"));
        Assert.Equal("queued", await ScalarAsync(scenario, ids[1], $"SELECT status FROM axis.publish_requests WHERE id = '{suspended}'"));
        Assert.Equal(0, await ScalarAsync(scenario, ids[1], $"SELECT claims FROM axis.publish_requests WHERE id = '{suspended}'"));
        Assert.All(result.Output, line => Assert.StartsWith($"{ids[0]} ", line, StringComparison.Ordinal));
        Assert.Equal(0L, await ScalarAsync(scenario, ids[1], "SELECT count(*) FROM axis.releases"));
        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task The_oldest_request_of_an_application_runs_first()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var snapshot = await SnapshotAsync(null);
        var first = await QueueAsync(scenario, ids[0], snapshot);
        var second = await QueueAsync(scenario, ids[0], snapshot);

        var result = await RunPublisherAsync(scenario, ids[0], second);

        result.AssertExit(0);
        Assert.Equal("succeeded", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{first}'"));
        Assert.True((bool)(await ScalarAsync(
            scenario,
            ids[0],
            $"SELECT (SELECT started_at FROM axis.publish_requests WHERE id = '{first}') <= (SELECT started_at FROM axis.publish_requests WHERE id = '{second}')"))!);
        Assert.Equal(2L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action = 'release.published'"));
    }

    [Fact]
    public async Task Two_publishers_run_one_request_once_while_the_lease_is_renewed()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var request = await QueueAsync(scenario, ids[0], await SnapshotAsync(null));
        await using var hold = await ReleasesHold.StartAsync(scenario, ids[0]);
        using var rounds = new PublisherRounds();
        var first = await StartPublisherAsync(scenario, _testLease, meters: rounds.Factory);
        var second = await StartPublisherAsync(scenario, _testLease, meters: rounds.Factory);
        try
        {
            await WaitForStatusAsync(scenario, ids[0], request, "running");

            // The publish is held at its activation, so the first lease runs out unless the publisher renews it. The hold lasts until
            // that lease has ended by the database clock and the other publisher has run a whole round after it. That round would claim
            // the request again if the lease were not renewed.
            var firstLease = (string)(await ScalarAsync(scenario, ids[0], $"SELECT lease_until::text FROM axis.publish_requests WHERE id = '{request}'"))!;
            await WaitForAsync<string?>(
                async () => (string?)await ScalarAsync(
                    scenario,
                    ids[0],
                    $"SELECT format('%s/%s', (clock_timestamp() > '{firstLease}'::timestamptz)::text, claims) FROM axis.publish_requests WHERE id = '{request}'"),
                state => state == "true/1",
                "The first lease did not end with the request still on its first claim. The state is past-lease/claims.");
            var seen = rounds.Count;
            await rounds.WaitForAsync(seen + 2, "The publisher did not complete a round after the first lease ended.");
            await hold.ReleaseAsync();
            await WaitForStatusAsync(scenario, ids[0], request, "succeeded", "failed");
        }
        finally
        {
            await hold.ReleaseAsync();
            await first.StopAsync();
            await second.StopAsync();
        }

        Assert.Equal("succeeded", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Equal(1, await ScalarAsync(scenario, ids[0], $"SELECT claims FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Equal(1L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.active_releases"));
        Assert.Equal(1L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action = 'release.published'"));
        Assert.Equal(0L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action = 'release.publishFailed'"));
    }

    [Fact]
    public async Task Stopping_the_publisher_during_a_publish_lets_the_publish_finish()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var request = await QueueAsync(scenario, ids[0], await SnapshotAsync(null));
        await using var hold = await ReleasesHold.StartAsync(scenario, ids[0]);
        var publisher = await StartPublisherAsync(scenario, _testLease);
        AdminResult result;
        try
        {
            await WaitForStatusAsync(scenario, ids[0], request, "running");

            // The publish is held at its activation. The stop comes first, and the publisher must still wait for the publish.
            await publisher.Stop.CancelAsync();
            Assert.Equal("running", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
            await hold.ReleaseAsync();
        }
        finally
        {
            result = await publisher.StopAsync();
        }

        // The output, read when the command returns, holds the steps after the held activation, so the command returned only after the publish.
        result.AssertExit(0);
        Assert.Equal(_steps.Select(step => $"{ids[0]} {step} ok"), WithoutScenarioLines(result.Output, ids[0]).Skip(1));
        Assert.Equal("succeeded", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Equal(1L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.active_releases"));
        Assert.Equal(1L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action = 'release.published'"));
    }

    [Fact]
    public async Task A_request_whose_publisher_stopped_is_claimed_again_after_its_lease()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var request = await QueueAsync(scenario, ids[0], await SnapshotAsync(null));
        await SetRunningAsync(scenario, ids[0], request, 1, "now() + interval '10 seconds'");
        using var rounds = new PublisherRounds();
        var publisher = await StartPublisherAsync(scenario, _testLease, meters: rounds.Factory);
        try
        {
            // The request was running before the publisher started, so one whole round of the publisher began after that and left it alone.
            await rounds.WaitForAsync(1, "The publisher did not complete a round.");

            // One statement reads the status, the claims and whether the lease still holds, by the
            // database clock.
            Assert.Equal(
                "running/1/true",
                await ScalarAsync(scenario, ids[0], $"SELECT format('%s/%s/%s', status, claims, (lease_until > now())::text) FROM axis.publish_requests WHERE id = '{request}'"));

            await WaitForStatusAsync(scenario, ids[0], request, "succeeded", "failed");
        }
        finally
        {
            await publisher.StopAsync();
        }

        Assert.Equal("succeeded", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Equal(2, await ScalarAsync(scenario, ids[0], $"SELECT claims FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Equal(1L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.active_releases"));
        Assert.Equal(1L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action = 'release.published'"));
    }

    [Fact]
    public async Task A_request_claimed_three_times_with_an_expired_lease_fails_with_AXC0215()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var request = await QueueAsync(scenario, ids[0], await SnapshotAsync(null));
        await SetRunningAsync(scenario, ids[0], request, 3, "now() - interval '1 minute'");
        var publisher = await StartPublisherAsync(scenario, _testLease);
        try
        {
            await WaitForStatusAsync(scenario, ids[0], request, "succeeded", "failed");
        }
        finally
        {
            await publisher.StopAsync();
        }

        Assert.Equal("failed", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Equal(3, await ScalarAsync(scenario, ids[0], $"SELECT claims FROM axis.publish_requests WHERE id = '{request}'"));
        var diagnostics = JsonNode.Parse((string)(await ScalarAsync(scenario, ids[0], $"SELECT diagnostics::text FROM axis.publish_requests WHERE id = '{request}'"))!)!.AsArray();
        var diagnostic = Assert.Single(diagnostics)!;
        Assert.Equal("AXC0215", diagnostic["code"]!.GetValue<string>());
        Assert.Equal("error", diagnostic["severity"]!.GetValue<string>());
        Assert.Equal("", diagnostic["file"]!.GetValue<string>());
        Assert.Equal("", diagnostic["path"]!.GetValue<string>());
        Assert.Equal(1L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action = 'release.publishFailed'"));
        Assert.Equal(0L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action = 'release.published'"));
        Assert.Equal(0L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.releases"));
        Assert.Null(await ScalarAsync(scenario, ids[0], $"SELECT release_id FROM axis.publish_requests WHERE id = '{request}'"));
    }

    [Fact]
    public async Task A_publisher_that_lost_its_claim_does_not_finish_the_request()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var request = await QueueAsync(scenario, ids[0], await SnapshotAsync(null));
        await using var hold = await ReleasesHold.StartAsync(scenario, ids[0]);
        var text = new StringWriter();
        var output = TextWriter.Synchronized(text);
        var publisher = await StartPublisherAsync(scenario, _testLease, output);
        try
        {
            await WaitForStatusAsync(scenario, ids[0], request, "running");

            // Another publisher claimed the request again. The lease is long, so nothing claims it a third time.
            await ScalarAsync(
                scenario,
                ids[0],
                $"UPDATE axis.publish_requests SET claims = 2, lease_until = now() + interval '1 hour' WHERE id = '{request}'");
            await hold.ReleaseAsync();
            await WaitForAsync(
                () => PublisherOutput(output, text).Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).FirstOrDefault(line => line.Contains("claim failed", StringComparison.Ordinal)),
                line => line is not null,
                "The publisher did not log the claim failure.",
                TimeSpan.FromSeconds(180));
        }
        finally
        {
            await hold.ReleaseAsync();
            await publisher.StopAsync();
        }

        Assert.Contains($"{ids[0]} claim failed: Another publisher claimed the request again.", PublisherOutput(output, text), StringComparison.Ordinal);
        Assert.Equal("running", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Equal(2, await ScalarAsync(scenario, ids[0], $"SELECT claims FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Null(await ScalarAsync(scenario, ids[0], $"SELECT finished_at FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Equal(0L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action LIKE 'release.%'"));
    }

    [Fact]
    public async Task A_validate_whose_tenant_connection_broke_is_claimed_again_at_once_and_succeeds()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var request = await QueueAsync(scenario, ids[0], await SnapshotAsync(null), kind: "validate");
        await using var hold = await ReleasesHold.StartAsync(scenario, ids[0]);
        var text = new StringWriter();
        var output = TextWriter.Synchronized(text);
        var publisher = await StartPublisherAsync(scenario, Publisher.DefaultLeaseDuration, output);
        try
        {
            await WaitForStatusAsync(scenario, ids[0], request, "running");
            await CutWaitingConnectionAsync(scenario, ids[0]);
            await hold.ReleaseAsync();
            await WaitForStatusAsync(scenario, ids[0], request, "succeeded", "failed");
        }
        finally
        {
            await hold.ReleaseAsync();
            await publisher.StopAsync();
        }

        var lines = PublisherOutput(output, text).Split('\n', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        Assert.Equal("succeeded", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Equal(2, await ScalarAsync(scenario, ids[0], $"SELECT claims FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Contains($"{ids[0]} validate failed: terminating connection due to administrator command", lines);
        Assert.Contains(lines, line => line.StartsWith($"{ids[0]} claim released:", StringComparison.Ordinal));
        Assert.DoesNotContain(lines, line => line.EndsWith("NpgsqlTransaction", StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_request_whose_tenant_connection_broke_on_its_third_claim_fails_with_AXC0215()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var request = await QueueAsync(scenario, ids[0], await SnapshotAsync(null), kind: "validate");
        await SetRunningAsync(scenario, ids[0], request, 2, "now() - interval '1 minute'");
        await using var hold = await ReleasesHold.StartAsync(scenario, ids[0]);
        var publisher = await StartPublisherAsync(scenario, Publisher.DefaultLeaseDuration);
        try
        {
            await WaitForAsync(
                async () => (int?)await ScalarAsync(scenario, ids[0], $"SELECT claims FROM axis.publish_requests WHERE id = '{request}'"),
                claims => claims == 3,
                "The publisher did not claim the request a third time.",
                TimeSpan.FromSeconds(180));
            await CutWaitingConnectionAsync(scenario, ids[0]);
            await hold.ReleaseAsync();
            await WaitForStatusAsync(scenario, ids[0], request, "succeeded", "failed");
        }
        finally
        {
            await hold.ReleaseAsync();
            await publisher.StopAsync();
        }

        Assert.Equal("failed", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Equal(3, await ScalarAsync(scenario, ids[0], $"SELECT claims FROM axis.publish_requests WHERE id = '{request}'"));
        var diagnostics = JsonNode.Parse((string)(await ScalarAsync(scenario, ids[0], $"SELECT diagnostics::text FROM axis.publish_requests WHERE id = '{request}'"))!)!.AsArray();
        var diagnostic = Assert.Single(diagnostics)!;
        Assert.Equal("AXC0215", diagnostic["code"]!.GetValue<string>());
    }

    [Fact]
    public async Task Two_publishers_run_one_request_of_an_application_at_a_time()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var snapshot = await SnapshotAsync(null);
        var older = await QueueAsync(scenario, ids[0], snapshot);
        var newer = await QueueAsync(scenario, ids[0], snapshot);
        await using var hold = await ReleasesHold.StartAsync(scenario, ids[0]);
        using var rounds = new PublisherRounds();
        var first = await StartPublisherAsync(scenario, _testLease, meters: rounds.Factory);
        var second = await StartPublisherAsync(scenario, _testLease, meters: rounds.Factory);
        try
        {
            await WaitForStatusAsync(scenario, ids[0], older, "running");

            // The publisher that holds the older request is blocked inside its round, so its count cannot rise. The count of both
            // publishers rises by two only through whole rounds of the other publisher, which saw the older request running.
            var seen = rounds.Count;
            await rounds.WaitForAsync(seen + 2, "The free publisher did not complete a round.");
            Assert.Equal("running", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{older}'"));
            Assert.Equal("queued", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{newer}'"));

            await hold.ReleaseAsync();
            await WaitForStatusAsync(scenario, ids[0], newer, "succeeded", "failed");
        }
        finally
        {
            await hold.ReleaseAsync();
            await first.StopAsync();
            await second.StopAsync();
        }

        Assert.Equal("succeeded", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{older}'"));
        Assert.Equal("succeeded", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{newer}'"));
        Assert.Equal(1, await ScalarAsync(scenario, ids[0], $"SELECT claims FROM axis.publish_requests WHERE id = '{older}'"));
        Assert.Equal(1, await ScalarAsync(scenario, ids[0], $"SELECT claims FROM axis.publish_requests WHERE id = '{newer}'"));
        Assert.Equal(2L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records WHERE action = 'release.published'"));
    }

    [Fact]
    public async Task A_validate_with_a_missing_binding_fails_with_the_binding_diagnostic_and_stores_no_release()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        await using (var platform = new PlatformDbContext(new DbContextOptionsBuilder<PlatformDbContext>().UseNpgsql(scenario.Platform).Options))
        {
            await platform.TenantBindings.Where(binding => binding.TenantId == ids[0] && binding.Name == UrlBinding).ExecuteDeleteAsync(CancellationToken);
        }

        var releases = await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.releases");
        var active = await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.active_releases");
        var request = await QueueAsync(scenario, ids[0], await SnapshotAsync(null), kind: "validate");

        var result = await RunPublisherAsync(scenario, ids[0], request);

        result.AssertExit(0);
        Assert.Equal("failed", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        var diagnostics = JsonNode.Parse((string)(await ScalarAsync(scenario, ids[0], $"SELECT diagnostics::text FROM axis.publish_requests WHERE id = '{request}'"))!)!.AsArray();
        Assert.Contains(diagnostics, item => item!["code"]!.GetValue<string>() == "AXC0100" && item["severity"]!.GetValue<string>() == "error");
        var lines = WithoutScenarioLines(result.Output, ids[0]);
        Assert.Equal($"{ids[0]} claim ok", lines[0]);
        Assert.Equal($"{ids[0]} version ok", lines[1]);
        Assert.Equal($"{ids[0]} contracts ok", lines[2]);
        Assert.StartsWith($"{ids[0]} validate failed: AXC0100", lines[3], StringComparison.Ordinal);
        Assert.DoesNotContain(result.Output, line => line.Contains(" compile ", StringComparison.Ordinal) || line.Contains(" activate ", StringComparison.Ordinal) || line.Contains(" seed ", StringComparison.Ordinal));
        Assert.Equal(releases, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.releases"));
        Assert.Equal(active, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.active_releases"));
        Assert.Equal(0L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records"));
        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task A_valid_validate_succeeds_and_leaves_no_release_active_release_entity_table_or_audit_record()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        var request = await QueueAsync(scenario, ids[0], await SnapshotAsync(null), kind: "validate");

        var result = await RunPublisherAsync(scenario, ids[0], request);

        result.AssertExit(0);
        Assert.Empty(result.Error);
        Assert.Equal([$"{ids[0]} claim ok", $"{ids[0]} version ok", $"{ids[0]} contracts ok", $"{ids[0]} validate ok"], WithoutScenarioLines(result.Output, ids[0]));
        Assert.Equal("succeeded", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Null(await ScalarAsync(scenario, ids[0], $"SELECT release_id FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Equal(1, await ScalarAsync(scenario, ids[0], $"SELECT claims FROM axis.publish_requests WHERE id = '{request}'"));
        foreach (var table in new[] { "releases", "active_releases", "active_sites", "provisioned_entities", "applied_migrations", "audit_records" })
        {
            Assert.Equal(0L, await ScalarAsync(scenario, ids[0], $"SELECT count(*) FROM axis.{table}"));
        }

        Assert.Equal(0L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'entities'"));
        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task A_validate_does_not_change_the_active_release_and_a_validate_of_an_unreadable_snapshot_fails_at_validate()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var ids = await CreateTenantsAsync(scenario);
        (await scenario.RunAsync(["activate", _sample, "--tenant", ids[0]])).AssertExit(0);
        var before = await ScalarAsync(scenario, ids[0], "SELECT release_id FROM axis.active_releases");
        var releases = await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.releases");
        var unreadable = await QueueAsync(scenario, ids[0], "{}", kind: "validate");

        var result = await RunPublisherAsync(scenario, ids[0], unreadable);

        Assert.Equal("failed", await ScalarAsync(scenario, ids[0], $"SELECT status FROM axis.publish_requests WHERE id = '{unreadable}'"));
        Assert.Equal([$"{ids[0]} claim ok", $"{ids[0]} version ok", $"{ids[0]} validate failed: The snapshot cannot be read."], result.Output);
        Assert.Equal(before, await ScalarAsync(scenario, ids[0], "SELECT release_id FROM axis.active_releases"));
        Assert.Equal(releases, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.releases"));
        Assert.Equal(0L, await ScalarAsync(scenario, ids[0], "SELECT count(*) FROM axis.audit_records"));
    }

    [Fact]
    public async Task Publisher_exits_0_after_a_stop_and_2_for_an_extra_argument_an_invalid_source_or_a_missing_tenant_configuration()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        await CreateTenantsAsync(scenario);

        using var stop = CancellationTokenSource.CreateLinkedTokenSource(CancellationToken);
        using var rounds = new PublisherRounds();
        var run = scenario.RunAsync(["publisher"], stop: stop, extra: _directory, meterFactory: rounds.Factory);

        // One round shows that the publisher is serving. A run that ended first stops the wait, and the next line fails.
        await WaitForAsync(
            () => (Rounds: rounds.Count, Completed: run.IsCompleted),
            state => state.Rounds >= 1 || state.Completed,
            "The publisher completed no round. The state is rounds and whether the command ended.");
        Assert.False(run.IsCompleted);
        await stop.CancelAsync();
        var stopped = await run;

        var extra = await scenario.RunAsync(["publisher", "--now"], extra: _directory);
        var unset = await scenario.RunAsync(["publisher"]);
        var configuration = await scenario.RunAsync(["publisher"], extra: new Dictionary<string, string?> { ["Tenancy:Source"] = "configuration" });
        var invalid = await scenario.RunAsync(["publisher"], extra: new Dictionary<string, string?> { ["Tenancy:Source"] = "nowhere" });
        var refresh = await scenario.RunAsync(
            ["publisher"], extra: new Dictionary<string, string?> { ["Tenancy:Source"] = "directory", ["Tenancy:RefreshInterval"] = "0" });

        stopped.AssertExit(0);
        Assert.Empty(stopped.Error);
        Assert.All([extra, unset, configuration, invalid, refresh], result =>
        {
            result.AssertExit(2);
            Assert.Empty(result.Output);
        });
        Assert.StartsWith("Usage:", extra.Error[0], StringComparison.Ordinal);
        Assert.All([unset, configuration], result => Assert.Contains("Tenants", result.Error[0], StringComparison.Ordinal));
        Assert.Contains("Tenancy:Source", invalid.Error[0], StringComparison.Ordinal);
        Assert.DoesNotContain("nowhere", invalid.Error[0], StringComparison.Ordinal);
        Assert.Contains("Tenancy:RefreshInterval", refresh.Error[0], StringComparison.Ordinal);
        await scenario.AssertNoSecretsAsync();
    }

    [Fact]
    public async Task Under_the_configuration_source_a_queued_publish_runs_and_its_release_becomes_active()
    {
        var schema = await MigratedTenantDatabaseAsync();
        var request = await QueueConfiguredAsync(schema, await SnapshotAsync(null));

        var result = await RunConfiguredPublisherAsync(schema, request);

        result.AssertExit(0);
        Assert.Empty(result.Error);
        Assert.Equal("default ready", result.Output[0]);
        Assert.Equal("default claim ok", result.Output[1]);
        Assert.Equal(_steps.Select(step => $"default {step} ok"), WithoutScenarioLines(result.Output, "default").Skip(2));
        Assert.Equal("succeeded", await ConfiguredScalarAsync(schema, $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        var release = await ConfiguredScalarAsync(schema, $"SELECT release_id FROM axis.publish_requests WHERE id = '{request}'");
        Assert.NotNull(release);
        Assert.Equal(release, await ConfiguredScalarAsync(schema, "SELECT release_id FROM axis.active_releases"));
        Assert.Equal(1L, await ConfiguredScalarAsync(schema, "SELECT count(*) FROM axis.audit_records WHERE action = 'release.published'"));
        Assert.All(
            result.Output.Concat(result.Error),
            line =>
            {
                Assert.DoesNotContain("Password", line, StringComparison.OrdinalIgnoreCase);
                Assert.DoesNotContain(schema, line, StringComparison.Ordinal);
            });
    }

    [Fact]
    public async Task Under_the_configuration_source_a_publish_of_a_tenant_with_a_realm_block_brings_its_realm_in_step()
    {
        var schema = await MigratedTenantDatabaseAsync();
        var request = await QueueConfiguredAsync(schema, await SnapshotAsync(null));
        var settings = await ConfiguredSettingsAsync(schema);
        settings["Tenants:default:Oidc:Authority"] = "http://127.0.0.1:1/realms/default";
        settings["Tenants:default:Realm:Name"] = "default";
        settings["Tenants:default:Realm:ActivationClientSecret"] = $"activation-{Guid.NewGuid():N}";
        var identityProvider = new StubIdentityProvider();

        var result = await RunConfiguredPublisherAsync(schema, request, settings, identityProvider);

        result.AssertExit(0);
        Assert.Empty(result.Error);
        Assert.Equal("succeeded", await ConfiguredScalarAsync(schema, $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"));
        Assert.Contains("/realms/default/protocol/openid-connect/token", identityProvider.Paths);
        Assert.All(result.Output.Concat(result.Error), line => Assert.DoesNotContain(settings["Tenants:default:Realm:ActivationClientSecret"]!, line, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Under_the_configuration_source_a_publisher_started_before_the_migration_waits_and_then_runs_the_request()
    {
        var schema = await database.CreateDatabaseAsync("publisher", CancellationToken);
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(CancellationToken);
        var output = new SynchronizedWriter();
        using var rounds = new PublisherRounds();
        var run = RunConfiguredAsync(await ConfiguredSettingsAsync(schema), output, stop.Token, meterFactory: rounds.Factory);
        try
        {
            // Two rounds mean that the check of the tenant in the second round wrote no second waiting line.
            await WaitForAsync(
                () => (Rounds: rounds.Count, Completed: run.IsCompleted),
                state => state.Rounds >= 2 || state.Completed,
                "The publisher completed fewer than two rounds. The state is rounds and whether the command ended.");
            Assert.False(run.IsCompleted);
            Assert.Contains("default waiting", output.Lines().Single(), StringComparison.Ordinal);

            await MigrateAsync(schema);
            var request = await QueueConfiguredAsync(schema, await SnapshotAsync(null));
            await WaitForStatusAsync(schema, request, run);
        }
        finally
        {
            await stop.CancelAsync();
        }

        var result = await run;
        var lines = output.Lines();
        result.AssertExit(0);
        Assert.Equal(["default waiting: the database is not migrated yet.", "default ready", "default claim ok"], lines.Take(3));
        Assert.Equal(1, lines.Count(line => line.StartsWith("default waiting", StringComparison.Ordinal)));
        Assert.Equal(1, lines.Count(line => line == "default ready"));
    }

    [Fact]
    public async Task Publisher_exits_2_for_a_studio_applications_path_that_cannot_be_created_and_names_the_setting_but_not_the_path()
    {
        await using var scenario = await AdminScenario.NewAsync(database, migrate: true, CancellationToken);
        var file = Path.GetTempFileName();
        try
        {
            var path = Path.Combine(file, "apps");

            var result = await scenario.RunAsync(
                ["publisher"],
                extra: new Dictionary<string, string?> { ["Tenancy:Source"] = "directory", ["Studio:ApplicationsPath"] = path });

            result.AssertExit(2);
            Assert.Empty(result.Output);
            var message = Assert.Single(result.Error);
            Assert.Contains("Studio:ApplicationsPath", message, StringComparison.Ordinal);
            Assert.DoesNotContain(path, message, StringComparison.Ordinal);
            Assert.DoesNotContain(file, message, StringComparison.Ordinal);
        }
        finally
        {
            File.Delete(file);
        }
    }

    [Fact]
    public async Task Under_the_configuration_source_a_tenant_without_a_schema_connection_string_exits_2_and_names_the_setting()
    {
        var schema = await MigratedTenantDatabaseAsync();
        var settings = await ConfiguredSettingsAsync(schema);
        settings.Remove("Tenants:default:SchemaConnectionString");
        var output = new SynchronizedWriter();

        var result = await RunConfiguredAsync(settings, output, CancellationToken);

        result.AssertExit(2);
        Assert.Empty(output.Lines());
        var message = Assert.Single(result.Error);
        Assert.Contains("Tenants:default:SchemaConnectionString", message, StringComparison.Ordinal);
        Assert.DoesNotContain("Password", message, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain(PostgreSqlServer.RolePassword + ";", message, StringComparison.Ordinal);
    }

    // A publisher whose lease is short, so that a test sees renewal and reclaim in seconds.
    private static readonly TimeSpan _testLease = TimeSpan.FromSeconds(2);

    private sealed record RunningPublisher(CancellationTokenSource Stop, Task<AdminResult> Run)
    {
        public async Task<AdminResult> StopAsync()
        {
            await Stop.CancelAsync();
            var result = await Run;
            Stop.Dispose();
            return result;
        }
    }

    // The synchronized writer takes its own lock for each write, so a read under that lock sees whole lines.
    private static string PublisherOutput(TextWriter synchronized, StringWriter text)
    {
        lock (synchronized)
        {
            return text.ToString();
        }
    }

    private static async Task<RunningPublisher> StartPublisherAsync(
        AdminScenario scenario, TimeSpan lease, TextWriter? output = null, IMeterFactory? meters = null)
    {
        var stop = CancellationTokenSource.CreateLinkedTokenSource(CancellationToken);
        return new RunningPublisher(
            stop, scenario.RunAsync(["publisher"], output, stop, extra: await DirectoryWithScenariosAsync(), publisherLease: lease, meterFactory: meters));
    }

    // A meter factory of the test's own and a counter of the rounds of the requests loops of the publishers that use it, see
    // docs/reference/publisher.md#publisher. A publisher started with the factory counts only its own rounds, even when tests run in parallel.
    private sealed class PublisherRounds : IDisposable
    {
        private readonly ServiceProvider _services = new ServiceCollection().AddMetrics().BuildServiceProvider();
        private readonly ScopedCounter _counter;

        public PublisherRounds() =>
            _counter = new ScopedCounter(Factory, AxisMetrics.PublisherRounds, (AxisTelemetry.PublisherLoopTag, "requests"));

        public IMeterFactory Factory => _services.GetRequiredService<IMeterFactory>();

        public long Count => _counter.Count;

        public Task<long> WaitForAsync(long atLeast, string failure) => _counter.WaitForAsync(atLeast, failure);

        public void Dispose()
        {
            _counter.Dispose();
            _services.Dispose();
        }
    }

    // The directory source, and the server where the contract scenarios of a publish create their databases.
    private static async Task<Dictionary<string, string?>> DirectoryWithScenariosAsync() =>
        new(_directory) { ["Scenarios:ServerConnectionString"] = await PostgreSqlServer.ScenarioConnectionStringAsync() };

    // The output without the lines of the scenarios that the contracts step ran.
    private static string[] WithoutScenarioLines(IEnumerable<string> output, string tenant) =>
        [.. output.Where(line => !line.StartsWith($"{tenant} scenario ", StringComparison.Ordinal))];

    // Holds a lock on the table of releases, so that a request stops at its activation until the test releases it.
    private sealed class ReleasesHold : IAsyncDisposable
    {
        private readonly NpgsqlConnection _connection;
        private bool _released;

        private ReleasesHold(NpgsqlConnection connection) => _connection = connection;

        public static async Task<ReleasesHold> StartAsync(AdminScenario scenario, string tenant)
        {
            var connection = new NpgsqlConnection(new NpgsqlConnectionStringBuilder(await PostgreSqlServer.AdminConnectionStringAsync())
            {
                Database = $"axis_{tenant}",
                Pooling = false,
            }.ConnectionString);
            await connection.OpenAsync(CancellationToken);
            await using var command = new NpgsqlCommand("BEGIN; LOCK TABLE axis.releases IN ACCESS EXCLUSIVE MODE", connection);
            await command.ExecuteNonQueryAsync(CancellationToken);
            return new ReleasesHold(connection);
        }

        // Ends the transaction. Calling it again does nothing.
        public async Task ReleaseAsync()
        {
            if (_released)
            {
                return;
            }

            _released = true;
            await using var command = new NpgsqlCommand("COMMIT", _connection);
            await command.ExecuteNonQueryAsync(CancellationToken);
        }

        public async ValueTask DisposeAsync() => await _connection.DisposeAsync();
    }

    // Ends the session of the publisher that waits on the lock of ReleasesHold, as a crash of the database connection does.
    private static async Task CutWaitingConnectionAsync(AdminScenario scenario, string tenant) =>
        await WaitForAsync(
            async () => (long)(await PostgreSqlServer.AdminScalarAsync(
                new NpgsqlConnectionStringBuilder(scenario.Platform) { Database = "postgres" }.ConnectionString,
                $"SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE datname = 'axis_{tenant}' AND wait_event_type = 'Lock'",
                CancellationToken))!,
            ended => ended >= 1,
            "No session of the publisher waited on the lock.",
            TimeSpan.FromSeconds(60));

    // Makes the row look as if a publisher claimed it and then died: running, with the given claims and lease.
    private static async Task SetRunningAsync(AdminScenario scenario, string tenant, Guid request, int claims, string leaseSql) =>
        await ScalarAsync(
            scenario,
            tenant,
            $"UPDATE axis.publish_requests SET status = 'running', claimed_by = 'dead-publisher', claims = {claims}, started_at = now(), lease_until = {leaseSql} WHERE id = '{request}'");

    private static async Task WaitForStatusAsync(AdminScenario scenario, string tenant, Guid request, params string[] statuses) =>
        await WaitForAsync<string?>(
            async () => (string?)await ScalarAsync(scenario, tenant, $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"),
            status => Array.IndexOf(statuses, status) >= 0,
            $"The request did not reach {string.Join(" or ", statuses)}.",
            TimeSpan.FromSeconds(180));

    // Runs the publisher until the request is final, then stops it and returns its result.
    private static async Task<AdminResult> RunPublisherAsync(AdminScenario scenario, string tenant, Guid request)
    {
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(CancellationToken);
        var run = scenario.RunAsync(["publisher"], stop: stop, extra: await DirectoryWithScenariosAsync());
        try
        {
            await WaitForAsync(
                async () => (Status: (string?)await ScalarAsync(scenario, tenant, $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"), Completed: run.IsCompleted),
                state => state.Status is "succeeded" or "failed" || state.Completed,
                "The request did not end and the publisher did not stop. The state is status and whether the command ended.",
                TimeSpan.FromSeconds(180));
        }
        finally
        {
            await stop.CancelAsync();
        }

        return await run;
    }

    // Stores a request over the runtime role, as the server will.
    private static async Task<Guid> QueueAsync(AdminScenario scenario, string tenant, string snapshot, string kind = "publish")
    {
        var row = await scenario.RowAsync(tenant);
        var password = AdminScenario.Cipher.Decrypt(tenant, TenantSecretFields.RuntimePassword, row.RuntimePassword).Reveal();
        await using var connection = new NpgsqlConnection(scenario.TenantConnectionString(tenant, row.RuntimeUser, password));
        return await InsertRequestAsync(connection, snapshot, kind);
    }

    private static async Task<Guid> InsertRequestAsync(NpgsqlConnection connection, string snapshot, string kind)
    {
        await connection.OpenAsync(CancellationToken);
        var id = Guid.CreateVersion7();
        await using var command = new NpgsqlCommand(
            """
            INSERT INTO axis.publish_requests (id, application_id, kind, status, snapshot, requested_by, requested_by_name, requested_at)
            VALUES (@id, @application, @kind, 'queued', @snapshot, 'author', 'Author User', clock_timestamp())
            """,
            connection);
        command.Parameters.AddWithValue("id", id);
        command.Parameters.AddWithValue("application", Guid.Parse(await ApplicationIdAsync()));
        command.Parameters.AddWithValue("kind", kind);
        command.Parameters.Add(new NpgsqlParameter("snapshot", NpgsqlTypes.NpgsqlDbType.Jsonb) { Value = snapshot });
        await command.ExecuteNonQueryAsync(CancellationToken);
        return id;
    }

    // A tenant database that the server would have migrated and granted.
    private async Task<string> MigratedTenantDatabaseAsync()
    {
        var schema = await database.CreateDatabaseAsync("publisher", CancellationToken);
        await MigrateAsync(schema);
        return schema;
    }

    private static async Task MigrateAsync(string schema)
    {
        await using (var configuration = new ConfigurationDbContext(new DbContextOptionsBuilder<ConfigurationDbContext>().UseNpgsql(schema).Options))
        {
            await configuration.Database.MigrateAsync(CancellationToken);
        }

        await using (var data = new DataDbContext(new DbContextOptionsBuilder<DataDbContext>().UseNpgsql(schema).Options))
        {
            await data.Database.MigrateAsync(CancellationToken);
        }

        await using (var processes = new ProcessesDbContext(new DbContextOptionsBuilder<ProcessesDbContext>().UseNpgsql(schema).Options))
        {
            await processes.Database.MigrateAsync(CancellationToken);
        }

        await PostgreSqlServer.GrantRuntimeRoleAsync(schema, CancellationToken);
    }

    // The settings of one tenant, 'default', under the configuration source.
    private static async Task<Dictionary<string, string?>> ConfiguredSettingsAsync(string schema)
    {
        var settings = new Dictionary<string, string?>
        {
            ["Tenancy:Source"] = "configuration",
            ["Tenants:default:Hosts:0"] = "default.example.test",
            ["Tenants:default:ConnectionString"] = PostgreSqlServer.RuntimeConnectionString(schema),
            ["Tenants:default:SchemaConnectionString"] = schema,
            [$"Tenants:default:Bindings:{UrlBinding}:Kind"] = "url",
            [$"Tenants:default:Bindings:{UrlBinding}:Value"] = "https://purchasing.example.test",
            ["Extensions:Path"] = SamplePackages.Path,
            ["Modules:Path"] = SampleModules.Path,
            ["Scenarios:ServerConnectionString"] = await PostgreSqlServer.ScenarioConnectionStringAsync(),
        };
        foreach (var (key, value) in PurchasingBindings.Settings("default"))
        {
            settings[key] = value;
        }
        foreach (var (key, value) in CompanyBindings.Settings("default"))
        {
            settings[key] = value;
        }

        return settings;
    }

    private static async Task<AdminResult> RunConfiguredAsync(
        Dictionary<string, string?> settings,
        SynchronizedWriter output,
        CancellationToken stop,
        HttpMessageHandler? identityProvider = null,
        IMeterFactory? meterFactory = null)
    {
        // The databases run without TLS, which only Development and Testing allow.
        settings.TryAdd("DOTNET_ENVIRONMENT", "Testing");
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(settings).Build();
        using var error = new StringWriter();
        var exit = await AdminCommands.RunAsync(
            ["publisher"], configuration, TextReader.Null, output, error, Publisher.DefaultLeaseDuration, Publisher.DefaultTestLimit, identityProvider, stop, meterFactory: meterFactory);
        return new AdminResult(exit, output.Lines(), error.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
    }

    // Runs the publisher until the request is final, then stops it and returns its result.
    private static async Task<AdminResult> RunConfiguredPublisherAsync(
        string schema, Guid request, Dictionary<string, string?>? settings = null, HttpMessageHandler? identityProvider = null)
    {
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(CancellationToken);
        var output = new SynchronizedWriter();
        var run = RunConfiguredAsync(settings ?? await ConfiguredSettingsAsync(schema), output, stop.Token, identityProvider);
        try
        {
            await WaitForStatusAsync(schema, request, run);
        }
        finally
        {
            await stop.CancelAsync();
        }

        return await run;
    }

    private static async Task WaitForStatusAsync(string schema, Guid request, Task<AdminResult> run)
    {
        var state = await WaitForAsync(
            async () => (Status: (string?)await ConfiguredScalarAsync(schema, $"SELECT status FROM axis.publish_requests WHERE id = '{request}'"), Completed: run.IsCompleted),
            state => state.Status is "succeeded" or "failed" || state.Completed,
            "The request did not end and the publisher did not stop. The state is status and whether the command ended.",
            TimeSpan.FromSeconds(180));
        Assert.Equal("succeeded", state.Status);
    }

    private static Task<object?> ConfiguredScalarAsync(string schema, string sql) =>
        PostgreSqlServer.AdminScalarAsync(schema, sql, CancellationToken);

    // Stores a request over the runtime role, as the server will.
    private static async Task<Guid> QueueConfiguredAsync(string schema, string snapshot)
    {
        await using var connection = new NpgsqlConnection(PostgreSqlServer.RuntimeConnectionString(schema));
        return await InsertRequestAsync(connection, snapshot, "publish");
    }

    private static async Task<string> ApplicationIdAsync()
    {
        using var manifest = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(_sample, "application.json"), CancellationToken));
        return manifest.RootElement.GetProperty("id").GetString()!;
    }

    // Every JSON file of the sample, as the publish route will store it. A title field that is replaced makes the entity not compile.
    private static async Task<string> SnapshotAsync(string? breakTitle, params (string File, string Content)[] extra)
    {
        var items = new JsonArray();
        foreach (var path in Directory.EnumerateFiles(_sample, "*.json", SearchOption.AllDirectories).Order(StringComparer.Ordinal))
        {
            var file = Path.GetRelativePath(_sample, path).Replace('\\', '/');
            var bytes = await File.ReadAllBytesAsync(path, CancellationToken);
            var content = Encoding.UTF8.GetString(bytes);
            if (breakTitle is not null && file == "entities/purchase-request.json")
            {
                var broken = content.Replace("\"name\": \"title\", \"type\": \"text\"", breakTitle, StringComparison.Ordinal);
                Assert.NotEqual(content, broken);
                content = broken;
            }

            items.Add(new JsonObject { ["file"] = file, ["version"] = Convert.ToHexStringLower(SHA256.HashData(bytes)), ["content"] = content });
        }

        foreach (var (file, content) in extra)
        {
            items.Add(new JsonObject { ["file"] = file, ["version"] = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(content))), ["content"] = content });
        }

        return items.ToJsonString();
    }

    // Two active tenants with the purchase request sample's bindings, in id order.
    private static async Task<string[]> CreateTenantsAsync(AdminScenario scenario)
    {
        var ids = new[] { scenario.NewTenantId(), scenario.NewTenantId() }.Order(StringComparer.Ordinal).ToArray();
        await using var context = new PlatformDbContext(new DbContextOptionsBuilder<PlatformDbContext>().UseNpgsql(scenario.Platform).Options);
        foreach (var id in ids)
        {
            (await scenario.CreateAsync(id, $"{id}.example.test")).AssertExit(0);
            context.TenantBindings.Add(new TenantBindingRow { TenantId = id, Name = UrlBinding, Kind = "url", Url = "https://purchasing.example.test" });
            context.TenantBindings.AddRange(PurchasingBindings.Rows(id));
            context.TenantBindings.AddRange(CompanyBindings.Rows(id));
        }

        await context.SaveChangesAsync(CancellationToken);
        return ids;
    }

    private static Task<object?> ScalarAsync(AdminScenario scenario, string id, string sql) =>
        PostgreSqlServer.AdminScalarAsync(new NpgsqlConnectionStringBuilder(scenario.Platform) { Database = $"axis_{id}" }.ConnectionString, sql, CancellationToken);

    // The test reads the output while the publisher writes it.
    private sealed class SynchronizedWriter : StringWriter
    {
        private readonly object _lock = new();

        public override void WriteLine(string? value)
        {
            lock (_lock)
            {
                base.WriteLine(value);
            }
        }

        public override string ToString()
        {
            lock (_lock)
            {
                return base.ToString();
            }
        }

        public string[] Lines() => ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    }
}
