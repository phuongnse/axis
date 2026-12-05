using System.Text.Json;
using System.Text.RegularExpressions;
using Axis.Core.Tenancy;
using Axis.Hosting.Problems;
using Axis.Server.Authentication;
using Axis.Server.Http;
using Axis.Tenancy;
using Axis.Tenancy.Platform;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;

namespace Axis.Server.Users;

/// <summary>
/// What the routes of a person's own platform rows share, the secrets of <see cref="OwnSecretEndpoints"/> and the AI connections of
/// <see cref="OwnAiConnectionEndpoints"/>: the session and tenant check, the directory row check and the secret name pattern, see
/// <c>docs/reference/user-administration.md#a-persons-secrets-and-ai-connections</c>.
/// </summary>
internal static partial class OwnRows
{
    /// <summary>
    /// A signed-in user from the session only, because a service account's bearer token has no right here (401), and a tenant that is
    /// not a preview tenant (404). The directory row is checked over the platform database by each route.
    /// </summary>
    public static async Task<(Opening? Opening, IResult? Refusal)> OpenAsync(HttpContext httpContext)
    {
        var services = httpContext.RequestServices;
        var authenticated = await httpContext.AuthenticateAsync(Session.Scheme);
        if (!authenticated.Succeeded || Session.Read(authenticated.Principal) is not { } caller)
        {
            return (null, Grants.SignInRequired());
        }

        if (services.GetRequiredService<ITenantContextAccessor>().Current is not { } tenant
            || services.GetRequiredService<ITenantCatalog>().Find(tenant.TenantId) is not { PreviewOf: null })
        {
            return (null, NoTenant());
        }

        return (new Opening(tenant.TenantId, caller.Id), null);
    }

    /// <summary>The rows refer to the directory row, which a tenant under the configuration source may not have, and a preview tenant keeps none.</summary>
    public static Task<bool> HasDirectoryRowAsync(PlatformDbContext platform, string tenantId, CancellationToken cancellationToken) =>
        platform.Tenants.AsNoTracking().AnyAsync(row => row.Id == tenantId && row.PreviewOf == null, cancellationToken);

    /// <summary>The name in upper case, or <see langword="null"/> when it does not match the secret name pattern.</summary>
    public static string? ReadSecretName(string? name) => name is not null && SecretNamePattern().IsMatch(name) ? name.ToUpperInvariant() : null;

    /// <summary>The JSON body, or <see langword="null"/> when the request has no JSON content type or the body is not JSON.</summary>
    public static async Task<T?> ReadBodyAsync<T>(HttpContext httpContext, CancellationToken cancellationToken)
        where T : class
    {
        if (!httpContext.Request.HasJsonContentType())
        {
            return null;
        }

        try
        {
            return await httpContext.Request.ReadFromJsonAsync<T>(cancellationToken);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public static IResult NoTenant() =>
        ProblemAnswer.Of(ProblemTypes.NotFound, "This tenant keeps no secrets or AI connections.");

    [GeneratedRegex("^[A-Za-z][A-Za-z0-9_]*$", RegexOptions.CultureInvariant)]
    private static partial Regex SecretNamePattern();
}

/// <summary>The tenant and the person that a route of a person's own rows works for.</summary>
internal sealed record Opening(string TenantId, string UserId);
