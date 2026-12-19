# Axis's identity provider

Axis ships an identity provider of its own, so people sign in on one standard Axis page, whatever
identity provider their organization uses. Each application declares how its people sign in, each
site picks from that, and the tenant's platform sign-in says how people reach the pages that belong to
no site. This page covers the realm of each tenant, the `identityProvider` resource, sign-in per site
and for the platform, how activation keeps the realm in step, the Axis theme, and Axis's Keycloak provider. The reasons are in
[D99](../decisions/d99-axis-ships-its-own-identity-provider.md) and
[D100](../decisions/d100-identity-providers-per-application-and-sign-in-per-site.md). Accounts, roles
that an administrator gives and the users page are in [user administration](user-administration.md).

## What it is

Axis's identity provider stands between the server and the identity providers of the organizations
that use Axis.

- Axis's identity provider is Keycloak with the Axis theme. Every installation runs it beside the
  server and the worker.
- The server is the confidential OIDC client of the
  [sign-in flow](security.md#sign-in-flow), and the session stays on the server. Each tenant's `Oidc`
  block points at that tenant's realm in Axis's identity provider, and nowhere else.
- The realm brokers to the identity providers that the tenant's applications declare. A person of an
  organization that uses Microsoft Entra ID clicks "Continue with Microsoft" on the Axis page, signs in
  there, and comes back through Axis's identity provider to Axis.
- A tenant's `Oidc` block can also point at an identity provider that runs outside Axis, as
  [sign-in settings](security.md#sign-in-settings) describe, such as a tenant restored with its
  archive's own sign-in, see [tenant restore](tenant-backup-and-restore.md#tenant-restore).
  `tenant create` always points it at the tenant's realm.

## Realms

Each tenant has one realm of its own, named after the tenant id, with a client for its platform
sign-in. Tenants share nothing in it, as they share no database. `tenant create` makes it, see
[keeping the realm in step](#keeping-the-realm-in-step).

- **Sessions.** The realm's sessions last at most 8 hours, the lifetime of Axis's session, see
  [session lifetimes](security.md#session-lifetimes-and-re-authentication).
- **Account rules.** The realm holds the account rules of [accounts](user-administration.md#accounts):
  an authenticator code at every sign-in, passwords of 12 to 128 characters that are not on the
  breached-password list, a wait after 5 failed sign-ins, a password reset link of 30 minutes and no
  self-registration.
- **Themes.** The realm's login theme is the Axis theme `axis`, and so is its email theme, see
  [theme](#theme).
- **Contents.** The realm also has its people, its brokered identity providers, a client for each
  site and the agent host's client `axis-agent`.
- **Display name.** Every sign-in page shows the realm's display name, the organization's name, above
  its card, and Axis while the realm has none, see [theme](#theme). `tenant create` gives the realm no
  display name. Every rerun clears the display name, even an organization's name set in the realm by
  hand, so the pages show Axis.
- **MCP sign-in.** The realm holds what an outside MCP client needs to sign a person in: the client
  scope `axis:authoring`, whose audiences are the `/mcp` URLs of the tenant's hosts, a client policy
  that requires PKCE of every public client, access tokens of 5 minutes and refresh tokens that work
  once. The rules are in [sign-in](mcp-server.md#sign-in). The agent host's client `axis-agent` can
  trade a person's token for one with the same audience, see
  [keeping the realm in step](#keeping-the-realm-in-step).
- **Preview tenants.** A preview tenant has no realm. It signs people in through its main tenant's
  realm, see [preview tenants](#preview-tenants).

## Identity provider resource

An `identityProvider` resource declares one way for the application's people to sign in. It is part
of the release, so Studio edits it, with the [identity provider editor](studio-editors-by-kind.md#identity-provider-editor) of Studio, and test
scenarios check it.

```json
{
  "id": "5d0b8c1e-2f4a-4b6c-9d8e-7a1b2c3d4e51",
  "kind": "identityProvider",
  "name": "company",
  "formatVersion": 1,
  "type": "oidc",
  "label": { "textKey": "signIn.company" },
  "issuer": { "binding": "CompanyIssuer" },
  "clientId": { "binding": "CompanyClientId" },
  "clientSecret": { "binding": "CompanyClientSecret" },
  "claims": { "displayName": "name", "email": "email", "locale": "locale" },
  "roles": {
    "claim": "groups",
    "values": {
      "purchasing-managers": "manager",
      "finance": "finance-reviewer"
    }
  }
}
```

- **`type`:**
  - `accounts`: accounts that the realm holds, see [accounts](user-administration.md#accounts). It has
    no `label`, bindings or `claims`, because the account form is its sign-in. An application has at
    most one.
  - `oidc`: a provider that the realm brokers to over OpenID Connect. `issuer` is a `url` binding, the
    address its discovery document is found at. `clientId` is a `secret` binding. The client
    credential is either `clientSecret` or `clientKey`, a `secret` binding with a private key for
    `private_key_jwt`, as many national providers require.
  - `saml`: a provider that the realm brokers to over SAML 2.0. `metadata` is a `url` binding, the
    address of the provider's metadata. The realm signs its requests with a key of its own and
    publishes its own metadata for the organization to register.
- **`label`:** the name of the provider on the "Continue with" button, such as "Example Company", as a
  text key of the application. The sign-in page adds "Continue with" in the person's language.
  Activation writes it to the realm in every platform locale, see
  [keeping the realm in step](#keeping-the-realm-in-step).
- **`claims`:** the claims that give the display name, the email and the locale, by default `name`,
  `email` and `locale`. The realm links a person to the provider by the provider's own subject, and the
  user id that Axis keeps is always the realm's `sub`, see [users](#users).
- **`roles`:** how the provider's claims give the application's roles. `claim` names the claim, by
  default `roles`. `values` maps a claim value to a role. Without `values`, a claim value gives the role
  of the same name, as the roles claim does, see [claim values](roles-and-policies.md). A value that
  gives no declared role is ignored.
- **`acr`:** optional, the assurance levels the provider must sign the person in at. A sign-in that
  starts on a site asks for the levels of all the site's providers as `acr_values`. At the callback, the
  server compares the upstream `acr`, which the token carries as `identity_provider_acr`, with the list
  of the provider that signed the person in, and refuses a token whose `acr` is missing or not in it.
  Account and platform-page sign-ins do not check it.

### Checks

These are compile errors, see [diagnostic codes](diagnostic-codes.md).

| Problem                                                                                                                                                                                                                                            | Code      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| An unknown `type`                                                                                                                                                                                                                                  | `AXC0284` |
| A missing binding: an `oidc` provider needs `issuer`, `clientId` and `clientSecret` or `clientKey`, and a `saml` provider needs `metadata`                                                                                                          | `AXC0286` |
| A binding of the wrong kind, as below                                                                                                                                                                                                              | `AXC0285` |
| A role in `values` that the application does not declare                                                                                                                                                                                           | `AXC0287` |
| A second `accounts` provider                                                                                                                                                                                                                       | `AXC0288` |
| A `label` text key that no locale has, as for any other label                                                                                                                                                                                      | `AXC0028` |
| What a type does not take, refused by the schema: a `label`, bindings or `claims` on `accounts`, a `metadata` on `oidc`, an `issuer` or client binding on `saml`, and both `clientSecret` and `clientKey`. The schema also requires a `label` for `oidc` and `saml` | `AXC0004` |
| An identity provider in a module, which holds no bindings                                                                                                                                                                                          | `AXC0202` |
| A site's `signIn` entry that names no provider, see [sites and sign-in](#sites-and-sign-in)                                                                                                                                                        | `AXC0289` |

No resource declares the kind of a binding, so the compiler compares uses: a provider's binding name
that the application also uses as another kind, ignoring letter case, is `AXC0285`. The other uses are
a connector's `baseUrl` (`url`) and `auth` (`secret`, except the `tokenUrl` of an `oauth2` auth, which
is `url`), the manifest's `fileStorage` (`storage`) and the bindings of other providers. A clash with a
package operation's binding shows up at activation.

### Where the resource is read

Only activation and sign-in read an identity provider, and Studio edits it.

- **Activation** checks the bindings of `oidc` and `saml` providers against the tenant's, and refuses
  providers that would split a person into two users, see [users](#users). It plans the realm it wants
  and updates the realm, through `Axis.Admin` and the server's startup activation, see
  [keeping the realm in step](#keeping-the-realm-in-step).
- **The realm's sign-in page** shows each `oidc` and `saml` provider's `label`.
- **Sign-in.** A sign-in that starts on a site page reads the providers the site allows, see
  [sites and sign-in](#sites-and-sign-in). The callback refuses a provider that the site does not allow,
  and a token whose `acr` the provider's list does not accept.
- **Studio.** Studio's blank application creates an `accounts` provider, and New resource creates more
  from an `accounts` starter. Studio edits the kind with the identity provider editor, which does not
  show a binding's value, and a site's `signIn` with a picker of the application's providers.

## Sites and sign-in

A site says which of its application's providers may sign people in to it, and a sign-in that starts on
the site goes through a realm client of that site's own, so the realm shows only those providers and
the server checks the answer again.

- **`signIn`:** a site lists the providers it allows, by name, as `"signIn": ["company"]`. A site with
  no `signIn` allows all of its application's providers. A sign-in that starts on the site reads it, see
  **A client for each site** below.
  - Names are compared ignoring letter case. The list has at least one entry and no repeated entry, or
    it is `AXC0004`. To allow every provider, leave `signIn` out.
  - An entry that names no provider of the application is `AXC0289`, at `/signIn/{i}` of the site file.
  - An application with sites and no provider is `AXC0290`, at the root of each site file. The samples
    and the application that Studio creates each declare an `accounts` provider for this.
  - A name that matches a provider file that failed the schema is not reported again, and such a file
    also prevents `AXC0290`.
  - The compiled site carries the providers it allows.
- **A client for each site:** activation gives each site a client of the tenant's realm. A sign-in
  starts for the site that `returnUrl` opens, through that site's client `site-<path>`, and the realm's
  page shows only that site's providers, see [how the theme is built](#how-the-theme-is-built). The
  server reads the first segment of `returnUrl` and looks for an active site with that path. With one
  provider and no accounts, the server adds `kc_idp_hint=<alias>`, so the realm sends the person
  straight to it. The server redeems the code as the site client, with the secret that derives from the
  platform client's secret, and refuses an ID token whose `aud`, or `azp` when present, is not the
  client that started the sign-in. A preview tenant, a tenant without realm details and a `fapi2`
  tenant keep the platform client `axis`, and so does a `returnUrl` that opens no site.
- **The callback checks again:** for a sign-in that started on a site, the callback rebuilds the site's
  allowed providers from the active release, with the site path saved in the sign-in state. It reads
  the `identity_provider` claim of the ID token, where no claim means the `accounts` provider. It
  refuses the token as `providerNotAllowed` when the site does not allow that provider, or when the site
  is no longer active, see [sign-in audit](security.md#sign-in-audit). The realm's page is not the
  control, and a `kc_idp_hint` does not get around the check. The check runs after the token checks and
  before the platform sign-in check.
- **The callback checks the `acr`:** right after the provider check, when the site's application gives
  the provider that signed the person in an `acr` list, the callback reads the token's
  `identity_provider_acr`. It refuses the token as `acrNotAccepted` when the claim is missing or not in
  the list. A site's providers that share an alias add their lists together, and a provider without a
  list adds no check. The request asks for the levels of all the site's providers as `acr_values`,
  because the server does not know which provider the person picks. The realm does not forward
  `acr_values` to the upstream provider, so the callback check is the control.
- **Sign-in once:** a person signed in through a provider at the realm opens another site that allows it
  without being asked again. A site that does not allow it asks the person to sign in with one it does.
  - The session row holds the alias of the provider that signed the person in, from the ID token's
    `identity_provider` claim. A sign-in through accounts holds none, and a row with none counts as
    accounts.
  - `GET /api/sites/{path}` and the texts and pages under it answer `401` for a session whose provider
    the site does not allow. The answer comes after the `401` for no session and before the `404` for an
    unknown path, and the SPA then shows its sign-in card. `GET /api/sites`, the list, holds only the
    sites that allow the session's provider, so the home page shows no site the person cannot open.
  - A sign-in for a site adds `prompt=login` when the browser holds a session that the site refuses, so
    the realm asks for credentials and does not sign the person in again through the refused provider.
  - A tenant without site clients checks and filters nothing, as its tokens carry no
    `identity_provider` claim.
  - The `/api/apps/{app}` data endpoints do not check the provider, because they belong to an
    application, which can have several sites with different sign-in.
- **A host of its own:** `tenant host add <id> <host> --site <path>` gives a tenant host to one site,
  see [hosts](tenant-setting-commands.md#hosts). The `configuration` tenant source gives a host to a
  site with `Tenants:{id}:SiteHosts`, see [host settings](host-settings.md#tenancy-settings).
  - That host serves only the site: the SPA at `/` and at the site's pages, except under the paths the
    platform keeps for itself (`/health`, `/assets`, `/studio`, `/account`, `/users` and `/licences`),
    the web root's static files, sign-in (`/api/auth/*`), `GET /api/me`, the SPA shell's `/api/site`,
    `/api/texts/{locale}` and `/api/about`, `/api/sites/{path}` and below for that site, and
    `/api/apps/{app}` for the site's application. Everything else is a `404` problem there, such as
    `/api/sites`, other sites and applications, Studio, the users page, the account page, the licences
    page and `/api/me/sessions`. The refusal comes before authentication, so it renews no session.
  - **Table views and columns.** That host also serves `/api/me/tables/{key}` and the routes under
    it for keys that start with `site.{its site's path}.`, see [table views and columns](frontend.md#table-views-and-columns).
    Any other key is a `404` problem there, before authentication.
  - `GET /api/site` names the host's site in `hostSite`, and `null` on a host that belongs to no site.
    The SPA shows that site at `/` and its pages at `/{page}`, so a page opens at
    `shop.example.test/orders`, and every link it builds has no path prefix. The SPA then has no Studio,
    account or users routes, so those addresses show the not-found page.
  - A session stays on the host that made it. A person signs in separately on the site's host and on
    the tenant's other hosts, see [the session](security.md#the-session).
  - The tenant's other hosts redirect the site's path and anything below it with `302` to the same path
    and query on the site's host, without the site's path (`/shop/orders` becomes `/orders`), so the
    site has one origin and the old address of a page reaches it. The site's API under `/api` still
    answers on the other hosts.
  - A site for people outside the organization, such as citizens or customers, should get a host of its
    own. Sites that share a host share an origin, so a script that runs in one could act in the other
    for a person signed in to both.

## Platform sign-in

The home page, Studio, the operator console, the account page and the users page belong to no site.
The tenant's platform sign-in, which `tenant sign-in set` stores in the tenant directory, says which
providers they accept.

- **Setting it.** `tenant sign-in set <id>` sets it, with `--accounts true|false` and one
  `--provider <name>` for each brokered provider, each given its type and bindings as an
  `identityProvider` resource names them, see
  [sign-in settings](tenant-setting-commands.md#sign-in-settings). It then brings the tenant's realm in
  step, see [platform sign-in](tenant-setting-commands.md#platform-sign-in), and every activation keeps
  the platform sign-in's providers in the realm, see
  [keeping the realm in step](#keeping-the-realm-in-step). A change reaches the server at the next
  refresh of the tenant directory, like any other sign-in setting.
- **A new tenant.** `tenant create` and `tenant restore` set accounts on, so a new tenant can sign in
  its first administrator before any application is published, see
  [the first administrator](user-administration.md#the-first-administrator).
- **Platform roles.** The author, publisher, developer, operator and administrator roles are roles claim values of
  the platform sign-in, mapped as `roles` maps them, or roles that the users page gives.
- **The callback's check.** The sign-in callback of a platform page reads the stored platform sign-in.
  It refuses a provider that the platform sign-in does not accept, and an account sign-in when accounts
  are off. The refused callback writes `session.signInRefused` with the reason `providerNotAccepted`,
  see [sign-in audit](security.md#sign-in-audit). A provider matches the `identity_provider` claim of
  the ID token by its alias: `oidc-` and the lower-case issuer binding, or `saml-` and the lower-case
  metadata binding. A token with no `identity_provider` claim is an account sign-in.
- **Sites on the tenant's host.** On the tenant's host, the callback also accepts a provider, or
  accounts, that an active site on that host allows, so the home page's sign-in accepts the providers
  of the sites that share the host. A site shares the tenant's host when it has no host of its own, and
  a provider that only a site with its own host allows is still refused there. A sign-in accepted only
  through a site maps no platform roles, so it opens no Studio, operator console or users page, and it
  keeps the roles that the tenant's roles claim gives. The realm's sign-in page for the `axis` client is
  not narrowed, as that client has no `axis.accounts` attribute, so it shows every provider of the realm
  and the callback is the control. After sign-in the home page lists only the sites that allow the
  provider the person used.
- **Mapped roles.** For an accepted provider, the callback reads the values of the ID token claim
  `axis_roles_<roles claim>`, the user attribute that the realm sync writes for each roles claim. It
  maps each value to author, publisher, developer, operator or administrator, and gives the role names that
  `Studio:AuthorRole`, `Studio:PublisherRole`, `Studio:DeveloperRole`, `Console:OperatorRole` and
  `Users:AdministratorRole` set. The session keeps the roles that the tenant's roles claim gives, which include the roles of the
  users page, and the mapped roles are added. The claims come from the `axis` client's token, which the
  realm sync sets up.
- **No platform sign-in.** A tenant with accounts off and no provider stored has no platform sign-in.
  It accepts every sign-in and takes roles as the tenant's roles claim gives them. So does a tenant of
  the `configuration` source. A preview tenant uses its main tenant's platform sign-in.

## Users

A person is one user of the tenant's realm, and Axis takes care that one person never becomes two
users, nor two people one.

- **The user id is the realm's `sub`.** The issuer is always the tenant's realm, so a user is one realm
  user.
- **One provider per binding:** the realm holds one brokered provider for each set of bindings. Two
  applications whose providers name the same bindings use the same provider in the realm, and the
  platform sign-in shares it too, so a person is one user across the tenant.
  - Activation gives each `oidc` provider the alias `oidc-` and its lower-case issuer binding, and each
    `saml` provider the alias `saml-` and its lower-case metadata binding. It compares binding names
    ignoring letter case and reads the providers of the tenant's other active releases.
  - Two `oidc` providers that name the same issuer binding with other client bindings fail activation,
    because the same person would become two users. Two `oidc` or `saml` providers with the same
    bindings and other `claims` fail too. Both are `AXC0291`, reported before provisioning at
    `/issuer/binding` or `/claims` of the provider that is activated. `saml` providers that name the
    same metadata binding share one provider.
  - The platform sign-in's `oidc` and `saml` providers join the plan as one more member, so a platform
    provider that names the same bindings as an application's provider uses its `oidc-` or `saml-`
    provider. Activation refuses an application provider that clashes with a stored platform provider,
    and the message names the platform sign-in. `tenant sign-in set` refuses a platform provider that
    clashes with an active release's provider, or with another platform provider, before it stores
    anything, see [platform sign-in](tenant-setting-commands.md#platform-sign-in).
- **No automatic linking:** a person who signs in through two providers is two users, even when both
  give the same email. The realm never links them by email, because another provider's email is not
  proof of who signed in.
  - Every `oidc-` and `saml-` provider uses the realm's own first-login flow `axis first login`. Its
    first step denies access and is off when `tenant create` adds it, and a rerun keeps it as it is. Its
    second step creates a new user, so the realm never shows an "account already exists, link it?" page.
  - A brokered user's username is the provider's alias, a dot and the person's subject, such as
    `oidc-companyissuer.<sub>`, or for a `saml` provider its alias, a dot and the NameID, such as
    `saml-agencymetadata.<NameID>`, so two providers never clash on a username.
  - The realm allows two users to share an email.
- **Roles:** at sign-in the session gets, for each active application, the roles that the provider's
  `roles` mapping gives, kept by application id. A provider matches when its alias equals the sign-in's
  `identity_provider` claim, and an application with several matching providers gets the union of their
  roles. A role mapped in one application grants nothing in another, and an account sign-in gets no
  mapped roles. The roles claim of the tenant gives roles to every application, and the roles that the
  [users page](user-administration.md#roles) gives join them. Studio, the console and the users page
  check the roles claim and platform roles only, and platform roles come from the
  [platform sign-in](#platform-sign-in).

## Keeping the realm in step

`Axis.Admin` creates each tenant's realm, and activation, the host commands and the sign-in commands
keep it matching what the tenant's releases and settings declare. Only `Axis.Admin` holds the identity
provider's admin rights over every realm, from the `IdentityProvider` settings of its own, see
[administration](administration.md#settings).

- **Created by `Axis.Admin`:** `tenant create` and `tenant restore` create the tenant's realm, its
  platform client `axis`, two clients that Axis's hosts use to change the realm: `axis-activation`
  for activation, with rights over the realm's providers and clients and `manage-realm` for the
  providers' label texts, which Keycloak requires for realm texts and which also covers every realm
  setting, and `axis-users` for the users page, with rights over its users and groups only, and the agent host's
  client `axis-agent`. It stores their secrets and the platform client's secret encrypted in the
  tenant directory and points the tenant's `Oidc` block at the realm. A rerun keeps each secret.
  It also:
  - makes the built-in client scope `kc-admin-api` a default scope of `axis-activation` and
    `axis-users`. Keycloak 26.8.2 and later refuse a token on its admin API unless the token names
    the realm's admin API in its audience, and this scope adds it. A realm made before the upgrade to
    26.8.2 gets the scope from [`migrate`](administration.md#migrate), because its clients cannot reach the
    admin API until then. `tenant create` cannot run again for an active tenant.
  - makes `axis-agent` a confidential client that can do one thing, standard token exchange
    ([RFC 8693](https://www.rfc-editor.org/rfc/rfc8693)), where it trades a person's token for a new
    token for that person. It cannot sign people in, use the password flow or act as a service account,
    needs no consent and has no roles. Its full scope is off, so the `/mcp` URL that the scope
    `axis:authoring` puts into the token is the exchanged token's only audience, and a request for any
    other audience is refused. An exchange asks for the scope and sends no `audience` parameter,
    because the parameter takes only client ids. The exchanged token's subject is the person, and the
    MCP server takes it like any other client's token, see [sign-in](mcp-server.md#sign-in). An
    exchange can return a refresh token, which stops working when the person's realm session ends.
    `axis:authoring` is its only optional scope. The access token of `axis` names `axis-agent` in its
    audience, through the mapper `axis-agent audience`, so a person's Studio sign-in can be exchanged.
    The mapper is created and corrected on every run, because a client update does not change mappers;
  - turns off Keycloak's account console client `account-console` and removes `manage-account` from the
    realm's default roles, because Axis's [account page](platform-pages.md#account-page) replaces it.
    The older `account` client stays, as Keycloak's application-initiated actions may need it;
  - leaves the Terms and Conditions required action off until the tenant sets terms, see
    [accepting the terms](legal.md#accepting-the-terms);
  - turns on language support in the realm, with `en` and `vi` and `en` as the default, so `kc_locale`
    and the theme's language links work;
  - creates the first-login flow `axis first login` for brokered users, with a deny step that is off,
    before the create-user step. In a cell the server switches that step by the tenant's users quota,
    see [refusals](tenant-quotas.md#refusals);
  - turns off Keycloak's Verify Profile required action, so no sign-in stops on a page that asks for a
    missing profile field, such as the last name that a `saml` provider may not send;
  - allows two users to share an email, which turns sign-in by email off: an account's username is its
    email, see [accounts](user-administration.md#accounts);
  - sets the token rules of the MCP sign-in, the access token lifetime and the single-use refresh
    tokens, and the client policy `axis-public-pkce` that requires PKCE of public clients, see
    [sign-in](mcp-server.md#sign-in). The client scope `axis:authoring` comes with the
    [redirect addresses](#keeping-the-realm-in-step), because its audiences come from the hosts;
  - lets an outside MCP client register itself without a token only when the tenant's
    `Ai:OutsideClients` setting allows it, with the client policy `axis-mcp-registration` and the
    realm's anonymous registration policies, under the rules of
    [client registration](mcp-server.md#client-registration). A new tenant allows none;
  - lets an outside client sign in by its Client ID Metadata Document, with the client policy
    `axis-mcp-metadata-documents`, written off. The realm sync turns it on and fills it, see
    [client registration](mcp-server.md#client-registration).

  A second run updates the realm, brings it up to the account rules and the token rules and sets its
  login theme and its email theme to `axis` again. When the identity provider answers a server error (5xx), the realm step
  reads the realm again and repeats, up to three attempts, and then fails, naming the step and its
  status.
- **The breached-password list:** the realm's password policy names the file
  `axis-breached-passwords.txt`, which every identity provider that `tenant create` targets must hold in
  its `data/password-blacklists` folder. The repository keeps it in `deploy/keycloak/password-blacklists`,
  see `deploy/keycloak/README.md`. Without the file, `tenant create` fails at its realm step, also for a
  realm that exists.
- **Redirect addresses:** `tenant create`, `tenant restore` and `tenant host add`, `remove` and `move`
  set the platform client `axis` from the tenant's hosts, and put back the settings of `axis-agent`
  after they write the scope `axis:authoring`, which a new realm has only from then on.
  - For each host the client gets the redirect address `https://<host>/api/auth/callback`, the web
    origin `https://<host>` and the post-logout redirect address `https://<host>/?signedOut`, which is
    the exact address that sign-out sends when the server could not end the session itself. Every
    address uses `https` and no port.
  - Each write replaces the three lists with exactly the tenant's current hosts and keeps every other
    attribute of the client, such as the settings that `tenant oidc set` wrote. A rerun, or a later host
    command, therefore repairs a realm that fell out of step, and an address added by hand is replaced.
    A move rewrites both tenants. The next realm sync copies the addresses to the site clients.
  - Each write also gives the realm the client scope `axis:authoring`, with one audience mapper named
    `mcp audience <host>` for each host, whose audience is `https://<host>/mcp`. It removes the mappers
    with that name prefix whose host is gone and leaves every other mapper alone. It makes the scope a
    default optional scope of the realm in place of `offline_access`, so a client made from then on can
    ask for it. It also sets the scope's consent text to the theme message
    `axisAuthoringScopeConsentText`, whether the scope is new or already exists.
  - The command signs in to the realm as `axis-activation`, so it reads `Platform:SecretKey` to decrypt
    the activation secret. A preview tenant, and a tenant whose sign-in points at an identity provider
    outside Axis, have no realm to write and no identity provider is called. When the identity provider
    fails, the host change stays stored and the command exits with code 1, and any later host command
    for the tenant writes the realm again.
- **Realm sync:** the realm sync signs in to the realm as `axis-activation` and makes the realm's
  `site-<path>` clients and `oidc-` and `saml-` providers match a desired state. It touches no other
  client or provider, apart from the legal links, so `axis`, `axis-activation`, `axis-users`,
  `axis-agent` and anything an operator added stay. The one exception is the settings of `axis-agent`:
  when the realm holds it, the sync puts back token exchange, the refresh token tied to the session,
  its flags and `axis:authoring` as its only optional scope, and keeps every other attribute. It never
  creates `axis-agent`, because it does not hold the client's secret, so `tenant create` creates it,
  and only in a realm that `tenant create` makes. Every provider it writes names the realm's first-login flow, and it
  refuses an alias that is empty or contains a space.
  - **Site clients.** A site client that the sync creates or updates copies the client authentication
    and the PAR, PKCE, DPoP and key settings of `axis`, so activation never undoes what
    `tenant oidc set` wrote, and the redirect addresses, web origins and post-logout redirect addresses
    of `axis`. It gets every protocol mapper of `axis`, matched by name with the same type and config,
    so a sign-in through it carries the same claims, and a mapper that is removed from `axis` is not
    removed from the site clients. It also gets an `identity provider` mapper that puts the alias of the
    provider that signed the person in into its ID token as the `identity_provider` claim, an
    `identity provider acr` mapper that puts the realm session's `acr` into its ID token as the
    `identity_provider_acr` claim, and one mapper for each roles claim of the providers its site allows,
    named `axis_roles_<claim>`, which puts that user attribute into the ID token. The `identity provider`
    and `identity provider acr` mappers stay as they are, and the sync removes an `axis_roles_` mapper
    that the site no longer needs. A site client does not copy the mapper `axis-agent audience`:
    authoring starts only from Studio, which signs in through `axis`, so a site sign-in, such as a
    citizen's, cannot be exchanged.
  - **Site client attributes.** Every sync rewrites `axis.providers`, the aliases of the providers the
    site allows separated by spaces, and `axis.accounts`, `true` or `false`. The legal sync writes
    `axis.privacyUrl`, `axis.termsUrl` and `axis.licencesUrl`, the links of the site's legal line, see
    [legal settings](legal.md#legal-settings).
  - **Site client secrets.** When the tenant has a platform client secret, the site client's secret is
    base64url of HMAC-SHA256(platform secret, client id), so the server can compute it. Without a
    platform secret, Keycloak makes the secret. Without an `axis` client, a site client is a plain client
    with a secret.
  - **`oidc` providers.** Each gets claim mappers for the display name, the email, the locale and each
    roles claim, a `username` mapper that names a new user `<provider alias>.<subject>`, and an `acr`
    mapper (`oidc-user-session-note-idp-mapper`) that copies the upstream `acr` claim into the person's
    realm session.
  - **`saml` providers.** The sync imports a `saml-` provider from its metadata: it reads the metadata
    from the `metadata` binding's address before it changes the realm, and uploads it to Keycloak's
    import-config endpoint, so an unreachable address changes nothing. The provider asks for a
    persistent NameID, takes the person's subject from it, and signs its requests with the realm's own
    key (RSA-SHA256). It gets mappers for the display name, the email, the locale and each roles claim,
    which read SAML attributes of those names, and a `username` mapper that names a new user
    `<provider alias>.<NameID>`. It gets no `acr` mapper, so a site sign-in through a `saml` provider
    whose `acr` list is not empty is refused. The realm publishes the provider's own metadata at
    `/realms/<realm>/broker/<alias>/endpoint/descriptor`, and the organization registers that address
    with its provider.
  - **When it runs.** The server's startup activation calls it, after it activates each application
    folder, for a tenant that has realm details, and so does `Axis.Admin` activation, as described
    below. After the full sync it writes the legal links and the terms version, see the legal links
    bullet below. Both tenant catalogs carry the realm's name, the identity provider's address, the
    activation secret, the platform client's secret and the secret of the `axis-users` client, see
    [tenant realm](host-settings.md#tenant-realm).
  - **Conflicts.** When the identity provider answers 409 Conflict, as when another host syncs the same
    realm at the same moment, the sync reads the realm again and repeats, up to three attempts, and then
    fails.
- **Provider labels:** a brokered provider's `displayName` in the realm is the message key
  `${axisProvider.<alias>}`. The sync writes the key's text for `en` and `vi` through the realm's
  localization API, changing only texts that differ, and removes the `axisProvider.` texts of providers
  that the realm no longer holds. The theme's `login.ftl` resolves the key with `advancedMsg`.
  Activation takes a label from the texts of the application: the text of the locale, then the text of
  the application's fallback locale, then the first locale in ordinal order that has the key, then the
  provider's name. An application has no fallback locale of its own, so it takes the one of its first
  site in path order, or `en` when it has no site. When several applications share a provider, the
  label comes from the application with the lowest application id. A realm whose `axis-activation`
  client lacks `manage-realm` fails activation at the label step with a `403`. `migrate` does not grant the role,
  so the operator grants it to the client's service account in the identity provider.
- **Legal links and terms:** after every full sync, and after `tenant legal set` and `clear`, the sync
  writes the tenant's [legal settings](legal.md#legal-settings) to the realm.
  - It lists every client and sets `axis.privacyUrl`, `axis.termsUrl`, `axis.licencesUrl`,
    `axis.tenantPrivacyUrl` and `axis.tenantTermsUrl`, and keeps every other attribute. A `site-<path>`
    client gets its site's own privacy and terms links, else the tenant's. Every other client gets the
    tenant's. The licences link is `https://<host>/licences`, where the host is the tenant's first host,
    in ordinal order, that belongs to no site, or else its first host. It removes an attribute whose
    value is not set, but `axis.licencesUrl` stays while the tenant has a host.
  - A client is written only when its attributes differ, and a bearer-only client, such as
    `realm-management` and `broker`, is left alone because no one signs in through it and Keycloak
    refuses to update some of them. A client that a client policy governs, such as `axis-fapi` of the
    development realm, must satisfy that policy, or Keycloak answers `400` and the sync fails, see
    [FAPI 2.0 profile](fapi2-profile.md#development-realm).
  - The sync turns the Terms and Conditions required action on, with `defaultAction` so new users get
    it, while the tenant has a terms address, and off when it has none. It stores the tenant's terms
    version in the realm attribute `axis.termsVersion`. When the version differs from the stored one, it
    first adds the required action to every user of the realm through the `axis-users` client, one
    request for each user, and then stores the version, so a failure leaves the old version and the next
    sync asks again. Changing only the addresses asks no one. When the tenant has no terms, the sync
    clears the stored version, so terms set later ask every user. A tenant with no `axis-users` client
    gets the step on for new users but asks no existing user and stores no version.
  - The host commands do not rerun this sync, so a changed host updates `axis.licencesUrl` at the next
    full sync or legal command.
- **Brought in step by activation:** activating a release adds, changes and removes the realm's
  brokered providers, their claim mappers and the site clients to match the active releases of the
  tenant and its platform sign-in. The stored platform providers are always part of the plan, so a
  provider that only the platform sign-in names stays in the realm. A provider that nothing names any
  more is removed: its users stay, but cannot sign in through it.
  - The `Axis.Admin` `activate` command, and the publisher's `publish`, `publish` with target
    `preview` and `activate` requests, update the realm, with its mail server and legal settings, inside their `activate` step,
    after the activation has committed. A tenant without an activation secret, such as a preview tenant
    or one that signs in through an outside identity provider, skips the update.
  - A failure of the identity provider fails the step with a line that names the identity provider step
    and its status code, and the new release stays active, see [activate](administration.md#activate).
  - A `validate` and a `test` never update the realm. The server's startup activation updates it too,
    see the realm sync above. `tenant sign-in set` brings the realm in step after it stores the platform
    sign-in, see [platform sign-in](tenant-setting-commands.md#platform-sign-in).
- **Mail server:** the realm's `smtpServer` mirrors the tenant's own
  [mail settings](tenant-setting-commands.md#mail-settings), or the host's `Email` settings when the
  tenant has none, so "Forgot password?" sends its reset link, see
  [accounts](user-administration.md#accounts).
  - It copies the host, port, user, password and from address. TLS on port 465 is `ssl`, TLS on another
    port is `starttls`, and TLS off is neither. The realm's mail server is empty when neither the tenant
    nor the host has mail settings. It is empty too outside Development when the settings have TLS off,
    because the worker sends nothing in that case either, see
    [mail settings](notifications.md#mail-settings).
  - `tenant create`, and `tenant restore` when it makes a new realm, write it in their `realm` step.
    `tenant email set` and `tenant email clear` write it right after they store the change, and
    the `Axis.Admin` `activate` command and the publisher's `publish` and `activate` requests write it again inside their `activate` step. These
    commands read the host's settings from the `Email` settings of `Axis.Admin`, the same keys that the
    worker reads, so the operator gives both hosts the same block. The server's startup activation
    leaves the mail server as it is, because the server has no `Email` settings.
  - The SMTP password is copied into the identity provider and never printed, and the identity
    provider's admin API shows it masked.
  - The development realm `axis` has a mail server in `samples/keycloak/axis-realm.json` that points at
    Mailpit as `mailpit:1025`, see
    [development realm and users](../development-services.md#development-realm-and-users).
- **Brought in step by migrate:** the `realm` step of [`migrate`](administration.md#migrate) makes
  `kc-admin-api` a default client scope of `axis-activation` and `axis-users` in the realm of each tenant
  that has its own, where either lacks it. It changes nothing else in the realm, creates no scope and
  grants no role. The identity provider has to run the new release's image first, because only that
  Keycloak has the scope, see [upgrade](upgrade.md#upgrade).
- **Brought in step by restore:** `tenant restore` of a tenant that gets a new realm creates the realm
  as `tenant create` does and brings it in step with the active releases of the restored database. The
  archive holds no secret value, so a provider whose bindings have no value yet is left out with a
  warning, and the next activation adds it once the operator has set the bindings. When the archive
  holds `realm.json`, the restore then imports its roles, groups and users into the new realm, so people
  sign in as before with the same user ids and no invitation, see
  [tenant restore](tenant-backup-and-restore.md#tenant-restore).
- **Bindings:** a missing binding, or a binding of the wrong kind, fails activation, as for a connector
  (`AXC0100`). For `oidc` providers `issuer` is a `url` binding, and `clientId`, `clientSecret` and
  `clientKey` are `secret` bindings. For `saml` providers `metadata` is a `url` binding, reported at
  `/metadata/binding`. On a preview tenant activation leaves the provider out with a warning, see
  [preview tenants](#preview-tenants).
- **Profile:** `tenant oidc set` takes `--profile`, `--client-key` and `--retire-client-key`. When the
  tenant has realm details, the command updates the realm's `axis` client and every `site-` client
  before it saves the change, see [sign-in settings](tenant-setting-commands.md#sign-in-settings). Each
  client lists every key the tenant will hold, under its
  [RFC 7638](https://www.rfc-editor.org/rfc/rfc7638) key id. Under `fapi2` the clients use `client-jwt`
  with ES256 and require PAR, PKCE `S256` and DPoP-bound tokens, see
  [FAPI 2.0 profile](fapi2-profile.md). Under `standard` they use `client-secret` and require neither
  PAR nor DPoP. A failure of the identity provider fails the command and changes nothing in the tenant
  directory. A tenant that signs in through an outside identity provider is unchanged.

## Preview tenants

A preview tenant has no realm of its own, so its people sign in through its main tenant's realm.

- A preview tenant signs people in through its main tenant's realm and platform client `axis`. A
  sign-in that starts on a site's page goes there too, and it sends no provider hint (`kc_idp_hint`) and
  no `acr_values`. Its bindings are empty by default, so its sites' brokered providers are left out and
  an author tries the application through the platform sign-in.
- On a preview tenant each site accepts the platform sign-in. The callback runs no site check, and
  `GET /api/sites` is not filtered by provider.
- A session on a preview tenant reads the roles that the main tenant's users page gave the person,
  application and platform roles, from the main tenant's database at every request, see
  [user administration](user-administration.md#roles). A change applies at the person's next request.
  When the main tenant is not served, the session reads none of them and the request does not fail.

## Theme

Every page of Axis's identity provider is drawn by Axis from the SPA's own components and tokens, so
signing in looks like the rest of Axis and no page keeps Keycloak's look. This section describes the
frame, each page and email, and how the theme is built.

### Frame

Every page has one frame: the organization's mark and name above one card in the middle of the page on
`canvas`, and below it the [legal line](legal.md#legal-line), as wide as the card.

- **The heading.** The mark is the first letter of the name on a `primary` tile, as a site's mark is,
  with the name beside it. The name is the realm's display name, and Axis while the realm has none.
  Axis's own sign-in card draws the same heading, see [platform home page](shell.md#platform-home-page).
- **The card** is on `surface` with a `borderSubtle` border, `radius-base` corners and `spacing-xl`
  padding. Its title, such as "Sign in", names the step and does not repeat the organization's name.
- **Language and theme.** The shell's gear button, named "Language and theme", sits at the page's top
  right, level with the organization's heading and as far from the top edge as from the right one. It
  opens the shell's language and theme menu, every language named in its own language, then System,
  Light and Dark, so another language only adds a row. Picking a language reloads the page in it, and
  picking a theme switches light or dark mode at once. A theme choice is kept in the browser per
  origin, so one made on the identity provider's host does not carry over to Axis on another host.
- **Tokens.** The page follows light and dark mode and the Axis tokens and fonts, as the SPA does.
- **One frame, drawn once.** The [card page](shared-widgets.md#which-widget) draws this frame, as wide
  as the `small` dialog size token. `IdentityFrame` only feeds it the identity provider's context. The
  frame fills a design-system frame by `--shell-min-height`, as the shell does.

### Sign-in pages

These are the pages a person meets while signing in, setting a password or adding an authenticator.

- **Sign in.** The sign-in page lists the site's brokered providers first, then "or" and the account
  form when the site allows accounts: email or username, password with "Forgot password?", "Keep me
  signed in" and a full-width Sign in button. The brokered providers' "Continue with" buttons are
  secondary buttons. A field's label follows the form widget's [field look](form-widget.md), and
  "Forgot password?" sits on the right of the password's label. "Keep me signed in" keeps the realm's
  session when the browser closes, never past the 8-hour lifetime of
  [sessions](security.md#session-lifetimes-and-re-authentication).
- **A wrong password** keeps the username, marks the password and reads "Invalid email, username or
  password." above the fields, never saying which one was wrong.
- **One provider.** A site that allows one brokered provider and no accounts shows its button alone,
  under one line that names it.
- **Two-step verification** asks for the 6-digit code in six boxes, one digit each, with "Back to sign
  in" and, when Keycloak offers another way to sign in, "Try another way".
- **Forgot password.** "Forgot password?" opens a page that asks for the email or username, with a
  "Send link" button and "Back to sign in". Keycloak sends the link and returns to the sign-in page with
  its notice, which the page shows in an info alert above the form. The notice reads in the page's
  language and does not say whether an account matched, because Keycloak shows it for an unknown
  username too.
- **Set a password.** The page that sets a password, which an invitation and a reset link both open,
  asks for "New password" and "Confirm password" and has no way back, because it is a required step.
  The browser checks only that both fields are filled and match. Keycloak checks the password rules and
  its error shows first, under the title. Setting a password signs the person out on other devices, as
  Keycloak does by default.
- **Add an authenticator.** A person who must add one sees the QR code, the key to type by hand, the
  6-digit code in the same six boxes and the device name. The device name is required only when the
  person already has an authenticator.
- **Cancel from an application.** When an application such as Axis's
  [account page](platform-pages.md#account-page) starts Change password or Authenticators, the page
  that sets a password and the page that adds an authenticator show Cancel, which returns to that
  application with nothing changed. An invitation or a reset link shows no Cancel, because there the
  step is required.

### Other pages

Every other page that Keycloak can show is drawn from the same frame.

- **Sign-out question.** It shows only when the server could not end the session itself, see
  [sign-in routes](security.md#sign-in-routes). Sign out posts the session code, and "Back to
  application" shows when Keycloak gives an address.
- **Notices**, with the message and the link onward: Keycloak's page redirect address, then its action
  address, then the client's home address, and none when Keycloak says to skip the link. The title is
  Keycloak's message header when it gives one, and "Notice" otherwise.
- **Errors** as an error alert, with "Back to application" when the client has a home address.
- **The expired page**, which explains what happened and offers Continue and Start again.
- **The SAML redirect**, a short card whose form posts at once, and **the front-channel sign-out**,
  whose hidden frames load before the page goes on to the redirect address.
- **The choice of method** behind "Try another way", which shows "Choose how to sign in" with one row
  per method, its name and a help line at the row's start, and "Back to sign in" through Keycloak's restart
  address. Each row is a submit button that posts the method's execution id as `authenticationExecution`, in
  one real `<form method="post">` to the login address.
- **Update profile and review profile**, "Update your profile" and "Review your profile", one card that
  differs only in its title. It draws one single-line input per user profile field, filled with the
  current value, with a read-only field not editable and the email field typed `email`. Keycloak's
  reminder shows as an info alert above the fields. A field's error shows under the field, and an error
  that belongs to no field shows as an error alert. Select, multi-value and grouped attributes are not
  drawn specially. The page leaves out Keycloak's Cancel for an action that a person started from an
  application.
- **The terms step** is in [accepting the terms](legal.md#accepting-the-terms).
- **Consent**, "Allow access", one card that names the client, shows its home page address as a link
  and lists the consent text of each scope the client asks for. Allow sends the client a code and Deny
  sends it back with `error=access_denied`, see [sign-in](mcp-server.md#sign-in).

### Emails

The Axis email theme `axis` sits beside the login theme and gives every email the identity provider
sends the organization's mark and name, one white card and a muted footer, in tables and inline styles
in the light tokens, as mail clients need.

- The invitation, an administrator's request to act and the password reset have Axis bodies with one
  button and the link's lifetime, and the link itself sits in the plain-text part, because an action
  link holds a token of some 2,000 characters.
- The bundles are in every locale the platform offers, Vietnamese included, which Keycloak's own email
  theme lacks.
- Keycloak sends the invitation and an administrator's request to act through one template, so the
  email reads as the invitation when the actions are exactly a password and an authenticator, and as a
  request that lists its actions otherwise.
- The frame names Axis, never the realm id, when the realm has no display name.
- Other emails, such as the verification email, get the frame but keep Keycloak's English text in
  Vietnamese.

### How the theme is built

The theme is built from the SPA's own React components and tokens into a Keycloak theme. Its texts are
message bundles in every locale the platform offers, and the "Continue with" labels come from the
applications' texts, which activation writes to the realm.

- **Templates and contexts.** Each Keycloak template of the theme `axis` writes Keycloak's data as JSON,
  with a `page` field, and a React bundle draws the page from shared components in
  `web/src/identitySignIn/`. No page comes from Keycloak's `keycloak` parent theme. `frame.ftl` holds
  the head, realm name, locales and frame texts macros that the sixteen templates share.

  | Template                      | `page`                |
  | ----------------------------- | --------------------- |
  | `login.ftl`                   | `signIn`              |
  | `login-otp.ftl`               | `twoStep`             |
  | `login-config-totp.ftl`       | `addAuthenticator`    |
  | `login-reset-password.ftl`    | `resetPassword`       |
  | `login-update-password.ftl`   | `updatePassword`      |
  | `terms.ftl`                   | `terms`               |
  | `login-oauth-grant.ftl`       | `consent`             |
  | `select-authenticator.ftl`    | `selectAuthenticator` |
  | `login-update-profile.ftl`    | `updateProfile`       |
  | `idp-review-user-profile.ftl` | `reviewProfile`       |
  | `logout-confirm.ftl`          | `signOut`             |
  | `info.ftl`                    | `notice`              |
  | `error.ftl`                   | `error`               |
  | `login-page-expired.ftl`      | `pageExpired`         |
  | `saml-post-form.ftl`          | `samlPost`            |
  | `frontchannel-logout.ftl`     | `frontChannelSignOut` |

- **Every page's context** holds `frameTexts`, the texts of the gear, and `legal`, the addresses and
  labels of the [legal line](legal.md#legal-line). The `texts` macro of `frame.ftl` writes `legal` from
  the client attributes `axis.privacyUrl`, `axis.termsUrl` and `axis.licencesUrl`, and a page without a
  client leaves the addresses out. The templates leave `realmName` out when the realm's display name is
  empty or equals the realm id.
- **The sign-in context** holds the title, providers, accounts, site, username, error, notice, login
  address, remember-me, forgot-password address, locale, locales (each with its tag) and texts. When
  the sign-in goes through a site client, which carries `axis.accounts`, `site` holds that site's
  providers and accounts flag. The page then lists only those providers, and shows the account form
  only when the realm and the site both allow accounts. A client without `axis.accounts`, such as
  `axis`, has no `site`, so the page shows every provider and the form. The account form is a real
  `<form method="post">` to the login address. The components draw the frame, the "Continue with"
  secondary buttons, the form widget's field labels and "Forgot password?" on the password's row.
- **Two-step** (`twoStep`) draws six code boxes, one digit each, and a real `<form method="post">` to
  the login address that posts `otp` and `login`. "Try another way" posts `tryAnotherWay=on` and shows
  only when Keycloak offers another way to sign in. "Back to sign in" uses Keycloak's restart address.
- **Forgot password** (`resetPassword`) is a real `<form method="post">` to the login address that posts
  `username`, and its "Back to sign in" uses `url.loginUrl`.
- **Set a password** (`updatePassword`) posts `password-new`, `password-confirm` and a hidden
  `logout-sessions=on`.
- **Add an authenticator** (`addAuthenticator`) draws the QR code (a base64 PNG), the manual key, the
  secret, the same six code boxes and the device name, in a real `<form method="post">` to the login
  address that posts `totp`, `totpSecret`, `userLabel` and, when Keycloak gave one, `mode`. It leaves
  out Keycloak's "Sign out from other devices" box.
- **Cancel.** When the context has `appInitiated`, which the templates write when Keycloak sets
  `isAppInitiatedAction`, the set-a-password and add-an-authenticator pages draw Cancel as a second
  form that posts `cancel-aia=true` to the login address.
- **Terms** (`terms`, `TermsPage`) is a real `<form method="post">` to `loginAction` that posts
  `accept=true` once its one required checkbox is ticked, and a second form that posts `cancel=true`,
  which Keycloak answers with `error=access_denied`. It links the checkbox to `termsUrl` and
  `privacyUrl`, from the client attributes `axis.tenantTermsUrl` and `axis.tenantPrivacyUrl`, each left
  out when the tenant does not set it.
- **Consent** (`consent`, `ConsentPage`) is two real `<form method="post">` to `oauthAction`, each with
  the hidden `code`. Allow also posts `accept=yes`, and Deny posts `cancel=no`, which Keycloak answers
  with `error=access_denied`. The client's name is `clientName`, its id when it has no name. `homeUrl`
  is the client's home address, left out when not set, and `scopes` holds each requested scope's consent
  text, which `advancedMsg` resolves from the theme's messages.
- **Sign-out** (`signOut`) is a real `<form method="post">` to `action` that posts the session code as
  `session_code` with `confirmLogout=on`, and links "Back to application" to `backUrl`.
- **Notice** (`notice`) holds a `message` and, when Keycloak offers a link, the flat fields `linkUrl`
  and `linkText`.
- **Error** (`error`) draws `error` as an error alert and links `backUrl`.
- **Expired** (`pageExpired`) links Continue to `continueUrl`, Keycloak's login action, and Start again
  to `restartUrl`.
- **SAML** (`samlPost`) posts a form to `action` with the hidden `SAMLRequest`, `SAMLResponse` and
  `RelayState` that Keycloak gave, as soon as the page loads, and needs JavaScript for that.
- **Front-channel sign-out** (`frontChannelSignOut`) loads one hidden frame per client in `clients`,
  and calls `location.replace` on `redirectUrl` once every frame has loaded, or at once when there are
  none, with a Continue link as the way out.
- **Previews.** The design system's `identitySignIn` preview feeds the components fixtures, see
  [shell design system previews](shell.md#design-system-previews).
- **The build.** `scripts/build.sh` builds the theme from `web/keycloak-theme/` into
  `artifacts/keycloak-theme/axis/login/` and checks its files, fonts and `frame.ftl`. It also copies the
  email theme from `web/keycloak-theme/email/` into `artifacts/keycloak-theme/axis/email/` and fails
  when one of its files is missing.
- **Where it is loaded.** The development realm `axis` uses the theme as its login theme: Compose,
  `scripts/dev.sh`, `scripts/e2e.sh` and the Keycloak of the integration tests load it from
  `artifacts/keycloak-theme`, and each builds it first. The realms of `tenant create` name the theme as
  their login theme. The on-premises Compose example loads it from `AXIS_IDENTITY_THEME_DIR`, see
  [on premises](installation-on-premises.md#on-premises). The Helm chart loads it from the volume
  `identity.theme.volume`, see [in the cloud](installation-in-the-cloud.md#in-the-cloud).

## Axis's Keycloak provider

A provider is Keycloak's name for a plug-in jar that it loads from `/opt/keycloak/providers`. Axis builds one
from its own source and calls it Axis's Keycloak provider. It is platform code that only Keycloak loads, so it is
not an extension, a name that [extension packages](extension-packages.md) keep for customer code.

- **What it holds.** The client policy executor `axis-redirect-addresses`. It accepts a redirect address
  only when it is `https`, or `http` on `127.0.0.1` or `[::1]` with any port and path. It refuses a
  wildcard and every other address, `http://localhost` included, with the error code `invalid_client_metadata`
  that Keycloak's `secure-client-uris-pattern` executor gives, as
  [client registration](mcp-server.md#client-registration) says. The rules live in its code and take no
  configuration. It does nothing for an event or a context it cannot read. The profile `axis-mcp-registration`
  of every realm that `tenant create` makes uses it in place of `secure-client-uris-pattern`, which throws for
  a client that Keycloak makes from a Client ID Metadata Document. A rerun of `tenant create` or
  `tenant restore` switches an older realm. Keycloak runs the executor for a client that it makes from a
  metadata document too, so a document whose redirect address is `http` on another host gets no code and
  Keycloak stores no client for it. It also refuses a client id that is an `http` address outside `127.0.0.1` and `[::1]`.
- **The source.** `deploy/keycloak/provider/` holds the Java source and the service file that registers the
  executor's factory.
- **The build.** The `keycloak-provider` target of the root `Dockerfile` compiles it against the jars of the
  pinned Keycloak image, on a JDK image that `scripts/docker-images.json` lists.
  `scripts/lib/build-keycloak-provider.sh` runs that target and writes the jar to
  `artifacts/keycloak-providers`. It needs Docker with BuildKit. `scripts/build.sh` does not run it, because
  every script that starts Keycloak does.
- **Where it is loaded.** Every Keycloak that Axis starts loads it at `/opt/keycloak/providers`, as it loads the
  theme. Compose and `scripts/dev.sh`, the integration tests, the performance tests, the Compose smoke test, the
  E2E run, the AI eval stack and load each build it first and mount it read-only. The Keycloak of the integration
  tests loads it from the test output, and `KeycloakFixture` fails with a message that names the build script
  when it is missing. The on-premises Compose example loads it from `AXIS_IDENTITY_PROVIDERS_DIR`, see
  [on premises](installation-on-premises.md#on-premises). The Helm chart loads it from the required volume
  `identity.providers.volume`, see [in the cloud](installation-in-the-cloud.md#in-the-cloud). An operator builds
  it from the source of the release and provides it again on every upgrade, because it is compiled against the
  pinned Keycloak, see [upgrade](upgrade.md#upgrade).
- **What shows it.** An integration test finds the executor in Keycloak's `GET /admin/serverinfo`, and so does
  the smoke test of the AI eval stack. The registration refusal tests and a profile test, which also switches
  an older profile by a rerun, show its rules on real Keycloak. Another integration test adds a bare metadata
  document policy to a realm. A loopback document gets a code, and its stored client requires consent and has
  the full scope off. A document with the redirect address `http://client.example/callback` gets no code, and
  the realm stores no client for it.

## Installation

Axis's identity provider runs in every installation beside the server, and the development realm
serves local work and the tests.

- **On premises.** The on-premises Compose example runs Axis's identity provider with its own database
  on the PostgreSQL server, behind the same TLS proxy as the server, on one host of its own for the
  installation. It pins the Keycloak version of development and the tests, and the operator upgrades it
  with Axis. See [on premises](installation-on-premises.md#on-premises).
- **In the cloud.** The Helm chart runs it the same way: one Deployment and a Service, with the theme,
  Axis's Keycloak provider and the password list from volumes that the operator names. See
  [in the cloud](installation-in-the-cloud.md#in-the-cloud).
- **The metadata document feature.** Every Keycloak that Axis starts runs with Keycloak's Client ID Metadata
  Document feature on, which Keycloak still marks as experimental. It is `KC_FEATURES` where Keycloak reads
  its environment (Compose, the on-premises Compose example and the Helm chart) and `--features` where Axis
  passes Keycloak's arguments (`scripts/e2e.sh`, the AI eval stack and the integration tests, which name it in
  `KeycloakFixture.Features`). A realm's policy `axis-mcp-metadata-documents` uses it, and is on only under `all`.
  A Keycloak that an operator runs outside the Compose example and the Helm chart must
  turn the feature on too, or `tenant create` fails. A client that Keycloak makes from a document
  gets the registration rules of [Axis's Keycloak provider](#axiss-keycloak-provider).
- **The development realm.** The development realm `axis` is the `default` tenant's realm for
  `scripts/dev.sh` and the tests, see [development users](security.md#development-users). Under
  `scripts/dev.sh` and in the E2E run, the server's startup activation keeps it in step through its
  `axis-activation` client, so the realm holds a `site-` client for each sample site and the brokered
  provider `oidc-companyissuer`, which the purchase request sample's `company` provider names and which
  brokers to the `company` realm, see
  [development realm and users](../development-services.md#development-realm-and-users). Under Docker Compose it
  does not, because the server's container cannot reach Keycloak at `localhost:8080`.
- **Backup and restore:** the identity provider's database holds the accounts and their credentials,
  and the operator backs it up with the installation. `tenant backup` carries the accounts and their
  credentials as `realm.json` when `IdentityProvider:DatabaseConnectionString` is set, which the chart sets
  for the cell backup CronJob and the Compose example sets for the admin host. A tenant restored
  where its realm does not exist gets a new realm in the `realm` step of `tenant restore`, which imports
  `realm.json` when the archive holds it, so people sign in as before. An archive without `realm.json`
  gives a realm with no accounts, and the people need new invitations, see
  [tenant restore](tenant-backup-and-restore.md#tenant-restore). A tenant restored where its realm
  exists keeps the realm and its users.
