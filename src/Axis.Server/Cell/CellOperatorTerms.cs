using System.Net;
using Axis.Administration;
using Axis.Core.Tenancy;
using Axis.Server.Authentication;
using Axis.Server.Http;
using Axis.Server.Users;
using Axis.Tenancy;
using Axis.Tenancy.Platform;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Axis.Server.CellApi;

/// <summary>
/// The operator's terms of a tenant: the current version and addresses of the terms of service, the data processing agreement and the
/// Privacy policy, and the acceptances of a tenant administrator, see <c>docs/reference/tenant-lifecycle.md#routes</c> and
/// <c>docs/reference/sign-up.md#terms-acceptance</c>. Nothing here gates a request and no page asks for the acceptance yet.
/// <para>
/// <c>PUT /api/cell/tenants/{id}/operator-terms</c> sets the three documents at once, see <see cref="SetAsync"/>.
/// <c>GET /api/cell/tenants/{id}/operator-terms/acceptances</c> lists the acceptances, see <see cref="ListAcceptancesAsync"/>.
/// <c>GET /api/me</c> names the documents that wait for a tenant administrator, see <see cref="ReadWaitingAsync"/>, and
/// <c>POST /api/me/operator-terms</c> accepts them, see <see cref="AcceptAsync"/>.
/// </para>
/// </summary>
internal static class CellOperatorTerms
{
    /// <summary>The audit record's command of the set route.</summary>
    internal const string SetCommand = "tenant operator-terms set";

    internal const string Terms = "terms";

    internal const string Dpa = "dpa";

    internal const string Privacy = "privacy";

    private const int MaxUserAgentLength = 512;

    private const string English = "en";

    private const string Vietnamese = "vi";

    private static readonly string[] _documents = [Terms, Dpa, Privacy];

    public static void MapOperatorTermsEndpoints(this IEndpointRouteBuilder endpoints) =>
        endpoints.MapPost("/api/me/operator-terms", AcceptAsync);

    /// <summary>
    /// Sets the three documents of a tenant at once. The body holds <c>terms</c>, <c>dpa</c> and <c>privacy</c>, each with its
    /// <c>version</c> and its <c>urls</c>, an object with exactly <c>en</c> and <c>vi</c>, each <see langword="null"/> or an absolute
    /// <c>https</c> address. <c>terms</c> and <c>dpa</c> also hold <c>accepted</c>, the version the tenant last accepted or
    /// <see langword="null"/>, and <c>privacy</c> holds none. A bad body answers <c>400</c> before the tenant is looked up, and an unknown
    /// tenant or a preview tenant answers <c>404</c>. The rows and one platform audit record are saved in one transaction.
    /// </summary>
    internal static async Task<IResult> SetAsync(
        string id,
        CellOperatorTermsRequest? request,
        string actor,
        HttpContext httpContext,
        CellPlatformWriter writer,
        TimeProvider time,
        CancellationToken cancellationToken)
    {
        if (Problem(request) is { } problem)
        {
            return RefusedRequests.Problem(httpContext, StatusCodes.Status400BadRequest, problem, "The operator terms in the request are not valid.");
        }

        var rows = new (string Document, CellOperatorTermsDocumentRequest Body)[]
        {
            (Terms, request!.Terms!),
            (Dpa, request.Dpa!),
            (Privacy, request.Privacy!),
        };
        await using var platform = writer.Open();
        await using var transaction = await platform.Database.BeginTransactionAsync(cancellationToken);
        if (!await platform.Tenants.AnyAsync(row => row.Id == id && row.PreviewOf == null, cancellationToken))
        {
            return RefusedRequests.Problem(httpContext, StatusCodes.Status404NotFound, "No tenant has this id.");
        }

        var now = time.GetUtcNow();
        foreach (var (document, body) in rows)
        {
            var urlEn = body.Urls![English];
            var urlVi = body.Urls[Vietnamese];
            await platform.Database.ExecuteSqlAsync(
                $"""
                INSERT INTO platform.tenant_operator_terms (tenant_id, document, version, url_en, url_vi, accepted, updated_at)
                VALUES ({id}, {document}, {body.Version}, CAST({urlEn} AS text), CAST({urlVi} AS text), CAST({body.Accepted} AS text), {now})
                ON CONFLICT (tenant_id, document) DO UPDATE SET
                    version = EXCLUDED.version,
                    url_en = EXCLUDED.url_en,
                    url_vi = EXCLUDED.url_vi,
                    accepted = EXCLUDED.accepted,
                    updated_at = EXCLUDED.updated_at
                """,
                cancellationToken);
        }

        await PlatformAuditRecords.WriteAsync(platform, SetCommand, id, _documents, actor, cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.Ok(new CellOperatorTermsResponse(
            Stored(request.Terms!),
            Stored(request.Dpa!),
            new CellOperatorTermsPrivacyResponse(request.Privacy!.Version!, StoredUrls(request.Privacy))));
    }

    /// <summary>
    /// Lists every acceptance of a tenant as <c>{ items }</c>, oldest first and then by id, each with its <c>id</c>, <c>document</c>,
    /// <c>version</c>, <c>privacyVersion</c>, <c>userId</c>, <c>acceptedAt</c>, <c>clientAddress</c> and <c>userAgent</c>. An unknown
    /// tenant or a preview tenant answers <c>404</c>.
    /// </summary>
    internal static async Task<IResult> ListAcceptancesAsync(
        string id,
        HttpContext httpContext,
        NpgsqlDataSource dataSource,
        CancellationToken cancellationToken)
    {
        await using var platform = CellEndpoints.Open(dataSource);
        if (!await platform.Tenants.AsNoTracking().AnyAsync(row => row.Id == id && row.PreviewOf == null, cancellationToken))
        {
            return RefusedRequests.Problem(httpContext, StatusCodes.Status404NotFound, "No tenant has this id.");
        }

        var rows = await platform.TenantOperatorTermsAcceptances.AsNoTracking()
            .Where(row => row.TenantId == id)
            .OrderBy(row => row.AcceptedAt)
            .ThenBy(row => row.Id)
            .ToListAsync(cancellationToken);
        return Results.Ok(new CellOperatorTermsAcceptancesResponse(
        [
            .. rows.Select(row => new CellOperatorTermsAcceptanceResponse(
                row.Id,
                row.Document,
                row.Version,
                row.PrivacyVersion,
                row.UserId,
                row.AcceptedAt,
                row.ClientAddress?.ToString(),
                row.UserAgent)),
        ]));
    }

    /// <summary>
    /// The documents of the tenant that wait for acceptance, or <see langword="null"/> when the tenant has no terms set or nothing
    /// waits. A document waits when its current version differs from the version the tenant last accepted and no acceptance of that
    /// version is recorded. <paramref name="vietnamese"/> picks the Vietnamese address for <c>url</c>, otherwise the English one.
    /// </summary>
    internal static async Task<OperatorTermsMe?> ReadWaitingAsync(
        PlatformDbContext platform,
        string tenantId,
        bool vietnamese,
        CancellationToken cancellationToken)
    {
        var rows = await platform.TenantOperatorTerms.AsNoTracking()
            .Where(row => row.TenantId == tenantId)
            .ToListAsync(cancellationToken);
        var privacy = rows.Find(row => row.Document == Privacy);
        if (privacy is null)
        {
            return null;
        }

        var recorded = (await platform.TenantOperatorTermsAcceptances.AsNoTracking()
            .Where(row => row.TenantId == tenantId)
            .Select(row => new { row.Document, row.Version })
            .ToListAsync(cancellationToken))
            .Select(row => (row.Document, row.Version))
            .ToHashSet();
        var terms = Waiting(rows.Find(row => row.Document == Terms), recorded, vietnamese);
        var dpa = Waiting(rows.Find(row => row.Document == Dpa), recorded, vietnamese);
        return terms is null && dpa is null
            ? null
            : new OperatorTermsMe(terms, dpa, new OperatorTermsDocument(privacy.Version, Url(privacy, vietnamese)));
    }

    /// <summary>
    /// <c>POST /api/me/operator-terms</c>. The versions of the body must equal the current ones, as sign-up checks them, except that a document
    /// that does not wait may leave out its version (the privacy version is always needed), and then one
    /// acceptance is recorded for each waiting document and the answer is <c>204</c>. A second acceptance of a version records nothing,
    /// so the answer is <c>204</c> when nothing waits. The checks run in this order: a session (<c>401</c>), the administrator role
    /// (<c>403</c>), a cell tenant that is not a preview tenant (<c>404</c>) and the body (<c>400</c>). The route is open in a read-only
    /// tenant, see <see cref="Axis.Server.Tenancy.ReadOnlyTenant.OpenWrites"/>.
    /// </summary>
    private static async Task<IResult> AcceptAsync(
        OperatorTermsAcceptRequest? request,
        HttpContext httpContext,
        NpgsqlDataSource dataSource,
        TimeProvider time,
        CancellationToken cancellationToken)
    {
        var services = httpContext.RequestServices;
        var authenticated = await httpContext.AuthenticateAsync(Session.Scheme);
        if (!authenticated.Succeeded || Session.Read(authenticated.Principal) is not { } caller)
        {
            return Grants.SignInRequired();
        }

        if (!services.GetRequiredService<UsersSettings>().Allows(caller.Roles))
        {
            return Grants.Forbidden();
        }

        var tenantId = TenantExportEndpoints.CellTenant(
            services.GetRequiredService<CellOptions>(), services.GetRequiredService<ITenantCatalog>(), services.GetRequiredService<ITenantContextAccessor>());
        if (tenantId is null)
        {
            return Results.Problem(statusCode: StatusCodes.Status404NotFound, title: "This tenant has no operator terms.");
        }

        await using var platform = CellEndpoints.Open(dataSource);
        var rows = await platform.TenantOperatorTerms.AsNoTracking().Where(row => row.TenantId == tenantId).ToListAsync(cancellationToken);
        await using var transaction = await platform.Database.BeginTransactionAsync(cancellationToken);
        var recorded = (await platform.TenantOperatorTermsAcceptances.AsNoTracking()
            .Where(row => row.TenantId == tenantId)
            .Select(row => new { row.Document, row.Version })
            .ToListAsync(cancellationToken))
            .Select(row => (row.Document, row.Version))
            .ToHashSet();
        var errors = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
        CheckVersion(rows, recorded, Terms, request?.TermsVersion, "/termsVersion", errors);
        CheckVersion(rows, recorded, Dpa, request?.DpaVersion, "/dpaVersion", errors);
        CheckVersion(rows, recorded, Privacy, request?.PrivacyVersion, "/privacyVersion", errors);
        if (errors.Count > 0)
        {
            return Results.ValidationProblem(errors);
        }

        var userAgent = httpContext.Request.Headers.UserAgent.ToString();
        if (userAgent.Length > MaxUserAgentLength)
        {
            userAgent = userAgent[..MaxUserAgentLength];
        }

        var privacyVersion = request!.PrivacyVersion!;
        var address = httpContext.Connection.RemoteIpAddress;
        var now = time.GetUtcNow();
        foreach (var row in rows.Where(row => row.Document != Privacy && IsWaiting(row, recorded)))
        {
            await platform.Database.ExecuteSqlAsync(
                $"""
                INSERT INTO platform.tenant_operator_terms_acceptances
                    (id, tenant_id, document, version, privacy_version, user_id, accepted_at, client_address, user_agent)
                VALUES ({Guid.CreateVersion7()}, {tenantId}, {row.Document}, {row.Version}, {privacyVersion}, {caller.Id}, {now},
                    CAST({address} AS inet), CAST({(userAgent.Length > 0 ? userAgent : null)} AS text))
                ON CONFLICT (tenant_id, document, version) DO NOTHING
                """,
                cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        return Results.NoContent();
    }

    // A missing document row and a version that is not the current one are the same error. A missing version is one too, except for
    // the terms and the data processing agreement while that document does not wait: GET /api/me names no version for it.
    private static void CheckVersion(
        List<TenantOperatorTermsRow> rows,
        HashSet<(string Document, string Version)> recorded,
        string document,
        string? version,
        string pointer,
        SortedDictionary<string, string[]> errors)
    {
        if (rows.Find(row => row.Document == document) is not { } current)
        {
            errors[pointer] = ["operatorTerms.version"];
            return;
        }

        var mayBeLeftOut = document != Privacy && !IsWaiting(current, recorded);
        if (version is null ? !mayBeLeftOut : !string.Equals(version, current.Version, StringComparison.Ordinal))
        {
            errors[pointer] = ["operatorTerms.version"];
        }
    }

    private static bool IsWaiting(TenantOperatorTermsRow row, HashSet<(string Document, string Version)> recorded) =>
        !string.Equals(row.Version, row.Accepted, StringComparison.Ordinal) && !recorded.Contains((row.Document, row.Version));

    private static OperatorTermsDocument? Waiting(TenantOperatorTermsRow? row, HashSet<(string Document, string Version)> recorded, bool vietnamese) =>
        row is not null && IsWaiting(row, recorded) ? new OperatorTermsDocument(row.Version, Url(row, vietnamese)) : null;

    private static string? Url(TenantOperatorTermsRow row, bool vietnamese) => vietnamese ? row.UrlVi : row.UrlEn;

    private static CellOperatorTermsDocumentResponse Stored(CellOperatorTermsDocumentRequest body) =>
        new(body.Version!, StoredUrls(body), body.Accepted);

    private static Dictionary<string, string?> StoredUrls(CellOperatorTermsDocumentRequest body) =>
        new(StringComparer.Ordinal) { [English] = body.Urls![English], [Vietnamese] = body.Urls[Vietnamese] };

    // The first fault of the body, as a title that quotes no value.
    private static string? Problem(CellOperatorTermsRequest? request)
    {
        if (request is null)
        {
            return "The request needs a body with terms, dpa and privacy.";
        }

        foreach (var (document, body) in new[] { (Terms, request.Terms), (Dpa, request.Dpa), (Privacy, request.Privacy) })
        {
            if (body is null)
            {
                return $"The request needs {document}.";
            }

            if (string.IsNullOrWhiteSpace(body.Version))
            {
                return $"The version of {document} must not be blank.";
            }

            if (body.Urls is null
                || body.Urls.Count != 2
                || !body.Urls.ContainsKey(English)
                || !body.Urls.ContainsKey(Vietnamese)
                || body.Urls.Values.Any(url => url is not null && !IsHttpsAddress(url)))
            {
                return $"The urls of {document} must have en and vi, each null or an absolute https address.";
            }

            if (document == Privacy && body.Accepted is not null)
            {
                return "The privacy document has no accepted version.";
            }

            if (body.Accepted is not null && string.IsNullOrWhiteSpace(body.Accepted))
            {
                return $"The accepted version of {document} must not be blank.";
            }
        }

        return null;
    }

    private static bool IsHttpsAddress(string url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps;
}

/// <summary>The body of the set route: the three documents.</summary>
internal sealed record CellOperatorTermsRequest(
    CellOperatorTermsDocumentRequest? Terms,
    CellOperatorTermsDocumentRequest? Dpa,
    CellOperatorTermsDocumentRequest? Privacy);

/// <summary>
/// One document of the set route's body. <c>Urls</c> has the keys <c>en</c> and <c>vi</c>. <c>Accepted</c> is the version the tenant
/// last accepted, and the privacy document has none.
/// </summary>
internal sealed record CellOperatorTermsDocumentRequest(string? Version, Dictionary<string, string?>? Urls, string? Accepted);

/// <summary>The answer of the set route: the stored documents.</summary>
internal sealed record CellOperatorTermsResponse(
    CellOperatorTermsDocumentResponse Terms,
    CellOperatorTermsDocumentResponse Dpa,
    CellOperatorTermsPrivacyResponse Privacy);

/// <summary>One stored document of the terms or the data processing agreement.</summary>
internal sealed record CellOperatorTermsDocumentResponse(string Version, IReadOnlyDictionary<string, string?> Urls, string? Accepted);

/// <summary>The stored Privacy policy, which has no accepted version.</summary>
internal sealed record CellOperatorTermsPrivacyResponse(string Version, IReadOnlyDictionary<string, string?> Urls);

/// <summary>The answer of the acceptances read.</summary>
internal sealed record CellOperatorTermsAcceptancesResponse(IReadOnlyList<CellOperatorTermsAcceptanceResponse> Items);

/// <summary>One acceptance of a tenant administrator.</summary>
internal sealed record CellOperatorTermsAcceptanceResponse(
    Guid Id,
    string Document,
    string Version,
    string PrivacyVersion,
    string UserId,
    DateTimeOffset AcceptedAt,
    string? ClientAddress,
    string? UserAgent);

/// <summary>The body of <c>POST /api/me/operator-terms</c>: the current versions the person was shown.</summary>
internal sealed record OperatorTermsAcceptRequest(string? TermsVersion, string? DpaVersion, string? PrivacyVersion);

/// <summary>A document of <c>operatorTerms</c> in <c>GET /api/me</c>. <c>Url</c> is <c>null</c> while the document has no address.</summary>
internal sealed record OperatorTermsDocument(string Version, string? Url);

/// <summary>
/// The <c>operatorTerms</c> of <c>GET /api/me</c>: <c>Terms</c> and <c>Dpa</c> are <c>null</c> when they do not wait. <c>Privacy</c> is the
/// Privacy policy that the acceptance tells.
/// </summary>
internal sealed record OperatorTermsMe(OperatorTermsDocument? Terms, OperatorTermsDocument? Dpa, OperatorTermsDocument Privacy);
