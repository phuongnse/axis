using Axis.Data.Profiles;
using Axis.Hosting.Problems;
using Axis.Policy;
using Axis.Server.Applications;
using Axis.Server.Http;
using Axis.Server.Tenancy;

namespace Axis.Server.Users;

/// <summary>
/// <c>GET /api/apps/{app}/users?search=</c>, the user picker. It lists up to 20 user profiles whose display name
/// or email contains the search text, ignoring letter case, sorted by display name and then id. A missing or empty search
/// lists the first 20. Each item has only the user's <c>id</c> and <c>displayName</c>, never the email. It is for choosing
/// who receives a task, so it needs <c>reassign</c> on some process of the active release. The route of a user id field
/// (<see cref="UserIdFieldEndpoints"/>) lists profiles the same way for people who may write that field. A request is checked in order: signed-in user (401),
/// application (404), the grant (403).
/// </summary>
internal static class UserPickerEndpoints
{
    private const int Limit = 20;

    public static void MapUserPickerEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/apps/{app}/users", ListAsync);
    }

    private static async Task<IResult> ListAsync(
        string app,
        string? search,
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
            return ProblemAnswer.Of(ProblemTypes.NotFound, "No application is active under this name.");
        }

        if (!PolicyEvaluator.AllowsReassignAny(active.Model, user.RolesIn(active.Model)))
        {
            return Grants.Forbidden();
        }

        var connection = await database.GetConnectionAsync(cancellationToken);
        var profiles = await UserProfiles.SearchAsync(connection, search ?? "", Limit, cancellationToken);
        return Results.Ok(new UserPickerResponse([.. profiles.Select(profile => new UserPickerItem(profile.Id, profile.DisplayName))]));
    }
}

/// <summary>The profiles a user picker lists.</summary>
internal sealed record UserPickerResponse(IReadOnlyList<UserPickerItem> Items);

/// <summary>A user the picker offers: the user id and the display name.</summary>
internal sealed record UserPickerItem(string Id, string DisplayName);
