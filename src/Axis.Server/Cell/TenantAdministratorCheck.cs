using Axis.Core.Tenancy;
using Axis.Server.Authentication;
using Axis.Server.Http;
using Axis.Server.Tenancy;
using Axis.Server.Users;
using Axis.Tenancy;
using Microsoft.AspNetCore.Authentication;

namespace Axis.Server.CellApi;

/// <summary>
/// The check that the tenant administrator's setting routes share, see <c>docs/reference/user-administration.md#application-packages</c>
/// and <c>docs/reference/user-administration.md#ai-authoring</c>: a signed-in user from the session only, because a service
/// account's bearer token has no right here (<c>401</c>), the administrator role (<c>403</c>) and a tenant with a directory row that
/// is not a preview tenant (<c>404</c>).
/// </summary>
internal static class TenantAdministratorCheck
{
    /// <summary>
    /// The administrator and the tenant of the request, or the refusal. <paramref name="notFound"/> makes the <c>404</c> of the
    /// route's own setting.
    /// </summary>
    public static async Task<(TenantAdministrator? Opening, IResult? Refusal)> OpenAsync(HttpContext httpContext, Func<IResult> notFound)
    {
        var services = httpContext.RequestServices;
        var authenticated = await httpContext.AuthenticateAsync(Session.Scheme);
        if (!authenticated.Succeeded || Session.Read(authenticated.Principal) is not { } caller)
        {
            return (null, Grants.SignInRequired());
        }

        if (!services.GetRequiredService<UsersSettings>().Allows(caller.Roles))
        {
            return (null, Grants.Forbidden());
        }

        if (services.GetRequiredService<ITenantContextAccessor>().Current is not { } tenant
            || services.GetRequiredService<ITenantCatalog>().Find(tenant.TenantId) is not { PreviewOf: null })
        {
            return (null, notFound());
        }

        return (new TenantAdministrator(tenant.TenantId, caller.Id), null);
    }
}

/// <summary>The tenant administrator that <see cref="TenantAdministratorCheck"/> found: the tenant of the host and the caller's user id.</summary>
internal sealed record TenantAdministrator(string TenantId, string CallerId);
