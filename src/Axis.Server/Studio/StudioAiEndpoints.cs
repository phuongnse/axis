using Axis.Core.Tenancy;
using Axis.Server.Users;
using Axis.Studio;
using Axis.Tenancy;
using Axis.Tenancy.Realms;
using Npgsql;

namespace Axis.Server.Studio;

/// <summary>
/// <c>GET /api/studio/ai</c> answers <c>{ connected, mcp }</c> to an author, see <c>docs/reference/authoring-requests.md#routes</c>.
/// <c>connected</c> is the answer of <see cref="AiReadiness"/>, and <c>mcp</c> is the address of the MCP server that
/// <see cref="McpProtocol.Url"/> builds for the request's host, so the browser never makes one up. Without a session the route answers 401,
/// and to a person without the author role 403.
/// </summary>
internal static class StudioAiEndpoints
{
    public static void MapStudioAiEndpoints(this IEndpointRouteBuilder endpoints) =>
        endpoints.MapGet("/api/studio/ai", GetAsync);

    private static async Task<IResult> GetAsync(
        HttpContext httpContext,
        StudioOptions options,
        ITenantCatalog catalog,
        ITenantContextAccessor tenants,
        NpgsqlDataSource dataSource)
    {
        if (await StudioEndpoints.RefuseAsync(httpContext, options) is { } refusal)
        {
            return refusal;
        }

        var user = (await CurrentUsers.FindAsync(httpContext))!;
        var connected = await AiReadiness.ConnectedAsync(options, catalog, tenants, dataSource, user.Id, httpContext.RequestAborted);
        return Results.Ok(new StudioAiResponse(connected, McpProtocol.Url(httpContext.Request.Host.Value!).AbsoluteUri));
    }
}

/// <summary>The answer of <c>GET /api/studio/ai</c>.</summary>
internal sealed record StudioAiResponse(bool Connected, string Mcp);
