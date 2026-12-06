using System.Reflection;
using Axis.Server.CellApi;
using Axis.Server.Http;
using Axis.Server.Users;

namespace Axis.Server.Presentation;

/// <summary>
/// <c>GET /api/about</c> gives a signed-in person, or on the cell console's host an operator with the operator role, the server's informational version. Without a session, or without the role on the console's host, it answers 401,
/// so an anonymous visitor never learns the version.
/// </summary>
internal static class AboutEndpoints
{
    private static readonly string _version =
        typeof(AboutEndpoints).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "";

    public static void MapAboutEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/about", async (HttpContext context) =>
            !await CurrentUsers.IsSignedInAsync(context)
                ? Grants.SignInRequired()
                : Results.Ok(new AboutResponse(_version))).WithMetadata(CellConsoleRoute.Instance);
    }
}

/// <summary>The answer of <c>GET /api/about</c>.</summary>
/// <param name="Version">The server assembly's informational version.</param>
internal sealed record AboutResponse(string Version);
