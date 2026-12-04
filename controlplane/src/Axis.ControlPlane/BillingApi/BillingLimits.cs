using System.Threading.RateLimiting;

namespace Axis.ControlPlane.BillingApi;

/// <summary>
/// The <c>billing</c> rate limit of the billing API: each billing client has a token bucket of its own, keyed by the client id of its
/// token, of 600 calls with a sixth of them restored every 10 seconds, see <c>docs/reference/billing-api.md#rate-limits</c>. As the
/// platform's limits are by decision D85, each replica counts in memory, and a restart starts the counts again. A refusal counts in
/// <c>axis.rate_limits.refused</c> with the partition <c>billing</c>, see <see cref="RateLimitRefusals"/>.
/// </summary>
internal sealed class BillingLimits : IDisposable
{
    private const string Partition = "billing";

    private readonly PartitionedRateLimiter<string> _clients;
    private readonly RateLimitRefusals _refusals;

    public BillingLimits(RateLimitRefusals refusals)
        : this(refusals, 600, TimeSpan.FromSeconds(10))
    {
    }

    // Only the tests use a smaller limit, as 600 calls would be slow and could race with the refill.
    internal BillingLimits(RateLimitRefusals refusals, int tokenLimit, TimeSpan replenishmentPeriod)
    {
        _refusals = refusals;
        _clients = PartitionedRateLimiter.Create<string, string>(key => RateLimitPartition.GetTokenBucketLimiter(key, _ => new TokenBucketRateLimiterOptions
        {
            TokenLimit = tokenLimit,
            TokensPerPeriod = Math.Max(1, (int)Math.Ceiling(tokenLimit / 6.0)),
            ReplenishmentPeriod = replenishmentPeriod,
            QueueLimit = 0,
            AutoReplenishment = true,
        }));
    }

    /// <summary>
    /// Counts a call of the billing client of the request, whose token the group has checked. The answer is the <c>429</c> past the limit,
    /// or null.
    /// </summary>
    public IResult? Refuse(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        var client = context.User.FindFirst(BillingApiClient.ClientClaim)!.Value;
        using var lease = _clients.AttemptAcquire(client);
        return lease.IsAcquired ? null : _refusals.Refuse(lease, context, Partition);
    }

    public void Dispose() => _clients.Dispose();
}
