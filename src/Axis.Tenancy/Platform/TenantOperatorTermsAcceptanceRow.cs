using System.Net;

namespace Axis.Tenancy.Platform;

/// <summary>
/// A row of <c>platform.tenant_operator_terms_acceptances</c>: one acceptance of a version of the operator's terms or data
/// processing agreement by a tenant administrator, see
/// <c>docs/reference/sign-up.md#terms-acceptance</c>. One acceptance covers the whole tenant.
/// A row is never changed or deleted by the server, only with its tenant. The control plane reads the rows back.
/// </summary>
public sealed class TenantOperatorTermsAcceptanceRow
{
    public Guid Id { get; set; }

    public string TenantId { get; set; } = "";

    /// <summary>The document that was accepted: <c>terms</c> or <c>dpa</c>.</summary>
    public string Document { get; set; } = "";

    /// <summary>The accepted version.</summary>
    public string Version { get; set; } = "";

    /// <summary>The version of the Privacy policy that the administrator was told.</summary>
    public string PrivacyVersion { get; set; } = "";

    /// <summary>The tenant administrator who accepted.</summary>
    public string UserId { get; set; } = "";

    public DateTimeOffset AcceptedAt { get; set; }

    public IPAddress? ClientAddress { get; set; }

    /// <summary>The <c>User-Agent</c> header, cut to 512 characters, or <c>null</c> when there was none.</summary>
    public string? UserAgent { get; set; }
}
