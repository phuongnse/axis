namespace Axis.Tenancy.Platform;

/// <summary>
/// A row of <c>platform.tenant_operator_terms</c>: the current version and addresses of one of the operator's documents for a
/// tenant, as the control plane last set them through the provisioning API, see
/// <c>docs/reference/tenant-lifecycle.md#routes</c>. There is one row for each of
/// <c>terms</c>, <c>dpa</c> and <c>privacy</c>. A tenant with no rows has never been given the operator's terms and is never asked.
/// </summary>
public sealed class TenantOperatorTermsRow
{
    public string TenantId { get; set; } = "";

    /// <summary>The document: <c>terms</c>, <c>dpa</c> or <c>privacy</c>.</summary>
    public string Document { get; set; } = "";

    /// <summary>The document's current version.</summary>
    public string Version { get; set; } = "";

    /// <summary>The English address, an absolute <c>https</c> address, or <c>null</c> for none.</summary>
    public string? UrlEn { get; set; }

    /// <summary>The Vietnamese address, an absolute <c>https</c> address, or <c>null</c> for none.</summary>
    public string? UrlVi { get; set; }

    /// <summary>The version the tenant last accepted, as the control plane knows it. Always <c>null</c> for <c>privacy</c>, which is told and never accepted.</summary>
    public string? Accepted { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }
}
