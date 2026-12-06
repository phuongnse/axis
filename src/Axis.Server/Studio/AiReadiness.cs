using Axis.Core.Tenancy;
using Axis.Server.CellApi;
using Axis.Studio;
using Axis.Tenancy;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Axis.Server.Studio;

/// <summary>
/// The one server-side AI readiness check, see <c>docs/reference/authoring-requests.md#routes</c> (AI status). <c>studioAi</c> on
/// <c>GET /api/me</c>, <c>GET /api/studio/ai</c> and the send of an authoring request all call it, so the three never disagree.
/// An author is connected when the tenant's AI authoring is on and the author has a usable AI connection, or the server's default
/// binding needs no key, see <see cref="StudioOptions.AiNeedsKey"/>.
/// </summary>
internal static class AiReadiness
{
    /// <summary>
    /// Whether the tenant's AI authoring is on, see <c>docs/reference/user-administration.md#ai-authoring</c>. A tenant with no stored
    /// switch counts as on, because the setting is on by default.
    /// </summary>
    internal static bool AiAuthoringOn(ITenantCatalog catalog, ITenantContextAccessor tenants) =>
        tenants.Current is not { } tenant || catalog.Find(tenant.TenantId) is not { AiAuthoring: false };

    /// <summary>
    /// True when the default binding needs no key, or the person has a usable AI connection: one that names no secret, or names a
    /// secret of the person that still exists.
    /// </summary>
    internal static async Task<bool> HasKeyAsync(
        StudioOptions options,
        NpgsqlDataSource dataSource,
        string? tenantId,
        string userId,
        CancellationToken cancellationToken)
    {
        if (!options.AiNeedsKey)
        {
            return true;
        }

        if (tenantId is null)
        {
            return false;
        }

        await using var platform = CellEndpoints.Open(dataSource);
        return await platform.PersonAiConnections.AsNoTracking().AnyAsync(
            connection => connection.TenantId == tenantId
                && connection.UserId == userId
                && (connection.SecretName == null
                    || platform.PersonSecrets.Any(secret =>
                        secret.TenantId == tenantId && secret.UserId == userId && secret.Name == connection.SecretName)),
            cancellationToken);
    }

    /// <summary>True when Ask AI is on, the tenant's AI authoring is on and <see cref="HasKeyAsync"/> holds.</summary>
    internal static async Task<bool> ConnectedAsync(
        StudioOptions options,
        ITenantCatalog catalog,
        ITenantContextAccessor tenants,
        NpgsqlDataSource dataSource,
        string userId,
        CancellationToken cancellationToken) =>
        options.Ai
        && AiAuthoringOn(catalog, tenants)
        && await HasKeyAsync(options, dataSource, tenants.Current?.TenantId, userId, cancellationToken);
}
