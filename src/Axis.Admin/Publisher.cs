using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Configuration.Compilation;
using Axis.Configuration.Diagnostics;
using Axis.Configuration.Loading;
using Axis.Configuration.Packages;
using Axis.Configuration.Releases;
using Axis.Configuration.Storage;
using Axis.Core.Telemetry;
using Axis.Data;
using Axis.Data.Audit;
using Axis.Data.Profiles;
using Axis.Data.Records;
using Axis.Data.Storage;
using Axis.Processes.Instances;
using Axis.Processes.Storage;
using Axis.Processes.Work;
using Axis.Studio;
using Axis.Tenancy;
using Axis.Tenancy.Platform;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using NpgsqlTypes;

namespace Axis.Admin;

/// <summary>
/// <c>publisher</c>: runs the <c>publish</c>, <c>validate</c>, <c>activate</c>, <c>accept</c>, <c>test</c>, <c>build</c> and <c>run</c> requests that Studio stores in the tenant
/// databases, until it is stopped. Each poll round it claims the oldest queued request of every active tenant that is on this build's schema
/// version. A <c>publish</c> runs the steps of an activation, compiling from the stored snapshot and never from a folder. A
/// <c>validate</c> runs the compile and every activation check in a transaction that it rolls back. An <c>activate</c> runs the
/// same steps with the stored release in place of the compile: it rebuilds the release's model from its stored files, refuses
/// a release that pins a package version that is not installed with <c>AXC0146</c>, and then activates it with every
/// activation check, so a migration that the release lacks is <c>AXC0174</c>. It never reads a folder and stores no new
/// release. A <c>publish</c> and an <c>activate</c> also update the realm of a tenant that has one, after the activation committed: a
/// realm failure fails the request, and the new release stays active. A preview tenant has no realm, and a <c>validate</c> or a
/// <c>test</c> never updates one. A request ends <c>succeeded</c> or <c>failed</c>, with its diagnostics. A <c>publish</c> and an <c>activate</c> write
/// their audit record in the same transaction, and a <c>validate</c> writes none. A request of another tenant stays queued.
/// A <c>publish</c> request with target <c>preview</c> runs the same steps on the tenant's preview tenant, with that tenant's
/// database, schema role and bindings, and writes its history row there. The request itself stays in the tenant's database,
/// where its final status and diagnostics go, and it writes no audit record. Without a preview tenant it fails with
/// <c>AXC0216</c>. While the preview tenant exists but is not served, the request stays queued. A <c>validate</c> or
/// <c>activate</c> with target <c>preview</c> is never claimed.
/// A <c>publish</c> and a <c>validate</c> first run the contract scenarios of the pinned modules in a <c>contracts</c> step, after
/// <c>version</c> and before the compile, in the same way and with the same limit as a <c>test</c>, except that a stop never cuts
/// them short. A failing scenario fails the request with <c>AXC0342</c>, so nothing is stored or activated, and the outcomes go on
/// the request. Without the setting and with scenarios to run, the step fails with <c>AXC0217</c>. A request without contract
/// scenarios has no such step.
/// A <c>test</c> compiles the snapshot and runs its test scenarios, each in its own temporary database that the scenario role
/// of <c>Scenarios:ServerConnectionString</c> creates, and stores each scenario's outcome on the request. It touches no
/// tenant database except to store the request's status and results, and writes no audit record and no release id. Without the
/// setting it fails with <c>AXC0217</c>, and an unknown scenario name fails it with <c>AXC0218</c>.
/// A <c>test</c> that names a package compiles nothing and runs no scenario. It sends that package's files from the snapshot to
/// <c>application-package-host</c> as a <c>test</c>, see <see cref="ApplicationPackageBuilds"/>, and stores each test's outcome and the lines the host wrote
/// as the request's <c>output</c>. It ends <c>succeeded</c> when every test passed. A refused or unanswered test fails it with <c>AXC0149</c> or <c>AXC0152</c>, and without
/// <c>Extensions:ApplicationPackages</c> it fails with <c>AXC0148</c> and sends nothing. A stop ends it at once with <c>AXC0220</c>.
/// A <c>build</c> names a package. It sends that package's files from the snapshot to <c>application-package-host</c> as a <c>build</c>, see
/// <see cref="ApplicationPackageBuilds"/>, and stores the lines the host wrote as the request's <c>output</c>. It stores no release, writes
/// no audit record and activates nothing. It ends <c>succeeded</c> when the host built the package. A refused or unanswered build fails it with
/// <c>AXC0149</c>, each at its file with the problem's line and column, or <c>AXC0152</c>, and without <c>Extensions:ApplicationPackages</c> it
/// fails with <c>AXC0148</c> and sends nothing. A stop ends it at once with <c>AXC0220</c>.
/// A <c>run</c> names a package, an operation and an input. It builds the package as a <c>build</c> does, starts one runner from the built files through
/// its own egress proxy, and sends one <c>run</c> with the input and the tenant's <c>url</c> and <c>secret</c> bindings that the operation declares, see
/// <see cref="ApplicationPackageRuns"/>. It stores the call as the request's <c>run</c>, and the lines the host wrote as its <c>output</c>. It ends
/// <c>succeeded</c> when the build raised no diagnostic and the operation succeeded. A refused or unanswered build fails it with <c>AXC0149</c> or <c>AXC0152</c> and
/// stores no <c>run</c>, and without <c>Extensions:ApplicationPackages</c> it fails with <c>AXC0148</c> and sends nothing. A stop ends it at once with <c>AXC0220</c>.
/// In a cell a <c>run</c> adds the call's CPU seconds to the tenant's package run time a day, as the worker counts a call, and never holds or refuses the run. A count that
/// fails is written once for the tenant and the run still ends, see <see href="docs/reference/tenant-quotas.md#package-run-time-a-day">package run time a day</see>.
/// An <c>accept</c> applies a person's draft to the application's folder, see <see href="docs/reference/revisions-and-drafts.md#accepting-a-draft">accepting a draft</see>.
/// Holding the folder's write lock throughout, it fails when the draft is not the requester's or a resource the draft read has changed on
/// <c>main</c> (<c>AXC0377</c>), then runs the steps of a <c>validate</c> on the applied files, with their contract scenarios, and
/// then a <c>test</c> step with the application's own test scenarios, in the same way and with the same limit as a <c>test</c>
/// request, except that a stop never cuts them short. Only then does it write the changed files and commit one revision, and on any
/// failure the folder and <c>main</c> stay as they were. It stores the outcomes of the scenarios on the request, the contract
/// scenarios first. When an accept succeeds, it moves the <c>ready</c> authoring request of the draft to <c>accepted</c>, erases that
/// request's refresh token and writes <c>authoringRequest.accepted</c>, in the transaction that ends the request, see
/// <see href="docs/reference/authoring-requests.md#accepting">accepting</see>.
/// The first four kinds share one queue for each application, oldest first. The <c>test</c>, <c>build</c> and <c>run</c> requests form a queue of their
/// own for each application, and run in a second loop of this process, so a long test, build or run holds up no publish and a publish holds
/// up no test, build or run. While a request runs,
/// the publisher renews its lease. A running request whose lease has run out is claimed again, and the third such claim to
/// run out ends it <c>failed</c> with <c>AXC0215</c>. The <c>claims</c> count fences the final update, so a publisher that
/// lost its claim changes nothing. A request whose run throws, such as when the tenant connection broke, has its lease ended at once,
/// so the next round claims it again on a new connection, within the same three claims. Every step runs as the tenant's schema role. A <c>test</c> may run for at most
/// 10 minutes, and past that its running scenario fails, its database is dropped and the request ends <c>failed</c> with
/// <c>AXC0219</c>. A stop ends a running <c>test</c>, <c>build</c> or <c>run</c> at once in the same way, with <c>AXC0220</c>, and lets a running
/// <c>publish</c>, <c>validate</c>, <c>activate</c> or <c>accept</c> finish. Then the loops end. The tenants come from the tenant directory or from the <c>Tenants</c> configuration section,
/// see <see cref="IPublisherTenants"/>. After a <c>publish</c> or an <c>activate</c> that left a work item due now for the tenant, such
/// as a schedule trigger that is past due, the publisher sends the wake signal for that tenant, and a failure to send it fails nothing.
/// Under the directory source it also runs the provisioning jobs of <c>platform.jobs</c> in a third loop, see <see cref="ProvisioningJobs"/>.
/// A stop lets a running job finish. In a fourth loop it also checks the pending host requests of <c>platform.tenant_host_requests</c> every
/// <c>Cell:HostCheckInterval</c>, see <see cref="TenantHostVerification"/>. In a fifth loop it deletes the stored tenant exports that are older
/// than 7 days every hour, see <see cref="TenantExportSweep"/>, and only with the export storage settings. With a Studio setting it also holds the Studio folders and their write lock, see <see cref="PublisherStudio"/>. A failed round writes one line, and the next round tries again.
/// With <c>Extensions:ApplicationPackages</c> on, the <c>compile</c> step of a <c>publish</c> first sends each application package to
/// <c>application-package-host</c> to build, see <see cref="ApplicationPackageBuilds"/>, and a refused or unanswered build fails it. The built files go into the release it stores.
/// Each pass of the requests loop and of the tests loop over the served tenants counts once in <c>axis.publisher.rounds</c>, see docs/reference/publisher.md#publisher.
/// </summary>
internal sealed class Publisher(
    ReleaseSettings settings,
    string? scenarioServer,
    IPublisherTenants tenants,
    SensitiveValues sensitive,
    TimeSpan leaseDuration,
    TimeSpan testLimit,
    TextWriter output,
    TextWriter error,
    PublisherRoundMetrics rounds,
    CancellationToken stopping,
    ProvisioningJobs? jobs = null,
    TenantHostVerification? hosts = null,
    TenantExportSweep? exports = null,
    PublisherStudio? studio = null,
    ApplicationPackageBuilds? packageBuilds = null,
    ApplicationPackageRuns? packageRuns = null,
    TenantDailyCounterStore? packageRunTime = null)
{
    /// <summary>The Studio folders this publisher reads and writes, or null when no Studio setting is set.</summary>
    internal PublisherStudio? Studio { get; } = studio;

    // Both loops write to these.
    private readonly TextWriter _output = TextWriter.Synchronized(output);
    private readonly TextWriter _error = TextWriter.Synchronized(error);

    // A failed count of a tenant's package run time is written once for the tenant.
    private readonly ConcurrentDictionary<string, byte> _warnedRunTime = new(StringComparer.Ordinal);

    internal static readonly TimeSpan DefaultLeaseDuration = TimeSpan.FromMinutes(5);

    internal static readonly TimeSpan DefaultTestLimit = TimeSpan.FromMinutes(10);

    internal static readonly TimeSpan PollInterval = TimeSpan.FromSeconds(1);

    private static readonly string _claimedBy = $"{Environment.MachineName}-{Environment.ProcessId}";

    private const int MaxClaims = 3;

    // Claims of one tenant database take this lock, so two publishers cannot both see no running request of an application.
    private const long ClaimLockKey = 0x4158_4953_5055_424C; // "AXISPUBL"

    private const string ExhaustedSql =
        """
        UPDATE axis.publish_requests
        SET status = 'failed', finished_at = clock_timestamp(), diagnostics = @diagnostics
        WHERE kind IN ('publish', 'validate', 'activate', 'test', 'build', 'run', 'accept') AND status = 'running' AND lease_until < clock_timestamp() AND claims >= @max
        RETURNING id, application_id, requested_by, kind, release_id, target
        """;

    // clock_timestamp() and not now(): now() is fixed when the transaction starts, before the wait for the lock.
    private const string ClaimSql =
        """
        WITH next AS (
          SELECT r.id FROM axis.publish_requests r
          WHERE r.kind IN ('publish', 'validate', 'activate', 'test', 'build', 'run', 'accept') AND (r.kind IN ('test', 'build', 'run')) = @tests
            AND (r.status = 'queued'
                 OR (r.status = 'running' AND r.lease_until < clock_timestamp() AND r.claims < @max))
            AND (r.target = 'tenant' OR (r.target = 'preview' AND r.kind = 'publish' AND @preview))
            AND NOT EXISTS (SELECT 1 FROM axis.publish_requests o
                            WHERE o.application_id = r.application_id AND o.status = 'running' AND o.id <> r.id
                              AND (o.kind IN ('test', 'build', 'run')) = (r.kind IN ('test', 'build', 'run')))
          ORDER BY r.requested_at, r.id LIMIT 1
          FOR UPDATE SKIP LOCKED)
        UPDATE axis.publish_requests p
        SET status = 'running', claimed_by = @me, lease_until = clock_timestamp() + @lease,
            claims = p.claims + 1, started_at = coalesce(p.started_at, clock_timestamp())
        FROM next WHERE p.id = next.id
        RETURNING p.id, p.application_id, p.snapshot::text, p.requested_by, p.kind, p.claims, p.label, p.note, p.release_id, p.target, p.scenario_names::text, p.draft_id, p.folder, p.client, p.package, p.operation, p.input::text
        """;

    private const string RenewSql =
        """
        UPDATE axis.publish_requests
        SET lease_until = clock_timestamp() + @lease
        WHERE id = @id AND status = 'running' AND claims = @claims
        """;

    // Ends the lease at once, so the next poll round claims the request again. The claims count still limits it to three.
    private const string ReleaseSql =
        """
        UPDATE axis.publish_requests
        SET lease_until = clock_timestamp()
        WHERE id = @id AND status = 'running' AND claims = @claims
        """;

    // The claims count is the fencing token: it goes up on every claim, so a publisher that lost its claim changes no row.
    private const string FinishSql =
        """
        UPDATE axis.publish_requests
        SET status = @status, finished_at = now(), release_id = @release, diagnostics = @diagnostics, scenario_results = @scenarios, package_tests = @packageTests, output = @output, run = @run
        WHERE id = @id AND status = 'running' AND claims = @claims
        """;

    private volatile IReadOnlyList<PublisherTenant> _served = [];

    public async Task<int> RunAsync()
    {
        try
        {
            var problem = await tenants.CheckAsync(stopping);
            if (problem is not null)
            {
                _error.WriteLine(problem);
                return 1;
            }

            _served = await tenants.ReadAsync(stopping);
        }
        catch (OperationCanceledException)
        {
            return 0;
        }
        catch (Exception exception)
        {
            _error.WriteLine($"The tenant directory could not be read: {TenantDatabaseSteps.Safe(exception)}");
            return 1;
        }

        // Two loops, so a long test holds up no publish. Only the first reads the tenants again. A third runs the provisioning jobs,
        // a fourth checks the host requests and a fifth deletes the old tenant exports.
        await Task.WhenAll(
            LoopAsync(tests: false),
            LoopAsync(tests: true),
            jobs is null ? Task.CompletedTask : JobsLoopAsync(jobs),
            hosts is null ? Task.CompletedTask : HostsLoopAsync(hosts),
            exports is null ? Task.CompletedTask : ExportsLoopAsync(exports));
        return 0;
    }

    // Checks the host requests once each interval. A stop is checked between rounds, so a running round finishes.
    private async Task HostsLoopAsync(TenantHostVerification verification)
    {
        while (!stopping.IsCancellationRequested)
        {
            try
            {
                await verification.RunRoundAsync(_output, CancellationToken.None);
            }
            catch (Exception exception)
            {
                _output.WriteLine($"platform host check failed: {TenantDatabaseSteps.Safe(exception)}");
            }

            try
            {
                await Task.Delay(verification.Interval, stopping);
            }
            catch (OperationCanceledException)
            {
                // A stop ends the loop.
            }
        }
    }

    // Deletes the old tenant exports once each interval. A stop is checked between rounds, so a running round finishes.
    private async Task ExportsLoopAsync(TenantExportSweep sweep)
    {
        while (!stopping.IsCancellationRequested)
        {
            try
            {
                await sweep.RunRoundAsync(DateTimeOffset.UtcNow, _output, CancellationToken.None);
            }
            catch (Exception exception)
            {
                _output.WriteLine($"platform export sweep failed: {TenantDatabaseSteps.Safe(exception)}");
            }

            try
            {
                await Task.Delay(TenantExportSweep.Interval, stopping);
            }
            catch (OperationCanceledException)
            {
                // A stop ends the loop.
            }
        }
    }

    // Runs the provisioning jobs one at a time. A stop is checked only between jobs, so a running job finishes.
    private async Task JobsLoopAsync(ProvisioningJobs provisioning)
    {
        while (!stopping.IsCancellationRequested)
        {
            var claimed = false;
            try
            {
                claimed = await provisioning.RunNextAsync(_output, CancellationToken.None);
            }
            catch (Exception exception)
            {
                _output.WriteLine($"platform claim failed: {TenantDatabaseSteps.Safe(exception)}");
            }

            if (!claimed)
            {
                try
                {
                    await Task.Delay(PollInterval, stopping);
                }
                catch (OperationCanceledException)
                {
                    // A stop ends the loop.
                }
            }
        }
    }

    private async Task LoopAsync(bool tests)
    {
        var lastRead = Stopwatch.StartNew();
        while (!stopping.IsCancellationRequested)
        {
            if (!tests && lastRead.Elapsed >= tenants.ReadInterval)
            {
                lastRead.Restart();
                try
                {
                    _served = await tenants.ReadAsync(stopping);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                catch (Exception exception)
                {
                    // The previous list stays, so a short outage of the platform database stops no tenant.
                    _error.WriteLine($"The tenant directory could not be read: {TenantDatabaseSteps.Safe(exception)}");
                }
            }

            var claimed = false;
            var completed = true;
            foreach (var tenant in _served)
            {
                if (stopping.IsCancellationRequested)
                {
                    completed = false;
                    break;
                }

                claimed |= await RunNextAsync(tenant, tests);
            }

            // A pass that a stop cut short is no round.
            if (completed)
            {
                rounds.RecordRound(tests);
            }

            if (!claimed)
            {
                try
                {
                    await Task.Delay(PollInterval, stopping);
                }
                catch (OperationCanceledException)
                {
                    // A stop ends the loop.
                }
            }
        }
    }

    // Claims and runs one request of the tenant. Returns whether one was claimed.
    private async Task<bool> RunNextAsync(PublisherTenant tenant, bool tests)
    {
        var id = tenant.Id;
        await using var connections = tenant.Connect();
        ClaimedRequest? request;
        try
        {
            request = await ClaimAsync(connections, tenant, tests);
        }
        catch (Exception exception)
        {
            _output.WriteLine($"{id} claim failed: {TenantDatabaseSteps.Safe(exception)}");
            return false;
        }

        if (request is null)
        {
            return false;
        }

        _output.WriteLine($"{id} claim ok");
        try
        {
            await RunRequestAsync(tenant, connections, request);
        }
        catch (Exception exception)
        {
            _output.WriteLine($"{id} claim failed: {TenantDatabaseSteps.Safe(exception)}");
            await ReleaseClaimAsync(id, connections, request);
        }

        return true;
    }

    // A run that threw, such as when the tenant connection broke, leaves its request running under a lease that the publisher can
    // no longer renew or finish. Ending the lease lets the next round claim it again, on a new connection. A failure to do so leaves
    // the lease to run out.
    private async Task ReleaseClaimAsync(string tenantId, ITenantConnections connections, ClaimedRequest request)
    {
        try
        {
            await using var connection = await connections.OpenSchemaConnectionAsync();
            await using var command = new NpgsqlCommand(ReleaseSql, connection);
            command.Parameters.AddWithValue("id", request.Id);
            command.Parameters.AddWithValue("claims", request.Claims);
            if (await command.ExecuteNonQueryAsync() > 0)
            {
                _output.WriteLine($"{tenantId} claim released: the request runs again in the next round.");
            }
        }
        catch (Exception exception)
        {
            _output.WriteLine($"{tenantId} claim failed: {TenantDatabaseSteps.Safe(exception)}");
        }
    }

    private async Task<ClaimedRequest?> ClaimAsync(ITenantConnections connections, PublisherTenant tenant, bool tests)
    {
        var connection = await connections.SchemaConnectionAsync();
        await using var transaction = await connection.BeginTransactionAsync();
        await using (var lockCommand = new NpgsqlCommand("SELECT pg_advisory_xact_lock(@key)", connection, transaction))
        {
            lockCommand.Parameters.AddWithValue("key", ClaimLockKey);
            await lockCommand.ExecuteNonQueryAsync();
        }

        await FailExhaustedAsync(connection, transaction, tenant.Id);

        ClaimedRequest? claimed = null;
        await using (var command = new NpgsqlCommand(ClaimSql, connection, transaction))
        {
            command.Parameters.AddWithValue("me", _claimedBy);
            command.Parameters.AddWithValue("lease", leaseDuration);
            command.Parameters.AddWithValue("max", MaxClaims);
            command.Parameters.AddWithValue("tests", tests);
            // A preview request waits while its preview tenant exists but is not served. Without a preview tenant it is claimed, to fail.
            command.Parameters.AddWithValue("preview", !tenant.HasPreview || tenant.Preview is not null);
            await using var reader = await command.ExecuteReaderAsync();
            if (await reader.ReadAsync())
            {
                claimed = new ClaimedRequest(
                    reader.GetGuid(0),
                    reader.GetGuid(1),
                    await reader.IsDBNullAsync(2) ? null : reader.GetString(2),
                    reader.GetString(3),
                    reader.GetString(4),
                    reader.GetInt32(5),
                    await reader.IsDBNullAsync(6) ? null : reader.GetString(6),
                    await reader.IsDBNullAsync(7) ? null : reader.GetString(7),
                    await reader.IsDBNullAsync(8) ? null : reader.GetGuid(8),
                    reader.GetString(9),
                    await reader.IsDBNullAsync(10) ? null : reader.GetString(10),
                    await reader.IsDBNullAsync(11) ? null : reader.GetGuid(11),
                    await reader.IsDBNullAsync(12) ? null : reader.GetString(12),
                    await reader.IsDBNullAsync(13) ? null : reader.GetString(13),
                    await reader.IsDBNullAsync(14) ? null : reader.GetString(14),
                    await reader.IsDBNullAsync(15) ? null : reader.GetString(15),
                    await reader.IsDBNullAsync(16) ? null : reader.GetString(16));
            }
        }

        await transaction.CommitAsync();
        return claimed;
    }

    // A running request that was claimed three times and whose lease ran out again ends failed. A publish and an activate on the tenant get their audit record.
    private async Task FailExhaustedAsync(NpgsqlConnection connection, NpgsqlTransaction transaction, string tenant)
    {
        const string message = "The publisher stopped three times while running the request.";
        var exhausted = new List<(Guid Id, Guid ApplicationId, string RequestedBy, string Kind, Guid? ReleaseId, string Target)>();
        await using (var command = new NpgsqlCommand(ExhaustedSql, connection, transaction))
        {
            command.Parameters.Add(new NpgsqlParameter("diagnostics", NpgsqlDbType.Jsonb)
            {
                Value = DiagnosticsJson([new Diagnostic(DiagnosticCodes.PublishClaimsExhausted, message, "", "")]),
            });
            command.Parameters.AddWithValue("max", MaxClaims);
            await using var reader = await command.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                exhausted.Add((reader.GetGuid(0), reader.GetGuid(1), reader.GetString(2), reader.GetString(3), await reader.IsDBNullAsync(4) ? null : reader.GetGuid(4), reader.GetString(5)));
            }
        }

        foreach (var request in exhausted)
        {
            if (request.Kind is "publish" or "activate" && request.Target == "tenant")
            {
                await AppendAuditAsync(transaction, request.Kind, request.Id, request.ApplicationId, request.RequestedBy, false, request.ReleaseId);
            }

            _output.WriteLine($"{tenant} claim failed: {DiagnosticCodes.PublishClaimsExhausted} {message}");
        }
    }

    private async Task RunRequestAsync(PublisherTenant tenant, ITenantConnections connections, ClaimedRequest request)
    {
        using var renewing = new CancellationTokenSource();
        var renewal = RenewAsync(connections, request, renewing.Token);
        try
        {
            await RunRequestCoreAsync(tenant, connections, request, renewing, renewal);
        }
        finally
        {
            await StopRenewalAsync(renewing, renewal);
        }
    }

    // Builds the application packages in application-package-host before the compile, see
    // docs/reference/package-runners.md#an-applications-packages. Only a publish builds them.
    private async Task<ReleaseCompilationResult> CompilePublishAsync(IReadOnlyList<ResourceContent> files, ConfigurationDbContext configuration)
    {
        IReadOnlyDictionary<string, byte[]> builtFiles = new Dictionary<string, byte[]>();
        if (packageBuilds is not null && settings.ApplicationPackages)
        {
            var built = await packageBuilds.BuildAsync(files, CancellationToken.None);
            if (built.Diagnostics.Count > 0)
            {
                return new ReleaseCompilationResult(null, null, built.Diagnostics);
            }

            builtFiles = built.Files;
        }

        return await ReleaseCompiler.CompileAsync(files, configuration, settings.Packages.Versions, settings.Modules.Modules, ApplicationCompiler.DefaultMaxFileSize, settings.ApplicationPackages, builtFiles, cancellationToken: CancellationToken.None);
    }

    private async Task RunRequestCoreAsync(
        PublisherTenant tenant,
        ITenantConnections connections,
        ClaimedRequest request,
        CancellationTokenSource renewing,
        Task renewal)
    {
        var diagnostics = new List<Diagnostic>();
        var files = ParseSnapshot(request.Snapshot);
        var activation = new TenantReleaseActivation(settings.InlineRecomputeLimit, settings.ActivationTimeout, sensitive, _output, _error, CancellationToken.None);
        var preview = request.Target == "preview";
        if (preview && tenant.Preview is null)
        {
            const string missing = "The tenant has no preview tenant.";
            diagnostics.Add(new Diagnostic(DiagnosticCodes.PreviewTenantMissing, missing, "", ""));
            _output.WriteLine($"{tenant.Id} preview failed: {DiagnosticCodes.PreviewTenantMissing} {missing}");
            await StopRenewalAsync(renewing, renewal);
            await FinishAsync(tenant.Id, connections, request, new ReleaseRun(false, null), diagnostics, audit: false);
            return;
        }

        if (request.Kind == "build")
        {
            var lines = new JsonArray();
            var built = await BuildPackageAsync(tenant.Id, files, request.Package!, diagnostics, lines);
            await StopRenewalAsync(renewing, renewal);
            await FinishAsync(tenant.Id, connections, request, new ReleaseRun(built, null), diagnostics, audit: false, output: lines.ToJsonString());
            return;
        }

        if (request.Kind == "run")
        {
            var lines = new JsonArray();
            var (succeeded, called) = await RunPackageAsync(tenant, files, request, diagnostics, lines);
            await StopRenewalAsync(renewing, renewal);
            await FinishAsync(tenant.Id, connections, request, new ReleaseRun(succeeded, null), diagnostics, audit: false, output: lines.ToJsonString(), packageRun: called?.ToJsonString());
            return;
        }

        if (request.Kind == "test")
        {
            if (request.Package is { } package)
            {
                var packageTests = new JsonArray();
                var lines = new JsonArray();
                var passed = await TestPackageAsync(tenant.Id, files, package, diagnostics, packageTests, lines);
                await StopRenewalAsync(renewing, renewal);
                await FinishAsync(tenant.Id, connections, request, new ReleaseRun(passed, null), diagnostics, audit: false, scenarioResults: null, packageTests: packageTests.ToJsonString(), output: lines.ToJsonString());
                return;
            }

            var tested = await activation.TestAsync(
                tenant.Id,
                tenant.SchemaVersion,
                scenarioServer,
                files,
                request.ScenarioNames,
                settings.Packages,
                settings.Modules,
                diagnostics,
                testLimit,
                stopping,
                settings.ApplicationPackages);
            await StopRenewalAsync(renewing, renewal);
            await FinishAsync(tenant.Id, connections, request, new ReleaseRun(tested.Succeeded, null), diagnostics, audit: false, tested.Scenarios.ToJsonString());
            return;
        }

        var scenarioResults = new JsonArray();
        if (request.Kind == "validate")
        {
            var valid = await activation.ValidateAsync(
                tenant.Id,
                tenant.SchemaVersion,
                connections,
                tenant.Bindings,
                files is null
                    ? null
                    : configuration => ReleaseCompiler.CompileAsync(files, configuration, settings.Packages.Versions, settings.Modules.Modules, ApplicationCompiler.DefaultMaxFileSize, settings.ApplicationPackages, authoringWarnings: true, cancellationToken: CancellationToken.None),
                diagnostics,
                contracts: () => activation.ContractsAsync(tenant.Id, scenarioServer, files, settings.Packages, settings.Modules, diagnostics, scenarioResults, testLimit, settings.ApplicationPackages));
            await StopRenewalAsync(renewing, renewal);
            await FinishAsync(tenant.Id, connections, request, new ReleaseRun(valid, null), diagnostics, audit: false, ScenarioResultsJson(scenarioResults));
            return;
        }

        if (request.Kind == "accept")
        {
            var conflicted = new Dictionary<Diagnostic, StudioRevision?>(ReferenceEqualityComparer.Instance);
            var accepted = await AcceptAsync(tenant, connections, request, activation, diagnostics, scenarioResults, conflicted);
            await StopRenewalAsync(renewing, renewal);
            await FinishAsync(tenant.Id, connections, request, new ReleaseRun(accepted, null), diagnostics, audit: false, ScenarioResultsJson(scenarioResults), conflicted: conflicted);
            return;
        }

        if (request.Kind == "activate")
        {
            using var activateSignals = WorkSignals.Collect();
            var activated = await activation.RunAsync(
                tenant.Id,
                tenant.SchemaVersion,
                connections,
                tenant.Bindings,
                configuration => LoadStoredAsync(configuration, request, tenant.Id),
                diagnostics,
                ActivationActor.User(request.RequestedBy, null, null, request.Id),
                loadStep: "load",
                syncRealm: tenant.SyncRealm);
            await WakeAsync(tenant.Id, activateSignals);
            await StopRenewalAsync(renewing, renewal);
            await FinishAsync(tenant.Id, connections, request, activated, diagnostics, audit: true);
            return;
        }

        // A preview publish runs on the preview tenant's database. The lease, the final status and the diagnostics stay on the
        // tenant's own connections, where the request lives.
        var target = preview ? tenant.Preview! : tenant;
        await using var previewConnections = preview ? target.Connect() : null;
        ReleaseRun run;
        using var publishSignals = WorkSignals.Collect();
        if (files is null)
        {
            _output.WriteLine($"{target.Id} compile failed: The snapshot cannot be read.");
            run = new ReleaseRun(false, null);
        }
        else
        {
            run = await activation.RunAsync(
                target.Id,
                target.SchemaVersion,
                previewConnections ?? connections,
                target.Bindings,
                configuration => CompilePublishAsync(files, configuration),
                diagnostics,
                ActivationActor.User(request.RequestedBy, request.Label, request.Note, request.Id),
                syncRealm: target.SyncRealm,
                contracts: () => activation.ContractsAsync(target.Id, scenarioServer, files, settings.Packages, settings.Modules, diagnostics, scenarioResults, testLimit, settings.ApplicationPackages));
        }

        await WakeAsync(target.Id, publishSignals);

        // The renewal stops before the final update, so it cannot extend a lease that the update has just ended.
        await StopRenewalAsync(renewing, renewal);
        await FinishAsync(tenant.Id, connections, request, run, diagnostics, audit: !preview, ScenarioResultsJson(scenarioResults));
    }

    // Sends the one package of a test request to application-package-host to test, see
    // docs/reference/package-runners.md#an-applications-packages. It compiles nothing and runs no scenario, so it needs no scenario
    // server, and it touches no tenant data. The host's wait bounds it, so the test limit never applies. A stop ends it at once.
    private async Task<bool> TestPackageAsync(string tenantId, IReadOnlyList<ResourceContent>? files, string package, List<Diagnostic> diagnostics, JsonArray tests, JsonArray lines)
    {
        if (packageBuilds is null || !settings.ApplicationPackages)
        {
            diagnostics.Add(ApplicationPackageDiagnostics.Off($"{ApplicationLoader.PackagesFolderPrefix}{package}/{PackageCatalog.ManifestFileName}"));
        }
        else if (files is null)
        {
            _output.WriteLine($"{tenantId} package failed: The snapshot cannot be read.");
            return false;
        }
        else
        {
            try
            {
                var result = await packageBuilds.TestAsync(files, package, stopping);
                diagnostics.AddRange(result.Diagnostics);
                foreach (var outcome in result.Tests)
                {
                    var test = new JsonObject { ["name"] = outcome.Name, ["outcome"] = outcome.Outcome, ["message"] = outcome.Message };
                    if (outcome.DurationMs is { } durationMs)
                    {
                        test["durationMs"] = durationMs;
                    }

                    if (outcome.File is not null)
                    {
                        test["file"] = outcome.File;
                        test["line"] = outcome.Line;
                        test["column"] = outcome.Column;
                    }

                    tests.Add(test);
                }

                foreach (var line in result.Output)
                {
                    lines.Add(line);
                }
            }
            catch (OperationCanceledException) when (stopping.IsCancellationRequested)
            {
                diagnostics.Add(new Diagnostic(DiagnosticCodes.ScenarioStopped, "The publisher stopped while the package test ran.", "", ""));
            }
        }

        var failed = tests.Count(test => test!["outcome"]!.GetValue<string>() != PackageTestOutcome.Passed);
        foreach (var diagnostic in diagnostics)
        {
            _output.WriteLine($"{tenantId} package failed: {diagnostic.Code} {diagnostic.Message}");
        }

        if (diagnostics.Count == 0)
        {
            _output.WriteLine(failed > 0 ? $"{tenantId} package failed: {failed} of {tests.Count} tests failed." : $"{tenantId} package ok");
        }

        return diagnostics.Count == 0 && failed == 0;
    }

    // Sends the one package of a build request to application-package-host to build, see
    // docs/reference/package-runners.md#an-applications-packages. It keeps no built file, stores no release and writes no audit record, so
    // it touches no tenant data. The host's wait bounds it. A stop ends it at once.
    private async Task<bool> BuildPackageAsync(string tenantId, IReadOnlyList<ResourceContent>? files, string package, List<Diagnostic> diagnostics, JsonArray lines)
    {
        if (packageBuilds is null || !settings.ApplicationPackages)
        {
            diagnostics.Add(ApplicationPackageDiagnostics.Off($"{ApplicationLoader.PackagesFolderPrefix}{package}/{PackageCatalog.ManifestFileName}"));
        }
        else if (files is null)
        {
            _output.WriteLine($"{tenantId} build failed: The snapshot cannot be read.");
            return false;
        }
        else
        {
            try
            {
                var result = await packageBuilds.BuildPackageAsync(files, package, stopping);
                diagnostics.AddRange(result.Diagnostics);
                foreach (var line in result.Output)
                {
                    lines.Add(line);
                }
            }
            catch (OperationCanceledException) when (stopping.IsCancellationRequested)
            {
                diagnostics.Add(new Diagnostic(DiagnosticCodes.ScenarioStopped, "The publisher stopped while the package build ran.", "", ""));
            }
        }

        foreach (var diagnostic in diagnostics)
        {
            _output.WriteLine($"{tenantId} build failed: {diagnostic.Code} {diagnostic.Message}");
        }

        if (diagnostics.Count == 0)
        {
            _output.WriteLine($"{tenantId} build ok");
        }

        return diagnostics.Count == 0;
    }

    // Builds the one package of a run request in application-package-host and calls one operation of it in a runner, see
    // docs/reference/package-runners.md#an-applications-packages. It stores no release, writes no audit record and touches no tenant data. It ends
    // succeeded only when the build raised no diagnostic and the operation succeeded. The host's wait bounds the build and the call. A stop ends it at once.
    // The log never holds the input, a secret or the output.
    private async Task<(bool Succeeded, JsonObject? Run)> RunPackageAsync(PublisherTenant tenant, IReadOnlyList<ResourceContent>? files, ClaimedRequest request, List<Diagnostic> diagnostics, JsonArray lines)
    {
        JsonObject? run = null;
        var package = request.Package!;
        if (packageRuns is null || !settings.ApplicationPackages)
        {
            diagnostics.Add(ApplicationPackageDiagnostics.Off($"{ApplicationLoader.PackagesFolderPrefix}{package}/{PackageCatalog.ManifestFileName}"));
        }
        else if (files is null)
        {
            _output.WriteLine($"{tenant.Id} run failed: The snapshot cannot be read.");
            return (false, null);
        }
        else
        {
            try
            {
                var result = await packageRuns.RunAsync(
                    files,
                    package,
                    request.Operation ?? "",
                    request.Input,
                    tenant.Id,
                    new TenantDeploymentBindings(tenant.Id, tenant.DeploymentBindings),
                    tenant.Bindings.AllowHttp,
                    stopping);
                diagnostics.AddRange(result.Diagnostics);
                foreach (var line in result.Output)
                {
                    lines.Add(line);
                }

                run = result.Run;
                if (result.CpuSeconds is { } seconds && packageRunTime is not null)
                {
                    await CountRunTimeAsync(tenant.Id, seconds);
                }
            }
            catch (OperationCanceledException) when (stopping.IsCancellationRequested)
            {
                diagnostics.Add(new Diagnostic(DiagnosticCodes.ScenarioStopped, "The publisher stopped while the package run ran.", "", ""));
            }
        }

        foreach (var diagnostic in diagnostics)
        {
            _output.WriteLine($"{tenant.Id} run failed: {diagnostic.Code} {diagnostic.Message}");
        }

        var outcome = run?["outcome"]?.GetValue<string>();
        if (diagnostics.Count == 0)
        {
            _output.WriteLine(outcome == ApplicationPackageRuns.Succeeded ? $"{tenant.Id} run ok" : $"{tenant.Id} run failed: {run?["error"]?["code"]?.GetValue<string>()}");
        }

        return (diagnostics.Count == 0 && outcome == ApplicationPackageRuns.Succeeded, run);
    }

    // Adds the CPU seconds of a run's call to the tenant's package run time for the UTC day, see
    // docs/reference/tenant-quotas.md#package-run-time-a-day. Counting is not part of the run, so a platform database that cannot be reached does not fail it.
    private async Task CountRunTimeAsync(string tenantId, long seconds)
    {
        try
        {
            await packageRunTime!.AddAsync(tenantId, TenantDailyCounterStore.PackageCpuSeconds, DateOnly.FromDateTime(DateTime.UtcNow), seconds, CancellationToken.None);
        }
        catch (Exception exception) when (exception is NpgsqlException or InvalidOperationException)
        {
            if (_warnedRunTime.TryAdd(tenantId, 0))
            {
                _error.WriteLine($"{tenantId} package run time not counted: {TenantDatabaseSteps.Safe(exception)}");
            }
        }
    }

    // Applies a person's draft to the application's folder as one revision. The folder's write lock spans every step, so Studio
    // writes wait and nothing changes between the conflict check, the checks of the applied files, the application's own test
    // scenarios and the write. A failure before the write leaves the folder and main as they were.
    private async Task<bool> AcceptAsync(
        PublisherTenant tenant,
        ITenantConnections connections,
        ClaimedRequest request,
        TenantReleaseActivation activation,
        List<Diagnostic> diagnostics,
        JsonArray scenarioResults,
        Dictionary<Diagnostic, StudioRevision?> conflicted)
    {
        const string notFound = "The draft is not found.";
        if (Studio?.WriteLock is not { } writeLock
            || Studio.RevisionsPath(tenant.Id) is not { } revisionsPath
            || request.DraftId is not { } draftId
            || request.Folder is not { } application
            || request.Client is not { } client
            || Studio.Find(tenant.Id, application) is not { } folder
            || StudioFolder.ReadManifest(folder)?.Id != request.ApplicationId)
        {
            _output.WriteLine($"{tenant.Id} draft failed: {notFound}");
            return false;
        }

        if (await StudioWrites.TryTakeAsync(writeLock, folder, CancellationToken.None) is not { } held)
        {
            _output.WriteLine($"{tenant.Id} draft failed: The folder's write lock could not be taken.");
            return false;
        }

        await using var _ = held;

        // An edit made outside Studio is recorded first, so the accept revision never holds it.
        var requestedBy = request.RequestedBy;
        var names = await UserProfiles.FindDisplayNamesAsync(await connections.SchemaConnectionAsync(), [requestedBy], CancellationToken.None);
        var name = names.TryGetValue(requestedBy, out var displayName) ? displayName : requestedBy;
        StudioRevisions.For(revisionsPath, folder, requestedBy, name, NullLogger<StudioRevisions>.Instance)!.RecordOutside();
        var drafts = StudioDrafts.For(revisionsPath, folder, requestedBy, name, writeLock)!;

        var id = draftId.ToString("D");
        if (drafts.Conflicts(id) is not { Refusal: null, Value: { } conflicts })
        {
            _output.WriteLine($"{tenant.Id} draft failed: {notFound}");
            return false;
        }

        if (conflicts.Count > 0)
        {
            var resources = StudioFolder.List(folder);
            foreach (var conflict in conflicts)
            {
                // A package file conflict names the file's path and has no resource id.
                var subject = conflict.File is null ? $"resource {conflict.Id:D}" : $"package file {conflict.File}";
                var message = conflict.Version is null
                    ? $"The {subject} changed on main since the draft read it: main no longer has it."
                    : $"The {subject} changed on main since the draft read it: its version is now {conflict.Version}.";
                var diagnostic = conflict.File is null
                    ? new Diagnostic(DiagnosticCodes.AcceptConflict, message, resources.FirstOrDefault(resource => resource.Id == conflict.Id)?.File ?? "", "", conflict.Id)
                    : new Diagnostic(DiagnosticCodes.AcceptConflict, message, conflict.File, "");
                diagnostics.Add(diagnostic);
                conflicted[diagnostic] = conflict.Changed;
                _output.WriteLine($"{tenant.Id} draft failed: {DiagnosticCodes.AcceptConflict} {message}");
            }

            return false;
        }

        _output.WriteLine($"{tenant.Id} draft ok");

        var before = StudioFolder.Files(folder);
        var applied = drafts.Apply(id, before).Value!;
        var files = applied.Select(file => new ResourceContent(file.File, Encoding.UTF8.GetString(file.Bytes))).ToList();
        var valid = await activation.ValidateAsync(
            tenant.Id,
            tenant.SchemaVersion,
            connections,
            tenant.Bindings,
            configuration => ReleaseCompiler.CompileAsync(files, configuration, settings.Packages.Versions, settings.Modules.Modules, ApplicationCompiler.DefaultMaxFileSize, settings.ApplicationPackages, cancellationToken: CancellationToken.None),
            diagnostics,
            contracts: () => activation.ContractsAsync(tenant.Id, scenarioServer, files, settings.Packages, settings.Modules, diagnostics, scenarioResults, testLimit, settings.ApplicationPackages));
        if (!valid)
        {
            return false;
        }

        // Without scenarios the step does not run, so the application needs no scenario server. A stop never cuts them short.
        var ownScenarios = ApplicationLoader.Load(files).Scenarios.Select(scenario => scenario.Name).ToList();
        if (ownScenarios.Count > 0
            && !await activation.TestStepAsync(
                tenant.Id, scenarioServer, files, JsonSerializer.Serialize(ownScenarios), settings.Packages, settings.Modules, diagnostics, scenarioResults, testLimit, CancellationToken.None, settings.ApplicationPackages))
        {
            return false;
        }

        var current = new Dictionary<string, byte[]>(before.Select(file => KeyValuePair.Create(file.File, file.Bytes)), StringComparer.Ordinal);
        var changes = new List<(string File, byte[]? Bytes)>();
        foreach (var (file, bytes) in applied)
        {
            if (!current.TryGetValue(file, out var existing) || !existing.AsSpan().SequenceEqual(bytes))
            {
                changes.Add((file, bytes));
            }
        }

        var kept = applied.Select(file => file.File).ToHashSet(StringComparer.Ordinal);
        changes.AddRange(before.Where(file => !kept.Contains(file.File)).Select(file => (file.File, (byte[]?)null)));
        if (await StudioWrites.WriteFilesAsync(folder, changes, CancellationToken.None) is { } refusal)
        {
            _output.WriteLine($"{tenant.Id} accept failed: The draft's files cannot be written ({refusal}).");
            return false;
        }

        var committed = drafts.CommitAccept(id, "Accept draft", requestedBy, name, client, request.Id);
        _output.WriteLine(committed.Refusal is null
            ? $"{tenant.Id} accept ok"
            : $"{tenant.Id} accept failed: The revision cannot be recorded ({committed.Refusal}).");
        return committed.Refusal is null;
    }

    // Sends the wake signal when the activation added a work item due now for the tenant, and only for it: the contract scenarios
    // run in the same call and add work items under their own tenant id. A signal is a hint, so a failure goes to the error
    // output and never fails the request.
    private async Task WakeAsync(string tenantId, WorkSignals.Scope signals)
    {
        if (!signals.Contains(tenantId))
        {
            return;
        }

        using var limit = new CancellationTokenSource(TimeSpan.FromSeconds(2));
        try
        {
            await tenants.WakeAsync(tenantId, limit.Token);
        }
        catch (Exception exception)
        {
            _error.WriteLine($"{tenantId} wake signal failed: {TenantDatabaseSteps.Safe(exception)}");
        }
    }

    // The outcomes of the contract scenarios of a publish or validate, and of an accept's contract scenarios and then its own
    // scenarios, or null when none ran.
    private static string? ScenarioResultsJson(JsonArray results) => results.Count > 0 ? results.ToJsonString() : null;

    // The release of an activate, rebuilt from its stored files as the server does when it serves a release. A release that
    // is missing, or that belongs to another application, is a failure of the step, and so is a failure to rebuild it.
    private async Task<ReleaseCompilationResult> LoadStoredAsync(ConfigurationDbContext configuration, ClaimedRequest request, string tenantId)
    {
        var release = request.ReleaseId is { } releaseId
            ? await new ActiveReleaseStore(configuration).GetReleaseAsync(releaseId)
            : null;
        if (release is null || release.ApplicationId != request.ApplicationId)
        {
            throw new InvalidOperationException("The release to activate is not stored for this application.");
        }

        var missing = PinnedReleaseCheck.MissingPins(release, tenantId, settings.Packages.Versions);
        return missing.Count > 0
            ? new ReleaseCompilationResult(null, null, missing)
            : new ReleaseCompilationResult(release, ReleaseCompiler.BuildModel(release, settings.Packages.Versions), []);
    }

    private static async Task StopRenewalAsync(CancellationTokenSource renewing, Task renewal)
    {
        await renewing.CancelAsync();
        try
        {
            await renewal;
        }
        catch (OperationCanceledException)
        {
            // The renewal ends with the request.
        }
    }

    // Renews the lease every third of its length on a connection of its own, because activation uses the main one. It stops
    // when no row changes: the request ended, or another publisher claimed it again.
    private async Task RenewAsync(ITenantConnections connections, ClaimedRequest request, CancellationToken token)
    {
        NpgsqlConnection? connection = null;
        try
        {
            using var timer = new PeriodicTimer(leaseDuration / 3);
            while (await timer.WaitForNextTickAsync(token))
            {
                try
                {
                    connection ??= await connections.OpenSchemaConnectionAsync();
                    await using var command = new NpgsqlCommand(RenewSql, connection);
                    command.Parameters.AddWithValue("lease", leaseDuration);
                    command.Parameters.AddWithValue("id", request.Id);
                    command.Parameters.AddWithValue("claims", request.Claims);
                    if (await command.ExecuteNonQueryAsync(token) == 0)
                    {
                        return;
                    }
                }
                catch (Exception exception) when (exception is not OperationCanceledException)
                {
                    // The next tick tries again, on a new connection when this one broke.
                    if (connection is not null)
                    {
                        await connection.DisposeAsync();
                        connection = null;
                    }
                }
            }
        }
        finally
        {
            if (connection is not null)
            {
                await connection.DisposeAsync();
            }
        }
    }

    // The snapshot is an array of { file, version, content }, where content is the file's text as a JSON string. Null means
    // that it cannot be read: it is not such an array, or two entries name one file.
    private static List<ResourceContent>? ParseSnapshot(string? snapshot)
    {
        if (snapshot is null)
        {
            return null;
        }

        try
        {
            using var document = JsonDocument.Parse(snapshot);
            if (document.RootElement.ValueKind != JsonValueKind.Array)
            {
                return null;
            }

            var files = new List<ResourceContent>();
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var item in document.RootElement.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object
                    || !item.TryGetProperty("file", out var file) || file.ValueKind != JsonValueKind.String
                    || !item.TryGetProperty("content", out var content) || content.ValueKind != JsonValueKind.String
                    || !names.Add(file.GetString()!))
                {
                    return null;
                }

                files.Add(new ResourceContent(file.GetString()!, content.GetString()!));
            }

            return files;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    // The final status, the diagnostics and the audit record commit together, so a request never ends without its record. A
    // validate has no release audit record. A publisher that lost its claim changes nothing and writes no record.
    private async Task FinishAsync(string tenantId, ITenantConnections connections, ClaimedRequest request, ReleaseRun run, List<Diagnostic> diagnostics, bool audit, string? scenarioResults = null, string? packageTests = null, IReadOnlyDictionary<Diagnostic, StudioRevision?>? conflicted = null, string? output = null, string? packageRun = null)
    {
        var connection = await connections.SchemaConnectionAsync();
        await using var transaction = await connection.BeginTransactionAsync();
        int changed;
        await using (var command = new NpgsqlCommand(FinishSql, connection, transaction))
        {
            command.Parameters.AddWithValue("status", run.Succeeded ? "succeeded" : "failed");
            command.Parameters.Add(new NpgsqlParameter("release", NpgsqlDbType.Uuid) { Value = ReleaseOf(request, run) is { } release ? release : DBNull.Value });
            command.Parameters.Add(new NpgsqlParameter("diagnostics", NpgsqlDbType.Jsonb) { Value = DiagnosticsJson(diagnostics, conflicted) });
            command.Parameters.Add(new NpgsqlParameter("scenarios", NpgsqlDbType.Jsonb) { Value = (object?)scenarioResults ?? DBNull.Value });
            command.Parameters.Add(new NpgsqlParameter("packageTests", NpgsqlDbType.Jsonb) { Value = (object?)packageTests ?? DBNull.Value });
            command.Parameters.Add(new NpgsqlParameter("output", NpgsqlDbType.Jsonb) { Value = (object?)output ?? DBNull.Value });
            command.Parameters.Add(new NpgsqlParameter("run", NpgsqlDbType.Jsonb) { Value = (object?)packageRun ?? DBNull.Value });
            command.Parameters.AddWithValue("id", request.Id);
            command.Parameters.AddWithValue("claims", request.Claims);
            changed = await command.ExecuteNonQueryAsync();
        }

        if (changed == 0)
        {
            await transaction.RollbackAsync();
            _output.WriteLine($"{tenantId} claim failed: Another publisher claimed the request again.");
            return;
        }

        if (audit)
        {
            await AppendAuditAsync(transaction, request.Kind, request.Id, request.ApplicationId, request.RequestedBy, run.Succeeded, ReleaseOf(request, run));
        }

        if (request.Kind == "accept" && run.Succeeded && request.DraftId is { } draft)
        {
            await MoveAuthoringRequestsAsync(transaction, request.ApplicationId, draft, request.Client, request.Folder);
        }

        await transaction.CommitAsync();
    }

    // A successful accept ends the authoring request of its draft, whatever the client of the accept. It keeps the claim of the agent host, so the commit
    // of the host's accept step still finds it. It moves the row only: the agent host's next turn then settles the request's engine state document as accepted, see
    // docs/reference/authoring-requests.md#accepting. The same commit stores Draft accepted for the author of each request when the accept is not Studio's, because
    // the author did not accept it themselves, see docs/reference/notifications.md#tenant-notices. It names the application by the request's stored name, or by the
    // accept's own folder for an older request that has none.
    private static async Task MoveAuthoringRequestsAsync(NpgsqlTransaction transaction, Guid applicationId, Guid draftId, string? client, string? folder)
    {
        var moved = new List<(Guid Id, string Author, string? ApplicationName)>();
        await using (var command = new NpgsqlCommand(
            """
            UPDATE axis.authoring_requests
            SET state = 'accepted', finished_at = now(), refresh_token = NULL
            WHERE application_id = @application AND draft_id = @draft AND state = 'ready'
            RETURNING id, author, application_name
            """,
            transaction.Connection,
            transaction))
        {
            command.Parameters.AddWithValue("application", applicationId);
            command.Parameters.AddWithValue("draft", draftId);
            await using var reader = await command.ExecuteReaderAsync();
            while (await reader.ReadAsync())
            {
                moved.Add((reader.GetGuid(0), reader.GetString(1), reader.IsDBNull(2) ? null : reader.GetString(2)));
            }
        }

        foreach (var (id, author, applicationName) in moved)
        {
            await AuditRecords.AppendAsync(
                transaction,
                new AuditEntry(author, AuditActions.AuthoringRequestAccepted, applicationId, null, null, null, new JsonObject { ["requestId"] = id.ToString("D") }));

            if (!string.Equals(client, "studio", StringComparison.Ordinal) && (applicationName ?? folder) is { } name)
            {
                await AuthoringRequestNotices.InsertAsync(transaction, AuthoringRequestNotice.Accepted, id, author, name, CancellationToken.None);
            }
        }
    }

    // An activate names its release from the start, so a failed one still has it. A publish has it once it is compiled.
    private static Guid? ReleaseOf(ClaimedRequest request, ReleaseRun run) =>
        request.Kind == "activate" ? request.ReleaseId : run.ReleaseId;

    // The number is the release's number in the release history. It is null when the request failed before a release was
    // known, or when the release was never activated.
    private static async Task AppendAuditAsync(
        NpgsqlTransaction transaction,
        string kind,
        Guid requestId,
        Guid applicationId,
        string requestedBy,
        bool succeeded,
        Guid? releaseId)
    {
        int? number = null;
        if (releaseId is { } id)
        {
            await using var command = new NpgsqlCommand(
                "SELECT number FROM axis.release_activations WHERE application_id = @application AND release_id = @release LIMIT 1",
                transaction.Connection,
                transaction);
            command.Parameters.AddWithValue("application", applicationId);
            command.Parameters.AddWithValue("release", id);
            number = await command.ExecuteScalarAsync() as int?;
        }

        await AuditRecords.AppendAsync(
            transaction,
            new AuditEntry(
                requestedBy,
                kind == "activate"
                    ? succeeded ? "release.activated" : "release.activateFailed"
                    : succeeded ? "release.published" : "release.publishFailed",
                applicationId,
                null,
                null,
                null,
                new JsonObject { ["requestId"] = requestId, ["releaseId"] = releaseId, ["number"] = number }));
    }

    // Each entry has the shape of a Studio diagnostic, with line and column only when the diagnostic has them, see
    // docs/reference/authoring.md#diagnostics. An accept's AXC0377 also has changedBy and changedAt, the author and time of
    // the newest revision that changed the file, both null when none is found, see docs/reference/authoring-requests.md#accepting.
    private static string DiagnosticsJson(List<Diagnostic> diagnostics, IReadOnlyDictionary<Diagnostic, StudioRevision?>? conflicted = null) =>
        new JsonArray([.. diagnostics.Select(diagnostic =>
        {
            var entry = new JsonObject
            {
                ["code"] = diagnostic.Code,
                ["severity"] = diagnostic.Severity == DiagnosticSeverity.Error ? "error" : "warning",
                ["message"] = diagnostic.Message,
                ["file"] = diagnostic.File,
                ["path"] = diagnostic.Path,
                ["resourceId"] = diagnostic.ResourceId?.ToString("D"),
            };
            if (diagnostic.Line is { } line)
            {
                entry["line"] = line;
            }

            if (diagnostic.Column is { } column)
            {
                entry["column"] = column;
            }

            if (conflicted is not null && conflicted.TryGetValue(diagnostic, out var revision))
            {
                entry["changedBy"] = revision?.Author;
                entry["changedAt"] = revision?.Time;
            }

            return (JsonNode)entry;
        })]).ToJsonString();

    private sealed record ClaimedRequest(Guid Id, Guid ApplicationId, string? Snapshot, string RequestedBy, string Kind, int Claims, string? Label, string? Note, Guid? ReleaseId, string Target, string? ScenarioNames, Guid? DraftId, string? Folder, string? Client, string? Package, string? Operation, string? Input);
}
