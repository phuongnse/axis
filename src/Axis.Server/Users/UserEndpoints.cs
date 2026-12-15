using Axis.Configuration.Model;
using Axis.Core.Tenancy;
using Axis.Data.Audit;
using Axis.Data.Profiles;
using Axis.Data.Storage;
using Axis.Hosting.Problems;
using Axis.Presentation.Texts;
using Axis.Server.Applications;
using Axis.Server.Authentication;
using Axis.Server.CellApi;
using Axis.Server.Http;
using Axis.Server.Presentation;
using Axis.Server.Studio;
using Axis.Server.Tenancy;
using Axis.Studio;
using Axis.Tenancy;
using Axis.Tenancy.Realms;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Axis.Server.Users;

/// <summary>
/// The current user, from the session. With nobody signed in it is a 401 problem. It also says whether
/// the user may use Studio (Studio is on and the user holds the author role) and may publish from it (the user also
/// holds the publisher role). It also says whether Studio shows the test controls: the user may use Studio and
/// <c>Studio:Tests</c> is on, and whether it shows Ask AI: the user may use Studio and <c>Ai:DefaultBinding</c> has a value on the
/// server, see <c>docs/reference/security.md#roles-and-the-current-user</c>. For a user of Studio it also gives the host of the tenant's preview tenant, when the
/// server serves one. It also says whether the user may use the operator console: the user holds the role that
/// <c>Console:OperatorRole</c> names. It also says whether the user may administer users: the user holds the role that
/// <c>Users:AdministratorRole</c> names and the tenant is not a preview tenant, which has no users page. It also says the
/// tenant's status and, for an administrator in a cell, the address of the operator's billing page from <c>Cell:BillingPageUrl</c>, <c>null</c> without it. It also says
/// whether the tenant has exports for the administrator, see <see cref="TenantExportEndpoints.CellTenant"/>, and for that administrator the
/// documents of the operator that wait for acceptance, <c>operatorTerms</c>.
/// <para>
/// <c>GET /api/users</c> lists the users of the tenant's realm to an administrator, as
/// <c>{ "items": [...], "page", "pageSize", "totalCount" }</c>, see <c>docs/reference/user-administration.md#read-routes</c>. It reads every
/// user through the realm's users client and joins <c>axis.user_profiles</c> for the status and the last sign-in. It also reads the newest
/// administrator action on each user from <c>axis.audit_records</c> for <c>updatedAt</c> and <c>updatedBy</c>, and <c>updatedBy</c> is sorted and
/// filtered by the shown name, or by the id without a name. It reads the record API's
/// <c>page</c>, <c>pageSize</c>, <c>sort</c>, <c>search</c> and <c>filter</c> through <see cref="ListQuery{T}"/>, over the declared fields
/// <c>displayName</c>, <c>email</c>, <c>provider</c>, <c>status</c>, <c>lastSignedInAt</c>, <c>updatedAt</c> and <c>updatedBy</c>, and a search looks in <c>displayName</c> and
/// <c>email</c>. An invalid parameter, and a sort or filter on another field, is a 400 that names the parameter. Without <c>sort</c> the
/// items are ordered by display name. A request is checked in order: signed-in user (401), administrator role (403), a tenant with a users
/// client (404), the parameters (400). A failure at the identity provider is a 502 with a fixed title, and the log names the step
/// and the status code, never a body or a secret.
/// </para>
/// <para>
/// <c>GET /api/users/{id}/roles</c> lists to an administrator the roles that were given to a person, and the roles that can be
/// given. It also answers the person's <c>displayName</c> and <c>email</c> (<c>null</c> without one), as the list does. <c>given</c> holds the rows of <c>axis.given_roles</c>, each with its application id (null for a platform role), its
/// role and <c>declared</c>: the active release of the application declares the role, or the platform role is one of the five
/// kinds. A role of an application that has no active release is not declared. <c>applications</c> holds every active
/// application with the roles that its active release declares, and <c>platformRoles</c> holds the five platform role kinds. A
/// request is checked in order: signed-in user (401), administrator role (403), a tenant with a users client (404), the realm
/// user (404, also for a service account). A failure at the identity provider is a 502 with a fixed title.
/// </para>
/// </summary>
internal static partial class UserEndpoints
{
    public static void MapUserEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/me", GetCurrentUserAsync);
        endpoints.MapGet("/api/users", ListUsersAsync);
        endpoints.MapGet("/api/users/{id}/roles", GetUserRolesAsync);
    }

    private static readonly IReadOnlyList<ListColumn<UserListItem>> _listColumns =
    [
        new("displayName", ListColumnKind.Text, item => item.DisplayName, Searchable: true),
        new("email", ListColumnKind.Text, item => item.Email, Searchable: true),
        new("provider", ListColumnKind.Text, item => item.Provider),
        new("status", ListColumnKind.Enum, item => item.Status, Values: ["invited", "active", "disabled"]),
        new(
            "lastSignedInAt",
            ListColumnKind.Date,
            item => item.LastSignedInAt is { } at ? DateOnly.FromDateTime(at.UtcDateTime) : (DateOnly?)null,
            Order: item => item.LastSignedInAt),
        new(
            "updatedAt",
            ListColumnKind.Date,
            item => item.UpdatedAt is { } at ? DateOnly.FromDateTime(at.UtcDateTime) : (DateOnly?)null,
            Order: item => item.UpdatedAt),
        new("updatedBy", ListColumnKind.Text, item => item.UpdatedBy is { } by ? by.Name ?? by.Id : null),
    ];

    private static async Task<IResult> ListUsersAsync(
        HttpRequest request,
        UsersSettings users,
        ITenantCatalog catalog,
        ITenantContextAccessor tenants,
        TenantDatabase database,
        IHttpClientFactory httpClients,
        ILogger<UserLog> logger,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(request.HttpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (!users.Allows(user.Roles))
        {
            return Grants.Forbidden();
        }

        if (IsPreview(catalog, tenants) || tenants.Current is not { } tenant || catalog.Find(tenant.TenantId)?.RealmUsers is not { } access)
        {
            return ProblemAnswer.Of(ProblemTypes.NotFound, "This tenant has no users page.");
        }

        var errors = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
        var query = ListQuery<UserListItem>.Read(request, _listColumns, errors);
        if (errors.Count > 0)
        {
            return ProblemAnswer.Invalid(ProblemTypes.InvalidRequest, errors);
        }

        IReadOnlyList<RealmUser> listed;
        try
        {
            using var client = httpClients.CreateClient(nameof(UserEndpoints));
            listed = await new RealmUsers(client, access).ListAllAsync(cancellationToken);
        }
        catch (Exception exception) when (exception is InvalidOperationException or HttpRequestException)
        {
            LogListFailed(logger, tenant.TenantId, exception.Message);
            return ProblemAnswer.Of(ProblemTypes.IdentityProviderFailed, "The identity provider could not list the users.");
        }

        var connection = await database.GetConnectionAsync(cancellationToken);
        var signIns = await UserProfiles.FindLastSignInsAsync(connection, [.. listed.Select(realmUser => realmUser.Id)], cancellationToken);
        var actions = await AuditRecords.FindLastUserActionsAsync(connection, [.. listed.Select(realmUser => realmUser.Id)], cancellationToken);
        var actorNames = await UserProfiles.FindDisplayNamesAsync(connection, [.. actions.Values.Select(action => action.Actor)], cancellationToken);
        var items = listed
            .Select(realmUser => new UserListItem(
                realmUser.Id,
                realmUser.DisplayName,
                realmUser.Email,
                realmUser.ProviderAlias,
                Status(realmUser.Enabled, signIns.ContainsKey(realmUser.Id)),
                signIns.TryGetValue(realmUser.Id, out var signedInAt) ? signedInAt : null,
                actions.TryGetValue(realmUser.Id, out var action) ? action.OccurredAt : null,
                actions.TryGetValue(realmUser.Id, out action) ? new UpdatedActorItem(action.Actor, actorNames.GetValueOrDefault(action.Actor)) : null))
            .OrderBy(item => item.DisplayName, StringComparer.InvariantCulture)
            .ToList();
        return Results.Ok(query.Apply(items));
    }

    private static async Task<IResult> GetUserRolesAsync(
        string id,
        HttpRequest request,
        UsersSettings users,
        ITenantCatalog catalog,
        ITenantContextAccessor tenants,
        TenantDatabase database,
        ActiveApplicationResolver resolver,
        IHttpClientFactory httpClients,
        ILogger<UserLog> logger,
        CancellationToken cancellationToken)
    {
        if (await CurrentUsers.FindAsync(request.HttpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        if (!users.Allows(user.Roles))
        {
            return Grants.Forbidden();
        }

        if (IsPreview(catalog, tenants) || tenants.Current is not { } tenant || catalog.Find(tenant.TenantId)?.RealmUsers is not { } access)
        {
            return ProblemAnswer.Of(ProblemTypes.NotFound, "This tenant has no users page.");
        }

        RealmUserState? person;
        try
        {
            using var client = httpClients.CreateClient(nameof(UserEndpoints));
            person = await new RealmUsers(client, access).FindAsync(id, cancellationToken);
        }
        catch (Exception exception) when (exception is InvalidOperationException or HttpRequestException)
        {
            LogRolesFailed(logger, tenant.TenantId, exception.Message);
            return ProblemAnswer.Of(ProblemTypes.IdentityProviderFailed, "The identity provider could not read the user.");
        }

        if (person is null)
        {
            return ProblemAnswer.Of(ProblemTypes.NotFound, "The tenant has no user with this id.");
        }

        var models = await resolver.ListAsync(cancellationToken);
        var given = await GivenRoles.ListAsync(await database.GetConnectionAsync(cancellationToken), id, cancellationToken);
        return Results.Ok(new UserRolesResponse(
            person.DisplayName,
            person.Email,
            [.. given.Select(row => new GivenRoleItem(
                row.ApplicationId,
                row.Role,
                row.ApplicationId is { } applicationId
                    ? models.Any(model => model.Manifest.Id == applicationId && model.Roles.Any(role => string.Equals(role.Name, row.Role, StringComparison.Ordinal)))
                    : PlatformRoles.IsKind(row.Role)))],
            [.. models.Select(model => new GivableApplication(model.Manifest.Id, model.Manifest.Name, [.. model.Roles.Select(role => role.Name)]))],
            PlatformRoles.Kinds));
    }

    /// <summary><c>disabled</c> for a disabled realm user, otherwise <c>invited</c> without a profile and <c>active</c> with one.</summary>
    internal static string Status(bool enabled, bool hasProfile) =>
        !enabled ? "disabled" : hasProfile ? "active" : "invited";

    [LoggerMessage(LogLevel.Warning, "The users of tenant {TenantId} could not be listed. {Reason}")]
    private static partial void LogListFailed(ILogger logger, string tenantId, string reason);

    [LoggerMessage(LogLevel.Warning, "The roles of a user of tenant {TenantId} could not be read. {Reason}")]
    private static partial void LogRolesFailed(ILogger logger, string tenantId, string reason);

    // It takes the request rather than the context, so it binds as a route handler and its result is written.
    private static async Task<IResult> GetCurrentUserAsync(
        HttpRequest request,
        StudioOptions studio,
        ConsoleSettings console,
        UsersSettings users,
        CellOptions cell,
        ITenantCatalog catalog,
        ITenantContextAccessor tenants,
        OperatorTermsHere here,
        ITextResourceProvider texts,
        NpgsqlDataSource dataSource,
        ILogger<UserLog> logger)
    {
        if (await CurrentUsers.FindAsync(request.HttpContext) is not { } user)
        {
            return Grants.SignInRequired();
        }

        var administrator = users.Allows(user.Roles);
        var cellTenant = administrator ? TenantExportEndpoints.CellTenant(cell, catalog, tenants) : null;
        var operatorTerms = cellTenant is null
            ? null
            : CellOperatorTerms.ToMe(here.Waiting(catalog, cellTenant), RequestLocale.Choose(request, texts).Locale == "vi");

        var pastDueUntil = cellTenant is not null && tenants.Current is not { ReadOnly: true }
            ? await PastDueUntilAsync(dataSource, cellTenant, logger, request.HttpContext.RequestAborted)
            : null;

        return Results.Ok(new CurrentUserMeResponse(
            user.Id,
            user.DisplayName,
            user.Roles,
            studio.Allows(user.Roles),
            studio.AllowsPublish(user.Roles),
            studio.AllowsTests(user.Roles),
            studio.AllowsCreate(user.Roles),
            studio.AllowsAi(user.Roles) && AiReadiness.AiAuthoringOn(catalog, tenants),
            StudioEndpoints.DeveloperRefusal(studio, user.Roles, ApplicationPackages(catalog, tenants)) is null,
            PreviewHost(studio.Allows(user.Roles), catalog, tenants),
            console.Allows(user.Roles),
            administrator && !IsPreview(catalog, tenants),
            tenants.Current is { ReadOnly: true } ? "readOnly" : "active",
            BillingUrl(administrator, cell, catalog, tenants),
            cellTenant is not null,
            operatorTerms,
            pastDueUntil));
    }

    // The banner only advises, so an unreadable platform database leaves the date out and never fails the route.
    private static async Task<DateTimeOffset?> PastDueUntilAsync(NpgsqlDataSource dataSource, string tenantId, ILogger logger, CancellationToken cancellationToken)
    {
        try
        {
            await using var platform = CellEndpoints.Open(dataSource);
            return await platform.TenantSubscriptions.AsNoTracking()
                .Where(row => row.TenantId == tenantId && row.State == "pastDue")
                .Select(row => (DateTimeOffset?)row.NextAt)
                .FirstOrDefaultAsync(cancellationToken);
        }
        catch (NpgsqlException exception)
        {
            LogPastDueUnreadable(logger, tenantId, exception.Message);
            return null;
        }
    }

    [LoggerMessage(LogLevel.Warning, "The subscription of tenant {TenantId} could not be read for the past-due banner. {Reason}")]
    private static partial void LogPastDueUnreadable(ILogger logger, string tenantId, string reason);

    private static string? BillingUrl(bool administrator, CellOptions cell, ITenantCatalog catalog, ITenantContextAccessor tenants) =>
        cell.IsCell && administrator && !IsPreview(catalog, tenants) && tenants.Current is { } tenant
            ? BillingPage.Of(cell.BillingPageUrl, tenant.TenantId)
            : null;

    private static bool IsPreview(ITenantCatalog catalog, ITenantContextAccessor tenants) =>
        tenants.Current is { } tenant && StudioPreview.IsPreview(catalog, tenant.TenantId);

    private static bool ApplicationPackages(ITenantCatalog catalog, ITenantContextAccessor tenants) =>
        tenants.Current is { } tenant && catalog.Find(tenant.TenantId) is { ApplicationPackages: true };

    private static string? PreviewHost(bool studioUser, ITenantCatalog catalog, ITenantContextAccessor tenants) =>
        studioUser && tenants.Current is { } tenant && StudioPreview.Find(catalog, tenant.TenantId)?.Hosts is [var host, ..] ? host : null;
}

/// <summary>The category of the log lines of the user routes.</summary>
internal sealed class UserLog;

/// <summary>
/// The answer of <c>GET /api/users/{id}/roles</c>: the person's display name and email, the roles given to the person, the active
/// applications with the roles their active releases declare, and the five platform role kinds.
/// </summary>
internal sealed record UserRolesResponse(string DisplayName, string? Email, IReadOnlyList<GivenRoleItem> Given, IReadOnlyList<GivableApplication> Applications, IReadOnlyList<string> PlatformRoles);

/// <summary>
/// A role given to a person. <c>ApplicationId</c> is <c>null</c> for a platform role. <c>Declared</c> is false when the
/// application's active release does not declare the role, or the application has no active release.
/// </summary>
internal sealed record GivenRoleItem(Guid? ApplicationId, string Role, bool Declared);

/// <summary>An active application with the roles that its active release declares.</summary>
internal sealed record GivableApplication(Guid Id, string Name, IReadOnlyList<string> Roles);

/// <summary>
/// A realm user of the list. <c>Provider</c> is <c>null</c> for an account, otherwise the alias of the user's federated
/// identity. <c>Status</c> is <c>invited</c>, <c>active</c> or <c>disabled</c>. <c>LastSignedInAt</c> is <c>null</c> without a profile.
/// <c>UpdatedAt</c> and <c>UpdatedBy</c> are the time and actor of the newest administrator action on the person, and <c>null</c> when
/// there is none, see <c>docs/reference/user-administration.md#read-routes</c>.
/// </summary>
internal sealed record UserListItem(
    string Id,
    string DisplayName,
    string? Email,
    string? Provider,
    string Status,
    DateTimeOffset? LastSignedInAt,
    DateTimeOffset? UpdatedAt,
    UpdatedActorItem? UpdatedBy);

/// <summary>
/// The signed-in user's id, display name and role names. <c>Roles</c> are the tenant-wide and platform roles.
/// <c>ApplicationRoles</c> are the roles that each application's identity provider mapping gave at sign-in and the roles that an
/// administrator gave, by application id.
/// </summary>
internal sealed record CurrentUserResponse(string Id, string DisplayName, IReadOnlyList<string> Roles)
{
    public IReadOnlyDictionary<Guid, IReadOnlyList<string>> ApplicationRoles { get; init; } = new Dictionary<Guid, IReadOnlyList<string>>();

    /// <summary>
    /// The roles that the policies of <paramref name="application"/> see: the tenant-wide roles and the roles mapped or given
    /// for that application only. An application role counts only while the application declares it.
    /// </summary>
    public IReadOnlyList<string> RolesIn(ApplicationModel application)
    {
        if (!ApplicationRoles.TryGetValue(application.Manifest.Id, out var applicationRoles))
        {
            return Roles;
        }

        var declared = application.Roles.Select(role => role.Name).ToHashSet(StringComparer.Ordinal);
        return [.. Roles.Concat(applicationRoles.Where(declared.Contains)).Distinct(StringComparer.Ordinal)];
    }
}

/// <summary>
/// The answer of <c>GET /api/me</c>: the current user, whether they may use Studio, publish from it, see its test controls and create applications in it, and the host of
/// the tenant's preview tenant. <c>StudioPreviewHost</c> is <c>null</c> when the user may not use Studio or the tenant has
/// no served preview tenant. <c>StudioAi</c> is true when the user may use Studio and <c>Ai:DefaultBinding</c> has a value on the server.
/// <c>StudioDeveloper</c> is true when the user may write package files, the check of <c>StudioEndpoints.DeveloperRefusal</c>.
/// <c>Console</c> is true when the user holds the operator console role.
/// <c>Users</c> is true when the user holds the administrator role and the tenant is not a preview tenant.
/// <c>TenantStatus</c> is <c>readOnly</c> while the tenant is read-only, otherwise <c>active</c>. <c>BillingUrl</c> is the
/// operator's billing page from <c>Cell:BillingPageUrl</c>, with the tenant's id in place of <c>{tenantId}</c>, and is <c>null</c>
/// outside a cell, without the setting, for a user without the administrator role and in a preview tenant. <c>TenantExports</c> is true when the user
/// holds the administrator role and the tenant is a cell tenant that is not a preview tenant, the tenants whose export routes answer.
/// <c>OperatorTerms</c> is <c>null</c> unless <c>TenantExports</c> is true, and also when the control plane has set no terms for the tenant or
/// nothing waits. Otherwise it names the documents of the operator that wait for the administrator's acceptance, see
/// <see cref="CellOperatorTerms.ToMe"/>, which reads the tenant catalogue, and <c>docs/reference/security.md#roles-and-the-current-user</c>. Its <c>url</c> follows the
/// request's <c>Accept-Language</c>. <c>PastDueUntil</c> is the end of the 14 days of grace, the cell's copy of the subscription's date, for an administrator of a cell
/// tenant whose copy says <c>pastDue</c> and whose tenant is not read-only, otherwise <c>null</c>, see <c>docs/reference/subscriptions.md#states</c>.
/// </summary>
internal sealed record CurrentUserMeResponse(
    string Id, string DisplayName, IReadOnlyList<string> Roles, bool Studio, bool StudioPublisher, bool StudioTest, bool StudioCreate, bool StudioAi, bool StudioDeveloper, string? StudioPreviewHost, bool Console, bool Users,
    string TenantStatus, string? BillingUrl, bool TenantExports, OperatorTermsMe? OperatorTerms, DateTimeOffset? PastDueUntil);
