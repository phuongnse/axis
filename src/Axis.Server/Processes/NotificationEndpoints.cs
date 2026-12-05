using System.Text.Json;
using System.Text.Json.Nodes;
using Axis.Configuration.Model;
using Axis.Configuration.Resources;
using Axis.Data.Profiles;
using Axis.Hosting.Problems;
using Axis.Policy;
using Axis.Processes.Instances;
using Axis.Server.Applications;
using Axis.Server.Http;
using Axis.Server.Tenancy;
using Axis.Server.Users;

namespace Axis.Server.Processes;

/// <summary>
/// The notification API endpoints that list the current user's in-app notifications, mark them read and clear them. The current
/// user is the session user. A user sees the notifications addressed to their id, and those addressed to a role they
/// hold that the active release declares, so a user whose role the active release drops no longer sees the
/// notifications of that role. A notification addressed both ways is listed once. A request is checked in order:
/// signed-in user (401), application (404), then for a list the paging, <c>unread</c> and <c>needsAction</c> (400, every bad
/// parameter in one problem), and for a read or a clear the notification id and whether the user sees the notification (404).
/// <c>needsAction=true</c> lists only the <c>action</c> notifications that are not cleared, which are the ones not yet done.
/// A list is newest first. Its subject and body come from the texts of the release each notification was stored with,
/// in the locale of the user's profile when that release has texts for it, otherwise its first locale in ordinal order.
/// A placeholder is filled with its stored value formatted by <see cref="NotificationValues"/>: numbers in the conventions of
/// the user's profile locale, or of the chosen texts when the profile has none, a date-time in the time zone of the release the
/// notification was stored with, a date as its local date, and enum, text and other values as written.
/// A text key the locale does not have shows as the key itself.
/// The read routes write a read row for the session user only, never for another user, and answer 204 with no body,
/// also for a notification that is already read. Read-all marks the notifications the user sees now.
/// The clear routes write a clear for the session user only, and answer 204 with no body, also for a notification that is already
/// cleared. A cleared notification leaves only the session user's list and counts. Clear-all clears the notifications the user sees
/// now, except the <c>action</c> ones not yet done, see <c>docs/reference/notifications.md#notification-routes</c>.
/// The problem titles never contain text from the request.
/// </summary>
internal static class NotificationEndpoints
{
    public static void MapNotificationEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var notifications = endpoints.MapGroup("/api/apps/{app}/notifications");
        notifications.MapGet("", ListAsync);
        notifications.MapPost("/read-all", ReadAllAsync);
        notifications.MapPost("/{id}/read", ReadAsync);
        notifications.MapPost("/clear-all", ClearAllAsync);
        notifications.MapPost("/{id}/clear", ClearAsync);
    }

    // The query parameters are bound as strings so every invalid one is reported in one problem.
    private static async Task<IResult> ListAsync(
        string app,
        string? page,
        string? pageSize,
        string? unread,
        string? needsAction,
        HttpContext httpContext,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(httpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (await resolver.ResolveReleaseAsync(app, cancellationToken) is not { } active)
        {
            return ApplicationNotFound();
        }

        var errors = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
        var paging = PagingQuery.TryRead(page, pageSize, errors, out var pageNumber, out var size);
        ReadFilters(unread, needsAction, errors, out var unreadOnly, out var needsActionOnly);

        if (!paging || errors.Count > 0)
        {
            return ProblemAnswer.Invalid(ProblemTypes.InvalidRequest, errors);
        }

        var roles = PolicyEvaluator.HeldRoles(active.Model, user.RolesIn(active.Model));
        var connection = await database.GetConnectionAsync(cancellationToken);
        var result = await NotificationQueries.ListAsync(
            connection, active.Model.Manifest.Id, user.Id, roles, unreadOnly, needsActionOnly, pageNumber, size, cancellationToken);

        var locale = result.Items.Count == 0 ? null : await UserProfiles.FindLocaleAsync(connection, user.Id, cancellationToken);
        var releases = new Dictionary<Guid, (ApplicationModel Release, TextResource? Texts)>();
        var items = new List<NotificationListItem>(result.Items.Count);
        foreach (var item in result.Items)
        {
            var releaseId = item.ReleaseId ?? throw new InvalidOperationException($"The notification '{item.Id}' of an application names no release.");
            if (!releases.TryGetValue(releaseId, out var stored))
            {
                var release = await resolver.GetReleaseModelAsync(releaseId, cancellationToken);
                stored = (release, NotificationTexts.ChooseTexts(release, locale));
                releases[releaseId] = stored;
            }

            var (storedRelease, resource) = stored;
            var values = NotificationValues.Format(item.Values, item.ValueTypes, locale ?? resource?.Locale, storedRelease.TimeZone);
            items.Add(new NotificationListItem(
                item.Id,
                releaseId,
                NotificationTexts.Render(resource, item.SubjectKey, values),
                NotificationTexts.Render(resource, item.BodyKey, values),
                item.OpenPage is { } openPage
                    ? new NotificationOpen(openPage, ParseParameters(item.OpenParameters))
                    : null,
                item.Read,
                item.CreatedAt.UtcDateTime,
                item.Source,
                item.Kind,
                item.Done));
        }

        return Results.Ok(new NotificationListResponse(items, pageNumber, size, result.TotalCount, result.UnreadCount));
    }

    private static async Task<IResult> ReadAsync(
        string app,
        string id,
        HttpContext httpContext,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(httpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (await resolver.ResolveReleaseAsync(app, cancellationToken) is not { } active)
        {
            return ApplicationNotFound();
        }

        if (!TryParseId(id, out var notificationId))
        {
            return NotificationNotFound();
        }

        var roles = PolicyEvaluator.HeldRoles(active.Model, user.RolesIn(active.Model));
        var connection = await database.GetConnectionAsync(cancellationToken);
        return await NotificationQueries.MarkReadAsync(
            connection, active.Model.Manifest.Id, user.Id, roles, notificationId, cancellationToken)
            ? Results.NoContent()
            : NotificationNotFound();
    }

    private static async Task<IResult> ReadAllAsync(
        string app,
        HttpContext httpContext,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(httpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (await resolver.ResolveReleaseAsync(app, cancellationToken) is not { } active)
        {
            return ApplicationNotFound();
        }

        var roles = PolicyEvaluator.HeldRoles(active.Model, user.RolesIn(active.Model));
        var connection = await database.GetConnectionAsync(cancellationToken);
        await NotificationQueries.MarkAllReadAsync(connection, active.Model.Manifest.Id, user.Id, roles, cancellationToken);
        return Results.NoContent();
    }

    private static async Task<IResult> ClearAsync(
        string app,
        string id,
        HttpContext httpContext,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(httpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (await resolver.ResolveReleaseAsync(app, cancellationToken) is not { } active)
        {
            return ApplicationNotFound();
        }

        if (!TryParseId(id, out var notificationId))
        {
            return NotificationNotFound();
        }

        var roles = PolicyEvaluator.HeldRoles(active.Model, user.RolesIn(active.Model));
        var connection = await database.GetConnectionAsync(cancellationToken);
        return await NotificationQueries.ClearAsync(
            connection, active.Model.Manifest.Id, user.Id, roles, notificationId, cancellationToken)
            ? Results.NoContent()
            : NotificationNotFound();
    }

    private static async Task<IResult> ClearAllAsync(
        string app,
        HttpContext httpContext,
        ActiveApplicationResolver resolver,
        TenantDatabase database,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(httpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (await resolver.ResolveReleaseAsync(app, cancellationToken) is not { } active)
        {
            return ApplicationNotFound();
        }

        var roles = PolicyEvaluator.HeldRoles(active.Model, user.RolesIn(active.Model));
        var connection = await database.GetConnectionAsync(cancellationToken);
        await NotificationQueries.ClearAllAsync(connection, active.Model.Manifest.Id, user.Id, roles, cancellationToken);
        return Results.NoContent();
    }

    /// <summary>Reads the <c>unread</c> and <c>needsAction</c> filters of a list. A value other than <c>true</c> or <c>false</c> is added to <paramref name="errors"/>, and the filter is off.</summary>
    internal static void ReadFilters(
        string? unread, string? needsAction, IDictionary<string, string[]> errors, out bool unreadOnly, out bool needsActionOnly)
    {
        unreadOnly = false;
        if (unread is not null && !bool.TryParse(unread, out unreadOnly))
        {
            errors["unread"] = ["Must be true or false."];
        }

        needsActionOnly = false;
        if (needsAction is not null && !bool.TryParse(needsAction, out needsActionOnly))
        {
            errors["needsAction"] = ["Must be true or false."];
        }
    }

    internal static JsonElement ParseParameters(string? json)
    {
        using var document = JsonDocument.Parse(json ?? "{}");
        return document.RootElement.Clone();
    }

    private static IResult ApplicationNotFound() =>
        ProblemAnswer.Of(ProblemTypes.NotFound, "No application is active under this name.");

    internal static IResult NotificationNotFound() =>
        ProblemAnswer.Of(ProblemTypes.NotFound, "No notification exists with this id.");

    internal static bool TryParseId(string id, out Guid notificationId) =>
        Guid.TryParseExact(id, "D", out notificationId) && id.Length == 36;
}

/// <summary>One page of the notifications the user sees, with the number of them on every page and the number unread.</summary>
internal sealed record NotificationListResponse(IReadOnlyList<NotificationListItem> Items, int Page, int PageSize, long TotalCount, long UnreadCount);

/// <summary>
/// A notification as a list shows it, with the texts rendered from <see cref="ReleaseId"/>. <see cref="ReleaseId"/> is null for a
/// tenant notice, which has platform texts. <see cref="Open"/> is null when the notification opens no page.
/// <see cref="Source"/> is the stored source, <c>process</c> or <c>quota</c>, and <see cref="Kind"/> is <c>info</c>,
/// <c>warning</c> or <c>action</c>. <see cref="Done"/> is false only for an <c>action</c> notification, see
/// docs/reference/notifications.md#notification-routes.
/// </summary>
internal sealed record NotificationListItem(
    Guid Id,
    Guid? ReleaseId,
    string Subject,
    string Body,
    NotificationOpen? Open,
    bool Read,
    DateTime CreatedAt,
    string Source,
    string Kind,
    bool Done);

/// <summary>The page a notification opens, by its declared name, with the raw page parameters.</summary>
internal sealed record NotificationOpen(string Page, JsonElement Parameters);
