using Axis.Server.Authentication;
using Axis.Server.CellApi;
using Axis.Tenancy;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;

namespace Axis.Server.Users;

/// <summary>
/// Finds the current user of a request. The record routes, the data source endpoint, process starts, process inspection, the operator commands,
/// task routes, the site endpoints and <c>GET /api/me</c> all read the user here. A service account route with
/// a bearer token reads the service account from the token alone and never touches the session. Every
/// other request reads the session.
/// </summary>
internal static class CurrentUsers
{
    /// <summary>The service account of a valid bearer token or the session user, or null when there is neither.</summary>
    public static async Task<CurrentUserResponse?> FindAsync(HttpContext httpContext)
    {
        if (ServiceAccount.Applies(httpContext))
        {
            var account = await httpContext.AuthenticateAsync(ServiceAccount.Scheme);
            return account.Succeeded && EndpointCaller.Read(account.Principal) is { } caller
                ? new CurrentUserResponse(caller.Id, caller.DisplayName, caller.Roles)
                : null;
        }

        var session = await httpContext.AuthenticateAsync(Session.Scheme);
        return session.Succeeded ? Session.Read(session.Principal) : null;
    }

    /// <summary>
    /// Whether the request has a signed-in caller who may read the shell's version lists: on the console host an operator with the
    /// operator role, under <see cref="CellOperator.Policy"/>, and everywhere else a service account or session user, see
    /// <see cref="FindAsync"/>. <c>GET /api/licences</c> and <c>GET /api/about</c> share it.
    /// </summary>
    public static async Task<bool> IsSignedInAsync(HttpContext httpContext)
    {
        var cell = httpContext.RequestServices.GetRequiredService<CellOptions>();
        if (cell.IsCell && CellOperatorSession.IsConsoleHost(httpContext, cell.ConsoleHost))
        {
            var authorization = httpContext.RequestServices.GetRequiredService<IAuthorizationService>();
            return (await authorization.AuthorizeAsync(httpContext.User, CellOperator.Policy)).Succeeded;
        }

        return await FindAsync(httpContext) is not null;
    }
}
