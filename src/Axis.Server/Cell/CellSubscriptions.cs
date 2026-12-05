using Axis.Hosting.Problems;
using Axis.Server.Http;
using Axis.Tenancy;
using Microsoft.EntityFrameworkCore;

namespace Axis.Server.CellApi;

/// <summary>
/// The cell's copy of a tenant's subscription, see <c>docs/reference/tenant-lifecycle.md#routes</c> and
/// <c>docs/reference/subscriptions.md#what-a-tenant-administrator-sees</c>. <c>GET /api/tenant/usage</c> answers the copy as
/// <c>subscription</c>, see <see cref="TenantUsageEndpoints"/>.
/// </summary>
internal static class CellSubscriptions
{
    internal const string English = "en";

    internal const string Vietnamese = "vi";

    private static readonly string[] _states = ["trialing", "active", "pastDue", "readOnly", "cancelled"];

    /// <summary>
    /// <c>PUT /api/cell/tenants/{id}/subscription</c> stores the copy of a tenant's plan name, subscription state and next date, one row for
    /// each tenant, and answers <c>200</c> with the stored copy. The body holds <c>planName</c>, an object with exactly <c>en</c> and
    /// <c>vi</c>, each text not blank, <c>state</c>, one of <c>trialing</c>, <c>active</c>, <c>pastDue</c>, <c>readOnly</c> and
    /// <c>cancelled</c>, and <c>nextAt</c>. A bad body answers <c>400</c> before the tenant is looked up, and an unknown tenant or a
    /// preview tenant answers <c>404</c>. The same body writes the same row. The route writes no platform audit record, because the cell only
    /// shows the copy and never acts on it.
    /// </summary>
    internal static async Task<IResult> SetAsync(
        string id,
        CellSubscriptionRequest? request,
        HttpContext httpContext,
        CellPlatformWriter writer,
        TimeProvider time,
        CancellationToken cancellationToken)
    {
        if (Problem(request) is { } problem)
        {
            return RefusedRequests.Problem(httpContext, ProblemTypes.InvalidRequest, problem, "The subscription in the request is not valid.");
        }

        var planEn = request!.PlanName![English]!;
        var planVi = request.PlanName[Vietnamese]!;
        var state = request.State!;
        var nextAt = request.NextAt!.Value;
        await using var platform = writer.Open();
        await using var transaction = await platform.Database.BeginTransactionAsync(cancellationToken);
        if (!await platform.Tenants.AnyAsync(row => row.Id == id && row.PreviewOf == null, cancellationToken))
        {
            return RefusedRequests.Problem(httpContext, ProblemTypes.NotFound, "No tenant has this id.");
        }

        var now = time.GetUtcNow();
        await platform.Database.ExecuteSqlAsync(
            $"""
            INSERT INTO platform.tenant_subscriptions (tenant_id, plan_name_en, plan_name_vi, state, next_at, updated_at)
            VALUES ({id}, {planEn}, {planVi}, {state}, {nextAt}, {now})
            ON CONFLICT (tenant_id) DO UPDATE SET
                plan_name_en = EXCLUDED.plan_name_en,
                plan_name_vi = EXCLUDED.plan_name_vi,
                state = EXCLUDED.state,
                next_at = EXCLUDED.next_at,
                updated_at = EXCLUDED.updated_at
            """,
            cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.Ok(new CellSubscriptionResponse(PlanName(planEn, planVi), state, nextAt));
    }

    internal static Dictionary<string, string> PlanName(string english, string vietnamese) =>
        new(StringComparer.Ordinal) { [English] = english, [Vietnamese] = vietnamese };

    // The first fault of the body, as a title that quotes no value.
    private static string? Problem(CellSubscriptionRequest? request)
    {
        if (request is null)
        {
            return "The request needs a body with planName, state and nextAt.";
        }

        if (request.PlanName is not { } name
            || name.Count != 2
            || !name.TryGetValue(English, out var en)
            || !name.TryGetValue(Vietnamese, out var vi)
            || string.IsNullOrWhiteSpace(en)
            || string.IsNullOrWhiteSpace(vi))
        {
            return "The planName must have en and vi, each not blank.";
        }

        if (request.State is null || !_states.Contains(request.State, StringComparer.Ordinal))
        {
            return $"The state must be one of {string.Join(", ", _states)}.";
        }

        return request.NextAt is null ? "The request needs nextAt." : null;
    }
}

/// <summary>The body of the subscription route. <c>PlanName</c> has the keys <c>en</c> and <c>vi</c>.</summary>
internal sealed record CellSubscriptionRequest(Dictionary<string, string?>? PlanName, string? State, DateTimeOffset? NextAt);

/// <summary>The stored copy of a subscription: the answer of the subscription route and the <c>subscription</c> of the usage route.</summary>
internal sealed record CellSubscriptionResponse(IReadOnlyDictionary<string, string> PlanName, string State, DateTimeOffset NextAt);
