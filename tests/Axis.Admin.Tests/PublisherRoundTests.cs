using System.Diagnostics.Metrics;
using Axis.Admin;
using Axis.Configuration.Modules;
using Axis.Configuration.Packages;
using Axis.Configuration.Tests;
using Axis.Core.Telemetry;
using Axis.Data.Records;
using Axis.Integration.Tests;
using Axis.Tenancy.Keys;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using static Axis.Server.Tests.Polling;

namespace Axis.Admin.Tests;

/// <summary>
/// The publisher counts each pass of its requests loop and of its tests loop over the served tenants once in
/// <c>axis.publisher.rounds</c>, see docs/reference/publisher.md#publisher. It needs no database, because the tenant source is a stand-in.
/// </summary>
public sealed class PublisherRoundTests
{
    [Fact]
    public async Task The_round_count_rises_once_for_each_pass_of_a_loop()
    {
        var tenants = new CountingTenants();
        using var meters = new ServiceCollection().AddMetrics().BuildServiceProvider();
        var factory = meters.GetRequiredService<IMeterFactory>();
        using var requests = new ScopedCounter(factory, AxisMetrics.PublisherRounds, (AxisTelemetry.PublisherLoopTag, "requests"));
        using var tests = new ScopedCounter(factory, AxisMetrics.PublisherRounds, (AxisTelemetry.PublisherLoopTag, "tests"));
        using var stop = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        using var output = new StringWriter();
        var publisher = new Publisher(
            new ReleaseSettings(PackageCatalog.Empty, ModuleCatalog.Empty, 100, TimeSpan.FromMinutes(1), false),
            null,
            tenants,
            new SensitiveValues(new TenantKeys(new ConfigurationTenantKeySource(new ConfigurationBuilder().Build()))),
            Publisher.DefaultLeaseDuration,
            Publisher.DefaultTestLimit,
            output,
            output,
            new PublisherRoundMetrics(factory),
            stop.Token);

        var run = publisher.RunAsync();
        await WaitForAsync(() => tenants.Reads, reads => reads >= 4, "The publisher did not read the tenants four times.");
        await stop.CancelAsync();
        var exit = await run;

        // The first read is before the loops, and the requests loop reads once at the start of each pass. A pass that a stop cut short is no round.
        CommandAssert.Exit(0, exit, output.ToString());
        Assert.Equal(tenants.Reads - 1, requests.Count);
        Assert.True(tests.Count >= 1, $"The tests loop completed {tests.Count} rounds.");
    }

    private sealed class CountingTenants : IPublisherTenants
    {
        private long _reads;

        public long Reads => Interlocked.Read(ref _reads);

        public TimeSpan ReadInterval => TimeSpan.Zero;

        public Task<string?> CheckAsync(CancellationToken cancellationToken) => Task.FromResult<string?>(null);

        public Task<IReadOnlyList<PublisherTenant>> ReadAsync(CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref _reads);
            return Task.FromResult<IReadOnlyList<PublisherTenant>>([]);
        }

        public Task WakeAsync(string tenantId, CancellationToken cancellationToken) => Task.CompletedTask;
    }
}
