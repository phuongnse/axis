using System.Diagnostics.Metrics;
using Axis.Core.Telemetry;
using Axis.Server.Tests;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.Integration.Tests;

/// <summary>
/// Reads one worker host's <c>axis.worker.polls</c> counter and its <c>axis.worker.active_tenants</c> gauge through that host's own
/// meter factory, see <see cref="ScopedCounter"/>. A poll is counted only for a tenant that is ready, so a check that nothing happened
/// waits for two polls with <see cref="WaitForRoundAsync"/>. The counter has no tenant attribute, so the count assumes the host polls
/// one ready tenant. A test that polls more than one tenant must not use it. See docs/testing.md#rules-for-tests.
/// </summary>
internal sealed class WorkerPolls : IDisposable
{
    private readonly ScopedCounter _polls;
    private readonly MeterListener _active = new();
    private long? _activeTenants;

    public WorkerPolls(IServiceProvider services)
    {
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
    /// Waits until two polls have run after this call. The first may have started before the call, so the second is a poll that
    /// started after the call, and the step before the call is behind it. A time-out fails with the rise it saw.
    /// </summary>
    public Task<long> WaitForRoundAsync(TimeSpan? timeout = null)
    {
        var start = Count;
        return Polling.WaitForAsync(
            () => Count - start,
            rise => rise >= 2,
            "The worker's poll count did not rise by two after the step.",
            timeout);
    }

    public void Dispose()
    {
        _active.Dispose();
        _polls.Dispose();
    }
}
