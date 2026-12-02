namespace Axis.ControlPlane.Cells;

/// <summary>A tenant of a cell's tenant list, with the hosts that route to it.</summary>
internal sealed record CellTenant(string Id, IReadOnlyList<string> Hosts);

/// <summary>One page of a cell's tenant list and the number of tenants the list holds in all.</summary>
internal sealed record CellTenantPage(IReadOnlyList<CellTenant> Tenants, long TotalCount);

/// <summary>The body of one page of <c>GET /api/cell/tenants</c>, of which the client reads only the items' id and hosts and the <c>totalCount</c>.</summary>
internal sealed record CellTenantList(IReadOnlyList<CellTenantListItem?>? Items, long? TotalCount);

/// <summary>One item of <see cref="CellTenantList"/>.</summary>
internal sealed record CellTenantListItem(string? Id, IReadOnlyList<string>? Hosts);

/// <summary>An administrator of a tenant, read from <c>GET /api/cell/tenants/{id}/administrators</c>. The language is the locale chosen in the realm, or null.</summary>
internal sealed record CellAdministrator(string Email, string? DisplayName, string? Language);

/// <summary>The body of <c>GET /api/cell/tenants/{id}/administrators</c>.</summary>
internal sealed record CellAdministratorList(IReadOnlyList<CellAdministratorItem?>? Items);

/// <summary>One item of <see cref="CellAdministratorList"/>.</summary>
internal sealed record CellAdministratorItem(string? Email, string? DisplayName, string? Language);

/// <summary>One quota of a tenant's use: the limit and the amount used. Each is null while nothing sets or fills it.</summary>
internal sealed record CellQuotaUse(long? Limit, long? Used);

/// <summary>The <c>usage</c> of <c>GET /api/cell/tenants/{id}</c>, see <c>docs/reference/tenant-lifecycle.md#routes</c>.</summary>
internal sealed record CellTenantUsage(CellQuotaUse Storage, CellQuotaUse Users, CellQuotaUse Applications, CellQuotaUse EmailsPerDay);

/// <summary>One tenant as <c>GET /api/cell/tenants/{id}</c> reads it, of which the client reads the <c>status</c> and the <c>usage</c>. The usage is null when the body holds none.</summary>
internal sealed record CellTenantRead(string Status, CellTenantUsage? Usage);

/// <summary>
/// One day of a tenant's usage as <c>GET /api/cell/tenants/{id}/usage-days</c> reads it, see <c>docs/reference/tenant-quotas.md#usage</c>. The
/// users and the applications are null when the cell's row holds none.
/// </summary>
internal sealed record CellUsageDay(
    DateOnly Day, long DatabaseBytes, long FileBytes, int? Users, int? Applications, int EmailsSent, long ConnectorCalls, long WorkItemsRun);

/// <summary>The body of one page of <c>GET /api/cell/tenants/{id}/usage-days</c>, of which the client reads the items.</summary>
internal sealed record CellUsageDayList(IReadOnlyList<CellUsageDay?>? Items);

/// <summary>
/// One document of the body of <c>PUT /api/cell/tenants/{id}/operator-terms</c>: its current version and its addresses in each language, see
/// <c>docs/reference/sign-up.md#terms-acceptance</c>. <see cref="Accepted"/> is the version the tenant accepted most recently, or null when it has none.
/// </summary>
internal sealed record CellOperatorTermsDocument(string Version, string? En, string? Vi, string? Accepted);

/// <summary>The Privacy policy of the body of <c>PUT /api/cell/tenants/{id}/operator-terms</c>: its version and its addresses. It has no accepted version.</summary>
internal sealed record CellOperatorTermsPrivacy(string Version, string? En, string? Vi);

/// <summary>The body of <c>PUT /api/cell/tenants/{id}/operator-terms</c>: the three documents of the region.</summary>
internal sealed record CellOperatorTermsBody(CellOperatorTermsDocument Terms, CellOperatorTermsDocument Dpa, CellOperatorTermsPrivacy Privacy);

/// <summary>
/// One acceptance of a tenant administrator, read from <c>GET /api/cell/tenants/{id}/operator-terms/acceptances</c>. <see cref="Id"/> is the cell's id of it,
/// <see cref="Document"/> is <c>terms</c> or <c>dpa</c> and <see cref="UserId"/> is the administrator's user id.
/// </summary>
internal sealed record CellOperatorTermsAcceptance(
    Guid Id,
    string Document,
    string Version,
    string PrivacyVersion,
    string UserId,
    DateTimeOffset AcceptedAt,
    System.Net.IPAddress? ClientAddress,
    string? UserAgent);

/// <summary>The body of <c>GET /api/cell/tenants/{id}/operator-terms/acceptances</c>, before its items are checked.</summary>
internal sealed record CellOperatorTermsAcceptanceList(IReadOnlyList<CellOperatorTermsAcceptanceItem?>? Items);

/// <summary>One item of <see cref="CellOperatorTermsAcceptanceList"/>, before it is checked.</summary>
internal sealed record CellOperatorTermsAcceptanceItem(
    Guid? Id,
    string? Document,
    string? Version,
    string? PrivacyVersion,
    string? UserId,
    DateTimeOffset? AcceptedAt,
    string? ClientAddress,
    string? UserAgent);

/// <summary>The cell's copy of one tenant's subscription: the plan's name in each locale, the state and the date that the state's term names, see <c>docs/reference/subscriptions.md#what-a-tenant-administrator-sees</c>.</summary>
internal sealed record CellSubscriptionCopy(string PlanNameEn, string PlanNameVi, string State, DateTimeOffset NextAt);
