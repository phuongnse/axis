using System.Diagnostics.Metrics;
using Axis.Core.Telemetry;
using Axis.Server.Tests;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.Integration.Tests;

/// <summary>
/// Reads one worker host's <c>axis.worker.polls</c> counter and its <c>axis.worker.active_tenants</c> gauge through that host's own
/// meter factory, see <see cref="ScopedCounter"/>. A poll is counted only for a tenant that is ready, so a check that nothing happened
/// waits for a whole round with <see cref="WaitForRoundAsync"/>. The host polls each of its <c>tenants</c> ready tenants once in every
/// round, which holds when <c>Worker:IdlePollCeiling</c> equals <c>Worker:PollInterval</c>. The counter has no tenant attribute, so the
/// round count assumes that. See docs/testing.md#rules-for-tests.
/// </summary>
internal sealed class WorkerPolls : IDisposable
{
    private readonly ScopedCounter _polls;
    private readonly MeterListener _active = new();
    private readonly int _tenants;
    private long? _activeTenants;

    /// <param name="services">The services of the worker host whose counter is read.</param>
    /// <param name="tenants">How many ready tenants the host polls in every round.</param>
    public WorkerPolls(IServiceProvider services, int tenants = 1)
    {
        _tenants = tenants;
        var factory = services.GetRequiredService<IMeterFactory>();
        _polls = new ScopedCounter(factory, AxisMetrics.WorkerPolls);
        _active.InstrumentPublished = (instrument, listener) =>
        {
            if (instrument.Name == AxisMetrics.WorkerActiveTenants && ReferenceEquals(instrument.Meter.Scope, factory))
            {
                listener.EnableMeasurementEvents(instrument);
            }
        };
        _active.SetMeasurementEventCallback<long>((instrument, measurement, tags, state) => _activeTenants = measurement);
        _active.Start();
    }

    /// <summary>The polls counted so far.</summary>
    public long Count => _polls.Count;

    /// <summary>The tenants in the active list now, or null before the worker has reported them.</summary>
    public long? ActiveTenants
    {
        get
        {
            _active.RecordObservableInstruments();
            return _activeTenants;
        }
    }

    /// <summary>
    /// Waits until two polls of each ready tenant have run after this call. The first of those polls may have started before the call,
    /// so the wait counts one round more than that. A time-out fails with the rise it saw.
    /// </summary>
    public Task<long> WaitForRoundAsync(TimeSpan? timeout = null)
    {
        var start = Count;
        var needed = 2 * _tenants;
        return Polling.WaitForAsync(
            () => Count - start,
            rise => rise >= needed,
            $"The worker's poll count did not rise by {needed} after the step.",
            timeout);
    }

    public void Dispose()
    {
        _active.Dispose();
        _polls.Dispose();
    }
}
