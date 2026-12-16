namespace Axis.Tenancy.Platform;

/// <summary>
/// The kinds of actor that <c>platform.tenants.updated_by</c> and <c>platform.tenant_host_requests.actor_kind</c> hold. They name the
/// kind of whoever changed a tenant, never a person, so no tenant user's id, name or email reaches the cell console. See
/// <c>docs/reference/tenant-lifecycle.md#routes</c>.
/// </summary>
public static class TenantActorKinds
{
    /// <summary>A platform operator, through the cell console, the provisioning API or the command line.</summary>
    public const string Operator = "operator";

    /// <summary>A tenant administrator, on the tenant's own site.</summary>
    public const string TenantAdministrator = "tenant-administrator";

    /// <summary>The platform itself, such as the publisher that adds a verified host.</summary>
    public const string System = "system";
}
