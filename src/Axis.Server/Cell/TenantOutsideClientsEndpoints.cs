using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Administration;
using Axis.Core.Tenancy;
using Axis.Data.Audit;
using Axis.Data.Storage;
using Axis.Hosting.Problems;
using Axis.Server.Authentication;
using Axis.Server.Http;
using Axis.Server.Tenancy;
using Axis.Server.Users;
using Axis.Tenancy;
using Axis.Tenancy.Platform;
using Axis.Tenancy.Realms;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Axis.Server.CellApi;

/// <summary>
/// The routes of a tenant administrator's outside MCP client switch and connected apps on the tenant's own host, see
/// <c>docs/reference/user-administration.md#outside-mcp-clients</c>. They check, in order, a session (<c>401</c>), the administrator
/// role (<c>403</c>) and a tenant with a directory row that is not a preview tenant and has realm details (<c>404</c>), and for
/// <c>PUT</c> then the body (<c>400</c>). The connected apps route also needs the tenant's users client details (<c>404</c>).
/// <para>
/// <c>PUT</c> replaces <c>Ai:OutsideClients</c>, <c>Ai:AllowedClients</c> and <c>Ai:ClientDocumentDomains</c> with a platform audit
/// record in the same transaction that names <c>outsideClients</c>, <c>allowedClients</c> and <c>clientDocumentDomains</c> and never
/// holds a client id or a domain, and then brings the realm in step. The realm does not read the domains yet. A failure at the
/// identity provider is a <c>502</c> with a fixed title, and the stored change and its record stay. <c>GET</c> answers all three
/// stored values.
/// </para>
/// <para>
/// <c>GET /api/tenant/connected-apps</c> answers each outside client that holds a consent, with the people who consented and the
/// client's last use. Each client also has <c>updatedAt</c>, its newest consent, and <c>updatedBy</c>, the person who gave it. A failure at
/// the identity provider is a <c>502</c> with a fixed title.
/// </para>
/// <para>
/// <c>POST /api/tenant/connected-apps/{clientId}/revoke</c> needs an outside client of the realm (<c>404</c>). It sets the client's revoke
/// time and writes the tenant audit record in one transaction, then deletes each person's consent at the identity provider, and then
/// writes the platform audit record, which names <c>consent</c> and never holds the client id. A failure at the identity provider is a
/// <c>502</c> with a fixed title, the stored revoke stays and the same <c>POST</c> again finishes it.
/// </para>
/// </summary>
internal static partial class TenantOutsideClientsEndpoints
{
    internal const string SetCommand = "tenant outside-clients set";

    internal const string RevokeCommand = "tenant connected-app revoke";

    internal const string ConsentCommand = "tenant connected-app consent";

    public static void MapTenantOutsideClientsEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/tenant/outside-clients", ReadAsync);
        endpoints.MapPut("/api/tenant/outside-clients", SetAsync);
        endpoints.MapGet("/api/tenant/connected-apps", ListConnectedAppsAsync);
        endpoints.MapPost("/api/tenant/connected-apps/{clientId}/revoke", RevokeConnectedAppAsync);
    }

    private static async Task<IResult> ReadAsync(
        HttpContext httpContext,
        NpgsqlDataSource dataSource,
        CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        await using var platform = CellEndpoints.Open(dataSource);
        var stored = await platform.Tenants.AsNoTracking()
            .Where(row => row.Id == open.TenantId && row.PreviewOf == null)
            .Select(row => new { row.AiOutsideClients, row.AiAllowedClients, row.AiClientDocumentDomains })
            .SingleOrDefaultAsync(cancellationToken);
        return stored is null
            ? NoSetting()
            : Results.Ok(new TenantOutsideClientsResponse(stored.AiOutsideClients, stored.AiAllowedClients, stored.AiClientDocumentDomains));
    }

    private static async Task<IResult> SetAsync(
        HttpContext httpContext,
        CellPlatformWriter writer,
        CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        TenantOutsideClientsRequest? body = null;
        if (httpContext.Request.HasJsonContentType())
        {
            try
            {
                body = await httpContext.Request.ReadFromJsonAsync<TenantOutsideClientsRequest>(cancellationToken);
            }
            catch (JsonException)
            {
            }
        }

        if (body is null || body.OutsideClients is not (TenantOutsideClients.All or TenantOutsideClients.AllowList or TenantOutsideClients.None))
        {
            return ProblemAnswer.Of(ProblemTypes.InvalidRequest, "The request needs an outside clients setting.");
        }

        var requested = body.AllowedClients ?? [];
        if (requested.Any(string.IsNullOrWhiteSpace))
        {
            return ProblemAnswer.Of(ProblemTypes.InvalidRequest, "Each allowed client needs a client id.");
        }

        // Each domain is an exact DNS host name that a tenant could own, so the check of a tenant's own host applies, and loopback names never pass.
        var domains = (body.ClientDocumentDomains ?? []).Select(domain => domain?.Trim().ToLowerInvariant() ?? "").ToArray();
        if (domains.Any(domain => !CellHostRequests.IsValidHost(domain) || domain == "localhost" || domain.EndsWith(".localhost", StringComparison.Ordinal)))
        {
            return ProblemAnswer.Of(
                ProblemTypes.InvalidRequest,
                "Each client document domain must be a DNS name such as apps.example.com.");
        }

        var mode = body.OutsideClients;
        var allowed = requested.Select(clientId => clientId!.Trim()).Distinct(StringComparer.Ordinal).ToArray();
        var documentDomains = domains.Distinct(StringComparer.Ordinal).ToArray();

        await using (var platform = writer.Open())
        {
            await using var transaction = await platform.Database.BeginTransactionAsync(cancellationToken);
            var row = await platform.Tenants.SingleOrDefaultAsync(tenant => tenant.Id == open.TenantId && tenant.PreviewOf == null, cancellationToken);
            if (row is null)
            {
                return NoSetting();
            }

            row.AiOutsideClients = mode;
            row.AiAllowedClients = allowed;
            row.AiClientDocumentDomains = documentDomains;
            row.Version++;
            row.UpdatedAt = DateTimeOffset.UtcNow;
            row.UpdatedBy = TenantActorKinds.TenantAdministrator;
            await PlatformAuditRecords.WriteAsync(
                platform, SetCommand, open.TenantId, ["outsideClients", "allowedClients", "clientDocumentDomains"], open.CallerId, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }

        // The realm follows the commit, so a failed update leaves the stored change and its record, and the same PUT again applies it.
        var services = httpContext.RequestServices;
        try
        {
            using var client = services.GetRequiredService<IHttpClientFactory>().CreateClient(nameof(TenantOutsideClientsEndpoints));
            await new RealmSync(client, open.Realm.BaseAddress)
                .SyncOutsideClientsAsync(open.Realm.Name, open.Realm.ActivationClientSecret.Reveal(), mode, allowed, documentDomains, cancellationToken);
        }
        catch (Exception exception) when (exception is InvalidOperationException or HttpRequestException)
        {
            LogRealmFailed(services.GetRequiredService<ILogger<UserLog>>(), open.TenantId, exception.Message);
            return ProblemAnswer.Of(ProblemTypes.IdentityProviderFailed, "The identity provider could not apply the change.");
        }

        return Results.NoContent();
    }

    private static async Task<IResult> ListConnectedAppsAsync(HttpContext httpContext, CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        if (open.Users is null)
        {
            return NoSetting();
        }

        var services = httpContext.RequestServices;
        IReadOnlyList<RealmOutsideClient> outsideClients;
        IReadOnlyList<RealmConsent> consents = [];
        try
        {
            using var client = services.GetRequiredService<IHttpClientFactory>().CreateClient(nameof(TenantOutsideClientsEndpoints));
            outsideClients = await new RealmSync(client, open.Realm.BaseAddress)
                .ListOutsideClientsAsync(open.Realm.Name, open.Realm.ActivationClientSecret.Reveal(), cancellationToken);

            // A realm with no outside client has nothing to list, so its users need no walk.
            if (outsideClients.Count > 0)
            {
                consents = await new RealmUsers(client, open.Users).ListConsentsAsync(cancellationToken);
            }
        }
        catch (Exception exception) when (exception is InvalidOperationException or HttpRequestException)
        {
            LogListConnectedAppsFailed(services.GetRequiredService<ILogger<UserLog>>(), open.TenantId, exception.Message);
            return ProblemAnswer.Of(ProblemTypes.IdentityProviderFailed, "The identity provider could not list the connected apps.");
        }

        var names = outsideClients.ToDictionary(client => client.ClientId, client => client.Name, StringComparer.Ordinal);
        var consented = consents
            .Where(consent => names.ContainsKey(consent.ClientId))
            .GroupBy(consent => consent.ClientId, StringComparer.Ordinal)
            .OrderBy(group => group.Key, StringComparer.Ordinal)
            .ToList();
        if (consented.Count == 0)
        {
            return Results.Ok(new TenantConnectedAppsResponse([]));
        }

        var connection = await services.GetRequiredService<TenantDatabase>().GetConnectionAsync(cancellationToken);
        var lastUses = await McpClients.ListLastUsesAsync(connection, [.. consented.Select(group => group.Key)], cancellationToken);
        return Results.Ok(new TenantConnectedAppsResponse(
            [.. consented.Select(group =>
            {
                var people = group
                    .OrderBy(consent => consent.ConsentedAt)
                    .ThenBy(consent => consent.UserId, StringComparer.Ordinal)
                    .ToList();

                // Updated is the newest consent, and Updated by is the person who gave it.
                var newest = people[^1];
                return new TenantConnectedApp(
                    group.Key,
                    names[group.Key],
                    lastUses.GetValueOrDefault(group.Key),
                    [.. people.Select(consent => new TenantConnectedAppPerson(consent.UserId, consent.DisplayName, consent.Email, consent.ConsentedAt))],
                    newest.ConsentedAt,
                    new UpdatedActorItem(newest.UserId, newest.DisplayName));
            })]));
    }

    private static async Task<IResult> RevokeConnectedAppAsync(
        string clientId,
        HttpContext httpContext,
        CellPlatformWriter writer,
        CancellationToken cancellationToken)
    {
        var (opening, refusal) = await OpenAsync(httpContext);
        if (opening is not { } open)
        {
            return refusal!;
        }

        if (open.Users is null)
        {
            return NoSetting();
        }

        var services = httpContext.RequestServices;
        var logger = services.GetRequiredService<ILogger<UserLog>>();
        using var client = services.GetRequiredService<IHttpClientFactory>().CreateClient(nameof(TenantOutsideClientsEndpoints));
        var users = new RealmUsers(client, open.Users);
        string[] userIds;
        try
        {
            var outsideClients = await new RealmSync(client, open.Realm.BaseAddress)
                .ListOutsideClientsAsync(open.Realm.Name, open.Realm.ActivationClientSecret.Reveal(), cancellationToken);
            if (!outsideClients.Any(outsideClient => string.Equals(outsideClient.ClientId, clientId, StringComparison.Ordinal)))
            {
                return ProblemAnswer.Of(ProblemTypes.NotFound, "This tenant has no outside client with this id.");
            }

            userIds =
            [
                .. (await users.ListConsentsAsync(cancellationToken))
                    .Where(consent => string.Equals(consent.ClientId, clientId, StringComparison.Ordinal))
                    .Select(consent => consent.UserId)
                    .Distinct(StringComparer.Ordinal)
                    .Order(StringComparer.Ordinal),
            ];
        }
        catch (Exception exception) when (exception is InvalidOperationException or HttpRequestException)
        {
            LogListConsentsFailed(logger, open.TenantId, exception.Message);
            return ProblemAnswer.Of(ProblemTypes.IdentityProviderFailed, "The identity provider could not revoke the consent.");
        }

        // The revoke and its record commit before the consents go, so a failed delete never leaves a revoke without a record.
        var connection = await services.GetRequiredService<TenantDatabase>().GetConnectionAsync(cancellationToken);
        await using (var transaction = await connection.BeginTransactionAsync(cancellationToken))
        {
            await McpClients.RevokeAsync(transaction, clientId, cancellationToken);
            await AuditRecords.AppendAsync(
                transaction,
                new AuditEntry(
                    open.CallerId,
                    AuditActions.McpConsentRevoked,
                    null,
                    null,
                    null,
                    null,
                    new JsonObject { ["clientId"] = clientId, ["userIds"] = new JsonArray([.. userIds.Select(id => (JsonNode)id)]) }),
                cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }

        // The stored revoke stays when a delete fails, and the same POST again finishes the job.
        try
        {
            foreach (var userId in userIds)
            {
                await users.RevokeConsentAsync(userId, clientId, cancellationToken);
            }
        }
        catch (Exception exception) when (exception is InvalidOperationException or HttpRequestException)
        {
            LogRevokeFailed(logger, open.TenantId, exception.Message);
            return ProblemAnswer.Of(ProblemTypes.IdentityProviderFailed, "The identity provider could not revoke the consent.");
        }

        await using var platform = writer.Open();
        await PlatformAuditRecords.WriteAsync(platform, RevokeCommand, open.TenantId, ["consent"], open.CallerId, cancellationToken);
        return Results.NoContent();
    }

    private static IResult NoSetting() =>
        ProblemAnswer.Of(ProblemTypes.NotFound, "This tenant has no outside clients setting.");

    // A signed-in user from the session only, because a service account's bearer token has no right here (401), the administrator
    // role (403) and a tenant with a directory row that is not a preview tenant and has realm details (404).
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

        if (services.GetRequiredService<ITenantContextAccessor>().Current is not { } tenant
            || services.GetRequiredService<ITenantCatalog>().Find(tenant.TenantId) is not { PreviewOf: null, Realm: { } realm } entry)
        {
            return (null, NoSetting());
        }

        return (new Opening(tenant.TenantId, caller.Id, realm, entry.RealmUsers), null);
    }

    [LoggerMessage(LogLevel.Warning, "The realm of tenant {TenantId} could not apply the outside clients setting. {Reason}")]
    private static partial void LogRealmFailed(ILogger logger, string tenantId, string reason);

    [LoggerMessage(LogLevel.Warning, "The realm of tenant {TenantId} could not list the connected apps. {Reason}")]
    private static partial void LogListConnectedAppsFailed(ILogger logger, string tenantId, string reason);

    [LoggerMessage(LogLevel.Warning, "The realm of tenant {TenantId} could not list the consents to revoke. {Reason}")]
    private static partial void LogListConsentsFailed(ILogger logger, string tenantId, string reason);

    [LoggerMessage(LogLevel.Warning, "The realm of tenant {TenantId} could not delete a consent to revoke. {Reason}")]
    private static partial void LogRevokeFailed(ILogger logger, string tenantId, string reason);

    private sealed record Opening(string TenantId, string CallerId, TenantRealmAccess Realm, TenantRealmUsers? Users);
}

/// <summary>The body of <c>PUT /api/tenant/outside-clients</c>.</summary>
internal sealed record TenantOutsideClientsRequest(string? OutsideClients, string?[]? AllowedClients, string?[]? ClientDocumentDomains);

/// <summary>The answer of <c>GET /api/tenant/outside-clients</c>.</summary>
internal sealed record TenantOutsideClientsResponse(string OutsideClients, IReadOnlyList<string> AllowedClients, IReadOnlyList<string> ClientDocumentDomains);

/// <summary>The answer of <c>GET /api/tenant/connected-apps</c>.</summary>
internal sealed record TenantConnectedAppsResponse(IReadOnlyList<TenantConnectedApp> Items);

/// <summary>
/// An outside MCP client with a consent. <c>Name</c> and <c>LastUsedAt</c> are <c>null</c> when the client has no name and was never used.
/// <c>UpdatedAt</c> is the newest consent and <c>UpdatedBy</c> the person who gave it, see <c>docs/reference/tables.md#tables</c>.
/// </summary>
internal sealed record TenantConnectedApp(
    string ClientId,
    string? Name,
    DateTimeOffset? LastUsedAt,
    IReadOnlyList<TenantConnectedAppPerson> People,
    DateTimeOffset UpdatedAt,
    UpdatedActorItem UpdatedBy);

/// <summary>A person who consented to an outside MCP client.</summary>
internal sealed record TenantConnectedAppPerson(string UserId, string DisplayName, string? Email, DateTimeOffset ConsentedAt);
