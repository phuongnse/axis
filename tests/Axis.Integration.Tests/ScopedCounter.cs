using System.Diagnostics.Metrics;
using Axis.Server.Tests;

namespace Axis.Integration.Tests;

/// <summary>
/// Counts the points of one counter of one host: only the meters that the given meter factory made count, so a test that runs
/// several hosts in one process reads each host's own counter. With a tag, only the points that carry it count. This is the way a
/// test counts one host's counter, because <see cref="MetricCollector"/> is process-wide, see docs/testing.md#rules-for-tests. For
/// the publisher's rounds, see docs/reference/publisher.md#publisher.
/// </summary>
internal sealed class ScopedCounter : IDisposable
{
    private readonly MeterListener _listener = new();
    private long _count;

    public ScopedCounter(IMeterFactory factory, string name, (string Key, object Value)? tag = null)
    {
        ArgumentNullException.ThrowIfNull(factory);
        _listener.InstrumentPublished = (instrument, listener) =>
        {
            if (instrument.Name == name && ReferenceEquals(instrument.Meter.Scope, factory))
            {
                listener.EnableMeasurementEvents(instrument);
            }
        };
        _listener.SetMeasurementEventCallback<long>((instrument, measurement, tags, state) =>
        {
            if (tag is not { } wanted || HasTag(tags, wanted))
            {
                Interlocked.Add(ref _count, measurement);
            }
        });
        _listener.Start();
    }

    /// <summary>The sum of the points counted so far.</summary>
    public long Count => Interlocked.Read(ref _count);

    /// <summary>Waits until the count is at least <paramref name="atLeast"/>. A time-out fails with <paramref name="failure"/> and the last count.</summary>
    public Task<long> WaitForAsync(long atLeast, string failure) =>
        Polling.WaitForAsync(() => Count, count => count >= atLeast, failure);

    public void Dispose() => _listener.Dispose();

    private static bool HasTag(ReadOnlySpan<KeyValuePair<string, object?>> tags, (string Key, object Value) wanted)
    {
        foreach (var tag in tags)
        {
            if (tag.Key == wanted.Key && Equals(tag.Value, wanted.Value))
            {
                return true;
            }
        }

        return false;
    }
}
