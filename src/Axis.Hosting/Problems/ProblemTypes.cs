using System.Collections.Frozen;
using Microsoft.AspNetCore.Http;

namespace Axis.Hosting.Problems;

/// <summary>
/// Every type of problem details that Axis answers, see <c>docs/reference/problem-types.md#problem-types</c>. A test compares
/// this list with the table on that page.
/// </summary>
public static class ProblemTypes
{
    /// <summary>The page that a type URI links to, see <c>docs/reference/problem-types.md#the-uri</c>.</summary>
    public const string Base = "https://github.com/phuongnse/axis/blob/main/docs/reference/problem-types.md";

    public static readonly ProblemType UnexpectedError = new(
        "unexpected-error", StatusCodes.Status500InternalServerError, "The server failed in a way the client cannot act on.");

    public static readonly ProblemType InvalidRequest = new(
        "invalid-request", StatusCodes.Status400BadRequest, "The request is malformed, or a value in it breaks a rule that its title or errors name.");

    public static readonly ProblemType AuthenticationRequired = new(
        "authentication-required", StatusCodes.Status401Unauthorized, "The request has no valid session or token, so the client must authenticate.");

    public static readonly ProblemType NoGrant = new(
        "no-grant", StatusCodes.Status403Forbidden, "The caller's grants or platform roles do not allow the action, the record or the fields.");

    public static readonly ProblemType CsrfHeaderMissing = new(
        "csrf-header-missing", StatusCodes.Status403Forbidden, "A browser write under /api did not carry the X-Axis-Csrf header.");

    public static readonly ProblemType TenantReadOnly = new(
        "tenant-read-only", StatusCodes.Status403Forbidden, "The tenant is read-only, so the write is refused.");

    public static readonly ProblemType QuotaExceeded = new(
        "quota-exceeded", StatusCodes.Status403Forbidden, "The tenant has reached a quota that refuses the request.");

    public static readonly ProblemType OperatorTermsPending = new(
        "operator-terms-pending", StatusCodes.Status403Forbidden, "The operator's new terms wait for a tenant administrator to accept them.");

    public static readonly ProblemType RecentSignInRequired = new(
        "recent-sign-in-required", StatusCodes.Status403Forbidden, "The action needs a recent sign-in at the identity provider.");

    public static readonly ProblemType OriginNotAllowed = new(
        "origin-not-allowed", StatusCodes.Status403Forbidden, "The request comes from an origin the route does not serve.");

    public static readonly ProblemType NetworkNotAllowed = new(
        "network-not-allowed", StatusCodes.Status403Forbidden, "The request comes from a network address the route does not serve.");

    public static readonly ProblemType NotAssignee = new(
        "not-assignee", StatusCodes.Status403Forbidden, "The task is assigned to someone else, so the caller cannot act on it.");

    public static readonly ProblemType NotFound = new(
        "not-found", StatusCodes.Status404NotFound, "Nothing is served at this host or path, or the thing asked for does not exist.");

    public static readonly ProblemType AccessCheckPending = new(
        "access-check-pending", StatusCodes.Status409Conflict, "Access cannot be decided yet, because a field it depends on is being recomputed.");

    public static readonly ProblemType StaleVersion = new(
        "stale-version", StatusCodes.Status409Conflict, "The thing changed since the version the request names was read, so the client reads it again.");

    public static readonly ProblemType FieldRecomputing = new(
        "field-recomputing", StatusCodes.Status409Conflict, "A field the request sorts, searches, filters or groups on is being recomputed.");

    public static readonly ProblemType ValueNotUnique = new(
        "value-not-unique", StatusCodes.Status409Conflict, "A value repeats one that must be unique, such as a unique field, a view name or an email address.");

    public static readonly ProblemType StateConflict = new(
        "state-conflict", StatusCodes.Status409Conflict, "The current state of the thing the request changes does not allow the change.");

    public static readonly ProblemType CellFull = new(
        "cell-full", StatusCodes.Status409Conflict, "The cell holds as many tenants as it may, so the control plane picks another cell.");

    public static readonly ProblemType Gone = new(
        "gone", StatusCodes.Status410Gone, "The thing existed but was deleted for good, such as an export after 7 days.");

    public static readonly ProblemType ContentTooLarge = new(
        "content-too-large", StatusCodes.Status413PayloadTooLarge, "The request body or a file in it is larger than the limit.");

    public static readonly ProblemType UnsupportedMediaType = new(
        "unsupported-media-type", StatusCodes.Status415UnsupportedMediaType, "The request body, or a file in it, has a media type the route does not accept.");

    public static readonly ProblemType UnprocessableValue = new(
        "unprocessable-value", StatusCodes.Status422UnprocessableEntity, "The request is well formed, but a value in it names nothing known or breaks a rule that its title names.");

    public static readonly ProblemType IdempotencyKeyReused = new(
        "idempotency-key-reused", StatusCodes.Status422UnprocessableEntity, "The idempotency key was used before with a different input.");

    public static readonly ProblemType VersionRequired = new(
        "version-required", StatusCodes.Status428PreconditionRequired, "The write must name the version it was made from in If-Match, or send If-None-Match: * for a thing that does not exist yet.");

    public static readonly ProblemType TooManyRequests = new(
        "too-many-requests", StatusCodes.Status429TooManyRequests, "The caller has used up its rate limit and must wait for the Retry-After time.");

    public static readonly ProblemType IdentityProviderFailed = new(
        "identity-provider-failed", StatusCodes.Status502BadGateway, "The identity provider failed, so the action was not done.");

    public static readonly ProblemType CellUnreachable = new(
        "cell-unreachable", StatusCodes.Status502BadGateway, "A cell that the request needs could not be read, so the action was not done.");

    public static readonly ProblemType QueryTimeout = new(
        "query-timeout", StatusCodes.Status503ServiceUnavailable, "A database query ran past its time limit.");

    public static readonly ProblemType TenantUnavailable = new(
        "tenant-unavailable", StatusCodes.Status503ServiceUnavailable, "The tenant's host is known, but the tenant cannot be served now.");

    public static readonly ProblemType TenantBusy = new(
        "tenant-busy", StatusCodes.Status503ServiceUnavailable, "The tenant has no free query lease, so the client waits for the Retry-After time.");

    public static readonly ProblemType ReleaseChanged = new(
        "release-changed", StatusCodes.Status503ServiceUnavailable, "The application's active release changed on every attempt, so nothing was written and the client sends the request again.");

    public static readonly ProblemType NotConfigured = new(
        "not-configured", StatusCodes.Status503ServiceUnavailable, "A setting the route needs is missing, so an operator must configure it.");

    public static readonly ProblemType TemporarilyUnavailable = new(
        "temporarily-unavailable", StatusCodes.Status503ServiceUnavailable, "A read or a call to the engine failed for now, so nothing was changed and the client tries again in a moment.");

    public static readonly ProblemType WriteLockUnavailable = new(
        "write-lock-unavailable", StatusCodes.Status503ServiceUnavailable, "The application's write lock could not be taken, so nothing was written and the client tries again.");

    public static readonly ProblemType IdentityProviderUnavailable = new(
        "identity-provider-unavailable", StatusCodes.Status503ServiceUnavailable, "The identity provider did not answer, so nothing was done and the client tries again later.");

    /// <summary>Every type, in the order of the table on the reference page.</summary>
    public static IReadOnlyList<ProblemType> All { get; } =
    [
        UnexpectedError,
        InvalidRequest,
        AuthenticationRequired,
        NoGrant,
        CsrfHeaderMissing,
        TenantReadOnly,
        QuotaExceeded,
        OperatorTermsPending,
        RecentSignInRequired,
        OriginNotAllowed,
        NetworkNotAllowed,
        NotAssignee,
        NotFound,
        AccessCheckPending,
        StaleVersion,
        FieldRecomputing,
        ValueNotUnique,
        StateConflict,
        CellFull,
        Gone,
        ContentTooLarge,
        UnsupportedMediaType,
        UnprocessableValue,
        IdempotencyKeyReused,
        VersionRequired,
        TooManyRequests,
        IdentityProviderFailed,
        CellUnreachable,
        QueryTimeout,
        TenantUnavailable,
        TenantBusy,
        ReleaseChanged,
        NotConfigured,
        TemporarilyUnavailable,
        WriteLockUnavailable,
        IdentityProviderUnavailable,
    ];

    private static readonly FrozenSet<string> _uris = All.Select(type => type.TypeUri).ToFrozenSet(StringComparer.Ordinal);

    /// <summary>Whether <paramref name="type"/> is the URI of a type in <see cref="All"/>.</summary>
    public static bool IsKnown(string? type) => type is not null && _uris.Contains(type);
}
