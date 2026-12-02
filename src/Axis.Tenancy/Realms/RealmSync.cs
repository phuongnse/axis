using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Axis.Configuration.Realms;
using Axis.Configuration.Resources;

namespace Axis.Tenancy.Realms;

/// <summary>
/// Makes a tenant's realm hold the site clients and brokered <c>oidc</c> and <c>saml</c> providers of a <see cref="RealmState"/>. It
/// signs in to the realm as <c>axis-activation</c> with the client credentials grant, so it needs no rights in the
/// master realm. Each site gets a confidential client <c>site-</c> and its path, which carries the attributes <c>axis.providers</c> (the aliases of the providers the site allows, separated by spaces) and <c>axis.accounts</c> (<c>true</c> or <c>false</c>), and which copies the redirect addresses, web origins and
/// post-logout redirect addresses of <c>axis</c> and, when the state holds the platform secret, has the secret that
/// <see cref="SiteClientSecret"/> derives from it. Its ID token carries the alias of the
/// provider that signed the person in as the <c>identity_provider</c> claim, and the <c>acr</c> that the provider signed the person in at as the
/// <c>identity_provider_acr</c> claim, when the provider sent one. Each site client also copies the protocol mappers of
/// <c>axis</c> by name, except the two named <c>identity provider</c> and <c>identity provider acr</c> and those that start with <c>axis_roles_</c>, and never removes a mapper it copied. It
/// gives each site client one mapper for each roles claim of the providers its site allows, named <see cref="RolesAttribute"/>, which puts that user attribute into the ID token, and
/// removes a mapper whose name starts with <c>axis_roles_</c> that the site no longer needs. Each
/// provider gets claim mappers for the display name, the email, the locale and each roles claim, an <c>acr</c> mapper that copies the
/// provider's <c>acr</c> claim into the person's realm session, and a <c>username</c> mapper that names a new user after the
/// provider's alias and the person's subject. A <c>saml</c> provider is imported from its metadata, which the sync reads
/// before the realm changes and uploads to the import-config endpoint of the realm. It asks for a persistent NameID, signs its requests with
/// the realm's own key (RSA-SHA256), and gets <c>saml-user-attribute-idp-mapper</c> mappers for the same claims as an <c>oidc</c> provider, no <c>acr</c> mapper,
/// and a <c>username</c> mapper that names a new user after the provider's alias and the NameID. A provider with labels has the display name <c>${axisProvider.&lt;alias&gt;}</c>, and the
/// sync writes the label of each platform locale as the realm text of that key through the realm localization API, which
/// needs the <c>manage-realm</c> right, and removes the label texts (<see cref="LabelKeyPrefix"/>) of providers the realm no longer holds. Each provider also names the realm's own first-login flow
/// (<see cref="FirstLoginFlowAlias"/>), which always creates a new user and never offers to link one. The sync adds, changes and removes only clients whose id
/// starts with <see cref="SiteClientPrefix"/> and providers whose alias starts with <see cref="ProviderAliasPrefix"/> or <see cref="SamlProviderAliasPrefix"/>,
/// so <c>axis</c>, <c>axis-activation</c>, <c>axis-users</c>, <c>axis-agent</c> and anything an operator added stay. A removed provider
/// keeps its users in the realm. An error names the step and the status code, never a response body or a secret. A 409
/// from the identity provider, which another sync of the same realm at the same time can cause, makes the sync read the
/// realm again and repeat, up to three attempts. It also writes the tenant's legal links on every client of the realm, turns the realm's Terms and Conditions
/// step on while the tenant has a terms address, and asks every user to accept the terms again when the terms version changes (<see cref="SyncLegalAsync"/>).
/// It also keeps the policy <see cref="MetadataDocumentsPolicy"/> in step with the tenant's switch and trusted domains (<see cref="SyncOutsideClientsAsync"/>).
/// It also keeps the realm's <see cref="AuthoringScope"/> client scope in step with the tenant's hosts (<see cref="SyncPlatformAddressesAsync"/>).
/// It puts back the settings of the agent client <see cref="RealmAgentClient.ClientId"/>, which <c>tenant create</c> makes, when the realm holds it: token exchange on, refresh tied to the session,
/// and <see cref="AuthoringScope"/> as its only optional scope. It never creates the client, because it does not hold the client's secret. Site clients do not copy the platform client's
/// mapper <see cref="RealmAgentClient.AudienceMapperName"/>, so a site sign-in cannot be exchanged.
/// </summary>
public sealed class RealmSync(HttpClient http, Uri baseAddress)
{
    public const string SiteClientPrefix = "site-";
    public const string ProviderAliasPrefix = "oidc-";

    /// <summary>The start of the alias of a brokered <c>saml</c> provider.</summary>
    public const string SamlProviderAliasPrefix = "saml-";
    public const string IdentityProviderClaim = "identity_provider";

    /// <summary>The claim of a site client's ID token that holds the <c>acr</c> the brokered provider signed the person in at.</summary>
    public const string IdentityProviderAcrClaim = "identity_provider_acr";

    /// <summary>The start of the realm message key that holds a provider's label.</summary>
    public const string LabelKeyPrefix = "axisProvider.";

    /// <summary>The realm message key that holds the label of the provider with <paramref name="alias"/>.</summary>
    public static string LabelKey(string alias) => LabelKeyPrefix + alias;

    /// <summary>The user attribute that holds the values of one roles claim of a brokered provider.</summary>
    public static string RolesAttribute(string claim) => $"{RolesMapperPrefix}{claim}";

    /// <summary>The attribute of a site client that holds the aliases of the providers the site allows, separated by spaces.</summary>
    public const string ProvidersAttribute = "axis.providers";

    /// <summary>The attribute of a site client that holds <c>true</c> when the site allows accounts and <c>false</c> when it does not.</summary>
    public const string AccountsAttribute = "axis.accounts";

    /// <summary>The client attribute that holds the privacy address the client shows: the site's own for a site client, else the tenant's.</summary>
    public const string PrivacyUrlAttribute = "axis.privacyUrl";

    /// <summary>The client attribute that holds the terms address the client shows: the site's own for a site client, else the tenant's.</summary>
    public const string TermsUrlAttribute = "axis.termsUrl";

    /// <summary>The client attribute that holds the address of the licences page.</summary>
    public const string LicencesUrlAttribute = "axis.licencesUrl";

    /// <summary>The client attribute that holds the tenant's own privacy address.</summary>
    public const string TenantPrivacyUrlAttribute = "axis.tenantPrivacyUrl";

    /// <summary>The client attribute that holds the tenant's own terms address.</summary>
    public const string TenantTermsUrlAttribute = "axis.tenantTermsUrl";

    /// <summary>The realm attribute that holds the terms version the users were last asked to accept.</summary>
    public const string TermsVersionAttribute = "axis.termsVersion";

    /// <summary>The id of the realm's required action that asks a person to accept the terms.</summary>
    public const string TermsAction = "TERMS_AND_CONDITIONS";

    private const string PostLogoutRedirectUrisAttribute = "post.logout.redirect.uris";

    // The same path as TenantSignIn.CallbackPath in Axis.Server, which this project cannot reference.
    private const string PlatformCallbackPath = "/api/auth/callback";

    /// <summary>The client scope whose audience mappers put the <c>/mcp</c> URL of each tenant host into the access token, and which the MCP server's metadata names.</summary>
    public const string AuthoringScope = "axis:authoring";

    // A message key, which the theme's bundles resolve in every locale (docs/reference/identity-provider.md#theme). Keycloak's own scopes use the same form.
    private const string AuthoringConsentText = "${axisAuthoringScopeConsentText}";
    private const string ConsentTextAttribute = "consent.screen.text";
    private const string DisplayOnConsentAttribute = "display.on.consent.screen";

    /// <summary>The component type of Keycloak's client registration policies, which <c>TenantRealm</c> and the sync both read.</summary>
    public const string RegistrationPolicyType = "org.keycloak.services.clientregistration.policy.ClientRegistrationPolicy";

    /// <summary>The name of the client policy and of its profile that let a client sign in by its Client ID Metadata Document (<c>docs/reference/mcp-server.md#client-registration</c>).</summary>
    public const string MetadataDocumentsPolicy = "axis-mcp-metadata-documents";

    /// <summary>The domains that a Development realm trusts for a metadata document besides the tenant's own: the loopback addresses, fetched over <c>http</c>.</summary>
    public static readonly IReadOnlyList<string> LoopbackDocumentDomains = ["127.0.0.1", "[::1]"];

    private const string MetadataDocumentExecutor = "client-id-metadata-document";
    private const string DocumentHttpKey = "cimd-allow-http-scheme";
    private const string DocumentDomainsKey = "cimd-allow-permitted-domains";

    private const string AuthoringAudiencePrefix = "mcp audience ";
    private const string AudienceMapper = "oidc-audience-mapper";
    private const string OfflineAccessScope = "offline_access";

    /// <summary>The alias of the first-login flow that <c>TenantRealm</c> makes and every provider names.</summary>
    public const string FirstLoginFlowAlias = "axis first login";

    private const int ConflictAttempts = 3;
    private const int OutsideClientPageSize = 100;

    // The clients that Keycloak makes in every realm. Turning off admin-cli or security-admin-console would break administration.
    private static readonly HashSet<string> _keycloakClientIds = new(StringComparer.Ordinal)
    {
        "account", "account-console", "admin-cli", "broker", "realm-management", "security-admin-console",
    };

    private const string ActivationClientId = "axis-activation";
    private const string UserAttributeMapper = "oidc-user-attribute-idp-mapper";
    private const string UsernameMapper = "oidc-username-idp-mapper";
    private const string SamlUserAttributeMapper = "saml-user-attribute-idp-mapper";
    private const string SamlUsernameMapper = "saml-username-idp-mapper";
    private const string UsernameMapperName = "username";
    private const string RolesMapperPrefix = "axis_roles_";
    private const string ClientAttributeMapper = "oidc-usermodel-attribute-mapper";
    private const string SessionNoteMapper = "oidc-usersessionmodel-note-mapper";
    private const string SessionNoteMapperName = "identity provider";
    private const string AcrSessionNoteMapperName = "identity provider acr";
    private const string AcrNoteMapper = "oidc-user-session-note-idp-mapper";
    private const string AcrMapperName = "acr";
    private const string AcrNote = "acr";

    public static string SiteClientId(string path) => SiteClientPrefix + path;

    public async Task SyncAsync(string realm, string activationSecret, RealmState state, CancellationToken cancellationToken)
    {
        Validate(state);

        var token = await ActivationTokenAsync(realm, activationSecret, cancellationToken);
        var realmPath = $"admin/realms/{Uri.EscapeDataString(realm)}";

        // Every discovery document and every metadata document is read before the realm changes, so an unreachable issuer
        // or metadata address changes nothing.
        var providers = new List<ProviderSource>();
        foreach (var provider in state.Providers)
        {
            providers.Add(provider.Metadata is { } metadata
                ? new ProviderSource(provider, [], await ReadMetadataAsync(provider.Alias, metadata, cancellationToken))
                : new ProviderSource(provider, await ReadDiscoveryAsync(provider, cancellationToken), null));
        }

        for (var attempt = 1; ; attempt++)
        {
            try
            {
                await SyncSiteClientsAsync(token, realmPath, state.Sites, state.Providers, state.PlatformClientSecret, cancellationToken);
                await SyncAgentClientAsync(token, realmPath, cancellationToken);
                await SyncProvidersAsync(token, realmPath, providers, cancellationToken);
                await SyncLabelsAsync(token, realmPath, state.Providers, cancellationToken);
                return;
            }
            catch (ConflictException) when (attempt < ConflictAttempts)
            {
                // Another sync of the same realm wrote at the same moment. Read the realm again, so a create that
                // lost the race turns into an update, and wait a little longer each time with some jitter.
                await Task.Delay(TimeSpan.FromMilliseconds((200 * attempt) + Random.Shared.Next(0, 200)), cancellationToken);
            }
        }
    }

    /// <summary>
    /// Replaces the realm's mail server (<c>smtpServer</c>) with <paramref name="smtpServer"/>, which
    /// <see cref="RealmMailServer.Of"/> builds. An empty map clears the mail server. It signs in as <c>axis-activation</c>,
    /// whose <c>manage-realm</c> right covers the realm settings. An error names the step and the status code, never a response body or the password.
    /// </summary>
    public async Task SyncMailServerAsync(
        string realm, string activationSecret, IReadOnlyDictionary<string, string> smtpServer, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(smtpServer);

        var token = await ActivationTokenAsync(realm, activationSecret, cancellationToken);
        using var response = await SendAsync(
            token, HttpMethod.Put, $"admin/realms/{Uri.EscapeDataString(realm)}", new Dictionary<string, object> { ["smtpServer"] = smtpServer }, cancellationToken);
        EnsureSuccess(response, "update the mail server");
    }

    /// <summary>
    /// Replaces the redirect addresses, web origins and post-logout redirect addresses of the platform client <c>axis</c> with
    /// the ones <see cref="PlatformAddresses"/> builds from <paramref name="hosts"/>. Every other attribute of the client stays,
    /// because Keycloak removes the attributes that an update leaves out, and the client secret is not sent. It signs in as
    /// <c>axis-activation</c>, whose <c>manage-clients</c> right covers the client. An error names the step and the status
    /// code, never a response body or a secret.
    /// <para>
    /// It also gives the realm the client scope <see cref="AuthoringScope"/>, with one <c>oidc-audience-mapper</c> named
    /// <c>mcp audience &lt;host&gt;</c> for each host, whose audience is <see cref="AuthoringAudiences"/> of the hosts, and removes the
    /// mappers with that name prefix whose host is gone. It sets the scope's consent text to the theme message
    /// <c>axisAuthoringScopeConsentText</c>, whether the scope is new or already exists. It makes the scope a default optional scope of the realm,
    /// so a client made from then on can ask for it, and takes <c>offline_access</c> out of them. Last, it makes the anonymous registration policy Allowed Client Scopes
    /// allow the scope and the realm's default client scopes only (<c>docs/reference/mcp-server.md#client-registration</c>). It follows the scope's creation, because Keycloak refuses a scope that does not exist.
    /// </para>
    /// </summary>
    public async Task SyncPlatformAddressesAsync(
        string realm, string activationSecret, IReadOnlyCollection<string> hosts, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(hosts);

        var token = await ActivationTokenAsync(realm, activationSecret, cancellationToken);
        var clientsPath = $"admin/realms/{Uri.EscapeDataString(realm)}/clients";
        using var listed = await SendAsync(
            token, HttpMethod.Get, $"{clientsPath}?clientId={Uri.EscapeDataString(RealmClientProfile.PlatformClientId)}", null, cancellationToken);
        EnsureSuccess(listed, $"find the client '{RealmClientProfile.PlatformClientId}'");
        JsonElement? platformClient = null;
        foreach (var client in (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray())
        {
            if (client.GetProperty("clientId").GetString() == RealmClientProfile.PlatformClientId)
            {
                platformClient = client;
                break;
            }
        }

        if (platformClient is not { } platform)
        {
            throw new InvalidOperationException($"The identity provider step 'find the client '{RealmClientProfile.PlatformClientId}'' found no client.");
        }

        var addresses = PlatformAddresses(hosts);
        var representation = platform.Deserialize<Dictionary<string, JsonElement>>()!;
        representation.Remove("secret");
        representation["redirectUris"] = JsonSerializer.SerializeToElement(addresses.RedirectUris);
        representation["webOrigins"] = JsonSerializer.SerializeToElement(addresses.WebOrigins);
        var attributes = RealmClientProfile.ReadAttributes(platform);
        attributes[PostLogoutRedirectUrisAttribute] = string.Join("##", addresses.PostLogoutRedirectUris);
        representation["attributes"] = JsonSerializer.SerializeToElement(attributes);

        using var updated = await SendAsync(
            token, HttpMethod.Put, $"{clientsPath}/{platform.GetProperty("id").GetString()}", representation, cancellationToken);
        EnsureSuccess(updated, $"update the client '{RealmClientProfile.PlatformClientId}'");

        await SyncAuthoringScopeAsync(token, $"admin/realms/{Uri.EscapeDataString(realm)}", HostsOf(hosts), cancellationToken);

        // On a new realm the scope exists only from here on, so the agent client's optional scope can be attached only now.
        await SyncAgentClientAsync(token, $"admin/realms/{Uri.EscapeDataString(realm)}", cancellationToken);
    }

    /// <summary>
    /// Applies a tenant's <c>Ai:OutsideClients</c> switch to the realm (<c>docs/reference/mcp-server.md#client-registration</c>).
    /// <paramref name="outsideClients"/> is one of the <see cref="TenantOutsideClients"/> values, and any other value throws <see cref="ArgumentException"/>.
    /// Under <c>all</c> the realm has no anonymous Trusted Hosts registration policy, so registration is open. Under <c>allowList</c> and <c>none</c> it has exactly one,
    /// with no trusted host, which Keycloak answers with <c>403</c> to every registration. A policy that exists is written again, which repairs a widened one.
    /// An outside client is a public client that is not one of Keycloak's own, and it is turned on when the switch allows it and off otherwise: every one under <c>all</c>, the ones named in
    /// <paramref name="allowedClients"/> under <c>allowList</c> and none under <c>none</c>. A client that is off gets no code and no token. A confidential client, so every client of Axis,
    /// and Keycloak's own clients stay as they are. It signs in as <c>axis-activation</c>, whose <c>manage-clients</c> and <c>manage-realm</c> rights cover them.
    /// Last it applies the switch to metadata documents (<see cref="SyncMetadataDocumentsAsync"/>): the realm's policy <see cref="MetadataDocumentsPolicy"/> is on under <c>all</c>
    /// and off otherwise, and its executor trusts <paramref name="documentDomains"/>, the tenant's <c>Ai:ClientDocumentDomains</c>, together with the loopback entries it already holds.
    /// A realm without the policy, such as one made before it existed, is skipped without an error.
    /// An error names the step and the status code, never a response body or a secret.
    /// </summary>
    public async Task SyncOutsideClientsAsync(
        string realm,
        string activationSecret,
        string outsideClients,
        IReadOnlyCollection<string> allowedClients,
        IReadOnlyCollection<string> documentDomains,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(allowedClients);
        ArgumentNullException.ThrowIfNull(documentDomains);
        if (outsideClients is not (TenantOutsideClients.All or TenantOutsideClients.AllowList or TenantOutsideClients.None))
        {
            throw new ArgumentException($"The outside clients setting '{outsideClients}' is not one of all, allowList or none.", nameof(outsideClients));
        }

        var token = await ActivationTokenAsync(realm, activationSecret, cancellationToken);
        var realmPath = $"admin/realms/{Uri.EscapeDataString(realm)}";
        await SyncTrustedHostsAsync(token, realmPath, outsideClients != TenantOutsideClients.All, cancellationToken);

        var allowed = new HashSet<string>(allowedClients, StringComparer.Ordinal);
        var clientsPath = $"{realmPath}/clients";
        var outside = await ReadOutsideClientsAsync(token, clientsPath, cancellationToken);

        foreach (var (uuid, clientId, _, enabled) in outside)
        {
            var allow = outsideClients == TenantOutsideClients.All || (outsideClients == TenantOutsideClients.AllowList && allowed.Contains(clientId));
            if (allow == enabled)
            {
                continue;
            }

            var clientPath = $"{clientsPath}/{uuid}";
            using var read = await SendAsync(token, HttpMethod.Get, clientPath, null, cancellationToken);
            EnsureSuccess(read, $"read the client '{clientId}'");
            var representation = (await read.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).Deserialize<Dictionary<string, JsonElement>>()!;
            representation.Remove("secret");
            representation["enabled"] = JsonSerializer.SerializeToElement(allow);
            using var updated = await SendAsync(token, HttpMethod.Put, clientPath, representation, cancellationToken);
            EnsureSuccess(updated, $"{(allow ? "turn on" : "turn off")} the client '{clientId}'");
        }

        await SyncMetadataDocumentsAsync(token, realmPath, outsideClients == TenantOutsideClients.All, documentDomains, cancellationToken);
    }

    /// <summary>
    /// The profile of the client policy <see cref="MetadataDocumentsPolicy"/>: Keycloak's metadata document executor alone, which fetches a document only from <paramref name="domains"/>,
    /// and over <c>http</c> only when <paramref name="allowHttp"/>. The registration rules reach a client made from a document through <c>axis-mcp-registration</c>
    /// (<c>docs/reference/mcp-server.md#client-registration</c>), so this profile repeats none of them.
    /// </summary>
    public static Dictionary<string, object?> MetadataDocumentsProfile(IEnumerable<string> domains, bool allowHttp) => new()
    {
        ["name"] = MetadataDocumentsPolicy,
        ["description"] = "Lets a client sign in by its Client ID Metadata Document from a domain the tenant trusts.",
        ["executors"] = new object[]
        {
            new Dictionary<string, object?>
            {
                ["executor"] = MetadataDocumentExecutor,
                ["configuration"] = new Dictionary<string, object?>
                {
                    [DocumentHttpKey] = allowHttp,
                    [DocumentDomainsKey] = domains.ToArray(),
                },
            },
        },
    };

    /// <summary>
    /// The client policy <see cref="MetadataDocumentsPolicy"/>. It applies its profile only to a client whose id is an <c>https</c> or <c>http</c> URL on one of <paramref name="domains"/>, through Keycloak's
    /// <c>client-id-uri</c> condition, so a client with any other id, such as a registered one or <c>axis-platform</c>, never meets the metadata document executor. That condition is false without a domain.
    /// It decides who may sign in by a document only while it is <paramref name="enabled"/>.
    /// </summary>
    public static Dictionary<string, object?> MetadataDocumentsPolicyEntry(bool enabled, IEnumerable<string> domains) => new()
    {
        ["name"] = MetadataDocumentsPolicy,
        ["description"] = "Applies the metadata document profile to a client whose id is a document URL on a trusted domain, while the tenant lets every outside client in.",
        ["enabled"] = enabled,
        ["conditions"] = new object[]
        {
            new Dictionary<string, object?>
            {
                ["condition"] = "client-id-uri",
                ["configuration"] = new Dictionary<string, object?>
                {
                    ["client-id-uri-scheme"] = new[] { "https", "http" },
                    ["client-id-uri-allow-permitted-domains"] = domains.ToArray(),
                },
            },
        },
        ["profiles"] = new[] { MetadataDocumentsPolicy },
    };

    /// <summary>
    /// Writes the tenant's domains into the executor of the profile <see cref="MetadataDocumentsPolicy"/>, after the loopback entries and the <c>http</c> switch that <c>tenant create</c> wrote,
    /// and turns the policy on when <paramref name="open"/> and the executor trusts at least one domain, else off. An executor with no domain would trust every host in some Keycloak versions,
    /// so the policy stays off then. A realm without the profile is left as it is (<c>docs/reference/identity-provider.md#keeping-the-realm-in-step</c>).
    /// </summary>
    private async Task SyncMetadataDocumentsAsync(
        string token, string realmPath, bool open, IReadOnlyCollection<string> documentDomains, CancellationToken cancellationToken)
    {
        var profilesPath = $"{realmPath}/client-policies/profiles";
        using var readProfiles = await SendAsync(token, HttpMethod.Get, profilesPath, null, cancellationToken);
        EnsureSuccess(readProfiles, "read the client profiles");
        var profiles = (await readProfiles.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).TryGetProperty("profiles", out var listed) && listed.ValueKind == JsonValueKind.Array
            ? listed.EnumerateArray().ToList()
            : [];
        var current = profiles.FirstOrDefault(profile => profile.TryGetProperty("name", out var name) && name.GetString() == MetadataDocumentsPolicy);
        if (current.ValueKind != JsonValueKind.Object)
        {
            return;
        }

        var allowHttp = false;
        var kept = new List<string>();
        if (current.TryGetProperty("executors", out var executors) && executors.ValueKind == JsonValueKind.Array)
        {
            foreach (var executor in executors.EnumerateArray())
            {
                if (executor.TryGetProperty("executor", out var id) && id.GetString() == MetadataDocumentExecutor
                    && executor.TryGetProperty("configuration", out var configuration) && configuration.ValueKind == JsonValueKind.Object)
                {
                    allowHttp = configuration.TryGetProperty(DocumentHttpKey, out var httpSwitch)
                        && (httpSwitch.ValueKind == JsonValueKind.True || (httpSwitch.ValueKind == JsonValueKind.String && httpSwitch.GetString() == "true"));
                    if (configuration.TryGetProperty(DocumentDomainsKey, out var domains) && domains.ValueKind == JsonValueKind.Array)
                    {
                        kept.AddRange(domains.EnumerateArray().Select(domain => domain.GetString()!).Where(LoopbackDocumentDomains.Contains));
                    }
                }
            }
        }

        var effective = kept.Concat(documentDomains).Distinct(StringComparer.Ordinal).ToList();
        var written = profiles.Where(profile => profile.GetProperty("name").GetString() != MetadataDocumentsPolicy)
            .Cast<object?>().Append(MetadataDocumentsProfile(effective, allowHttp)).ToList();
        using var writeProfiles = await SendAsync(token, HttpMethod.Put, profilesPath, new Dictionary<string, object?> { ["profiles"] = written }, cancellationToken);
        EnsureSuccess(writeProfiles, "write the client profiles");

        var policiesPath = $"{realmPath}/client-policies/policies";
        using var readPolicies = await SendAsync(token, HttpMethod.Get, policiesPath, null, cancellationToken);
        EnsureSuccess(readPolicies, "read the client policies");
        var policies = (await readPolicies.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).TryGetProperty("policies", out var policyList) && policyList.ValueKind == JsonValueKind.Array
            ? policyList.EnumerateArray().ToList()
            : [];
        if (!policies.Any(policy => policy.GetProperty("name").GetString() == MetadataDocumentsPolicy))
        {
            return;
        }

        var enabled = open && effective.Count > 0;
        var rewritten = policies.Select(policy => policy.GetProperty("name").GetString() == MetadataDocumentsPolicy
            ? MetadataDocumentsPolicyEntry(enabled, effective)
            : (object?)policy).ToList();
        using var writePolicies = await SendAsync(token, HttpMethod.Put, policiesPath, new Dictionary<string, object?> { ["policies"] = rewritten }, cancellationToken);
        EnsureSuccess(writePolicies, "write the client policies");
    }

    /// <summary>
    /// Lists the outside MCP clients of the realm: the public clients that are not one of Keycloak's own, see
    /// <c>docs/reference/mcp-server.md#client-registration</c>. A confidential client, so every client of Axis, never appears.
    /// It signs in as <c>axis-activation</c>. An error names the step and the status code, never a response body or a secret.
    /// </summary>
    /// <exception cref="InvalidOperationException">An identity provider step answered an error status.</exception>
    public async Task<IReadOnlyList<RealmOutsideClient>> ListOutsideClientsAsync(string realm, string activationSecret, CancellationToken cancellationToken)
    {
        var token = await ActivationTokenAsync(realm, activationSecret, cancellationToken);
        return await ReadOutsideClientsAsync(token, $"admin/realms/{Uri.EscapeDataString(realm)}/clients", cancellationToken);
    }

    /// <summary>
    /// Creates the confidential client of a package runner with <see cref="RealmPackageRunnerClient.Representation"/>, whose secret is
    /// <paramref name="secret"/>, see <c>docs/reference/user-administration.md#package-runners</c>. It signs in as <c>axis-activation</c>.
    /// An error names the step and the status code, never a response body or the secret.
    /// </summary>
    /// <exception cref="InvalidOperationException">An identity provider step answered an error status.</exception>
    public async Task CreatePackageRunnerClientAsync(
        string realm, string activationSecret, string clientId, string secret, CancellationToken cancellationToken)
    {
        var token = await ActivationTokenAsync(realm, activationSecret, cancellationToken);
        using var created = await SendAsync(
            token,
            HttpMethod.Post,
            $"admin/realms/{Uri.EscapeDataString(realm)}/clients",
            RealmPackageRunnerClient.Representation(clientId, secret),
            cancellationToken);
        EnsureSuccess(created, $"create the client '{clientId}'");
    }

    /// <summary>
    /// Deletes the client of a package runner, see <c>docs/reference/user-administration.md#package-runners</c>. It does nothing when the
    /// realm has no such client, so a repeat after a failed delete is safe. It signs in as <c>axis-activation</c>. An error names the
    /// step and the status code, never a response body or a secret.
    /// </summary>
    /// <exception cref="InvalidOperationException">An identity provider step answered an error status.</exception>
    public async Task DeletePackageRunnerClientAsync(string realm, string activationSecret, string clientId, CancellationToken cancellationToken)
    {
        var token = await ActivationTokenAsync(realm, activationSecret, cancellationToken);
        var clientsPath = $"admin/realms/{Uri.EscapeDataString(realm)}/clients";
        using var listed = await SendAsync(token, HttpMethod.Get, $"{clientsPath}?clientId={Uri.EscapeDataString(clientId)}", null, cancellationToken);
        EnsureSuccess(listed, $"find the client '{clientId}'");
        string? uuid = null;
        foreach (var found in (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray())
        {
            if (found.GetProperty("clientId").GetString() == clientId)
            {
                uuid = found.GetProperty("id").GetString();
                break;
            }
        }

        if (uuid is null)
        {
            return;
        }

        using var deleted = await SendAsync(token, HttpMethod.Delete, $"{clientsPath}/{uuid}", null, cancellationToken);
        if (deleted.StatusCode != HttpStatusCode.NotFound)
        {
            EnsureSuccess(deleted, $"delete the client '{clientId}'");
        }
    }

    private async Task<List<RealmOutsideClient>> ReadOutsideClientsAsync(string token, string clientsPath, CancellationToken cancellationToken)
    {
        var outside = new List<RealmOutsideClient>();
        for (var first = 0; ; first += OutsideClientPageSize)
        {
            using var listed = await SendAsync(token, HttpMethod.Get, $"{clientsPath}?first={first}&max={OutsideClientPageSize}", null, cancellationToken);
            EnsureSuccess(listed, "list the clients");
            var page = (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray().ToList();
            foreach (var client in page)
            {
                var clientId = client.GetProperty("clientId").GetString()!;
                if (client.TryGetProperty("publicClient", out var isPublic) && isPublic.ValueKind == JsonValueKind.True && !_keycloakClientIds.Contains(clientId))
                {
                    outside.Add(new RealmOutsideClient(
                        client.GetProperty("id").GetString()!,
                        clientId,
                        client.TryGetProperty("name", out var name) && name.ValueKind == JsonValueKind.String && name.GetString() is { Length: > 0 } text ? text : null,
                        client.TryGetProperty("enabled", out var enabled) && enabled.ValueKind == JsonValueKind.True));
                }
            }

            if (page.Count < OutsideClientPageSize)
            {
                return outside;
            }
        }
    }

    /// <summary>
    /// Makes the realm's anonymous Trusted Hosts registration policy exist exactly once, with no trusted host, when <paramref name="closed"/>, and not exist otherwise.
    /// Every other registration policy stays as it is.
    /// </summary>
    private async Task SyncTrustedHostsAsync(string token, string realmPath, bool closed, CancellationToken cancellationToken)
    {
        var componentsPath = $"{realmPath}/components";
        using var listed = await SendAsync(token, HttpMethod.Get, $"{componentsPath}?type={Uri.EscapeDataString(RegistrationPolicyType)}", null, cancellationToken);
        EnsureSuccess(listed, "list the registration policies");
        var policies = (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray()
            .Where(component => component.TryGetProperty("subType", out var subType) && subType.GetString() == "anonymous"
                && component.GetProperty("providerId").GetString() == "trusted-hosts")
            .ToList();

        foreach (var policy in policies.Skip(closed ? 1 : 0))
        {
            using var removed = await SendAsync(token, HttpMethod.Delete, $"{componentsPath}/{policy.GetProperty("id").GetString()}", null, cancellationToken);
            EnsureSuccess(removed, "remove the trusted hosts registration policy");
        }

        if (!closed)
        {
            return;
        }

        var config = new Dictionary<string, string[]>
        {
            ["trusted-hosts"] = [],
            ["host-sending-registration-request-must-match"] = ["true"],
            ["client-uris-must-match"] = ["true"],
        };
        if (policies.Count > 0)
        {
            var body = policies[0].Deserialize<Dictionary<string, JsonElement>>()!;
            body["config"] = JsonSerializer.SerializeToElement(config);
            using var updated = await SendAsync(token, HttpMethod.Put, $"{componentsPath}/{policies[0].GetProperty("id").GetString()}", body, cancellationToken);
            EnsureSuccess(updated, "close the trusted hosts registration policy");
            return;
        }

        using var realm = await SendAsync(token, HttpMethod.Get, realmPath, null, cancellationToken);
        EnsureSuccess(realm, "read the realm");
        var component = new Dictionary<string, object?>
        {
            ["name"] = "Trusted Hosts",
            ["providerId"] = "trusted-hosts",
            ["providerType"] = RegistrationPolicyType,
            ["parentId"] = (await realm.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).GetProperty("id").GetString(),
            ["subType"] = "anonymous",
            ["config"] = config,
        };
        using var created = await SendAsync(token, HttpMethod.Post, componentsPath, component, cancellationToken);
        EnsureSuccess(created, "add the trusted hosts registration policy");
    }

    /// <summary>
    /// Puts back the settings of <see cref="RealmAgentClient"/> on the client <c>axis-agent</c>: its flags, token exchange and refresh tied to the session, and
    /// <see cref="AuthoringScope"/> as its only optional scope. Every other attribute of the client stays and the secret is not sent. It does nothing when the realm has no such client.
    /// </summary>
    private async Task SyncAgentClientAsync(string token, string realmPath, CancellationToken cancellationToken)
    {
        var clientsPath = $"{realmPath}/clients";
        using var listed = await SendAsync(token, HttpMethod.Get, $"{clientsPath}?clientId={Uri.EscapeDataString(RealmAgentClient.ClientId)}", null, cancellationToken);
        EnsureSuccess(listed, $"find the client '{RealmAgentClient.ClientId}'");
        string? uuid = null;
        foreach (var found in (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray())
        {
            if (found.GetProperty("clientId").GetString() == RealmAgentClient.ClientId)
            {
                uuid = found.GetProperty("id").GetString();
                break;
            }
        }

        if (uuid is null)
        {
            return;
        }

        var clientPath = $"{clientsPath}/{uuid}";
        using var read = await SendAsync(token, HttpMethod.Get, clientPath, null, cancellationToken);
        EnsureSuccess(read, $"read the client '{RealmAgentClient.ClientId}'");
        var client = await read.Content.ReadFromJsonAsync<JsonElement>(cancellationToken);
        var current = client.Deserialize<Dictionary<string, JsonElement>>()!;
        var representation = new Dictionary<string, JsonElement>(current);
        var differs = false;
        foreach (var (name, value) in RealmAgentClient.Representation(null))
        {
            if (name == "attributes")
            {
                continue;
            }

            var desired = JsonSerializer.SerializeToElement(value);
            if (!current.TryGetValue(name, out var held) || held.ToString() != desired.ToString())
            {
                differs = true;
            }

            representation[name] = desired;
        }

        var attributes = RealmClientProfile.ReadAttributes(client);
        foreach (var (name, value) in RealmAgentClient.Attributes())
        {
            if (!attributes.TryGetValue(name, out var held) || held != value)
            {
                differs = true;
            }

            attributes[name] = value;
        }

        representation.Remove("secret");
        representation["attributes"] = JsonSerializer.SerializeToElement(attributes);
        if (differs)
        {
            using var updated = await SendAsync(token, HttpMethod.Put, clientPath, representation, cancellationToken);
            EnsureSuccess(updated, $"update the client '{RealmAgentClient.ClientId}'");
        }

        using var scopes = await SendAsync(token, HttpMethod.Get, $"{clientPath}/optional-client-scopes", null, cancellationToken);
        EnsureSuccess(scopes, $"list the optional client scopes of '{RealmAgentClient.ClientId}'");
        var optional = (await scopes.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray()
            .Select(scope => (Id: scope.GetProperty("id").GetString()!, Name: scope.GetProperty("name").GetString()))
            .ToList();
        foreach (var (id, name) in optional.Where(scope => scope.Name != AuthoringScope))
        {
            using var removed = await SendAsync(token, HttpMethod.Delete, $"{clientPath}/optional-client-scopes/{id}", null, cancellationToken);
            EnsureSuccess(removed, $"take '{name}' out of the optional client scopes of '{RealmAgentClient.ClientId}'");
        }

        if (optional.All(scope => scope.Name != AuthoringScope))
        {
            using var realmScopes = await SendAsync(token, HttpMethod.Get, $"{realmPath}/client-scopes", null, cancellationToken);
            EnsureSuccess(realmScopes, "list the client scopes");
            var scopeId = (await realmScopes.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray()
                .Where(scope => scope.GetProperty("name").GetString() == AuthoringScope)
                .Select(scope => scope.GetProperty("id").GetString())
                .FirstOrDefault();
            if (scopeId is not null)
            {
                using var added = await SendAsync(token, HttpMethod.Put, $"{clientPath}/optional-client-scopes/{scopeId}", null, cancellationToken);
                EnsureSuccess(added, $"add '{AuthoringScope}' to the optional client scopes of '{RealmAgentClient.ClientId}'");
            }
        }
    }

    /// <summary>
    /// Makes the realm's <see cref="AuthoringScope"/> hold one audience mapper for each of <paramref name="hosts"/> and no stale one,
    /// gives it its consent text, and makes it a default optional scope in place of <c>offline_access</c>. It leaves every mapper whose name does not start with
    /// <c>mcp audience </c> as it is.
    /// </summary>
    private async Task SyncAuthoringScopeAsync(string token, string realmPath, string[] hosts, CancellationToken cancellationToken)
    {
        var scopesPath = $"{realmPath}/client-scopes";
        using var listed = await SendAsync(token, HttpMethod.Get, scopesPath, null, cancellationToken);
        EnsureSuccess(listed, "list the client scopes");
        string? scopeId = null;
        JsonElement? authoringScope = null;
        string? offlineId = null;
        foreach (var scope in (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray())
        {
            switch (scope.GetProperty("name").GetString())
            {
                case AuthoringScope:
                    scopeId = scope.GetProperty("id").GetString();
                    authoringScope = scope;
                    break;
                case OfflineAccessScope:
                    offlineId = scope.GetProperty("id").GetString();
                    break;
            }
        }

        if (scopeId is null)
        {
            var representation = new Dictionary<string, object?>
            {
                ["name"] = AuthoringScope,
                ["protocol"] = "openid-connect",
                ["attributes"] = new Dictionary<string, string>
                {
                    ["include.in.token.scope"] = "true",
                    [DisplayOnConsentAttribute] = "true",
                    [ConsentTextAttribute] = AuthoringConsentText,
                },
            };
            using var created = await SendAsync(token, HttpMethod.Post, scopesPath, representation, cancellationToken);
            EnsureSuccess(created, $"create the client scope '{AuthoringScope}'");
            scopeId = created.Headers.Location?.Segments[^1].TrimEnd('/')
                ?? throw new InvalidOperationException($"The identity provider step 'find the created client scope '{AuthoringScope}'' found no client scope.");
        }

        else if (authoringScope is { } existing)
        {
            await SyncAuthoringConsentTextAsync(token, $"{scopesPath}/{scopeId}", existing, cancellationToken);
        }

        await SyncAuthoringAudiencesAsync(token, $"{scopesPath}/{scopeId}/protocol-mappers/models", hosts, cancellationToken);

        var defaultsPath = $"{realmPath}/default-optional-client-scopes";
        using var defaults = await SendAsync(token, HttpMethod.Get, defaultsPath, null, cancellationToken);
        EnsureSuccess(defaults, "list the default optional client scopes");
        var held = (await defaults.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray()
            .Select(scope => scope.GetProperty("name").GetString())
            .ToList();
        if (!held.Contains(AuthoringScope))
        {
            using var added = await SendAsync(token, HttpMethod.Put, $"{defaultsPath}/{scopeId}", null, cancellationToken);
            EnsureSuccess(added, $"make '{AuthoringScope}' a default optional client scope");
        }

        if (held.Contains(OfflineAccessScope) && offlineId is not null)
        {
            using var removed = await SendAsync(token, HttpMethod.Delete, $"{defaultsPath}/{offlineId}", null, cancellationToken);
            EnsureSuccess(removed, $"take '{OfflineAccessScope}' out of the default optional client scopes");
        }

        await SyncRegistrationScopesAsync(token, realmPath, cancellationToken);
    }

    /// <summary>
    /// Makes the anonymous registration policy Allowed Client Scopes allow <see cref="AuthoringScope"/> and the realm's default client scopes, and not allow
    /// the default scopes of any other client. The policy is added when the realm lacks it. Every other registration policy stays as it is.
    /// </summary>
    private async Task SyncRegistrationScopesAsync(string token, string realmPath, CancellationToken cancellationToken)
    {
        using var defaults = await SendAsync(token, HttpMethod.Get, $"{realmPath}/default-default-client-scopes", null, cancellationToken);
        EnsureSuccess(defaults, "list the default client scopes");
        var allowed = new List<string> { AuthoringScope };
        allowed.AddRange((await defaults.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray()
            .Select(scope => scope.GetProperty("name").GetString()!)
            .Where(name => name != AuthoringScope));
        var config = new Dictionary<string, string[]> { ["allowed-client-scopes"] = [.. allowed], ["allow-default-scopes"] = ["false"] };

        using var listed = await SendAsync(token, HttpMethod.Get, $"{realmPath}/components?type={Uri.EscapeDataString(RegistrationPolicyType)}", null, cancellationToken);
        EnsureSuccess(listed, "list the registration policies");
        var policy = (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray()
            .Where(component => component.TryGetProperty("subType", out var subType) && subType.GetString() == "anonymous")
            .FirstOrDefault(component => component.GetProperty("providerId").GetString() == "allowed-client-templates");
        if (policy.ValueKind == JsonValueKind.Object)
        {
            var body = policy.Deserialize<Dictionary<string, JsonElement>>()!;
            body["config"] = JsonSerializer.SerializeToElement(config);
            using var updated = await SendAsync(token, HttpMethod.Put, $"{realmPath}/components/{policy.GetProperty("id").GetString()}", body, cancellationToken);
            EnsureSuccess(updated, "set the allowed client scopes of registration");
            return;
        }

        using var realm = await SendAsync(token, HttpMethod.Get, realmPath, null, cancellationToken);
        EnsureSuccess(realm, "read the realm");
        var component = new Dictionary<string, object?>
        {
            ["name"] = "Allowed Client Scopes",
            ["providerId"] = "allowed-client-templates",
            ["providerType"] = RegistrationPolicyType,
            ["parentId"] = (await realm.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).GetProperty("id").GetString(),
            ["subType"] = "anonymous",
            ["config"] = config,
        };
        using var created = await SendAsync(token, HttpMethod.Post, $"{realmPath}/components", component, cancellationToken);
        EnsureSuccess(created, "add the allowed client scopes policy of registration");
    }

    /// <summary>Sets the consent text of the scope, and shows the scope on the consent screen, when either differs. Every other attribute of the scope stays.</summary>
    private async Task SyncAuthoringConsentTextAsync(string token, string scopePath, JsonElement scope, CancellationToken cancellationToken)
    {
        var attributes = scope.TryGetProperty("attributes", out var held) && held.ValueKind == JsonValueKind.Object
            ? held.Deserialize<Dictionary<string, JsonElement>>()!
            : new Dictionary<string, JsonElement>();
        string? Read(string name) => attributes.TryGetValue(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
        if (Read(ConsentTextAttribute) == AuthoringConsentText && Read(DisplayOnConsentAttribute) == "true")
        {
            return;
        }

        attributes[ConsentTextAttribute] = JsonSerializer.SerializeToElement(AuthoringConsentText);
        attributes[DisplayOnConsentAttribute] = JsonSerializer.SerializeToElement("true");
        var representation = scope.Deserialize<Dictionary<string, JsonElement>>()!;
        representation["attributes"] = JsonSerializer.SerializeToElement(attributes);
        using var updated = await SendAsync(token, HttpMethod.Put, scopePath, representation, cancellationToken);
        EnsureSuccess(updated, $"update the client scope '{AuthoringScope}'");
    }

    private async Task SyncAuthoringAudiencesAsync(string token, string mappersPath, string[] hosts, CancellationToken cancellationToken)
    {
        using var listed = await SendAsync(token, HttpMethod.Get, mappersPath, null, cancellationToken);
        EnsureSuccess(listed, $"list the mappers of the client scope '{AuthoringScope}'");
        var existing = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        foreach (var mapper in (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray())
        {
            existing.TryAdd(mapper.GetProperty("name").GetString()!, mapper);
        }

        var wanted = new HashSet<string>(StringComparer.Ordinal);
        foreach (var host in hosts)
        {
            var name = AuthoringAudiencePrefix + host;
            wanted.Add(name);
            var config = new Dictionary<string, string>
            {
                ["included.custom.audience"] = AuthoringAudience(host),
                ["access.token.claim"] = "true",
                ["id.token.claim"] = "false",
                ["introspection.token.claim"] = "true",
            };
            var representation = new Dictionary<string, object?>
            {
                ["name"] = name,
                ["protocol"] = "openid-connect",
                ["protocolMapper"] = AudienceMapper,
                ["config"] = config,
            };
            if (!existing.TryGetValue(name, out var current))
            {
                using var created = await SendAsync(token, HttpMethod.Post, mappersPath, representation, cancellationToken);
                EnsureSuccess(created, $"create the mapper '{name}' of the client scope '{AuthoringScope}'");
            }
            else if (current.GetProperty("protocolMapper").GetString() != AudienceMapper || !ConfigEquals(current, config))
            {
                representation["id"] = current.GetProperty("id").GetString();
                using var updated = await SendAsync(token, HttpMethod.Put, $"{mappersPath}/{representation["id"]}", representation, cancellationToken);
                EnsureSuccess(updated, $"update the mapper '{name}' of the client scope '{AuthoringScope}'");
            }
        }

        foreach (var (name, mapper) in existing.Where(pair => pair.Key.StartsWith(AuthoringAudiencePrefix, StringComparison.Ordinal) && !wanted.Contains(pair.Key)))
        {
            using var deleted = await SendAsync(token, HttpMethod.Delete, $"{mappersPath}/{mapper.GetProperty("id").GetString()}", null, cancellationToken);
            EnsureSuccess(deleted, $"delete the mapper '{name}' of the client scope '{AuthoringScope}'");
        }
    }

    /// <summary>
    /// Writes the tenant's legal settings to the realm. Each client gets <see cref="PrivacyUrlAttribute"/> and <see cref="TermsUrlAttribute"/> (the site's own pair for a
    /// <c>site-</c> client, else the tenant's), <see cref="LicencesUrlAttribute"/>, <see cref="TenantPrivacyUrlAttribute"/> and <see cref="TenantTermsUrlAttribute"/>. A value that is
    /// <c>null</c> removes its attribute (an empty text, which Keycloak removes), every other attribute stays, and a client that already holds the values is not written. A bearer-only client never starts a sign-in, so it is left alone. The
    /// <see cref="TermsAction"/> required action is on, for new users too (<c>defaultAction</c>), while the tenant has a terms address, and off otherwise. When the terms
    /// version differs from the realm attribute <see cref="TermsVersionAttribute"/>, <paramref name="users"/> adds the action to every user and the version is stored.
    /// With no terms the stored version is cleared, so terms set later ask every user again. With terms and no <paramref name="users"/>, the version is left alone. It
    /// signs in as <c>axis-activation</c>. An error names the step and the status code, never a response body or a secret.
    /// </summary>
    public async Task SyncLegalAsync(string realm, string activationSecret, RealmLegal legal, RealmUsers? users, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(legal);

        var token = await ActivationTokenAsync(realm, activationSecret, cancellationToken);
        var realmPath = $"admin/realms/{Uri.EscapeDataString(realm)}";
        await SyncLegalClientsAsync(token, realmPath, legal, cancellationToken);
        var on = legal.Legal?.TermsUrl is not null;
        await SyncTermsActionAsync(token, realmPath, on, cancellationToken);
        await SyncTermsVersionAsync(token, realmPath, on ? legal.Legal!.TermsVersion : null, users, cancellationToken);
    }

    private async Task SyncLegalClientsAsync(string token, string realmPath, RealmLegal legal, CancellationToken cancellationToken)
    {
        var clientsPath = $"{realmPath}/clients";
        using var listed = await SendAsync(token, HttpMethod.Get, $"{clientsPath}?max=1000", null, cancellationToken);
        EnsureSuccess(listed, "list the clients");
        var clients = (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray().ToList();
        foreach (var client in clients)
        {
            // A bearer-only client, such as Keycloak's own realm-management and broker, never starts a sign-in, and Keycloak refuses to update some of them.
            if (client.TryGetProperty("bearerOnly", out var bearerOnly) && bearerOnly.ValueKind == JsonValueKind.True)
            {
                continue;
            }

            var clientId = client.GetProperty("clientId").GetString()!;
            var (privacy, terms) = clientId.StartsWith(SiteClientPrefix, StringComparison.Ordinal)
                ? legal.Legal?.ForSite(clientId[SiteClientPrefix.Length..]) is { } site ? (site.PrivacyUrl, site.TermsUrl) : (null, null)
                : (legal.Legal?.PrivacyUrl, legal.Legal?.TermsUrl);
            var wanted = new (string Name, string? Value)[]
            {
                (PrivacyUrlAttribute, privacy),
                (TermsUrlAttribute, terms),
                (LicencesUrlAttribute, legal.LicencesUrl),
                (TenantPrivacyUrlAttribute, legal.Legal?.PrivacyUrl),
                (TenantTermsUrlAttribute, legal.Legal?.TermsUrl),
            };

            var attributes = RealmClientProfile.ReadAttributes(client);
            var changed = false;
            foreach (var (name, value) in wanted)
            {
                if (value is null)
                {
                    // Keycloak keeps an attribute that an update leaves out and removes one that an update sets to an empty text.
                    if (attributes.ContainsKey(name))
                    {
                        attributes[name] = "";
                        changed = true;
                    }
                }
                else if (!attributes.TryGetValue(name, out var current) || current != value)
                {
                    attributes[name] = value;
                    changed = true;
                }
            }

            if (!changed)
            {
                continue;
            }

            var representation = client.Deserialize<Dictionary<string, JsonElement>>()!;
            representation.Remove("secret");
            representation["attributes"] = JsonSerializer.SerializeToElement(attributes);
            using var updated = await SendAsync(token, HttpMethod.Put, $"{clientsPath}/{client.GetProperty("id").GetString()}", representation, cancellationToken);
            EnsureSuccess(updated, $"update the legal links of the client '{clientId}'");
        }
    }

    private async Task SyncTermsActionAsync(string token, string realmPath, bool on, CancellationToken cancellationToken)
    {
        var actionPath = $"{realmPath}/authentication/required-actions/{TermsAction}";
        var action = await ReadRequiredActionAsync(token, actionPath, cancellationToken);
        if (action is null)
        {
            if (!on)
            {
                return;
            }

            using var registered = await SendAsync(
                token,
                HttpMethod.Post,
                $"{realmPath}/authentication/register-required-action",
                new { providerId = TermsAction, name = "Terms and Conditions" },
                cancellationToken);
            EnsureSuccess(registered, "register the terms and conditions action");
            action = await ReadRequiredActionAsync(token, actionPath, cancellationToken)
                ?? throw new InvalidOperationException("The identity provider step 'read the terms and conditions action' found no action.");
        }

        var representation = action.Value.Deserialize<Dictionary<string, JsonElement>>()!;
        if (BooleanOf(representation, "enabled") == on && BooleanOf(representation, "defaultAction") == on)
        {
            return;
        }

        representation["enabled"] = JsonSerializer.SerializeToElement(on);
        representation["defaultAction"] = JsonSerializer.SerializeToElement(on);
        using var updated = await SendAsync(token, HttpMethod.Put, actionPath, representation, cancellationToken);
        EnsureSuccess(updated, "update the terms and conditions action");
    }

    private async Task<JsonElement?> ReadRequiredActionAsync(string token, string actionPath, CancellationToken cancellationToken)
    {
        using var response = await SendAsync(token, HttpMethod.Get, actionPath, null, cancellationToken);
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }

        EnsureSuccess(response, "read the terms and conditions action");
        return await response.Content.ReadFromJsonAsync<JsonElement>(cancellationToken);
    }

    private static bool BooleanOf(Dictionary<string, JsonElement> representation, string name) =>
        representation.TryGetValue(name, out var value) && value.ValueKind == JsonValueKind.True;

    private async Task SyncTermsVersionAsync(string token, string realmPath, string? wanted, RealmUsers? users, CancellationToken cancellationToken)
    {
        using var read = await SendAsync(token, HttpMethod.Get, realmPath, null, cancellationToken);
        EnsureSuccess(read, "read the realm");
        var attributes = RealmClientProfile.ReadAttributes(await read.Content.ReadFromJsonAsync<JsonElement>(cancellationToken));
        var stored = attributes.GetValueOrDefault(TermsVersionAttribute) is { Length: > 0 } version ? version : null;
        if (wanted is null)
        {
            if (stored is null)
            {
                return;
            }

            attributes[TermsVersionAttribute] = "";
        }
        else
        {
            if (users is null || wanted == stored)
            {
                return;
            }

            // The users first: a failure leaves the stored version, so the next sync asks the users again.
            await users.AddRequiredActionAsync(TermsAction, cancellationToken);
            attributes[TermsVersionAttribute] = wanted;
        }

        // Keycloak may remove the attributes that an update leaves out, so the whole map goes back.
        using var updated = await SendAsync(token, HttpMethod.Put, realmPath, new Dictionary<string, object> { ["attributes"] = attributes }, cancellationToken);
        EnsureSuccess(updated, "store the terms version");
    }

    /// <summary>
    /// The redirect addresses, web origins and post-logout redirect addresses of the hosts, each list in ordinal order. Hosts are
    /// trimmed, lower-cased and listed once. Every address uses <c>https</c> and no port. The post-logout address is the exact
    /// address that sign-out sends, because the identity provider matches it exactly.
    /// </summary>
    internal static (string[] RedirectUris, string[] WebOrigins, string[] PostLogoutRedirectUris) PlatformAddresses(IEnumerable<string> hosts)
    {
        var distinct = HostsOf(hosts);
        return (
            [.. distinct.Select(host => $"https://{host}{PlatformCallbackPath}")],
            [.. distinct.Select(host => $"https://{host}")],
            [.. distinct.Select(host => $"https://{host}/?signedOut")]);
    }

    /// <summary>The audiences of <see cref="AuthoringScope"/>: the <c>/mcp</c> URL of each host, in the order and with the host spelling of <see cref="PlatformAddresses"/>.</summary>
    internal static string[] AuthoringAudiences(IEnumerable<string> hosts) => [.. HostsOf(hosts).Select(AuthoringAudience)];

    private static string AuthoringAudience(string host) => McpProtocol.Url(host).AbsoluteUri;

    private static string[] HostsOf(IEnumerable<string> hosts) => hosts
        .Select(host => host.Trim().ToLowerInvariant())
        .Where(host => host.Length > 0)
        .Distinct(StringComparer.Ordinal)
        .Order(StringComparer.Ordinal)
        .ToArray();

    private static void Validate(RealmState state)
    {
        var paths = new HashSet<string>(StringComparer.Ordinal);
        foreach (var site in state.Sites)
        {
            if (!paths.Add(site.Path))
            {
                throw new ArgumentException($"The site path '{site.Path}' appears twice.", nameof(state));
            }

            foreach (var alias in site.Providers)
            {
                if (alias.Length == 0 || alias.Any(char.IsWhiteSpace))
                {
                    throw new ArgumentException($"The provider alias '{alias}' of the site '{site.Path}' is empty or contains whitespace.", nameof(state));
                }
            }
        }

        var aliases = new HashSet<string>(StringComparer.Ordinal);
        foreach (var provider in state.Providers)
        {
            var prefix = provider.Metadata is null ? ProviderAliasPrefix : SamlProviderAliasPrefix;
            if (!provider.Alias.StartsWith(prefix, StringComparison.Ordinal))
            {
                throw new ArgumentException($"The provider alias '{provider.Alias}' does not start with '{prefix}'.", nameof(state));
            }

            if (provider.Metadata is null && (provider.Issuer is null || provider.ClientId is null || provider.ClientSecret is null))
            {
                throw new ArgumentException($"The provider '{provider.Alias}' has no issuer, client id or client secret.", nameof(state));
            }

            if (!aliases.Add(provider.Alias))
            {
                throw new ArgumentException($"The provider alias '{provider.Alias}' appears twice.", nameof(state));
            }
        }
    }

    internal async Task<string> ActivationTokenAsync(string realm, string activationSecret, CancellationToken cancellationToken)
    {
        using var content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "client_credentials",
            ["client_id"] = ActivationClientId,
            ["client_secret"] = activationSecret,
        });
        using var response = await http.PostAsync(
            new Uri(baseAddress, $"realms/{Uri.EscapeDataString(realm)}/protocol/openid-connect/token"), content, cancellationToken);
        EnsureSuccess(response, "get the activation token");
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(cancellationToken);
        return body.GetProperty("access_token").GetString()!;
    }

    private async Task SyncSiteClientsAsync(string token, string realmPath, IReadOnlyList<RealmSiteClient> sites, IReadOnlyList<RealmBrokeredProvider> providers, string? platformSecret, CancellationToken cancellationToken)
    {
        using var listed = await SendAsync(token, HttpMethod.Get, $"{realmPath}/clients?max=1000", null, cancellationToken);
        EnsureSuccess(listed, "list the clients");
        var existing = new Dictionary<string, (string Uuid, JsonElement Representation)>(StringComparer.Ordinal);
        JsonElement? platformClient = null;
        foreach (var client in (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray())
        {
            var clientId = client.GetProperty("clientId").GetString()!;
            if (clientId.StartsWith(SiteClientPrefix, StringComparison.Ordinal))
            {
                existing[clientId] = (client.GetProperty("id").GetString()!, client);
            }
            else if (clientId == RealmClientProfile.PlatformClientId)
            {
                platformClient = client;
            }
        }

        var platformMappers = PlatformMappers(platformClient);
        var desired = sites.ToDictionary(site => SiteClientId(site.Path), StringComparer.Ordinal);
        foreach (var (clientId, site) in desired)
        {
            string uuid;
            if (!existing.TryGetValue(clientId, out var current))
            {
                using var created = await SendAsync(token, HttpMethod.Post, $"{realmPath}/clients", SiteClient(clientId, site, platformClient, null, platformSecret), cancellationToken);
                EnsureSuccess(created, $"create the client '{clientId}'");
                uuid = created.Headers.Location?.Segments[^1].TrimEnd('/')
                    ?? throw new InvalidOperationException($"The identity provider step 'find the created client '{clientId}'' found no client.");
            }
            else
            {
                uuid = current.Uuid;
                using var updated = await SendAsync(token, HttpMethod.Put, $"{realmPath}/clients/{uuid}", SiteClient(clientId, site, platformClient, current.Representation, platformSecret), cancellationToken);
                EnsureSuccess(updated, $"update the client '{clientId}'");
            }

            await EnsureSessionNoteMapperAsync(token, realmPath, uuid, clientId, SessionNoteMapperName, SessionNoteConfig(IdentityProviderClaim, IdentityProviderClaim), cancellationToken);
            await EnsureSessionNoteMapperAsync(token, realmPath, uuid, clientId, AcrSessionNoteMapperName, SessionNoteConfig(AcrNote, IdentityProviderAcrClaim), cancellationToken);
            await EnsurePlatformMappersAsync(token, realmPath, uuid, clientId, platformMappers, cancellationToken);
            await EnsureRolesMappersAsync(token, realmPath, uuid, clientId, RolesClaimsOf(site, providers), cancellationToken);
        }

        foreach (var (clientId, (uuid, _)) in existing.Where(pair => !desired.ContainsKey(pair.Key)))
        {
            using var deleted = await SendAsync(token, HttpMethod.Delete, $"{realmPath}/clients/{uuid}", null, cancellationToken);
            EnsureSuccess(deleted, $"delete the client '{clientId}'");
        }
    }

    /// <summary>The roles claims of the providers that <paramref name="site"/> allows, each once, in ordinal order.</summary>
    private static List<string> RolesClaimsOf(RealmSiteClient site, IReadOnlyList<RealmBrokeredProvider> providers)
    {
        var claims = providers
            .Where(provider => site.Providers.Contains(provider.Alias, StringComparer.Ordinal))
            .SelectMany(provider => provider.RolesClaims)
            .Distinct(StringComparer.Ordinal)
            .ToList();
        claims.Sort(StringComparer.Ordinal);
        return claims;
    }

    /// <summary>
    /// When <paramref name="platformSecret"/> is set, the secret is <see cref="SiteClientSecret.Derive"/> of it. Otherwise the secret is
    /// left out, so Keycloak makes one when it creates the client and keeps it on an update. When the realm has the platform client
    /// <c>axis</c>, the site client takes its redirect addresses, web origins and post-logout redirect addresses, its client
    /// authentication and the settings of its sign-in profile and keys (<see cref="RealmClientProfile"/>), so activation never undoes
    /// what <c>tenant oidc set</c> wrote. An update keeps the other attributes of the existing client, because Keycloak removes the
    /// attributes that a client update leaves out. The attributes <see cref="ProvidersAttribute"/> and <see cref="AccountsAttribute"/> hold
    /// the aliases and the accounts flag of <paramref name="site"/>, which the realm's sign-in page reads.
    /// </summary>
    private static Dictionary<string, object?> SiteClient(string clientId, RealmSiteClient site, JsonElement? platformClient, JsonElement? existing, string? platformSecret)
    {
        var client = new Dictionary<string, object?>
        {
            ["clientId"] = clientId,
            ["enabled"] = true,
            ["protocol"] = "openid-connect",
            ["publicClient"] = false,
            ["clientAuthenticatorType"] = "client-secret",
            ["standardFlowEnabled"] = true,
            ["directAccessGrantsEnabled"] = false,
            ["implicitFlowEnabled"] = false,
            ["serviceAccountsEnabled"] = false,
        };
        if (platformSecret is not null)
        {
            client["secret"] = SiteClientSecret.Derive(platformSecret, clientId);
        }

        Dictionary<string, string> attributes;
        if (platformClient is { } platform)
        {
            client["clientAuthenticatorType"] = RealmClientProfile.AuthenticatorTypeOf(platform);
            client["redirectUris"] = StringArray(platform, "redirectUris");
            client["webOrigins"] = StringArray(platform, "webOrigins");
            attributes = RealmClientProfile.AttributesFor(platform, existing);
            attributes[PostLogoutRedirectUrisAttribute] = RealmClientProfile.AttributeOf(platform, PostLogoutRedirectUrisAttribute) ?? "";
        }
        else
        {
            attributes = existing is { } current
                ? RealmClientProfile.ReadAttributes(current)
                : new Dictionary<string, string>(StringComparer.Ordinal);
        }

        attributes[ProvidersAttribute] = string.Join(' ', site.Providers);
        attributes[AccountsAttribute] = site.Accounts ? "true" : "false";
        client["attributes"] = attributes;
        return client;
    }

    private static string[] StringArray(JsonElement client, string name) =>
        client.TryGetProperty(name, out var array) && array.ValueKind == JsonValueKind.Array
            ? [.. array.EnumerateArray().Where(item => item.ValueKind == JsonValueKind.String).Select(item => item.GetString()!)]
            : [];

    private static Dictionary<string, string> SessionNoteConfig(string note, string claim) => new()
    {
        ["user.session.note"] = note,
        ["claim.name"] = claim,
        ["id.token.claim"] = "true",
        ["access.token.claim"] = "false",
        ["userinfo.token.claim"] = "false",
        ["jsonType.label"] = "String",
    };

    /// <summary>A client update does not replace protocol mappers, so this adds the mapper or corrects its config.</summary>
    private async Task EnsureSessionNoteMapperAsync(
        string token,
        string realmPath,
        string uuid,
        string clientId,
        string name,
        Dictionary<string, string> desired,
        CancellationToken cancellationToken)
    {
        var mappersPath = $"{realmPath}/clients/{uuid}/protocol-mappers/models";
        using var listed = await SendAsync(token, HttpMethod.Get, mappersPath, null, cancellationToken);
        EnsureSuccess(listed, $"list the mappers of the client '{clientId}'");
        foreach (var mapper in (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray())
        {
            if (mapper.GetProperty("name").GetString() != name)
            {
                continue;
            }

            if (mapper.GetProperty("protocolMapper").GetString() == SessionNoteMapper && ConfigMatches(mapper, desired))
            {
                return;
            }

            var representation = SessionNoteMapperRepresentation(name, desired);
            representation["id"] = mapper.GetProperty("id").GetString();
            using var updated = await SendAsync(
                token, HttpMethod.Put, $"{mappersPath}/{representation["id"]}", representation, cancellationToken);
            EnsureSuccess(updated, $"update the mapper '{name}' of the client '{clientId}'");
            return;
        }

        using var created = await SendAsync(token, HttpMethod.Post, mappersPath, SessionNoteMapperRepresentation(name, desired), cancellationToken);
        EnsureSuccess(created, $"create the mapper '{name}' of the client '{clientId}'");
    }

    private static Dictionary<string, object?> SessionNoteMapperRepresentation(string name, Dictionary<string, string> config) => new()
    {
        ["name"] = name,
        ["protocol"] = "openid-connect",
        ["protocolMapper"] = SessionNoteMapper,
        ["config"] = config,
    };

    private static bool ConfigMatches(JsonElement mapper, Dictionary<string, string> desired)
    {
        if (!mapper.TryGetProperty("config", out var config) || config.ValueKind != JsonValueKind.Object)
        {
            return false;
        }

        return desired.All(pair => config.TryGetProperty(pair.Key, out var value) && value.GetString() == pair.Value);
    }

    /// <summary>The protocol mappers of the platform client except the ones the sync keeps as they are and the agent audience mapper, which site clients do not copy, or none without the client.</summary>
    private static List<(string Name, string Protocol, string Type, Dictionary<string, string> Config)> PlatformMappers(JsonElement? platformClient)
    {
        var mappers = new List<(string Name, string Protocol, string Type, Dictionary<string, string> Config)>();
        if (platformClient is not { } platform
            || !platform.TryGetProperty("protocolMappers", out var array)
            || array.ValueKind != JsonValueKind.Array)
        {
            return mappers;
        }

        foreach (var mapper in array.EnumerateArray())
        {
            var name = mapper.GetProperty("name").GetString()!;
            if (name is SessionNoteMapperName or AcrSessionNoteMapperName or RealmAgentClient.AudienceMapperName || name.StartsWith(RolesMapperPrefix, StringComparison.Ordinal))
            {
                continue;
            }

            var protocol = mapper.TryGetProperty("protocol", out var protocolValue) && protocolValue.ValueKind == JsonValueKind.String
                ? protocolValue.GetString()!
                : "openid-connect";
            var config = new Dictionary<string, string>(StringComparer.Ordinal);
            if (mapper.TryGetProperty("config", out var configValue) && configValue.ValueKind == JsonValueKind.Object)
            {
                foreach (var entry in configValue.EnumerateObject())
                {
                    config[entry.Name] = entry.Value.ValueKind == JsonValueKind.String ? entry.Value.GetString()! : entry.Value.GetRawText();
                }
            }

            mappers.Add((name, protocol, mapper.GetProperty("protocolMapper").GetString()!, config));
        }

        return mappers;
    }

    /// <summary>
    /// A client update does not replace protocol mappers, so this creates each mapper of <paramref name="platformMappers"/> that the
    /// client lacks and updates one whose type or config differs. It never removes a mapper.
    /// </summary>
    private async Task EnsurePlatformMappersAsync(
        string token,
        string realmPath,
        string uuid,
        string clientId,
        List<(string Name, string Protocol, string Type, Dictionary<string, string> Config)> platformMappers,
        CancellationToken cancellationToken)
    {
        if (platformMappers.Count == 0)
        {
            return;
        }

        var mappersPath = $"{realmPath}/clients/{uuid}/protocol-mappers/models";
        using var listed = await SendAsync(token, HttpMethod.Get, mappersPath, null, cancellationToken);
        EnsureSuccess(listed, $"list the mappers of the client '{clientId}'");
        var existing = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        foreach (var mapper in (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray())
        {
            existing.TryAdd(mapper.GetProperty("name").GetString()!, mapper);
        }

        foreach (var (name, protocol, type, config) in platformMappers)
        {
            var representation = new Dictionary<string, object?>
            {
                ["name"] = name,
                ["protocol"] = protocol,
                ["protocolMapper"] = type,
                ["config"] = config,
            };
            if (!existing.TryGetValue(name, out var current))
            {
                using var created = await SendAsync(token, HttpMethod.Post, mappersPath, representation, cancellationToken);
                EnsureSuccess(created, $"create the mapper '{name}' of the client '{clientId}'");
            }
            else if (current.GetProperty("protocolMapper").GetString() != type || !ConfigEquals(current, config))
            {
                representation["id"] = current.GetProperty("id").GetString();
                using var updated = await SendAsync(token, HttpMethod.Put, $"{mappersPath}/{representation["id"]}", representation, cancellationToken);
                EnsureSuccess(updated, $"update the mapper '{name}' of the client '{clientId}'");
            }
        }
    }

    /// <summary>
    /// Gives the client one mapper named <see cref="RolesAttribute"/> for each of <paramref name="claims"/>, which puts that user
    /// attribute into the ID token under the same name, and removes every other mapper whose name starts with
    /// <see cref="RolesMapperPrefix"/>. It leaves all other mappers as they are.
    /// </summary>
    private async Task EnsureRolesMappersAsync(
        string token,
        string realmPath,
        string uuid,
        string clientId,
        IReadOnlyList<string> claims,
        CancellationToken cancellationToken)
    {
        var mappersPath = $"{realmPath}/clients/{uuid}/protocol-mappers/models";
        using var listed = await SendAsync(token, HttpMethod.Get, mappersPath, null, cancellationToken);
        EnsureSuccess(listed, $"list the mappers of the client '{clientId}'");
        var existing = new Dictionary<string, JsonElement>(StringComparer.Ordinal);
        foreach (var mapper in (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray())
        {
            existing.TryAdd(mapper.GetProperty("name").GetString()!, mapper);
        }

        var wanted = new HashSet<string>(StringComparer.Ordinal);
        foreach (var claim in claims)
        {
            var name = RolesAttribute(claim);
            wanted.Add(name);
            var config = new Dictionary<string, string>
            {
                ["user.attribute"] = name,
                ["claim.name"] = name,
                ["multivalued"] = "true",
                ["jsonType.label"] = "String",
                ["id.token.claim"] = "true",
                ["access.token.claim"] = "false",
                ["userinfo.token.claim"] = "false",
                ["introspection.token.claim"] = "false",
            };
            var representation = new Dictionary<string, object?>
            {
                ["name"] = name,
                ["protocol"] = "openid-connect",
                ["protocolMapper"] = ClientAttributeMapper,
                ["config"] = config,
            };
            if (!existing.TryGetValue(name, out var current))
            {
                using var created = await SendAsync(token, HttpMethod.Post, mappersPath, representation, cancellationToken);
                EnsureSuccess(created, $"create the mapper '{name}' of the client '{clientId}'");
            }
            else if (current.GetProperty("protocolMapper").GetString() != ClientAttributeMapper || !ConfigEquals(current, config))
            {
                representation["id"] = current.GetProperty("id").GetString();
                using var updated = await SendAsync(token, HttpMethod.Put, $"{mappersPath}/{representation["id"]}", representation, cancellationToken);
                EnsureSuccess(updated, $"update the mapper '{name}' of the client '{clientId}'");
            }
        }

        foreach (var (name, mapper) in existing.Where(pair => pair.Key.StartsWith(RolesMapperPrefix, StringComparison.Ordinal) && !wanted.Contains(pair.Key)))
        {
            using var deleted = await SendAsync(token, HttpMethod.Delete, $"{mappersPath}/{mapper.GetProperty("id").GetString()}", null, cancellationToken);
            EnsureSuccess(deleted, $"delete the mapper '{name}' of the client '{clientId}'");
        }
    }

    private static bool ConfigEquals(JsonElement mapper, Dictionary<string, string> desired)
    {
        var count = 0;
        if (mapper.TryGetProperty("config", out var config) && config.ValueKind == JsonValueKind.Object)
        {
            foreach (var entry in config.EnumerateObject())
            {
                var value = entry.Value.ValueKind == JsonValueKind.String ? entry.Value.GetString() : entry.Value.GetRawText();
                if (!desired.TryGetValue(entry.Name, out var expected) || expected != value)
                {
                    return false;
                }

                count++;
            }
        }

        return count == desired.Count;
    }

    private async Task<string> ReadMetadataAsync(string alias, Uri address, CancellationToken cancellationToken)
    {
        using var response = await http.GetAsync(address, cancellationToken);
        EnsureSuccess(response, $"read the metadata of '{alias}'");
        return await response.Content.ReadAsStringAsync(cancellationToken);
    }

    private async Task<Dictionary<string, string>> ReadDiscoveryAsync(RealmBrokeredProvider provider, CancellationToken cancellationToken)
    {
        var step = $"read the discovery document of '{provider.Alias}'";
        var address = new Uri(provider.Issuer!.AbsoluteUri.TrimEnd('/') + "/.well-known/openid-configuration");
        using var response = await http.GetAsync(address, cancellationToken);
        EnsureSuccess(response, step);
        var document = await response.Content.ReadFromJsonAsync<JsonElement>(cancellationToken);

        var endpoints = new Dictionary<string, string>();
        foreach (var name in new[] { "authorization_endpoint", "token_endpoint", "jwks_uri" })
        {
            endpoints[name] = RequiredString(document, name, step);
        }

        foreach (var name in new[] { "userinfo_endpoint", "end_session_endpoint" })
        {
            if (document.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String)
            {
                endpoints[name] = value.GetString()!;
            }
        }

        return endpoints;
    }

    private static string RequiredString(JsonElement document, string name, string step) =>
        document.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()!
            : throw new InvalidOperationException($"The identity provider step '{step}' found no '{name}'.");

    private async Task SyncProvidersAsync(
        string token,
        string realmPath,
        List<ProviderSource> providers,
        CancellationToken cancellationToken)
    {
        using var listed = await SendAsync(token, HttpMethod.Get, $"{realmPath}/identity-provider/instances", null, cancellationToken);
        EnsureSuccess(listed, "list the identity providers");
        var existing = new List<string>();
        foreach (var instance in (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray())
        {
            var alias = instance.GetProperty("alias").GetString()!;
            if (alias.StartsWith(ProviderAliasPrefix, StringComparison.Ordinal) || alias.StartsWith(SamlProviderAliasPrefix, StringComparison.Ordinal))
            {
                existing.Add(alias);
            }
        }

        foreach (var (provider, endpoints, metadata) in providers)
        {
            var instancePath = $"{realmPath}/identity-provider/instances/{Uri.EscapeDataString(provider.Alias)}";
            var representation = metadata is null
                ? ProviderRepresentation(provider, endpoints)
                : SamlProviderRepresentation(provider, await ImportMetadataAsync(token, realmPath, provider.Alias, metadata, cancellationToken));
            if (existing.Contains(provider.Alias))
            {
                using var updated = await SendAsync(token, HttpMethod.Put, instancePath, representation, cancellationToken);
                EnsureSuccess(updated, $"update the identity provider '{provider.Alias}'");
            }
            else
            {
                using var created = await SendAsync(
                    token, HttpMethod.Post, $"{realmPath}/identity-provider/instances", representation, cancellationToken);
                EnsureSuccess(created, $"create the identity provider '{provider.Alias}'");
            }

            await SyncMappersAsync(token, instancePath, provider, cancellationToken);
        }

        var desired = providers.Select(entry => entry.Provider.Alias).ToHashSet(StringComparer.Ordinal);
        foreach (var alias in existing.Where(alias => !desired.Contains(alias)))
        {
            // Keycloak removes only the users' links to the provider, so the users stay.
            using var deleted = await SendAsync(
                token, HttpMethod.Delete, $"{realmPath}/identity-provider/instances/{Uri.EscapeDataString(alias)}", null, cancellationToken);
            EnsureSuccess(deleted, $"delete the identity provider '{alias}'");
        }
    }

    /// <summary>
    /// Writes the label of each provider as a realm text of each platform locale when the stored text differs, and removes the
    /// texts with a key that starts with <see cref="LabelKeyPrefix"/> and that no provider wants.
    /// </summary>
    private async Task SyncLabelsAsync(string token, string realmPath, IReadOnlyList<RealmBrokeredProvider> providers, CancellationToken cancellationToken)
    {
        foreach (var locale in PlatformLocales.All)
        {
            var localePath = $"{realmPath}/localization/{Uri.EscapeDataString(locale)}";
            using var listed = await SendAsync(token, HttpMethod.Get, localePath, null, cancellationToken);
            EnsureSuccess(listed, $"list the texts in '{locale}'");
            var stored = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var property in (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateObject())
            {
                if (property.Name.StartsWith(LabelKeyPrefix, StringComparison.Ordinal) && property.Value.ValueKind == JsonValueKind.String)
                {
                    stored[property.Name] = property.Value.GetString()!;
                }
            }

            var desired = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var provider in providers)
            {
                if (provider.Labels is { Count: > 0 } labels && labels.TryGetValue(locale, out var label))
                {
                    desired[LabelKey(provider.Alias)] = label;
                }
            }

            foreach (var (key, label) in desired)
            {
                if (stored.TryGetValue(key, out var current) && current == label)
                {
                    continue;
                }

                using var written = await SendAsync(
                    token, HttpMethod.Put, $"{localePath}/{Uri.EscapeDataString(key)}", label, cancellationToken);
                EnsureSuccess(written, $"write the label of '{key[LabelKeyPrefix.Length..]}' in '{locale}'");
            }

            foreach (var key in stored.Keys.Where(key => !desired.ContainsKey(key)))
            {
                using var deleted = await SendAsync(token, HttpMethod.Delete, $"{localePath}/{Uri.EscapeDataString(key)}", null, cancellationToken);
                EnsureSuccess(deleted, $"delete the label of '{key[LabelKeyPrefix.Length..]}' in '{locale}'");
            }
        }
    }

    /// <summary>Has Keycloak read the SAML metadata and return the provider config that it makes of it.</summary>
    private async Task<Dictionary<string, string>> ImportMetadataAsync(
        string token, string realmPath, string alias, string metadata, CancellationToken cancellationToken)
    {
        using var content = new MultipartFormDataContent
        {
            { new StringContent("saml"), "providerId" },
            { new StringContent(metadata, Encoding.UTF8, "application/xml"), "file", "metadata.xml" },
        };
        using var response = await SendAsync(token, HttpMethod.Post, $"{realmPath}/identity-provider/import-config", content, cancellationToken);
        EnsureSuccess(response, $"import the metadata of '{alias}'");
        return await response.Content.ReadFromJsonAsync<Dictionary<string, string>>(cancellationToken)
            ?? throw new InvalidOperationException($"The identity provider step 'import the metadata of '{alias}'' found no config.");
    }

    private static Dictionary<string, object?> SamlProviderRepresentation(RealmBrokeredProvider provider, Dictionary<string, string> imported)
    {
        var config = new Dictionary<string, string>(imported, StringComparer.Ordinal)
        {
            ["wantAuthnRequestsSigned"] = "true",
            ["signatureAlgorithm"] = "RSA_SHA256",
            ["xmlSigKeyInfoKeyNameTransformer"] = "KEY_ID",
            ["nameIDPolicyFormat"] = "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent",
            ["principalType"] = "SUBJECT",
            ["syncMode"] = "FORCE",
        };
        var representation = new Dictionary<string, object?>
        {
            ["alias"] = provider.Alias,
            ["providerId"] = "saml",
            ["enabled"] = true,
            ["trustEmail"] = false,
            ["storeToken"] = false,
            ["firstBrokerLoginFlowAlias"] = FirstLoginFlowAlias,
            ["config"] = config,
        };
        if (provider.Labels is { Count: > 0 })
        {
            representation["displayName"] = "${" + LabelKey(provider.Alias) + "}";
        }

        return representation;
    }

    private static Dictionary<string, object?> ProviderRepresentation(RealmBrokeredProvider provider, Dictionary<string, string> endpoints)
    {
        var config = new Dictionary<string, string>
        {
            ["issuer"] = provider.Issuer!.AbsoluteUri,
            ["authorizationUrl"] = endpoints["authorization_endpoint"],
            ["tokenUrl"] = endpoints["token_endpoint"],
            ["jwksUrl"] = endpoints["jwks_uri"],
            ["useJwksUrl"] = "true",
            ["validateSignature"] = "true",
            ["clientId"] = provider.ClientId!,
            ["clientSecret"] = provider.ClientSecret!,
            ["clientAuthMethod"] = "client_secret_post",
            ["defaultScope"] = "openid profile email",
            ["syncMode"] = "FORCE",
            ["pkceEnabled"] = "true",
            ["pkceMethod"] = "S256",
        };
        if (endpoints.TryGetValue("userinfo_endpoint", out var userInfo))
        {
            config["userInfoUrl"] = userInfo;
        }

        if (endpoints.TryGetValue("end_session_endpoint", out var logout))
        {
            config["logoutUrl"] = logout;
        }

        var representation = new Dictionary<string, object?>
        {
            ["alias"] = provider.Alias,
            ["providerId"] = "oidc",
            ["enabled"] = true,
            ["trustEmail"] = false,
            ["storeToken"] = false,
            ["firstBrokerLoginFlowAlias"] = FirstLoginFlowAlias,
            ["config"] = config,
        };
        if (provider.Labels is { Count: > 0 })
        {
            representation["displayName"] = "${" + LabelKey(provider.Alias) + "}";
        }

        return representation;
    }

    /// <summary>Adds or updates the provider's mappers by name and removes every other mapper of the provider.</summary>
    private async Task SyncMappersAsync(string token, string instancePath, RealmBrokeredProvider provider, CancellationToken cancellationToken)
    {
        var saml = provider.Metadata is not null;
        (string Type, Dictionary<string, string> Config) Attribute(string claim, string attribute) =>
            saml ? SamlAttributeMapper(claim, attribute) : AttributeMapper(claim, attribute);

        var desired = new Dictionary<string, (string Type, Dictionary<string, string> Config)>(StringComparer.Ordinal)
        {
            ["display name"] = Attribute(provider.DisplayNameClaim, "firstName"),
            ["email"] = Attribute(provider.EmailClaim, "email"),
            ["locale"] = Attribute(provider.LocaleClaim, "locale"),
            // Set once, when the user is created. Keycloak lowercases the username.
            [UsernameMapperName] = saml
                ? (SamlUsernameMapper, new Dictionary<string, string>
                {
                    ["syncMode"] = "IMPORT",
                    ["template"] = "${ALIAS}.${NAMEID}",
                    ["target"] = "LOCAL",
                })
                : (UsernameMapper, new Dictionary<string, string>
                {
                    ["syncMode"] = "IMPORT",
                    ["template"] = "${ALIAS}.${CLAIM.sub}",
                    ["target"] = "LOCAL",
                }),
        };
        if (!saml)
        {
            // Copies the upstream acr into the session note "acr", whatever its value, for the site client's acr mapper to read.
            desired[AcrMapperName] = (AcrNoteMapper, new Dictionary<string, string>
            {
                ["syncMode"] = "FORCE",
                ["claims"] = """[{"key":"acr","value":".*"}]""",
                ["are.claim.values.regex"] = "true",
            });
        }

        foreach (var claim in provider.RolesClaims)
        {
            desired[$"roles {claim}"] = Attribute(claim, RolesAttribute(claim));
        }

        using var listed = await SendAsync(token, HttpMethod.Get, $"{instancePath}/mappers", null, cancellationToken);
        EnsureSuccess(listed, $"list the mappers of '{provider.Alias}'");
        var existing = new Dictionary<string, string>(StringComparer.Ordinal);
        var stale = new List<(string Name, string Id)>();
        foreach (var mapper in (await listed.Content.ReadFromJsonAsync<JsonElement>(cancellationToken)).EnumerateArray())
        {
            var name = mapper.GetProperty("name").GetString()!;
            var id = mapper.GetProperty("id").GetString()!;
            if (desired.ContainsKey(name) && !existing.ContainsKey(name))
            {
                existing[name] = id;
            }
            else
            {
                stale.Add((name, id));
            }
        }

        foreach (var (name, (type, config)) in desired)
        {
            var representation = new Dictionary<string, object?>
            {
                ["name"] = name,
                ["identityProviderAlias"] = provider.Alias,
                ["identityProviderMapper"] = type,
                ["config"] = config,
            };
            if (existing.TryGetValue(name, out var id))
            {
                representation["id"] = id;
                using var updated = await SendAsync(token, HttpMethod.Put, $"{instancePath}/mappers/{id}", representation, cancellationToken);
                EnsureSuccess(updated, $"update the mapper '{name}' of '{provider.Alias}'");
            }
            else
            {
                using var created = await SendAsync(token, HttpMethod.Post, $"{instancePath}/mappers", representation, cancellationToken);
                EnsureSuccess(created, $"create the mapper '{name}' of '{provider.Alias}'");
            }
        }

        foreach (var (name, id) in stale)
        {
            using var deleted = await SendAsync(token, HttpMethod.Delete, $"{instancePath}/mappers/{id}", null, cancellationToken);
            EnsureSuccess(deleted, $"delete the mapper '{name}' of '{provider.Alias}'");
        }
    }

    private static (string Type, Dictionary<string, string> Config) AttributeMapper(string claim, string attribute) =>
        (UserAttributeMapper, new Dictionary<string, string>
        {
            ["syncMode"] = "FORCE",
            ["claim"] = claim,
            ["user.attribute"] = attribute,
        });

    private static (string Type, Dictionary<string, string> Config) SamlAttributeMapper(string claim, string attribute) =>
        (SamlUserAttributeMapper, new Dictionary<string, string>
        {
            ["syncMode"] = "FORCE",
            ["attribute.name"] = claim,
            ["user.attribute"] = attribute,
        });

    internal async Task<HttpResponseMessage> SendAsync(string token, HttpMethod method, string path, object? body, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(method, new Uri(baseAddress, path));
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        if (body is string text)
        {
            request.Content = new StringContent(text, Encoding.UTF8, "text/plain");
        }
        else if (body is HttpContent content)
        {
            request.Content = content;
        }
        else if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }

        return await http.SendAsync(request, cancellationToken);
    }

    internal static void EnsureSuccess(HttpResponseMessage response, string step)
    {
        if (!response.IsSuccessStatusCode)
        {
            var message = $"The identity provider step '{step}' failed with status {(int)response.StatusCode}.";
            throw response.StatusCode == HttpStatusCode.Conflict
                ? new ConflictException(message)
                : new InvalidOperationException(message);
        }
    }

    private sealed record ProviderSource(RealmBrokeredProvider Provider, Dictionary<string, string> Endpoints, string? Metadata);

    private sealed class ConflictException(string message) : InvalidOperationException(message);
}

/// <summary>An outside MCP client of a realm. <c>Name</c> is the client's name in the realm, or <c>null</c> when it has none.</summary>
public sealed record RealmOutsideClient(string Id, string ClientId, string? Name, bool Enabled);
