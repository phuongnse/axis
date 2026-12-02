namespace Axis.Tenancy.Platform;

/// <summary>
/// A row of <c>platform.tenant_subscriptions</c>: the cell's copy of a tenant's subscription, as the control plane last set it through
/// the provisioning API, see <c>docs/reference/subscriptions.md#what-a-tenant-administrator-sees</c>. There is one row for each
/// tenant. The copy keeps no read-only flag of its own: the usage route answers <c>readOnly</c> while the tenant's status is.
/// </summary>
public sealed class TenantSubscriptionRow
{
    public string TenantId { get; set; } = "";

    /// <summary>The plan's name in English.</summary>
    public string PlanNameEn { get; set; } = "";

    /// <summary>The plan's name in Vietnamese.</summary>
    public string PlanNameVi { get; set; } = "";

    /// <summary>The subscription's state: <c>trialing</c>, <c>active</c>, <c>pastDue</c>, <c>readOnly</c> or <c>cancelled</c>.</summary>
    public string State { get; set; } = "";

    /// <summary>The date that the state's term names, as the control plane sent it.</summary>
    public DateTimeOffset NextAt { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }
}
