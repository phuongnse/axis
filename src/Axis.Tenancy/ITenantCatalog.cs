using Axis.Configuration.Model;
using Axis.Tenancy.Platform;

namespace Axis.Tenancy;

/// <summary>
/// The tenants this installation serves. Request resolution, tenant connections, deployment bindings, sign-in,
/// startup activation, readiness and the worker read tenants only through this contract, so none of them knows which
/// source answers it.
/// </summary>
public interface ITenantCatalog
{
    /// <summary>Every tenant, in ordinal order of id.</summary>
    IReadOnlyList<TenantEntry> Tenants { get; }

    /// <summary>Finds a tenant by id, or returns <c>null</c> when the catalog has none of that id.</summary>
    TenantEntry? Find(string tenantId);

    /// <summary>Finds the tenant for a host name without its port, ignoring letter case.</summary>
    TenantEntry? FindByHost(string host);

    /// <summary>
    /// Whether the host belongs to a tenant the source knows but does not serve, such as a suspended tenant (a read-only tenant is served). Such a
    /// host resolves no tenant. A source that keeps no such tenants answers <c>false</c>.
    /// </summary>
    bool IsUnavailableHost(string host);
}

/// <summary>
/// One tenant of the catalog. The connection strings are <see cref="SecretValue"/>, so the text form of an entry never
/// shows a password.
/// </summary>
/// <param name="Id">The tenant id.</param>
/// <param name="Hosts">The request host names of the tenant.</param>
/// <param name="ConnectionString">The runtime database role's connection string.</param>
/// <param name="SchemaConnectionString">The schema role's connection string, or <c>null</c> when the source has none. Only the server uses it.</param>
/// <param name="Oidc">How the tenant signs people in, or <c>null</c> when the source has none. Only the server uses it.</param>
/// <param name="Bindings">The tenant's deployment bindings keyed by name, matched ignoring letter case.</param>
/// <param name="PreviewOf">The id of the main tenant when this is a preview tenant, otherwise <c>null</c>.</param>
/// <param name="Email">The tenant's own mail settings, which replace the host's whole, or <c>null</c> when the tenant uses the host's. Both sources have them.</param>
/// <param name="Realm">What activation needs to sync the tenant's realm, or <c>null</c> when the source holds none for this tenant. Both sources have it, and a preview tenant has none.</param>
/// <param name="RealmUsers">What the server needs to list the tenant's realm users, or <c>null</c> when the source holds none for this tenant. Both sources have it, and a preview tenant has none.</param>
/// <param name="PlatformSignIn">The tenant's platform sign-in, or <c>null</c> when none is stored, which accepts every sign-in and takes roles as the tenant's roles claim gives them. The <c>configuration</c> source has none. A preview tenant has its main tenant's.</param>
/// <param name="PlatformProviders">The brokered providers of the tenant's platform sign-in, which activation keeps in the realm, or <c>null</c> when the source holds none. Only the <c>directory</c> source has them, and a preview tenant has none of its own.</param>
/// <param name="HostSites">The lower-case site path of each host that belongs to a site, keyed by host and matched ignoring letter case, or <c>null</c> when the source gives no host to a site. A host of no site is not in it.</param>
/// <param name="Quotas">The tenant's own quota rows keyed by quota, where a <c>null</c> value means no limit, or <c>null</c> when the source has none. A quota with no row takes the cell's default. Only the <c>directory</c> source has them.</param>
/// <param name="Legal">The tenant's privacy and terms links, or <c>null</c> when it sets none. Both sources have it, and a preview tenant has its main tenant's.</param>
/// <param name="ReadOnly">Whether the tenant is read-only: its hosts are served, and each request learns it. Only the <c>directory</c> source has read-only tenants.</param>
/// <param name="RealmAgent">What the server needs to exchange an author's token for the agent host, or <c>null</c> when the source holds none for this tenant. Both sources have it, and a preview tenant has none.</param>
/// <param name="ApplicationPackages">Whether the tenant's application packages are on (<c>docs/reference/user-administration.md#application-packages</c>). Only the <c>directory</c> source has it, and a preview tenant has its main tenant's.</param>
/// <param name="AiAuthoring">Whether the tenant's AI authoring is on (<c>docs/reference/user-administration.md#ai-authoring</c>). Only the <c>directory</c> source has it, and a preview tenant has its main tenant's.</param>
/// <param name="OperatorTerms">The operator's documents that wait for a tenant administrator to accept (<c>docs/reference/security.md#the-operators-new-terms</c>), or <c>null</c> when nothing waits. Only the <c>directory</c> source has it, and a preview tenant never has it.</param>
public sealed record TenantEntry(
    string Id,
    IReadOnlyList<string> Hosts,
    SecretValue ConnectionString,
    SecretValue? SchemaConnectionString,
    TenantOidc? Oidc,
    IReadOnlyDictionary<string, TenantBinding> Bindings,
    string? PreviewOf = null,
    EmailSettings? Email = null,
    TenantRealmAccess? Realm = null,
    TenantRealmUsers? RealmUsers = null,
    PlatformSignIn? PlatformSignIn = null,
    IReadOnlyList<IdentityProviderModel>? PlatformProviders = null,
    IReadOnlyDictionary<string, string>? HostSites = null,
    IReadOnlyDictionary<string, long?>? Quotas = null,
    TenantLegal? Legal = null,
    bool ReadOnly = false,
    TenantRealmAgent? RealmAgent = null,
    bool ApplicationPackages = false,
    TenantOperatorTerms? OperatorTerms = null,
    bool AiAuthoring = true);

/// <summary>One of the operator's documents: its current version and its English and Vietnamese addresses, each <c>null</c> for none.</summary>
public sealed record TenantOperatorTermsDocument(string Version, string? UrlEn, string? UrlVi);

/// <summary>
/// The operator's documents that wait for a tenant administrator, see <c>docs/reference/security.md#the-operators-new-terms</c>.
/// <c>Terms</c> and <c>Dpa</c> are <c>null</c> when they do not wait, and at least one of them is not. <c>Privacy</c> is the Privacy
/// policy that the acceptance tells.
/// </summary>
public sealed record TenantOperatorTerms(
    TenantOperatorTermsDocument? Terms,
    TenantOperatorTermsDocument? Dpa,
    TenantOperatorTermsDocument Privacy)
{
    /// <summary>The <c>terms</c> document.</summary>
    public const string TermsDocument = "terms";

    /// <summary>The <c>dpa</c> document.</summary>
    public const string DpaDocument = "dpa";

    /// <summary>The <c>privacy</c> document.</summary>
    public const string PrivacyDocument = "privacy";

    /// <summary>
    /// What waits for a tenant, from its <paramref name="rows"/> of <c>platform.tenant_operator_terms</c> and the
    /// <paramref name="recorded"/> acceptances, or <c>null</c> when the tenant has no Privacy policy row or nothing waits. A
    /// document waits when its current version differs from the version the tenant last accepted and no acceptance of that version
    /// is recorded.
    /// </summary>
    public static TenantOperatorTerms? Waiting(IEnumerable<TenantOperatorTermsRow> rows, ISet<(string Document, string Version)> recorded)
    {
        ArgumentNullException.ThrowIfNull(rows);
        ArgumentNullException.ThrowIfNull(recorded);

        var list = rows.ToList();
        var privacy = list.Find(row => row.Document == PrivacyDocument);
        if (privacy is null)
        {
            return null;
        }

        var terms = WaitingDocument(list.Find(row => row.Document == TermsDocument), recorded);
        var dpa = WaitingDocument(list.Find(row => row.Document == DpaDocument), recorded);
        return terms is null && dpa is null ? null : new TenantOperatorTerms(terms, dpa, Of(privacy));
    }

    /// <summary>Whether the document of <paramref name="row"/> waits, see <see cref="Waiting"/>.</summary>
    public static bool IsWaiting(TenantOperatorTermsRow row, ISet<(string Document, string Version)> recorded)
    {
        ArgumentNullException.ThrowIfNull(row);
        ArgumentNullException.ThrowIfNull(recorded);

        return !string.Equals(row.Version, row.Accepted, StringComparison.Ordinal) && !recorded.Contains((row.Document, row.Version));
    }

    private static TenantOperatorTermsDocument? WaitingDocument(TenantOperatorTermsRow? row, ISet<(string Document, string Version)> recorded) =>
        row is not null && IsWaiting(row, recorded) ? Of(row) : null;

    private static TenantOperatorTermsDocument Of(TenantOperatorTermsRow row) => new(row.Version, row.UrlEn, row.UrlVi);
}

/// <summary>A tenant's privacy and terms links, and the links its sites set for themselves.</summary>
/// <param name="PrivacyUrl">The tenant's privacy address, or <c>null</c> for none.</param>
/// <param name="TermsUrl">The tenant's terms address, or <c>null</c> for none.</param>
/// <param name="TermsVersion">The version of the tenant's terms, or <c>null</c> for none.</param>
/// <param name="Sites">The links of the sites that set their own, keyed by lower-case site path and matched ignoring letter case.</param>
public sealed record TenantLegal(string? PrivacyUrl, string? TermsUrl, string? TermsVersion, IReadOnlyDictionary<string, SiteLegal> Sites)
{
    /// <summary>
    /// The links of a site: its own pair when it sets either address, else the tenant's pair, else <c>null</c> when the
    /// tenant sets neither address.
    /// </summary>
    public SiteLegal? ForSite(string sitePath)
    {
        ArgumentNullException.ThrowIfNull(sitePath);

        if (Sites.TryGetValue(sitePath, out var own) && (own.PrivacyUrl is not null || own.TermsUrl is not null))
        {
            return own;
        }

        return PrivacyUrl is null && TermsUrl is null ? null : new SiteLegal(PrivacyUrl, TermsUrl);
    }
}

/// <summary>The privacy and terms addresses of one site. A value the source leaves blank is <c>null</c>.</summary>
public sealed record SiteLegal(string? PrivacyUrl, string? TermsUrl);

/// <summary>
/// The sign-in of the platform pages (home, Studio, the operator console, the account page and the users page): whether
/// accounts sign in and which brokered providers are accepted.
/// </summary>
/// <param name="Accounts">Whether a person with an account of the realm may sign in.</param>
/// <param name="Providers">The accepted providers.</param>
public sealed record PlatformSignIn(bool Accounts, IReadOnlyList<PlatformSignInProvider> Providers);

/// <summary>One brokered provider that the platform sign-in accepts.</summary>
/// <param name="Name">The provider's name in the platform sign-in.</param>
/// <param name="Alias">The alias the realm gives the provider, which is the <c>identity_provider</c> claim of its sign-ins, or <c>null</c> for a provider the realm gives no alias yet (<c>saml</c>).</param>
/// <param name="RolesClaim">The provider's roles claim, or <c>null</c> when it has none.</param>
/// <param name="RoleValues">Maps a value of the roles claim to <c>author</c>, <c>publisher</c>, <c>operator</c> or <c>administrator</c>.</param>
public sealed record PlatformSignInProvider(string Name, string? Alias, string? RolesClaim, IReadOnlyDictionary<string, string> RoleValues);

/// <summary>
/// What activation needs to sync a tenant's realm: the address of the identity provider, the realm's name and the
/// secret of its <c>axis-activation</c> client, and the secret of the platform client <c>axis</c>. The secrets are <see cref="SecretValue"/>,
/// so the text form never shows them.
/// </summary>
/// <param name="BaseAddress">The identity provider's address, always ending with a slash, so a path joins onto it.</param>
/// <param name="Name">The realm's name.</param>
/// <param name="ActivationClientSecret">The secret of the <c>axis-activation</c> client.</param>
/// <param name="PlatformClientSecret">The secret of the platform client <c>axis</c>, from which the site client secrets derive (<see cref="Realms.SiteClientSecret"/>), or <c>null</c> when the tenant has none.</param>
public sealed record TenantRealmAccess(Uri BaseAddress, string Name, SecretValue ActivationClientSecret, SecretValue? PlatformClientSecret = null);

/// <summary>
/// What the server needs to list a tenant's realm users: the address of the identity provider, the realm's name and the
/// secret of its <c>axis-users</c> client. The secret is a <see cref="SecretValue"/>, so the text form never shows it.
/// </summary>
/// <param name="BaseAddress">The identity provider's address, always ending with a slash, so a path joins onto it.</param>
/// <param name="Realm">The realm's name.</param>
/// <param name="ClientSecret">The secret of the <c>axis-users</c> client.</param>
public sealed record TenantRealmUsers(Uri BaseAddress, string Realm, SecretValue ClientSecret);

/// <summary>
/// What the server needs to exchange an author's token for the agent host: the address of the identity provider, the
/// realm's name and the secret of its <c>axis-agent</c> client. The secret is a <see cref="SecretValue"/>, so the text form
/// never shows it.
/// </summary>
/// <param name="BaseAddress">The identity provider's address, always ending with a slash, so a path joins onto it.</param>
/// <param name="Realm">The realm's name.</param>
/// <param name="ClientSecret">The secret of the <c>axis-agent</c> client.</param>
public sealed record TenantRealmAgent(Uri BaseAddress, string Realm, SecretValue ClientSecret);

/// <summary>How one tenant signs people in. A value the source leaves blank is <c>null</c>.</summary>
/// <param name="Profile">The sign-in profile as the source wrote it, or <c>null</c> when unset, which counts as <c>standard</c>. See <see cref="TenantSignInProfiles"/>.</param>
/// <param name="ClientKeys">The client keys, newest first. <c>null</c> or empty means none. A tenant holds at most two.</param>
public sealed record TenantOidc(
    string? Authority,
    string? ClientId,
    SecretValue? ClientSecret,
    string? EndpointAudience,
    string? ServiceAudience,
    string? UserIdClaim,
    string? DisplayNameClaim,
    string? RolesClaim,
    string? EmailClaim,
    string? LocaleClaim,
    string? Profile = null,
    IReadOnlyList<TenantClientKey>? ClientKeys = null);

/// <summary>
/// A client key for <c>private_key_jwt</c>: a private key as a PEM, with its key id. The key is a
/// <see cref="SecretValue"/>, so the text form never shows it.
/// </summary>
public sealed record TenantClientKey(string KeyId, SecretValue PrivateKey);

/// <summary>
/// One deployment binding. A <c>url</c> binding has <see cref="Url"/>, as written, a <c>storage</c> binding has its
/// value in <see cref="Url"/>, and a <c>secret</c> binding has <see cref="Secret"/>.
/// </summary>
public sealed record TenantBinding(string Kind, string? Url, SecretValue? Secret);
