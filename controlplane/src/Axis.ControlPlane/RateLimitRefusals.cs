using System.Diagnostics.Metrics;
using System.Globalization;
using System.Threading.RateLimiting;
using Axis.Core.Telemetry;

namespace Axis.ControlPlane;

/// <summary>
/// The answer to a call that a rate limit refuses, for every limit of the control plane: the <c>429</c> problem details with
/// <c>Retry-After</c>, and one count in <c>axis.rate_limits.refused</c> tagged with the partition, never with an address, a domain or a
/// client id, see <c>docs/reference/headers-and-rate-limits.md#which-partition-counts-a-request</c>. The meter belongs to the host's
/// meter factory.
/// </summary>
internal sealed class RateLimitRefusals
{
    private readonly Counter<long> _refused;

    public RateLimitRefusals(IMeterFactory meterFactory)
    {
        var meter = meterFactory.Create(AxisMetrics.MeterName);
        _refused = meter.CreateCounter<long>(AxisMetrics.RateLimitRefusals, "{request}", "Requests refused by a rate limit.");
    }

    /// <summary>
    /// Sets <c>Retry-After</c> from the refused <paramref name="lease"/>, counts the refusal in <paramref name="partition"/> and answers
    /// <c>429</c>.
    /// </summary>
    public IResult Refuse(RateLimitLease lease, HttpContext context, string partition, IDictionary<string, object?>? extensions = null)
    {
        ArgumentNullException.ThrowIfNull(lease);
        ArgumentNullException.ThrowIfNull(context);

        // The limiter reports the wait, so it is rounded up and never understated.
        var seconds = lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter) ? (long)Math.Ceiling(retryAfter.TotalSeconds) : 1;
        context.Response.Headers.RetryAfter = Math.Max(1, seconds).ToString(CultureInfo.InvariantCulture);
        _refused.Add(1, new KeyValuePair<string, object?>(AxisTelemetry.PartitionTag, partition));
        return Results.Problem(statusCode: StatusCodes.Status429TooManyRequests, title: "Too many requests.", extensions: extensions);
    }
}
