namespace Axis.Tenancy.Platform;

/// <summary>A row of <c>platform.tenants</c>. Each secret is stored encrypted.</summary>
public sealed class TenantRow
{
    public string Id { get; set; } = "";

    /// <summary><c>provisioning</c>, <c>active</c>, <c>suspended</c> or <c>readOnly</c>.</summary>
    public string Status { get; set; } = "";

    public long Version { get; set; } = 1;

    public string DatabaseHost { get; set; } = "";

    public int DatabasePort { get; set; }

    public string DatabaseName { get; set; } = "";

    public string RuntimeUser { get; set; } = "";

    public string SchemaUser { get; set; } = "";

    public byte[] RuntimePassword { get; set; } = [];

    public byte[] SchemaPassword { get; set; } = [];

    public string OidcAuthority { get; set; } = "";

    public string OidcClientId { get; set; } = "";

    public byte[] OidcClientSecret { get; set; } = [];

    /// <summary><c>standard</c> or <c>fapi2</c>. See <see cref="TenantSignInProfiles"/>.</summary>
    public string OidcProfile { get; set; } = TenantSignInProfiles.Standard;

    /// <summary>The id of the current client key, the newest one. <c>null</c> when the tenant has no client key.</summary>
    public string? OidcClientKeyId { get; set; }

    /// <summary>The current client key as a PEM, stored encrypted. <c>null</c> when the tenant has no client key.</summary>
    public byte[]? OidcClientKey { get; set; }

    /// <summary>The id of the previous client key, kept beside the current one during a rotation.</summary>
    public string? OidcPreviousClientKeyId { get; set; }

    /// <summary>The previous client key as a PEM, stored encrypted. Only a tenant with a current key has one.</summary>
    public byte[]? OidcPreviousClientKey { get; set; }

    public string? ClaimUserId { get; set; }

    public string? ClaimDisplayName { get; set; }

    public string? ClaimRoles { get; set; }

    public string? ClaimEmail { get; set; }

    public string? ClaimLocale { get; set; }

    public string? EndpointAudience { get; set; }

    public string? ServiceAudience { get; set; }

    /// <summary>The tenant's own SMTP server. The tenant has its own mail settings exactly when this is set, and then <see cref="EmailFrom"/> is set too.</summary>
    public string? SmtpHost { get; set; }

    /// <summary>The SMTP port, or <c>null</c> for the default. Only a tenant with an <see cref="SmtpHost"/> has one.</summary>
    public int? SmtpPort { get; set; }

    /// <summary>Whether to encrypt the SMTP connection, or <c>null</c> for the default. Only a tenant with an <see cref="SmtpHost"/> has one.</summary>
    public bool? SmtpUseTls { get; set; }

    /// <summary>The user to sign in to the SMTP server as, or <c>null</c> to send without signing in.</summary>
    public string? SmtpUserName { get; set; }

    /// <summary>The SMTP password, stored encrypted. <c>null</c> when the tenant has none.</summary>
    public byte[]? SmtpPassword { get; set; }

    /// <summary>The secret of the tenant realm's activation client, stored encrypted. <c>null</c> when the tenant has none, such as a preview tenant.</summary>
    public byte[]? RealmActivationClientSecret { get; set; }

    /// <summary>The secret of the tenant realm's users client, stored encrypted. <c>null</c> when the tenant has none, such as a preview tenant.</summary>
    public byte[]? RealmUsersClientSecret { get; set; }

    /// <summary>The secret of the tenant realm's agent client, stored encrypted. <c>null</c> when the tenant has none, such as a preview tenant or a tenant made before the agent client.</summary>
    public byte[]? RealmAgentClientSecret { get; set; }

    /// <summary>The sender address of the tenant's emails. It is set exactly when <see cref="SmtpHost"/> is.</summary>
    public string? EmailFrom { get; set; }

    /// <summary>
    /// The id of the main tenant when this is a preview tenant, otherwise <c>null</c>. A tenant has at most one preview
    /// tenant. A preview tenant has no sign-in settings of its own, and the catalog takes those of its main tenant.
    /// </summary>
    public string? PreviewOf { get; set; }

    /// <summary>
    /// Whether the realm of the tenant allows its own accounts to sign in to the platform. A tenant with no platform provider has
    /// this on. See <see cref="TenantPlatformProviderRow"/>.
    /// </summary>
    public bool PlatformAccounts { get; set; }

    /// <summary>The tenant's privacy address, an absolute <c>https</c> address. <c>null</c> when the tenant has none.</summary>
    public string? PrivacyUrl { get; set; }

    /// <summary>The tenant's terms address, an absolute <c>https</c> address. It is set exactly when <see cref="TermsVersion"/> is.</summary>
    public string? TermsUrl { get; set; }

    /// <summary>The version of the tenant's terms. A new version asks users to accept the terms again. It is set exactly when <see cref="TermsUrl"/> is.</summary>
    public string? TermsVersion { get; set; }

    /// <summary>
    /// The tenant setting <c>Ai:OutsideClients</c>: <c>all</c>, <c>allowList</c> or <c>none</c>. See <see cref="TenantOutsideClients"/> and
    /// <c>docs/reference/mcp-server.md#client-registration</c>. A new tenant allows none.
    /// </summary>
    public string AiOutsideClients { get; set; } = TenantOutsideClients.None;

    /// <summary>The tenant setting <c>Ai:AllowedClients</c>: the client ids that stay on under <c>allowList</c> (<c>docs/reference/mcp-server.md#client-registration</c>).</summary>
    public string[] AiAllowedClients { get; set; } = [];

    /// <summary>
    /// The tenant setting <c>Ai:ClientDocumentDomains</c>: the exact DNS host names from which the realm may fetch an outside MCP client's
    /// Client ID Metadata Document (<c>docs/reference/mcp-server.md#client-registration</c>). A new tenant has none.
    /// </summary>
    public string[] AiClientDocumentDomains { get; set; } = [];

    /// <summary>
    /// The tenant's application packages switch, off by default. See <c>docs/reference/user-administration.md#application-packages</c>.
    /// </summary>
    public bool ApplicationPackages { get; set; }

    /// <summary>
    /// The tenant's AI authoring switch, on by default: off, a new authoring request is refused and Studio hides AI requests. See
    /// <c>docs/reference/user-administration.md#ai-authoring</c>.
    /// </summary>
    public bool AiAuthoring { get; set; } = true;

    /// <summary>
    /// The application the create job made the tenant with: the template id, or the name of the blank application. <c>null</c> for a
    /// tenant made outside a create job. See <c>docs/reference/tenant-lifecycle.md#routes</c>.
    /// </summary>
    public string? Application { get; set; }

    /// <summary>The time after which the purge removes the tenant. <c>null</c> when no deletion is scheduled.</summary>
    public DateTimeOffset? DeleteAfter { get; set; }

    /// <summary>When the tenant last changed. <c>null</c> for a tenant that has not changed since the column was added. See <c>docs/reference/tenant-lifecycle.md#routes</c>.</summary>
    public DateTimeOffset? UpdatedAt { get; set; }

    /// <summary>
    /// The kind of actor that last changed the tenant, one of <see cref="TenantActorKinds"/>, never a person's id. <c>null</c> when
    /// <see cref="UpdatedAt"/> is.
    /// </summary>
    public string? UpdatedBy { get; set; }

    /// <summary>The newest migration applied to the tenant database. Empty until the first migration.</summary>
    public string SchemaVersion { get; set; } = "";
}
