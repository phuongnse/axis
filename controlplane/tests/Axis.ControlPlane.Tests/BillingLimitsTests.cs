using System.Diagnostics.Metrics;
using Axis.ControlPlane.BillingApi;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;

namespace Axis.ControlPlane.Tests;

public sealed class BillingLimitsTests
{
    private static DefaultHttpContext CallOf(string client) => new DefaultHttpContext { User = BillingApiClient.CreatePrincipal(client, ["axis-billing"]) };

    private static BillingLimits Limits()
    {
        var meterFactory = new ServiceCollection().AddMetrics().BuildServiceProvider().GetRequiredService<IMeterFactory>();
        return new BillingLimits(new RateLimitRefusals(meterFactory), 1, TimeSpan.FromHours(1));
    }

    [Fact]
    public void A_client_whose_bucket_is_empty_is_refused_while_another_client_is_still_allowed()
    {
        using var limits = Limits();

        Assert.Null(limits.Refuse(CallOf("client-a")));
        var context = CallOf("client-a");
        var refused = limits.Refuse(context);
        Assert.Null(limits.Refuse(CallOf("client-b")));

        Assert.NotNull(refused);
        Assert.True(long.Parse(context.Response.Headers.RetryAfter.ToString(), System.Globalization.CultureInfo.InvariantCulture) >= 1);
    }
}
