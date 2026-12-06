using System.Security.Claims;
using System.Text.Json;
using Axis.Administration;
using Axis.Core.Tenancy;
using Axis.Data.Storage;
using Axis.Server.CellApi;
using Axis.Server.Tenancy;
using Axis.Tenancy;
using Axis.Tenancy.Realms;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;

namespace Axis.Server.Authentication;

/// <summary>
/// Another system that calls an inbound endpoint with a bearer token from its tenant's identity
/// provider, through the client credentials grant. The server checks the token's signature, issuer,
/// audience and expiry against the tenant resolved from the host, with one JWT bearer scheme per
/// tenant. It accepts a token only on endpoint paths, and there it reads no session cookie. The routes of the record API,
/// the data source rows, process start and process inspection take a bearer token too, through
/// <see cref="ServiceAccount"/>, the MCP server's route takes a person's token through <see cref="McpCaller"/> and the
/// routes of a package runner take the runner's token through <see cref="PackageRunnerCaller"/>. A tenant under <c>fapi2</c> accepts only a token that is bound to a DPoP key, sent as
/// <c>Authorization: DPoP</c> with a proof (see <see cref="DpopProof"/>).
/// </summary>
internal static class EndpointCaller
{
    /// <summary>Forwards to the bearer scheme of the request's tenant.</summary>
    public const string Scheme = "Axis.EndpointCaller";

    /// <summary>
    /// The default scheme of every request: the bearer token on endpoint paths, the operator realm's bearer token on a
    /// route of the provisioning API (see <see cref="CellOperator"/>) when the request carries a bearer token, the
    /// console operator's <see cref="CellOperatorSession"/> on such a route otherwise (and on a route that <see cref="CellConsoleRoute"/>
    /// marks and that is not open, when the request is on the console host), the service account's bearer token
    /// on a service account route, the person's bearer token on the MCP server's route, the runner's bearer token on a package runner route, and the <see cref="Session"/> everywhere else.
    /// </summary>
    public const string RequestScheme = "Axis.Request";

    private const string CallerIdClaim = "axis:caller_id";
    private const string DisplayNameClaim = "axis:caller_display_name";
    private const string RoleClaim = "axis:caller_role";
    private const string TenantIdClaim = "axis:tenant_id";
    private const string ClientIdClaim = "axis:caller_client_id";

    public const string SchemePrefix = "endpoint-";

    public static string SchemeName(string tenantId) => $"{SchemePrefix}{tenantId}";

    /// <summary>
    /// The scheme of a route of the provisioning API: the bearer token when the request carries one, so the cookie is not
    /// read then, and the console operator's session otherwise.
    /// </summary>
    private static string CellOperatorScheme(HttpContext context) =>
        context.Request.Headers.Authorization.ToString().StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)
            ? CellOperator.Scheme
            : CellOperatorSession.Scheme;

    /// <summary>
    /// Whether the request is on the console host and reaches a route that <see cref="CellConsoleRoute"/> marks and that is not
    /// open, such as <c>GET /api/licences</c>. The tenant session scheme never accepts a request there, so the operator's
    /// session authenticates it, and the fallback policy stays as strict as everywhere else.
    /// </summary>
    private static bool IsOperatorConsoleRoute(HttpContext context)
    {
        var metadata = context.GetEndpoint()?.Metadata;
        if (metadata?.GetMetadata<CellConsoleRoute>() is null || metadata.GetMetadata<IAllowAnonymous>() is not null)
        {
            return false;
        }

        var cell = context.RequestServices.GetRequiredService<CellOptions>();
        return cell.IsCell && CellOperatorSession.IsConsoleHost(context, cell.ConsoleHost);
    }

    /// <summary>Whether the path is under <c>/api/apps/{app}/endpoints</c>, in any case.</summary>
    public static bool IsEndpointPath(PathString path)
    {
        if (!path.StartsWithSegments("/api/apps", StringComparison.OrdinalIgnoreCase, out var rest) || !rest.HasValue)
        {
            return false;
        }

        // The rest starts with a slash, so the segments are "", the app, then "endpoints".
        var segments = rest.Value.Split('/', 4);
        return segments.Length >= 3
            && segments[1].Length > 0
            && string.Equals(segments[2], "endpoints", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// A principal with its own claim types, so <see cref="Session.Read"/> never takes a caller
    /// for a session user.
    /// </summary>
    public static ClaimsPrincipal CreatePrincipal(
        string tenantId,
        string callerId,
        string displayName,
        IEnumerable<string> roles,
        string? clientId = null)
    {
        Claim[] claims =
        [
            new(CallerIdClaim, callerId),
            new(DisplayNameClaim, displayName),
            .. roles.Select(role => new Claim(RoleClaim, role)),
            new(TenantIdClaim, tenantId),
            .. string.IsNullOrWhiteSpace(clientId) ? [] : new[] { new Claim(ClientIdClaim, clientId) },
        ];
        return new ClaimsPrincipal(new ClaimsIdentity(claims, Scheme, CallerIdClaim, RoleClaim));
    }

    /// <summary>The endpoint caller, or null when the principal is not a caller.</summary>
    public static EndpointCallerIdentity? Read(ClaimsPrincipal principal) =>
        principal.FindFirstValue(CallerIdClaim) is { Length: > 0 } id
            ? new EndpointCallerIdentity(
                id,
                principal.FindFirstValue(DisplayNameClaim) ?? id,
                [.. principal.FindAll(RoleClaim).Select(claim => claim.Value)],
                principal.FindFirstValue(ClientIdClaim))
            : null;

    /// <summary>
    /// Registers the default request scheme, the endpoint caller, service account, MCP caller and package runner schemes and four JWT bearer
    /// schemes for each tenant in <paramref name="settings"/>, one for each kind of caller. A refresh of the tenant directory
    /// adds and removes bearer schemes later through <see cref="TenantSignInSchemes"/>. A tenant without
    /// <c>Oidc:EndpointAudience</c> accepts no endpoint caller token, and one without <c>Oidc:ServiceAudience</c>
    /// accepts no service account token.
    /// </summary>
    /// <param name="allowHttp">Whether the identity provider may be reached over http, in Development and Testing only.</param>
    public static AuthenticationBuilder AddEndpointCallers(
        this AuthenticationBuilder builder,
        TenantSignInSettings settings,
        bool allowHttp)
    {
        builder.Services.TryAddSingleton(settings);
        builder.Services.TryAddEnumerable(ServiceDescriptor.Singleton<IConfigureOptions<JwtBearerOptions>, BearerCallerOptions>(
            sp => new BearerCallerOptions(
                settings, allowHttp, sp.GetRequiredService<TimeProvider>(), sp.GetRequiredService<ILogger<BearerCallerOptions>>())));

        // A tenant added at a refresh has no AddJwtBearer call, so the post-configuration is registered here.
        builder.Services.TryAddEnumerable(
            ServiceDescriptor.Singleton<IPostConfigureOptions<JwtBearerOptions>, JwtBearerPostConfigureOptions>());

        builder.AddPolicyScheme(RequestScheme, displayName: null, options =>
            options.ForwardDefaultSelector = context =>
                IsEndpointPath(context.Request.Path) ? Scheme
                : context.GetEndpoint()?.Metadata.GetMetadata<CellOperatorRoute>() is not null ? CellOperatorScheme(context)
                : IsOperatorConsoleRoute(context) ? CellOperatorScheme(context)
                : McpCaller.Applies(context) ? McpCaller.Scheme
                : PackageRunnerCaller.Applies(context) ? PackageRunnerCaller.Scheme
                : ServiceAccount.Applies(context) ? ServiceAccount.Scheme
                : Session.Scheme);

        // Tenant resolution answers a request without a tenant before authentication runs, so one should
        // never get here without a tenant.
        builder.AddPolicyScheme(Scheme, displayName: null, options =>
            options.ForwardDefaultSelector = context =>
            {
                var current = context.RequestServices.GetRequiredService<ITenantContextAccessor>().Current
                    ?? throw new InvalidOperationException("No tenant context is set.");
                return SchemeName(current.TenantId);
            });

        builder.AddPolicyScheme(ServiceAccount.Scheme, displayName: null, options =>
            options.ForwardDefaultSelector = context =>
            {
                var current = context.RequestServices.GetRequiredService<ITenantContextAccessor>().Current
                    ?? throw new InvalidOperationException("No tenant context is set.");
                return ServiceAccount.SchemeName(current.TenantId);
            });

        builder.AddPolicyScheme(McpCaller.Scheme, displayName: null, options =>
            options.ForwardDefaultSelector = context =>
            {
                var current = context.RequestServices.GetRequiredService<ITenantContextAccessor>().Current
                    ?? throw new InvalidOperationException("No tenant context is set.");
                return McpCaller.SchemeName(current.TenantId);
            });

        builder.AddPolicyScheme(PackageRunnerCaller.Scheme, displayName: null, options =>
            options.ForwardDefaultSelector = context =>
            {
                var current = context.RequestServices.GetRequiredService<ITenantContextAccessor>().Current
                    ?? throw new InvalidOperationException("No tenant context is set.");
                return PackageRunnerCaller.SchemeName(current.TenantId);
            });

        foreach (var tenantId in settings.Current.Keys)
        {
            builder.AddScheme<JwtBearerOptions, JwtBearerHandler>(SchemeName(tenantId), displayName: null, configureOptions: null);
            builder.AddScheme<JwtBearerOptions, JwtBearerHandler>(ServiceAccount.SchemeName(tenantId), displayName: null, configureOptions: null);
            builder.AddScheme<JwtBearerOptions, JwtBearerHandler>(McpCaller.SchemeName(tenantId), displayName: null, configureOptions: null);
            builder.AddScheme<JwtBearerOptions, JwtBearerHandler>(PackageRunnerCaller.SchemeName(tenantId), displayName: null, configureOptions: null);
        }

        return builder;
    }
}

/// <summary>
/// Builds the options of a tenant's bearer schemes from its settings, each time the options are created. The endpoint
/// caller scheme expects <c>Oidc:EndpointAudience</c> and the service account scheme <c>Oidc:ServiceAudience</c>. The
/// MCP caller scheme has no configured audience: it expects the request's own MCP URL, see <see cref="McpCaller.Resource"/>. The
/// package runner scheme expects <see cref="RealmPackageRunnerClient.Audience"/> and reads the runner's row, see
/// <c>docs/reference/package-runners.md#customer-hosted-runners</c>. The token checks and the claim mapping are the same for all. A token must be signed with an algorithm in
/// <see cref="Algorithms"/> and must not be marked as another type than an access token, so an ID token is refused.
/// A refused token writes a warning with the tenant and the reason. The reason is a fixed text, or the type name of the
/// exception that the token library threw, and never the exception message or any part of the token. The client still gets
/// a <c>401</c> that names no check.
/// </summary>
internal sealed partial class BearerCallerOptions(TenantSignInSettings settings, bool allowHttp, TimeProvider clock, ILogger<BearerCallerOptions> logger)
    : IConfigureNamedOptions<JwtBearerOptions>
{
    /// <summary>The signature algorithms a bearer token may use: RSA, RSA-PSS and ECDSA. <c>HS*</c> and <c>none</c> are refused.</summary>
    public static readonly string[] Algorithms =
        ["RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512"];

    private const string DpopScheme = "DPoP ";

    [LoggerMessage(LogLevel.Warning, "A bearer token for tenant {TenantId} was refused on a {Caller} route: {Reason}.")]
    private static partial void TokenRefused(ILogger logger, string tenantId, string caller, string reason);

    /// <summary>
    /// Whether the token is not marked as another type than an access token. The header <c>typ</c>, when present, must be
    /// <c>at+jwt</c>, <c>application/at+jwt</c> or <c>JWT</c>, and the payload <c>typ</c> claim, when present, must be
    /// <c>Bearer</c> or <c>DPoP</c>. Keycloak marks an ID token <c>ID</c>.
    /// </summary>
    internal static bool IsAccessToken(JsonWebToken token)
    {
        if (!string.IsNullOrEmpty(token.Typ)
            && !IsOneOf(token.Typ, "at+jwt", "application/at+jwt", "JWT"))
        {
            return false;
        }

        return !token.TryGetPayloadValue<string>("typ", out var claim) || IsOneOf(claim, "Bearer", "DPoP");
    }

    private static bool IsOneOf(string value, params string[] allowed) =>
        allowed.Contains(value, StringComparer.OrdinalIgnoreCase);

    /// <summary>The thumbprint in the token's <c>cnf.jkt</c> claim, or null when the token is not bound to a key.</summary>
    private static string? BoundThumbprint(JsonWebToken token) =>
        token.TryGetPayloadValue<JsonElement>("cnf", out var cnf)
        && cnf.ValueKind == JsonValueKind.Object
        && cnf.TryGetProperty("jkt", out var jkt)
        && jkt.ValueKind == JsonValueKind.String
            ? jkt.GetString()
            : null;

    public void Configure(JwtBearerOptions options) => Configure(Options.DefaultName, options);

    public void Configure(string? name, JwtBearerOptions options)
    {
        if (name is null)
        {
            return;
        }

        string prefix;
        if (name.StartsWith(EndpointCaller.SchemePrefix, StringComparison.Ordinal))
        {
            prefix = EndpointCaller.SchemePrefix;
        }
        else if (name.StartsWith(ServiceAccount.SchemePrefix, StringComparison.Ordinal))
        {
            prefix = ServiceAccount.SchemePrefix;
        }
        else if (name.StartsWith(McpCaller.SchemePrefix, StringComparison.Ordinal))
        {
            prefix = McpCaller.SchemePrefix;
        }
        else if (name.StartsWith(PackageRunnerCaller.SchemePrefix, StringComparison.Ordinal))
        {
            prefix = PackageRunnerCaller.SchemePrefix;
        }
        else
        {
            return;
        }

        var mcp = prefix == McpCaller.SchemePrefix;
        var runner = prefix == PackageRunnerCaller.SchemePrefix;
        var caller = mcp ? "mcp" : runner ? "package runner" : prefix == ServiceAccount.SchemePrefix ? "service account" : "endpoint";
        var tenantId = name[prefix.Length..];
        if (settings.Find(tenantId) is not { } tenant)
        {
            return;
        }


        // An MCP token's audience depends on the request's host, so the library's check is off and OnTokenValidated makes it.
        var audience = mcp ? null
            : runner ? RealmPackageRunnerClient.Audience
            : prefix == ServiceAccount.SchemePrefix ? tenant.ServiceAudience
            : tenant.EndpointAudience;
        var dpopRequired = tenant.Profile == TenantSignInProfiles.Fapi2;
        options.Authority = tenant.Authority;
        options.Audience = audience;
        if (mcp)
        {
            options.TokenValidationParameters.ValidateAudience = false;
        }

        options.RequireHttpsMetadata = !allowHttp;
        options.MapInboundClaims = false;
        options.IncludeErrorDetails = false;
        options.SaveToken = false;
        void Refuse(ResultContext<JwtBearerOptions> context, string reason)
        {
            TokenRefused(logger, tenantId, caller, reason);
            context.Fail(reason);
        }

        options.Events = new JwtBearerEvents
        {
            OnMessageReceived = context =>
            {
                var current = context.HttpContext.RequestServices.GetRequiredService<ITenantContextAccessor>().Current;
                if (current?.TenantId != tenantId || (!mcp && string.IsNullOrWhiteSpace(audience)))
                {
                    context.NoResult();
                    return Task.CompletedTask;
                }

                // Under fapi2 a token is read only from "Authorization: DPoP", so a bound token never works as a plain
                // bearer token. The header's scheme is the first word and is matched in any letter case.
                if (dpopRequired)
                {
                    var header = context.Request.Headers.Authorization.ToString();
                    if (header.StartsWith(DpopScheme, StringComparison.OrdinalIgnoreCase))
                    {
                        context.Token = header[DpopScheme.Length..].Trim();
                    }
                    else
                    {
                        Refuse(context, "A DPoP-bound token is required.");
                    }
                }

                return Task.CompletedTask;
            },
            OnAuthenticationFailed = context =>
            {
                TokenRefused(logger, tenantId, caller, context.Exception.GetType().Name);
                return Task.CompletedTask;
            },
            OnTokenValidated = async context =>
            {
                if (context.SecurityToken is not JsonWebToken token || !IsAccessToken(token))
                {
                    Refuse(context, "The token is not an access token.");
                    return;
                }

                if (dpopRequired)
                {
                    // The proof is made for the token as the caller sent it, and the token holds the key's thumbprint.
                    if (!await DpopProof.IsValidAsync(context.Request, token.EncodedToken, BoundThumbprint(token), clock.GetUtcNow()))
                    {
                        Refuse(context, "The access token is not bound to a valid DPoP proof.");
                        return;
                    }
                }

                if (mcp && !token.Audiences.Contains(McpCaller.Resource(context.Request), StringComparer.Ordinal))
                {
                    Refuse(context, "The token's audience is not this MCP server.");
                    return;
                }

                // A runner is the client of its own row, so the row decides at every request, even for a token that has not expired.
                if (runner)
                {
                    var azp = context.Principal?.FindFirst("azp")?.Value;
                    if (!RealmPackageRunnerClient.TryReadId(azp, out var runnerId))
                    {
                        Refuse(context, "The token is not a package runner's.");
                        return;
                    }

                    var runnerConnection = await context.HttpContext.RequestServices.GetRequiredService<TenantDatabase>()
                        .GetConnectionAsync(context.HttpContext.RequestAborted);
                    if (await PackageRunners.FindAsync(runnerConnection, runnerId, context.HttpContext.RequestAborted) is not { RevokedAt: null } row
                        || !string.Equals(row.ClientId, azp, StringComparison.Ordinal))
                    {
                        Refuse(context, "The package runner is missing or revoked.");
                        return;
                    }

                    context.Principal = EndpointCaller.CreatePrincipal(tenantId, runnerId.ToString(), azp!, [], azp);
                    return;
                }

                var principal = context.Principal;
                var callerId = principal?.FindFirst(tenant.Claims.UserId)?.Value;
                if (principal is null || string.IsNullOrWhiteSpace(callerId))
                {
                    Refuse(context, "The access token has no user id claim.");
                    return;
                }

                // An MCP token is refused when its client's consent was revoked at or after the token was issued, see docs/reference/mcp-server.md#sign-in.
                var clientId = mcp ? principal.FindFirst("azp")?.Value : null;
                McpClientUse? use = null;
                if (!string.IsNullOrWhiteSpace(clientId))
                {
                    var connection = await context.HttpContext.RequestServices.GetRequiredService<TenantDatabase>()
                        .GetConnectionAsync(context.HttpContext.RequestAborted);
                    use = await McpClients.ReadAsync(connection, clientId, callerId, context.HttpContext.RequestAborted);
                    if (use.RevokedAt is { } revokedAt && token.IssuedAt <= revokedAt.UtcDateTime)
                    {
                        Refuse(context, "The client's consent was revoked after the token was issued.");
                        return;
                    }

                    // The first call of a client for a person after the consent writes its platform audit record, see docs/reference/mcp-server.md#audit.
                    if (!use.ConsentRecorded && !string.Equals(clientId, RealmAgentClient.ClientId, StringComparison.Ordinal))
                    {
                        await using var transaction = await connection.BeginTransactionAsync(context.HttpContext.RequestAborted);
                        if (await McpClients.ClaimConsentAsync(transaction, clientId, callerId, context.HttpContext.RequestAborted))
                        {
                            await using var platform = context.HttpContext.RequestServices.GetRequiredService<CellPlatformWriter>().Open();
                            await PlatformAuditRecords.WriteAsync(
                                platform,
                                TenantOutsideClientsEndpoints.ConsentCommand,
                                tenantId,
                                [$"client:{clientId}"],
                                callerId,
                                context.HttpContext.RequestAborted);
                        }

                        await transaction.CommitAsync(context.HttpContext.RequestAborted);
                    }
                }

                // Service-account tokens often have no name, and a bare id is hard to read in a history.
                var displayName = principal.FindFirst(tenant.Claims.DisplayName)?.Value;
                if (string.IsNullOrWhiteSpace(displayName))
                {
                    displayName = principal.FindFirst("azp")?.Value;
                }

                var roles = principal.FindAll(tenant.Claims.Roles).Select(claim => claim.Value);
                context.Principal = EndpointCaller.CreatePrincipal(
                    tenantId,
                    callerId,
                    string.IsNullOrWhiteSpace(displayName) ? callerId : displayName,
                    roles,
                    clientId);
                if (use is { UseIsStale: true })
                {
                    var connection = await context.HttpContext.RequestServices.GetRequiredService<TenantDatabase>()
                        .GetConnectionAsync(context.HttpContext.RequestAborted);
                    await McpClients.RecordUseAsync(connection, clientId!, context.HttpContext.RequestAborted);
                }
            },
        };

        // The expiry is checked against the server's clock, so tests can replace it. The
        // parameters keep their default clock skew of 5 minutes.
        options.TokenValidationParameters.ValidAlgorithms = Algorithms;
        options.TokenValidationParameters.LifetimeValidator = (notBefore, expires, _, parameters) =>
        {
            var now = clock.GetUtcNow().UtcDateTime;
            return expires is { } expiresAt
                && now < expiresAt.ToUniversalTime() + parameters.ClockSkew
                && (notBefore is not { } notBeforeAt || now >= notBeforeAt.ToUniversalTime() - parameters.ClockSkew);
        };
    }
}

/// <summary>
/// The id, display name and role names of a system that calls an inbound endpoint. <paramref name="ClientId"/> is the
/// token's <c>azp</c> claim, which only an MCP caller carries.
/// </summary>
internal sealed record EndpointCallerIdentity(string Id, string DisplayName, IReadOnlyList<string> Roles, string? ClientId = null);
