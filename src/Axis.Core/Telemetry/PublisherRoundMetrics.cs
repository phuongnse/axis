using System.Diagnostics.Metrics;

namespace Axis.Core.Telemetry;

/// <summary>
/// The publisher's round counter. A round is one pass of the requests loop or of the tests loop over the served tenants, see
/// <see href="docs/reference/publisher.md#publisher">the publisher</see>. The counter has no tenant attribute. The meter belongs to
/// the meter factory that the caller passes, so a publisher counts only its own rounds.
/// </summary>
public sealed class PublisherRoundMetrics
{
    private readonly Counter<long> _rounds;

    public PublisherRoundMetrics(IMeterFactory meterFactory)
    {
        ArgumentNullException.ThrowIfNull(meterFactory);
        var meter = meterFactory.Create(AxisMetrics.MeterName);
        _rounds = meter.CreateCounter<long>(
            AxisMetrics.PublisherRounds,
            "{round}",
            "The rounds the publisher completed, by loop.");
    }

    /// <summary>Counts one completed round. <paramref name="tests"/> is whether it is a round of the tests loop.</summary>
    public void RecordRound(bool tests) =>
        _rounds.Add(1, new KeyValuePair<string, object?>(AxisTelemetry.PublisherLoopTag, tests ? "tests" : "requests"));
}
