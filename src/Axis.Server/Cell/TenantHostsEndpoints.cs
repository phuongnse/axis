using Axis.Core.Tenancy;
using Axis.Data.Profiles;
using Axis.Hosting.Problems;
using Axis.Server.Authentication;
using Axis.Server.Http;
using Axis.Server.Tenancy;
using Axis.Server.Users;
using Axis.Tenancy;
using Axis.Tenancy.Platform;
using Microsoft.AspNetCore.Authentication;
using Npgsql;

namespace Axis.Server.CellApi;

/// <summary>
/// The routes of a tenant administrator's hosts on the tenant's own host, see
/// <c>docs/reference/tenant-lifecycle.md#hosts-by-a-tenant-administrator</c>. They check, in order, a session (<c>401</c>), the
/// administrator role (<c>403</c>) and a cell tenant that is not a preview tenant (<c>404</c>). They work while the tenant is
/// <c>active</c>, and while it is <c>readOnly</c> the list answers and the add is refused.
/// <para>
/// <c>POST /api/tenant/hosts</c> takes <c>{ "host" }</c> and runs the request of the provisioning API's host route with the administrator as
/// the request's actor, see <see cref="CellHostRequests"/>. <c>GET /api/tenant/hosts</c> answers <c>{ items }</c>, the newest request of
/// each host as <c>{ host, state, expiresAt, updatedAt, updatedBy }</c> without the token, sorted by host. <c>updatedAt</c> is when the
/// request was made, verified or expired, and <c>updatedBy</c> is <c>{ id, name }</c> of whoever asked, see <c>docs/reference/tables.md#tables</c>.
/// </para>
/// </summary>
internal static class TenantHostsEndpoints
{
    public static void MapTenantHostsEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/tenant/hosts", ListAsync);
        endpoints.MapPost("/api/tenant/hosts", RequestAsync);
    }

    private static async Task<IResult> ListAsync(
        HttpContext httpContext,
        NpgsqlDataSource dataSource,
        TimeProvider time,
        CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        await using var platform = CellEndpoints.Open(dataSource);
        var requests = await CellHostRequests.ReadNewestAsync(platform, open.TenantId, time.GetUtcNow(), cancellationToken);

        // An operator who asked for the host has no profile in the tenant, so it comes back with a null name and shows as its id.
        var connection = await httpContext.RequestServices.GetRequiredService<TenantDatabase>().GetConnectionAsync(cancellationToken);
        var names = await UserProfiles.FindDisplayNamesAsync(connection, [.. requests.Select(request => request.Actor)], cancellationToken);
        return Results.Ok(new TenantHostsResponse(
            [.. requests.Select(request => new TenantHostItem(
                request.Host,
                request.State,
                request.ExpiresAt,
                CellHostRequests.UpdatedAt(request),
                new UpdatedActorItem(request.Actor, names.GetValueOrDefault(request.Actor))))]));
    }

    private static async Task<IResult> RequestAsync(
        CellHostRequest? request,
        HttpContext httpContext,
        NpgsqlDataSource dataSource,
        CellOptions cell,
        CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        return await CellHostRequests.RequestAsync(open.TenantId, request, open.CallerId, TenantActorKinds.TenantAdministrator, httpContext, dataSource, cell, cancellationToken);
    }

    // A signed-in user from the session only (401), the administrator role (403) and a cell tenant that is not a preview tenant (404).
    private static async Task<(Opening? Opening, IResult? Refusal)> OpenAsync(HttpContext httpContext)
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

        var tenantId = TenantExportEndpoints.CellTenant(
            services.GetRequiredService<CellOptions>(), services.GetRequiredService<ITenantCatalog>(), services.GetRequiredService<ITenantContextAccessor>());
        if (tenantId is null)
        {
            return (null, ProblemAnswer.Of(ProblemTypes.NotFound, "This tenant cannot add hosts."));
        }

        return (new Opening(tenantId, caller.Id), null);
    }

    private sealed record Opening(string TenantId, string CallerId);
}

internal sealed record TenantHostsResponse(IReadOnlyList<TenantHostItem> Items);

/// <summary>The newest request for one host of the tenant: its state, when it expires and its last change, with no token.</summary>
internal sealed record TenantHostItem(string Host, string State, DateTimeOffset ExpiresAt, DateTimeOffset UpdatedAt, UpdatedActorItem UpdatedBy);
