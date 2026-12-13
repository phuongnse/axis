using Axis.Tenancy;
using Axis.Tenancy.Realms;

namespace Axis.Server.Mcp;

/// <summary>
/// The registered name of an outside app, which only the tenant's realm holds, see <c>docs/reference/mcp-server.md#tools</c>. It reads the realm's outside
/// clients the way the Connected apps list does, with <see cref="RealmSync.ListOutsideClientsAsync"/>, so there is one way to read a name.
/// </summary>
internal static partial class McpAppNames
{
    /// <summary>
    /// The name that the realm registered the client <paramref name="clientId"/> with, or null when the tenant has no realm details, the realm does not answer, the
    /// client is not an outside client or it has no name. A failed call is logged as a warning that names no secret and no response body.
    /// </summary>
    public static async Task<string?> FindAsync(TenantRealmAccess? realm, HttpClient client, string clientId, ILogger logger, CancellationToken ct)
    {
        if (realm is null)
        {
            return null;
        }

        try
        {
            var clients = await new RealmSync(client, realm.BaseAddress).ListOutsideClientsAsync(realm.Name, realm.ActivationClientSecret.Reveal(), ct);
            return clients.FirstOrDefault(found => string.Equals(found.ClientId, clientId, StringComparison.Ordinal))?.Name;
        }
        catch (Exception exception) when (exception is InvalidOperationException or HttpRequestException)
        {
            LogNameFailed(logger, exception.Message);
            return null;
        }
    }

    [LoggerMessage(LogLevel.Warning, "The realm could not give the registered name of an outside app: {Reason}")]
    private static partial void LogNameFailed(ILogger logger, string reason);
}
