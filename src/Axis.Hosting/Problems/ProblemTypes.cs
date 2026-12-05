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
        "invalid-request", StatusCodes.Status400BadRequest, "The request is malformed, or a value in it breaks a rule. A validation problem names each one in its errors.");

    public static readonly ProblemType AuthenticationRequired = new(
        "authentication-required", StatusCodes.Status401Unauthorized, "The request has no valid session or token, so the client must authenticate.");

    public static readonly ProblemType NoGrant = new(
        "no-grant", StatusCodes.Status403Forbidden, "The caller's grants do not allow the action, the record or the fields.");

    public static readonly ProblemType CsrfHeaderMissing = new(
        "csrf-header-missing", StatusCodes.Status403Forbidden, "A browser write under /api did not carry the X-Axis-Csrf header.");

    public static readonly ProblemType TenantReadOnly = new(
        "tenant-read-only", StatusCodes.Status403Forbidden, "The tenant is read-only, so the write is refused.");

    public static readonly ProblemType QuotaExceeded = new(
        "quota-exceeded", StatusCodes.Status403Forbidden, "The tenant has reached a quota that refuses the request.");

    public static readonly ProblemType OperatorTermsPending = new(
        "operator-terms-pending", StatusCodes.Status403Forbidden, "The operator's new terms wait for a tenant administrator to accept them.");

    public static readonly ProblemType NotAssignee = new(
        "not-assignee", StatusCodes.Status403Forbidden, "The task is assigned to someone else, so the caller cannot act on it.");

    public static readonly ProblemType NotFound = new(
        "not-found", StatusCodes.Status404NotFound, "Nothing is served at this host or path, or the thing asked for does not exist.");

    public static readonly ProblemType AccessCheckPending = new(
        "access-check-pending", StatusCodes.Status409Conflict, "Access cannot be decided yet, because a field it depends on is being recomputed.");

    public static readonly ProblemType StaleVersion = new(
        "stale-version", StatusCodes.Status409Conflict, "The record changed since the version the client sent was read.");

    public static readonly ProblemType StateConflict = new(
        "state-conflict", StatusCodes.Status409Conflict, "The task, instance, call, dead letter or lease is not in a state that allows the action.");

    public static readonly ProblemType UnsupportedMediaType = new(
        "unsupported-media-type", StatusCodes.Status415UnsupportedMediaType, "The request body is not application/json.");

    public static readonly ProblemType IdempotencyKeyReused = new(
        "idempotency-key-reused", StatusCodes.Status422UnprocessableEntity, "The idempotency key was used before with a different input.");

    public static readonly ProblemType TooManyRequests = new(
        "too-many-requests", StatusCodes.Status429TooManyRequests, "The caller has used up its rate limit and must wait for the Retry-After time.");

    public static readonly ProblemType QueryTimeout = new(
        "query-timeout", StatusCodes.Status503ServiceUnavailable, "A database query ran past its time limit.");

    public static readonly ProblemType TenantUnavailable = new(
        "tenant-unavailable", StatusCodes.Status503ServiceUnavailable, "The tenant's host is known, but the tenant cannot be served now.");

    public static readonly ProblemType ReleaseChanged = new(
        "release-changed", StatusCodes.Status503ServiceUnavailable, "The release changed while the request ran, so the client can send it again.");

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
        NotAssignee,
        NotFound,
        AccessCheckPending,
        StaleVersion,
        StateConflict,
        UnsupportedMediaType,
        IdempotencyKeyReused,
        TooManyRequests,
        QueryTimeout,
        TenantUnavailable,
        ReleaseChanged,
    ];

    private static readonly FrozenSet<string> _uris = All.Select(type => type.TypeUri).ToFrozenSet(StringComparer.Ordinal);

    /// <summary>Whether <paramref name="type"/> is the URI of a type in <see cref="All"/>.</summary>
    public static bool IsKnown(string? type) => type is not null && _uris.Contains(type);
}
