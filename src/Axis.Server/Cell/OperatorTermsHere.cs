using System.Collections.Concurrent;
using Axis.Tenancy;

namespace Axis.Server.CellApi;

/// <summary>
/// This host's memory of the operator's documents accepted on it, see <c>docs/reference/security.md#the-operators-new-terms</c>. The
/// tenant catalogue says what waits, and it is only as new as the host's last directory refresh. A refresh that started before an
/// acceptance would swap the old waiting state back in, so a version in this memory never waits on this host. A newer version is a
/// different entry, so it still waits.
/// </summary>
internal sealed class OperatorTermsHere
{
    private readonly ConcurrentDictionary<(string Tenant, string Document, string Version), byte> _accepted = new();

    /// <summary>Remembers that <paramref name="version"/> of <paramref name="document"/> is accepted for the tenant.</summary>
    public void Accepted(string tenantId, string document, string version) => _accepted[(tenantId, document, version)] = 0;

    /// <summary>
    /// What still waits for the tenant: the catalogue entry's documents without those this host has accepted, or <see langword="null"/>
    /// when nothing is left or the tenant is not in the catalogue.
    /// </summary>
    public TenantOperatorTerms? Waiting(ITenantCatalog catalog, string tenantId)
    {
        if (catalog.Find(tenantId)?.OperatorTerms is not { } waiting)
        {
            return null;
        }

        var terms = Still(tenantId, TenantOperatorTerms.TermsDocument, waiting.Terms);
        var dpa = Still(tenantId, TenantOperatorTerms.DpaDocument, waiting.Dpa);
        return terms is null && dpa is null ? null : waiting with { Terms = terms, Dpa = dpa };
    }

    private TenantOperatorTermsDocument? Still(string tenantId, string document, TenantOperatorTermsDocument? waiting) =>
        waiting is not null && !_accepted.ContainsKey((tenantId, document, waiting.Version)) ? waiting : null;
}
