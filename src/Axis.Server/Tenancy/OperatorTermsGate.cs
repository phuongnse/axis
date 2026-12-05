using Axis.Core.Tenancy;
using Axis.Hosting.Problems;
using Axis.Server.Authentication;
using Axis.Server.CellApi;
using Axis.Server.Users;
using Axis.Tenancy;
using Microsoft.AspNetCore.Authentication;

namespace Axis.Server.Tenancy;

/// <summary>
/// The refusal of a tenant administrator's other API calls while the operator's new terms wait, see
/// <c>docs/reference/security.md#the-operators-new-terms</c>.
/// </summary>
internal static class OperatorTermsGate
{
    /// <summary>
    /// The routes that stay open to a waiting tenant administrator, as <c>METHOD pattern</c>: the page's own calls, and the anonymous
    /// calls the SPA needs to draw a page.
    /// </summary>
    internal static readonly HashSet<string> OpenRoutes =
    [
        "GET /api/me",
        "POST /api/me/operator-terms",
        "POST /api/auth/sign-out",
        "GET /api/licences",
        "GET /api/site",
        "GET /api/texts/{locale}",
    ];

    /// <summary>
    /// Refuses a call under <c>/api</c> with the <see cref="Problem"/> when the session of the request is a tenant administrator of a
    /// cell tenant that is not a preview tenant, a document waits for that tenant and the route is not in <see cref="OpenRoutes"/>.
    /// The checks run cheapest first, so a tenant with nothing waiting does no sign-in work. A request with a bearer token on a
    /// service account route is never refused. The check reads the tenant catalogue only, never the database.
    /// </summary>
    public static IApplicationBuilder UseOperatorTermsGate(this IApplicationBuilder app) =>
        app.Use(async (context, next) =>
        {
            if (context.Request.Path.StartsWithSegments("/api") && await Refuses(context))
            {
                await Problem().ExecuteAsync(context);
                return;
            }

            await next(context);
        });

    /// <summary>The <c>403</c> problem details with the <c>reason</c> <c>operator-terms-pending</c>. The title never names the tenant.</summary>
    public static IResult Problem() =>
        ProblemAnswer.Of(
            ProblemTypes.OperatorTermsPending,
            "Accept the new terms to go on.",
            new Dictionary<string, object?> { ["reason"] = ProblemTypes.OperatorTermsPending.Name });

    private static async Task<bool> Refuses(HttpContext context)
    {
        var services = context.RequestServices;
        var tenantId = TenantExportEndpoints.CellTenant(
            services.GetRequiredService<CellOptions>(), services.GetRequiredService<ITenantCatalog>(), services.GetRequiredService<ITenantContextAccessor>());
        if (tenantId is null
            || services.GetRequiredService<OperatorTermsHere>().Waiting(services.GetRequiredService<ITenantCatalog>(), tenantId) is null
            || OpenRoutes.Contains(ReadOnlyTenant.Key(context))
            || ServiceAccount.Applies(context))
        {
            return false;
        }

        var authenticated = await context.AuthenticateAsync(Session.Scheme);
        return authenticated.Succeeded
            && Session.Read(authenticated.Principal) is { } caller
            && services.GetRequiredService<UsersSettings>().Allows(caller.Roles);
    }
}
