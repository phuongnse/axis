# Tenant setting commands

The `Axis.Admin` commands on this page change a tenant after it is created: its bindings, sign-in,
mail, legal links and hosts. They also end sessions, rotate the database passwords and the
installation key, and write the platform audit records that every command leaves. The reasons are in
[D87](../decisions/d87-tenant-setting-commands-and-key-rotation.md), and the other commands are in
[administration](administration.md).

## Common rules

These rules hold for every command on this page unless its section says otherwise.

- **Directory only.** Every command here needs `Tenancy:Source=directory`, because it writes the
  [tenant directory](../architecture.md#tenant-directory). Under `configuration` the host settings
  hold the tenants, so the command exits with code 2. `platform rekey` is the exception: it works
  under both sources, see [installation key](#installation-key).
- **Over the schema role.** The commands write over `ConnectionStrings:PlatformSchema`, as
  `tenant create` does. A command that encrypts or decrypts needs `Platform:SecretKey`.
- **Picked up without a restart.** Every change raises the tenant `version`. The server and the
  worker pick it up at their next `Tenancy:RefreshInterval`.
- **Secrets never on the command line.** A secret value comes from an environment variable or from
  standard input, never from an argument. No command prints a secret.
- **Exit codes.** As in [output and exit codes](administration.md#output-and-exit-codes). An unknown
  tenant exits with code 2, and nothing changes.
- **One library.** The command line calls a library that holds the rules, so a web console can call
  the same library.
- **Audited.** Every command writes a [platform audit record](#platform-audit-records).

## Deployment bindings

A tenant's [deployment bindings](integration-resources.md#deployment-bindings) hold the values that
its releases resolve at run time: URLs, storage and secrets. These commands list and change them.

| Command                                             | What it does                                                                                                                                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tenant binding list <id>`                          | Prints a table of each binding's name, kind and value, ordered by name. It also lists a tenant that is still `provisioning`.                            |
| `tenant binding set <id> <name> --url <value>`      | Adds or replaces a `url` binding. The value is an absolute `http` or `https` URL.                                                                       |
| `tenant binding set <id> <name> --storage database` | Adds or replaces a `storage` binding. Its only value is `database`, and any other value exits with code 2 and writes nothing, not even an audit record. |
| `tenant binding set <id> <name> --secret`           | Adds or replaces a `secret` binding. The value comes from `AXIS_BINDING_SECRET`, or from standard input when the variable is not set.                   |
| `tenant binding set <id> <name> --storage s3 ...` _(planned for M40)_ | Adds or replaces a `storage` binding that names an S3 object storage: its endpoint and bucket, with the name of the `secret` binding that holds its credentials. It checks that the bucket answers before it stores anything. |
| `tenant files move <id> --to <binding>` _(planned for M40)_ | Moves the files of a tenant to the storage that the binding names, see [moving files](#moving-files). |
| `tenant binding remove <id> <name>`                 | Removes a binding. A binding that does not exist exits with code 2.                                                                                     |

- **What the list shows.** A `url` binding shows its URL and a `storage` binding its value, `database`.
  A `secret` binding shows `(hidden)` when it has a value and `(not set)` when it has none, never the
  value.
- **A secret value.** It is stored encrypted and never printed. An empty value exits with code 2. With
  the variable unset and a terminal for input, the command waits for the end of input and shows no
  prompt.
- **Names.** Names are unique per tenant, ignoring letter case, as in
  [platform database](storage.md#platform-database). Replacing a binding whose name differs only in
  letter case keeps the stored name.
- **A preview tenant.** Its bindings are set the same way, and its main tenant's bindings stay
  untouched.
- **Settings.** Only `tenant binding set --secret` needs `Platform:SecretKey`. The other commands
  need `ConnectionStrings:PlatformSchema` and `Tenancy:Source=directory`.
- **A provisioning tenant.** The commands that change something exit with code 2 for a tenant that
  is still `provisioning`. A rerun of `tenant create` or `tenant restore` replaces its bindings and
  hosts, so a change made before then would be lost.
- **After a restore.** A restored tenant needs its secret bindings set again, and this command does
  it. See [tenant restore](tenant-backup-and-restore.md#tenant-restore).

### Moving files

_(planned for M40)_

`tenant files move <id> --to <binding>` moves the bytes of a tenant's files from the storage they are in to the
storage of a `storage` binding of the tenant, for example from the tenant database to an S3 object storage and
back, as [D157](../decisions/d157-files-reach-calls-and-emails-show-in-the-page-keep-their-versions-and-documents-come-from-word-templates.md)
agrees.

- **The binding, not the release.** The command changes the tenant's `fileStorage` binding to point at the new
  storage. The release and the application's manifest stay as they are.
- **Resumable.** It copies each file, checks its SHA-256 against the one in `axis.files` and only then marks
  the file as stored in the new storage. A run that stops, for a failed copy or a lost connection, leaves
  every file readable where it is, and the next run goes on with the files that remain.
- **Nothing is lost.** The command removes a file from the old storage only after all of the tenant's files
  are in the new one. Reads and uploads go on while it runs, and a file that
  changes meanwhile is copied again.
- **A provisioning tenant.** It exits with code 2, as the other commands that change something do.
- **Audit.** One record when it starts and one when it ends, see
  [platform audit records](#platform-audit-records).

## Sign-in settings

`tenant oidc set <id>` changes how a main tenant's server signs people in: the audiences it accepts,
the sign-in profile and the client keys. It takes one or more of these options:

| Option                        | Meaning                                                                                         |
| ----------------------------- | ----------------------------------------------------------------------------------------------- |
| `--endpoint-audience <value>` | `Oidc:EndpointAudience`, see [machine callers](security.md#machine-callers). Empty removes it   |
| `--service-audience <value>`  | `Oidc:ServiceAudience`, see [service accounts](security.md#service-accounts). Empty removes it  |
| `--profile standard\|fapi2`   | The sign-in profile, see [FAPI 2.0 profile](fapi2-profile.md)                                   |
| `--client-key`                | Adds a client key for `private_key_jwt`, as a PEM from `AXIS_OIDC_CLIENT_KEY` or standard input |
| `--retire-client-key <kid>`   | Removes the client key with that key id                                                         |

A successful run prints `<id> oidc ok`. With `--client-key` it then prints `<id> client-key <kid>`
and the public key as a PEM.

- **Empty values.** An empty `--endpoint-audience` or `--service-audience` removes the audience. A
  tenant without a service audience refuses service account tokens again after the next refresh.
- **Any status.** The command works on a tenant in any status, including `provisioning` and
  `suspended`, because sign-in settings need neither the tenant's database nor its roles. It needs
  `ConnectionStrings:PlatformSchema` and `Platform:SecretKey`, and not `Admin:ConnectionString`.
- **Audit.** One [platform audit record](#platform-audit-records) names every setting the command
  was given, even when the new value equals the stored one. The names are `endpointAudience`,
  `serviceAudience` and `profile`, in that order. A name is never a value. Then
  come `retireClientKey:<kid>` and `clientKey:<kid>` for the key options, with the key id and never
  the key.
- **The client key.** `--client-key` takes no value. The key is an EC P-256 private key as a PEM. It
  comes from `AXIS_OIDC_CLIENT_KEY`, or from the whole of standard input when the variable is not
  set, as in `tenant oidc set <id> --client-key < key.pem`. The command stores the key encrypted, in
  PKCS#8 form, as the tenant's newest key. It never prints the private key. A PEM that is empty or
  is not an EC P-256 private key exits with code 2.
- **The key id.** The key id is the [RFC 7638](https://www.rfc-editor.org/rfc/rfc7638) JWK
  thumbprint of the public key, with SHA-256, in base64url. Axis works it out from the key, so the
  same key always has the same key id. The command prints it, with the public key as a PEM. An operator
  whose tenant signs in through an outside identity provider uses both there. The client assertion carries it as its `kid`.
- **Client key rotation.** A tenant holds at most two client keys. After its next refresh the server
  signs every client assertion with the newest key. For a tenant that signs in through its own realm,
  the command registers the keys in the realm itself, see the next bullet. The order is: run
  `--client-key`, wait for the servers' refresh, then run `--retire-client-key <old kid>`. For a tenant
  that signs in through an outside identity provider, the operator registers the new public key there
  first, because Axis has no JWKS address. If the key is added before that identity provider knows it,
  sign-in fails until it is registered or the new key is retired. Keycloak's admin console imports one
  public key per client. To let it hold two, give the client a JWKS, set through the admin API or a
  JWKS URL.
- **The tenant's own realm.** When the command is given `--profile`, `--client-key` or
  `--retire-client-key`, and the tenant signs in through its own realm, it updates the realm before it
  saves the change. The tenant has realm details when it has an activation secret and its authority is
  its own realm, see [tenant realm](host-settings.md#tenant-realm). The platform client `axis` and every
  `site-` client of the realm then list every key the tenant will hold after the run, each under its key
  id. Under `fapi2` they authenticate with `private_key_jwt` and require PAR, PKCE `S256` and
  DPoP-bound tokens. Under `standard` they use the client secret again and require neither PAR nor
  DPoP. Activation keeps a site client in step with `axis`, see
  [keeping the realm in step](identity-provider.md#keeping-the-realm-in-step). A tenant that signs in
  through an outside identity provider has no realm, so nothing changes there.
- **Retiring a key.** `--retire-client-key <kid>` removes the key with that key id. When it removes
  the newest key, the other key becomes the one the server signs with.
- **The tenant after the change.** The checks look at the tenant as it will be after the whole run,
  and one run may combine `--client-key`, `--retire-client-key` and `--profile`. So
  `--profile fapi2 --client-key` turns on `fapi2` for a tenant without a key, and
  `--profile standard --retire-client-key <kid>` removes the last key of a tenant that leaves `fapi2`.
  When both key options are given, the key is retired first and then the new one is added.
- **Exit code 2, nothing changes.** `Tenancy:Source` is not `directory`, the tenant is unknown, the
  tenant is a preview tenant, which has no sign-in settings of its own, no setting is given, the
  profile is unknown, the tenant would be `fapi2` without a client key, the client key is empty or
  not an EC P-256 private key, the tenant would hold a third client key, the key is already held, the
  key id to retire is unknown or blank, or an option is given twice or is unknown. The `version`
  stays and no audit record is written.
- **Exit code 1 when the realm cannot be updated.** The command prints `<id> realm failed: <message>`.
  The message names the identity provider step and its status code, never a body or a secret. The
  tenant's keys, profile and `version` stay as they were, so running the command again completes the
  change. The audit record is already written.
- **No authority, client or claim.** `tenant create` points every main tenant it makes at its own realm in
  [Axis's identity provider](identity-provider.md), which gives the authority and the clients, and each
  `identityProvider` resource names its own claims. So `--authority`, `--client-id`, `--client-secret`
  and `--claim` are unknown options, which exit with code 2.

### Platform sign-in

`tenant sign-in set <id>` stores the tenant's [platform sign-in](identity-provider.md#platform-sign-in) in the
tenant directory: whether the accounts of the tenant's realm may sign in, and the brokered providers that the home
page, Studio and the operator console accept.

| Option                      | Meaning                                                                                             |
| --------------------------- | --------------------------------------------------------------------------------------------------- |
| `--accounts true\|false`    | Whether realm accounts may sign in. Required, once                                                  |
| `--provider <name>`         | Starts one brokered provider. The options below belong to the provider that came last               |
| `--type oidc\|saml`         | The provider's type. Required                                                                       |
| `--issuer <binding>`        | `oidc`: the binding that holds the issuer. Required                                                 |
| `--client-id <binding>`     | `oidc`: the binding that holds the client id. Required                                              |
| `--client-secret <binding>` | `oidc`: the binding that holds the client secret. Exactly one of this and `--client-key`            |
| `--client-key <binding>`    | `oidc`: the binding that holds the client key. Exactly one of this and `--client-secret`            |
| `--metadata <binding>`      | `saml`: the binding that holds the metadata. Required. An `oidc` provider takes none                |
| `--claim <name>=<claim>`    | The provider's claim for `displayName`, `email` or `locale`. May repeat                             |
| `--roles-claim <claim>`     | The claim that holds the person's roles                                                             |
| `--role <value>=<role>`     | Maps a value of the roles claim to `author`, `publisher`, `developer`, `operator` or `administrator`. May repeat |

A successful run prints `<id> sign-in ok`. The options are named after the fields of the
[`identityProvider` resource](identity-provider.md#identity-provider-resource), and the per-type rules are those of the
resource.

- **A binding name, never a value.** `--client-secret` here takes the name of a secret
  [deployment binding](#deployment-bindings).
  Before it stores anything, the command checks each `oidc` provider against the tenant's bindings: the issuer must be
  a `url` binding, the client id, the client secret and the client key `secret` bindings, and each must exist and hold
  a value. A `saml` provider's metadata binding is not checked, and the realm leaves a `saml` provider out until the tenant has that binding as a `url` binding with a value. For a tenant that has a realm, an `oidc` provider
  needs `--client-secret`, because the realm sync refuses a provider without one.
- **A whole replacement.** A run replaces the tenant's whole platform sign-in: accounts and every provider. A provider
  left out of the run is removed. It raises the tenant `version`.
- **Any status.** The command works on a tenant in any status, including `provisioning` and `suspended`, because the
  platform sign-in needs neither the tenant's roles nor, for a tenant that has no schema version yet, its database.
  It needs `ConnectionStrings:PlatformSchema` and `Platform:SecretKey`, and not `Admin:ConnectionString`. The key
  decrypts the schema password, to read the tenant's active releases, and the binding values for the realm sync.
- **Audit.** One [platform audit record](#platform-audit-records) names `accounts` and then `provider:<name>` for each
  provider, in the order given. It never holds a value, a binding name, a claim or a role.
- **Exit code 2, nothing changes.** `Tenancy:Source` is not `directory`, the tenant is unknown, the tenant is a preview
  tenant, which has no sign-in of its own, `--accounts` is missing or given twice, there is no provider and accounts are
  off, a provider name is blank or given twice (letter case ignored), a type is not `oidc` or `saml` (accounts are the
  flag, not a type), an `oidc` provider lacks the issuer or the client id or has neither or both of the client secret
  and the client key, a `saml` provider lacks the metadata or names an issuer or a client binding, a binding or claim is
  blank or a claim name is unknown or repeated, a role value is repeated, or a role is not one of the five. The
  `version` stays and no audit record is written. The same exit code 2 comes when an `oidc` provider names a binding
  that is missing, of the wrong kind or without a value, when the tenant has a realm and an `oidc` provider has no
  `--client-secret`, and when a provider would make one person two users. A provider splits a person when it names the
  same issuer binding as a provider of an active release with other client bindings, or the same bindings with other
  claims, ignoring letter case. The same holds between two platform providers. The message starts with `AXC0291` and
  names the provider and the other side, see [users](identity-provider.md#users). The command reads the active releases
  only when the tenant has a schema version. Without one, it checks against no releases.
- **The realm.** After it commits, the command brings the tenant's realm in step with the active releases and the new
  platform sign-in, as [activation does](identity-provider.md#keeping-the-realm-in-step). A platform provider that names
  the same bindings as an application's provider, ignoring letter case, uses the same `oidc-` or `saml-` provider. A tenant
  without realm details skips the sync, but not the checks. When the identity provider fails, the command prints
  `<id> realm failed:` and the identity provider step and its status, and exits with code 1. The stored sign-in stays,
  and the next activation brings the realm in step. An activation that runs between the command's checks and its commit
  can still leave a clashing pair, which the next activation of that application refuses.
- **Used by activation.** `tenant create` and `tenant restore` set accounts on. Every activation, the `Axis.Admin` `activate` command, the publisher's `publish` and `activate` requests and the server's startup
  activation, keeps the stored platform providers in the realm. The server's sign-in callback checks the sign-in against the realm, see
  [platform sign-in](identity-provider.md#platform-sign-in). `tenant backup` does not carry the providers, so a restored tenant has accounts on and no provider
  until the command runs again.

## Mail settings

`tenant email set <id>` gives a tenant its own mail server. The worker sends the tenant's emails
through it, and the settings replace the host's `Email` settings as a whole, see
[mail settings](notifications.md#mail-settings).

| Option               | Meaning                                                                |
| -------------------- | ---------------------------------------------------------------------- |
| `--host <host>`      | The SMTP server. Required                                              |
| `--from <address>`   | The sender address of every email. Required                            |
| `--port <n>`         | The SMTP port, 1 to 65535. The default is 587                          |
| `--tls true\|false`  | Whether to encrypt the connection. The default is `true`               |
| `--user-name <name>` | The user to sign in as. Without it the worker sends without signing in |
| `--password`         | The password of the user, from `AXIS_SMTP_PASSWORD` or standard input  |

`tenant email clear <id>` removes the tenant's own settings, so the tenant uses the host's again. A
successful run of either command prints `<id> email ok`.

Both commands also update the tenant's realm, so its "Forgot password?" link is sent through the same server, see
[keeping the realm in step](identity-provider.md#keeping-the-realm-in-step).

- **The whole block.** Each `set` replaces the tenant's whole mail block. An option left out is
  reset to its default or to empty, so a changed host never inherits an old user name or password.
  This is why `--host` and `--from` are required.
- **The password.** `--password` takes no value. The password comes from `AXIS_SMTP_PASSWORD`, or
  from the first line of standard input when the variable is not set, as in
  `printf %s "$PASSWORD" | tenant email set <id> --host <host> --from <address> --user-name <name> --password`.
  It is stored encrypted, bound to the tenant, and never printed. An empty password exits with
  code 2, and so does a password without `--user-name`.
- **Own settings.** A tenant has its own mail settings exactly when its SMTP host is set. A tenant
  without them uses the host's `Email` settings. Under the `directory` source the tenant directory
  holds them, and under `configuration` the tenant's `Email` block does.
- **Which tenants.** The commands work on an `active`, `suspended` or preview tenant. A preview
  tenant has its own mail settings, as it has its own bindings. A tenant that is still
  `provisioning` exits with code 2, as the binding commands do.
- **The realm.** The commands store the change first and then write the realm's mail server: the tenant's own
  settings, or the host's `Email` settings of `Axis.Admin` when the tenant has none. A tenant without a realm of its own,
  such as a preview tenant, has nothing to write. When the identity provider fails, the settings stay stored, the
  command prints `<id> realm failed: …` and exits with code 1, and the next activation or email command brings the realm in step.
- **Settings.** Both commands need `Platform:SecretKey`, `ConnectionStrings:PlatformSchema` and
  `Tenancy:Source=directory`. They read the host's `Email` settings, and an `Email` setting that is not valid exits
  with code 2, naming the setting. When a tenant has a realm, `IdentityProvider:Url` is not needed, because the
  command reads the address from the tenant's entry.
- **Audit.** One [platform audit record](#platform-audit-records) is written with the change, in one
  transaction. For `set` it names the settings that were given, in this order: `smtpHost`,
  `smtpPort`, `smtpUseTls`, `smtpUserName`, `smtpPassword` and `from`. For `clear` it names `email`.
  A name is never a value.
- **After a restore.** `tenant backup` and `tenant restore` do not carry the mail settings, so a
  restored tenant needs `tenant email set` again, as it needs its secret bindings.
- **Exit code 2, nothing changes.** `Tenancy:Source` is not `directory`, the tenant is unknown or
  still `provisioning`, `--host` or `--from` is missing or blank, the port is not a number from 1 to
  65535, the user name is blank, the password is empty, the password has no user name, `--tls false` is
  given outside Development, or an option is given twice or is unknown. The `version` stays and no audit record is written.

## Legal links

`tenant legal set <id>` sets the addresses of the tenant's privacy policy and terms of service,
which the [legal line](legal.md#legal-line) links and the [terms step](legal.md#accepting-the-terms) asks a person to
accept. Axis writes no policy text: the organization publishes its own.

| Option                   | Meaning                                                                                 |
| ------------------------ | --------------------------------------------------------------------------------------- |
| `--privacy-url <url>`    | The privacy policy, an absolute `https` address                                         |
| `--terms-url <url>`      | The terms of service, an absolute `https` address                                       |
| `--terms-version <text>` | The version of the terms, such as `2026-11-01`. Required with `--terms-url`             |
| `--site <path>`          | Set the addresses of one site instead of the tenant's. `--terms-version` is not allowed |

`tenant legal clear <id> [--site <path>]` removes the tenant's addresses, or one site's. A successful run of either
command prints `<id> legal ok`.

- **The whole block.** Each `set` replaces the tenant's, or the site's, whole legal block, so an option left out is
  cleared.
- **A new version asks again.** When `--terms-version` differs from the version the realm holds, the realm sync asks
  every user of the realm to accept the terms again. Changing only the addresses asks nothing.
- **Kept in the realm.** Both commands update the tenant's realm right after they store the change, as the mail
  settings do, see [keeping the realm in step](identity-provider.md#keeping-the-realm-in-step). This includes `--site`,
  because a site's links live on its `site-<path>` client. If the identity provider fails, the command prints
  `<id> realm failed: ...`, exits with code 1 and keeps the stored change. The next activation or legal command brings
  the realm in step.
- **Stored in the tenant directory.** The tenant's addresses and terms version are in `platform.tenants`, and a site's
  addresses in `platform.tenant_site_legal_links`, see [storage](storage.md#platform-database). A site that does not
  exist yet keeps its addresses until it does.
- **Site paths.** A path is stored in lower case and is checked as `tenant host add --site` checks it: a valid path
  that is not reserved.
- **Which tenants.** The commands work on an `active`, `suspended` or preview tenant. A tenant that is still
  `provisioning` exits with code 2, as the binding commands do.
- **Settings.** Both commands need `ConnectionStrings:PlatformSchema` and `Tenancy:Source=directory`. When the tenant
  has a realm, they also need `Platform:SecretKey`, to read the realm's secrets, and the identity provider settings.
- **Audited.** Each run writes one [platform audit record](#platform-audit-records) with the change, in one
  transaction. For `set` it names the options that were given, in this order: `privacyUrl`, `termsUrl` and
  `termsVersion`, then `site:<path>` when `--site` is given. For `clear` it names `legal`, and `site:<path>` after it
  with `--site`. A name is never a value. Clearing a block that is already empty succeeds.
- **Exit code 2, nothing changes.** `Tenancy:Source` is not `directory`, the tenant is unknown or still
  `provisioning`, a value is blank, an address is not an absolute `https` address, `set` has neither `--privacy-url`
  nor `--terms-url`, `--terms-url` is given without `--terms-version` for the tenant, `--terms-version` is given
  without `--terms-url` or with `--site`, the site path is not valid or is reserved, or an option is given twice or is
  unknown. The `version` stays and no audit record is written.

## Hosts

A tenant's hosts are the names its server answers on. These commands add, remove and move them, and
keep the tenant's realm in step.

- `tenant host add <id> <host>` adds a host. A host already used by any tenant exits with code 2. So
  does a host that a tenant deleted less than 90 days ago had, see
  [deleting a tenant](tenant-lifecycle.md#deleting-a-tenant).
- `tenant host add <id> <host> --site <path>` gives the host to one site of the tenant. The path is stored in lower
  case in `platform.tenant_hosts.site_path`. A path with bad syntax, or a reserved path such as `api`, exits with
  code 2. The command does not check that a release has the site. A site has at most one host per tenant, so a
  second `--site` host for the same path exits with code 2. The audit record lists `host:<host>` and `site:<path>`.
- `tenant host remove <id> <host>` removes a host. Removing a tenant's last host exits with code 2. So does
  removing the tenant's last host that belongs to no site. Removing a site's host succeeds.
- `tenant host move <host> --to <id>` moves a host to another tenant in one transaction. It is the
  last step of restoring over an existing tenant, see
  [tenant restore](tenant-backup-and-restore.md#tenant-restore). A move may leave the source tenant with no
  hosts. Only `tenant host remove` refuses to remove a last host. A move keeps the host's site, and it exits with
  code 2 when the target tenant already has a host for that site. It exits with code 2 for a host that a tenant deleted
  less than 90 days ago had.
- `tenant backup` and `tenant restore` keep the host's site, and `tenant list` shows it, see
  [tenant backup](tenant-backup-and-restore.md#tenant-backup) and [tenant list](tenant-status-commands.md#tenant-list).
- Every host command exits with code 2 for a tenant that is still `provisioning`, as the binding
  commands do.
- A move raises the `version` of both tenants.
- A host that belongs to a site serves only that site, and the tenant's other hosts redirect the site's path to it,
  see [sites and sign-in](identity-provider.md#sites-and-sign-in). Only the `directory` tenant source has site
  hosts.
- **The realm.** After `add`, `remove` or `move` commits, the command rewrites the redirect addresses of the platform
  client `axis` in the realm of each tenant it changed, so a move rewrites two realms. The client holds the callback,
  web origin and post-logout address of exactly the tenant's current hosts, and the realm's scope `axis:authoring` holds the `/mcp` URL
  of each of them as its audiences, see
  [keeping the realm in step](identity-provider.md#keeping-the-realm-in-step). A preview tenant, and a tenant that signs in
  through an outside identity provider, have no realm details, so the command calls no identity provider for them. When the
  identity provider fails, the host change stays stored and the command prints `<id> realm failed: <step and status>` and exits
  with code 1. Any later host command for the tenant writes the realm again.
- **Settings.** The commands read `Platform:SecretKey`, to decrypt the realm's activation secret, even for a tenant without a realm.

## Sessions

These commands sign people out of a tenant at once, on every replica.

`tenant session end <id> --user <user>` deletes every session of one person in the tenant.
`tenant session end <id> --all` deletes every session of the tenant. The next request on each
deleted session answers 401, on every replica, because every request reads its row in
`axis.sessions`. A successful run prints one line, `<id> sessions ok: <n> ended`, and exits with
code 0, also when `n` is 0. A failure prints `<id> sessions failed: <message>` and exits with code 1.

- **Settings.** `ConnectionStrings:PlatformSchema`, `Platform:SecretKey` and
  `Tenancy:Source=directory`. It needs no admin role.
- **Schema role.** It connects to the tenant database as the tenant's schema role, as `migrate`
  does, and decrypts that password with `Platform:SecretKey`. That role owns `axis.sessions`.
- **Which tenants.** An `active`, `suspended` or preview tenant. A tenant that is still
  `provisioning` exits with code 2, because its database may not exist yet.
- **The user id.** It must match the stored user id exactly, with letter case. A person with no
  sessions is not an error: the run prints `0 ended`.
- **Audit.** One [platform audit record](#platform-audit-records) is written after the checks and
  before the delete. Its `changed` holds `user:<user>` or `all`. If the delete then fails, the
  record stays, the failure is printed, and running the command again completes it.
- **Exit code 2, nothing changes.** `Tenancy:Source` is not `directory`, a setting is missing, the
  tenant is unknown or still provisioning, or the options are wrong: none, both, a blank `--user`
  or an unknown option. No audit record is written.
- **What it does not do.** It does not disable the person's account. They can sign in again at
  once through the identity provider.

## Database passwords

A tenant's two database roles get new passwords without a restart of any host.

`tenant rotate-passwords <id>` sets new generated passwords for the tenant's runtime and schema
database roles, `axis_<id>_runtime` and `axis_<id>_schema`, with `ALTER ROLE`, and stores them
encrypted, in one step per role. It prints one line per role, `<id> runtime-password ok` and
`<id> schema-password ok`, or `failed` with the message of the database. It never prints a password.

- **Admin connection.** It needs `Admin:ConnectionString`, as `tenant create` does, and checks the
  admin role the same way: it needs `CREATEROLE` and must not be a superuser. On PostgreSQL 16 and
  later a `CREATEROLE` role changes the password of only the roles it administers, so the role of
  `Admin:ConnectionString` must be the one that created the tenant's roles.
- **Order and steps.** The runtime role goes first, then the schema role. A step saves the new
  encrypted password and raises the tenant `version` in a transaction of the platform database, runs
  `ALTER ROLE`, and commits only when `ALTER ROLE` succeeded. A step that fails leaves the stored
  password of its role as it was, the command stops and exits with code 1, and running it again
  completes the rotation. A role that was rotated before the failure keeps its new password.
- **Which tenants.** An `active` or `suspended` tenant is rotated. A tenant that is still
  `provisioning` exits with code 2, as `migrate` does, because its roles may not exist yet.
- **Exit code 2, nothing changes.** `Tenancy:Source` is not `directory`, the tenant is unknown or
  still provisioning, `Admin:ConnectionString` is missing, or the admin role is unsuitable. No audit
  record is written.
- **The log of the database server.** `ALTER ROLE ... PASSWORD` cannot take a parameter. A server
  that logs DDL statements logs the new password, as it does for `CREATE ROLE` in `tenant create`.
- **During the change.** The server and the worker keep their open pooled connections. A new
  connection opened before their next refresh may fail once with the old password. The next refresh
  gives them the new one.

## Installation key

The installation key, `Platform:SecretKey`, encrypts every stored secret and the data protection
keys. It can be rotated without signing anyone out.

1. Generate a new key. Set it as `Platform:SecretKey` and the old one as
   `Platform:PreviousSecretKey` on every host, then restart them. Each host encrypts with the new
   key, and decrypts with the new key first, then with the previous key when the AES-GCM tag does
   not match.
2. Run `platform rekey`. It decrypts every tenant secret and every row of
   `platform.data_protection_keys`, and encrypts each with the new key, in one transaction.
3. Remove `Platform:PreviousSecretKey` from every host and restart them.

- **Format.** The [encrypted format](storage.md#platform-database) does not change, and neither does
  the associated data.
- **Settings.** `platform rekey` needs both keys. Without `Platform:PreviousSecretKey` it exits with
  code 2. A value that fails to decrypt with both keys stops the command, and nothing changes.
- **Data protection keys.** Rekey is the one action that updates rows of
  `platform.data_protection_keys`. The server's role only inserts them.
- **Both tenancy sources.** `platform rekey` does not read `Tenancy:Source`. The server keeps its
  data protection keys in the platform database under both sources, so both need the rotation.
  Under `configuration` the tenant directory is just empty.
- **Exit codes.** `0` when every value is re-encrypted. `2` when the usage is wrong, a setting is
  missing or malformed, the platform tables do not exist, `Platform:PreviousSecretKey` is not set
  (a blank value counts as not set), or a value decrypts with neither key. Then nothing changes and
  no audit record is written. A message for a value that decrypts with neither key names the tenant
  and the field, or the key id, and never a value. `1` when the audit record or the update fails,
  and nothing changes.
- **Summary line.** `platform rekey ok: <n> tenant secrets, <m> data protection keys`.
- **Every non-empty value.** Rekey re-encrypts each non-empty value, even one that the new key
  already encrypts, and skips empty values, such as the client secret of a preview tenant. Running
  it twice is harmless.
- **Version.** Rekey raises the `version` of each tenant whose secrets it re-encrypted, so each
  host loads the new ciphertext at its next `Tenancy:RefreshInterval`. That refresh rebuilds the
  database pool and the sign-in client of each tenant once.
- **Tenant keys.** Rekey re-encrypts each tenant's data keys and lookup keys in `platform.tenant_data_keys` with the
  other tenant secrets, and counts them in `tenant secrets`.
- **Person secret keys.** Rekey re-encrypts the data key of each person's secret in `platform.person_secret_keys`, which
  it binds to the tenant it finds through `platform.person_secrets`, and counts them in `tenant secrets`. It does not
  touch `sealed_value`, which only the data key encrypts, so the secrets keep their values.
- **Tenant backup keys.** Rekey leaves `platform.tenant_backup_keys` alone, because the cell's backup key wraps it and not the
  installation key.
- **Locks.** The transaction takes an `EXCLUSIVE` lock on `platform.tenants`,
  `platform.tenant_bindings`, `platform.tenant_data_keys`, `platform.person_secrets`, `platform.person_secret_keys` and
  `platform.data_protection_keys`. Another admin command, and a
  server that stores a new data protection key, wait for the commit. Readers are not blocked.
- **Audit record.** One record with no tenant. Its `changed` holds `tenant secrets: <n>` and
  `data protection keys: <m>`, never a value. It is written after every value has decrypted and
  before the first update.

### Wrapped keys

Outside Development and Testing every host that reads the installation key needs a key service, and holds the key as a wrapped value. The key service is a key file of 32 random
bytes in base64, `KeyService:KeyFile`, with `KeyService:Kind` set to `file`, or an AWS KMS key, `KeyService:KeyId`, with
`KeyService:Kind` set to `aws-kms`, see [host settings](host-settings.md#tenancy-settings). `platform key wrap` makes the wrapped
value from the plain key.

```text
platform key wrap --purpose installation-key|agent-host-key
```

- **Input and output.** It reads the plain key from standard input and drops one trailing line break. It writes the wrapped
  value in base64, and one line break, to standard output. The key never goes on the command line. For the installation key,
  the input is its base64 and the output is the value of `Platform:SecretKey` or `Platform:PreviousSecretKey`. For the agent
  host's key, the input is the PEM of its private key and the output is the content of the file that `Ai:HostKeyFile` names.
- **Purpose.** A wrapped value is bound to its purpose, `installation-key` or `agent-host-key`, and to the key file or the KMS
  key. A host that reads it for the other purpose or with another key file or KMS key stops at start. With `aws-kms` the command
  calls KMS Encrypt with the encryption context `axis:purpose`, under the AWS identity of the person who runs it, and the
  output is the base64 of the ciphertext.
- **No check of the key.** The command does not check that the input is a valid key. The host checks the unwrapped key at
  start, as it checks a plain key.
- **Settings.** `KeyService:Kind` with `KeyService:KeyFile` or `KeyService:KeyId`. The command needs no database, no admin role
  and no `Tenancy:Source`.
- **Exit codes.** `0` when the value is written. `2` when the usage is wrong, the purpose is not one of the two, the key service
  settings are missing or wrong, or standard input holds no key. `1` when KMS refuses or fails the call, with a message that names
  `KeyService:KeyId` and the KMS error code. A message names the setting and never a value, a path or the key id.
- **Audit record.** None. The command touches no tenant and no database.

## Platform audit records

A platform audit record says which command changed the tenant directory, a tenant's keys, passwords
or sessions, or took a tenant's data, and who ran it. The records live in the platform database,
apart from every tenant, and nothing can change them.

- **Table.** `platform.audit_records` is append-only. The database rejects every update, delete and
  truncate with SQLSTATE `23001`, as it does for the audit table of a tenant database.
  `PlatformAuditRecords.WriteAsync` in `Axis.Administration` writes one record.
- **A record.** The time, the command, the tenant id, the operating system user and the machine that
  ran it, the `actor`, and in `changed` the names of what changed, such as a binding name or a setting
  name. It never holds a secret value. The `actor` names the operator or the machine caller of a
  provisioning job or a request, and is empty for a command run from the command line.
- **Who writes.** `Axis.Admin` writes records over `ConnectionStrings:PlatformSchema`. The server writes
  the records of the provisioning API's routes over a connection of the schema role that it opens for
  that write alone, and the MCP server's token check writes the consent record the same way. The read-only role of the server and the worker gets no `SELECT` on the table, so
  neither host reads it.
- **Every command is marked.** The dispatcher of `Axis.Admin` reads a table of commands, and each is
  marked as writing one record per tenant, one per run or none. A command without a mark fails a test.

### When a record is written

A command writes its record either when its work for a tenant starts or together with its change.

- **When the work starts.** One record per tenant, after the checks of the command and before its first
  change for that tenant. Such a record means that the command started work for the tenant, not that
  the work succeeded. A usage error, a missing setting, an unknown tenant or a host that another tenant
  holds writes none, because nothing started.
- **With the change.** The commands that the table marks so write their record and make their change
  in one small transaction, so a record means the change was made. A command that is
  refused or fails rolls its record back too.
- **A record that cannot be written.** That tenant stops with an `audit` step, and nothing changes for
  it. The line is `<tenant> audit failed: <message>`, and the command exits `1`. The other tenants of
  `migrate` and `activate` go on. A record that is written prints no line.

| Command                                                                                                                          | Records        | When                                                                                                                                                          | `changed`                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `tenant create`, `tenant suspend`, `tenant resume`, `tenant read-only`, `tenant backup`, `tenant restore`, `migrate`, `activate` | One per tenant | When the work starts. `tenant backup` writes one because an archive holds a tenant's data                                                                     | Empty, because the command already says what changed                                               |
| `tenant rotate-passwords`                                                                                                        | One per tenant | When the work starts                                                                                                                                          | Both roles, `axis_<id>_runtime` and `axis_<id>_schema`, never a password                           |
| `tenant oidc set`                                                                                                                | One per tenant | After its checks and before the change                                                                                                                        | The [settings](#sign-in-settings) it was given and the client key ids, never a value               |
| `tenant session end`                                                                                                             | One per tenant | After its checks and before the delete                                                                                                                        | `user:<user>` or `all`                                                                             |
| `tenant data-key rotate`                                                                                                         | One per tenant | Before it adds the keys                                                                                                                                       | `data_key:<n>` and `lookup_key:<k>`, the numbers it adds                                           |
| `tenant data-key retire`                                                                                                         | One per tenant | After its count passes and before the delete. A refused run, and one with nothing to delete, write none                                                       | `data_key:<i>` and `lookup_key:<j>` for each key it deletes                                        |
| `tenant sign-in set`                                                                                                             | One per tenant | With the change                                                                                                                                               | `accounts`, then `provider:<name>` for each provider, never a value                                |
| `tenant binding set`, `tenant binding remove`                                                                                    | One per tenant | With the change                                                                                                                                               | `binding:<name>`                                                                                   |
| `tenant files move` _(planned for M40)_                                                                                          | One per tenant | When the work starts and when it ends                                                                                                                         | `binding:<name>` of the target storage, and `files: <n>` at the end                                |
| `tenant host add`, `tenant host remove`                                                                                          | One per tenant | With the change                                                                                                                                               | `host:<host>`, and `site:<path>` for a site's host                                                 |
| `tenant host move`                                                                                                               | One per tenant | With the change, one record on the target tenant                                                                                                              | `host:<host>` and `from:<source id>`                                                               |
| `tenant email set`, `tenant email clear`                                                                                         | One per tenant | With the change                                                                                                                                               | The [mail settings](#mail-settings) it was given, or `email`                                       |
| `tenant legal set`, `tenant legal clear`                                                                                         | One per tenant | With the change                                                                                                                                               | The [legal links](#legal-links) options it was given, or `legal`, then `site:<path>` with `--site` |
| `platform rekey`                                                                                                                 | One per run    | With no tenant, after every value has decrypted and before the first update                                                                                   | `tenant secrets: <n>` and `data protection keys: <m>`                                              |
| `cell backup`, `cell restore-check`                                                                                              | One per tenant | See [cell backup](administration.md#cell-backup) and [cell restore check](administration.md#cell-restore-check)                                               | As those sections say                                                                              |
| `cell operator invite`, `cell operator client add`                                                                               | One per run    | See [cell operator invite](cell-operator-commands.md#cell-operator-invite) and [cell operator client add](cell-operator-commands.md#cell-operator-client-add) | As those sections say                                                                              |
| `tenant list`, `tenant binding list`, `platform key wrap`, `version`, `publisher`                                                | None           | None of their own                                                                                                                                             |                                                                                                    |

The publisher and the server also write records for the operator's work in a cell:

- **Provisioning jobs.** Each job of the [provisioning API](tenant-lifecycle.md#provisioning-api) that
  the [publisher](publisher.md#publisher) runs writes one record when it ends, succeeded or failed,
  in the same transaction as the job's final state. Its command is `tenant <kind>` after the job's kind,
  such as `tenant suspend` or `tenant purge`, its `changed` holds `job:<id>` and its actor is the job's.
- **Host verification.** When the publisher verifies a [host request](tenant-lifecycle.md#hosts) and the
  host joins the tenant, it writes `tenant host verify` as `tenant host add` writes its record, with the
  operator or the tenant administrator who asked for the host as actor.
- **Quotas.** The quotas route of the provisioning API, `PUT /api/cell/tenants/{id}/quotas`, writes
  `tenant quotas set` in one transaction with the quota rows, with the quota keys it was given in
  `changed` and the operator or the machine caller as actor.
- **Operator terms.** The operator terms route of the provisioning API,
  `PUT /api/cell/tenants/{id}/operator-terms`, writes `tenant operator-terms set` in one transaction with the
  rows, with `terms`, `dpa` and `privacy` in `changed`, never a version or an address, and the operator or the
  machine caller as actor. A tenant administrator's acceptance, `POST /api/me/operator-terms`, writes no audit
  record, because its row in `platform.tenant_operator_terms_acceptances` is itself the append-only record. See
  [a new version](sign-up.md#terms-acceptance).
- **Export downloads.** The exports route, `GET /api/cell/tenants/{id}/exports/{exportId}`, and the
  tenant administrator's route, `GET /api/tenant/exports/{exportId}`, write `tenant export download`
  for each download of the ZIP, with the operator or the administrator as actor and `export:<id>` in
  `changed`. A refused call and a read of the JSON write none.
- **Export starts by an administrator.** `POST /api/tenant/exports` writes `tenant export start` in one
  transaction with the job it queues, with the administrator as actor and `export:<id>` in `changed`. A
  start that answers the export already running writes none.
- **Model keys.** `PUT` and `DELETE /api/tenant/model-key` write `tenant model-key set` or
  `tenant model-key remove` in one transaction with the change, with the administrator as actor and
  `modelKey` in `changed`, never the key. A remove with no key writes none. See
  [the tenant's model key](user-administration.md#the-tenants-model-key).
- **Outside clients.** `PUT /api/tenant/outside-clients` writes `tenant outside-clients set` in one transaction with the
  change, with the administrator as actor and `outsideClients`, `allowedClients` and `clientDocumentDomains` in `changed`, never a client id or a domain. Each
  accepted `PUT` writes one, also when the values are unchanged. See
  [outside MCP clients](user-administration.md#outside-mcp-clients).
- **Application packages.** `PUT /api/tenant/application-packages` writes `tenant application-packages set` in one
  transaction with the change, with the administrator as actor and `applicationPackages` in `changed`. Each accepted
  `PUT` writes one, also when the value is unchanged. See
  [application packages](user-administration.md#application-packages).
- **AI authoring** _(planned, #5175)_. `PUT /api/tenant/ai-authoring` writes `tenant ai-authoring set` in one transaction
  with the change, with the administrator as actor and `aiAuthoring` in `changed`. Each accepted `PUT` writes one, also
  when the value is unchanged. See [AI authoring](user-administration.md#ai-authoring).
- **Recycle bin period** _(planned for M41)_. `PUT /api/tenant/recycle-bin/settings` writes
  `tenant recycle-bin set` in one transaction with the change, with the administrator as actor and
  `recycleBinDays` in `changed`. Each accepted `PUT` writes one, also when the value is unchanged. See
  [the period](recycle-bin.md#the-period).
- **Connected app revokes.** `POST /api/tenant/connected-apps/{clientId}/revoke` writes `tenant connected-app revoke` after
  the consents are deleted, with the administrator as actor and `consent` in `changed`, never a client id. A revoke that
  fails at the identity provider writes none, and the repeat that finishes it writes one. See
  [outside MCP clients](user-administration.md#outside-mcp-clients).
- **Connected app consents.** The first `/mcp` call of a client for a person after the person consents writes
  `tenant connected-app consent`, with the person as actor and `client:<clientId>` in `changed`, which the revoke record
  does not hold. A later call writes none until a revoke. A write that fails fails the call, and the next call writes the
  record. See [audit](mcp-server.md#audit).
