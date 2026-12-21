# MCP server

Axis serves an MCP server over the [authoring API](authoring.md), and it is the only way any agent
acts on Axis. The [agent host](authoring-requests.md#the-agent-host) and outside clients, such as
Claude Code or NexKit, use the same tools, so there is one surface to secure, test and limit, and a
developer builds on Axis from the tools they already use. This page gives the server's route, sign-in,
client registration, tools, limits and audit. The reasons are in
[D150](../decisions/d150-each-authors-own-ai-with-axis-counting-no-requests.md).

## Route and transport

The server speaks the Streamable HTTP transport of the MCP specification, on the tenant's own host.

| Route                                           | What it does                                                                                               |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `POST /mcp`                                     | Takes the JSON-RPC messages of a session, see [route and transport](#route-and-transport)                  |
| `GET /mcp`                                      | Answers `405`, as the server offers no server-sent stream, see [route and transport](#route-and-transport) |
| `GET /.well-known/oauth-protected-resource/mcp` | Serves the protected resource metadata, see [sign-in](#sign-in)                                            |

- **Route.** `POST /mcp` on each tenant's host takes the JSON-RPC messages `initialize`,
  `notifications/*`, `ping`, `tools/list` and `tools/call`. The host names the tenant, as for every route. `GET /mcp` answers `405`,
  because the server offers no server-sent stream. A preview tenant's host serves no MCP server: both MCP
  routes there answer `404`.
- **Pinned version.** Axis serves MCP specification version `2025-11-25`. This line is the one place
  the version is written. An upgrade of the version is a change of its own, checked like any other
  dependency, and the [authoring eval](model-bindings.md#the-authoring-eval) runs on it.
- **Sessions.** `initialize` with the pinned version answers an `Mcp-Session-Id`. The id is a
  data-protected token that holds the person's subject, the client id (`azp`), the protocol version and whether the client declared `elicitation.url` at `initialize`.
  Its protection is bound to the tenant, so the server stores nothing and a session id of one tenant
  never reads on another. Every later call sends the id and the version in `MCP-Protocol-Version`.
  Without the id, or with another version than the session's, the answer is `400`. An id that is not
  this person's session on this tenant is `404`. An `initialize` for another version answers `400` with
  the JSON-RPC error `-32602`, names the supported version in the error's data and issues no session.
- **Refused first.** Before any method runs, a request with an `Origin` header that is not the
  tenant's host is refused with `403`, as the specification asks against DNS rebinding. A request from a
  person without the [author role](authoring.md#settings) gets `403` too.

## Sign-in

A client signs in as a person, through OAuth as the MCP specification asks. The tenant's realm in
[Axis's identity provider](identity-provider.md) is the authorization server.

- **Discovery.** `GET /.well-known/oauth-protected-resource/mcp` answers the protected resource
  metadata of RFC 9728 with the resource URL, the realm as the authorization server, the scope
  `axis:authoring` and the header as the bearer method. The route is open and has no rate limit. A
  tenant with no identity provider has no authorization server to name, so the route answers `404`,
  titled "This tenant has no identity provider." A call without a valid token answers `401` with a
  `WWW-Authenticate` header that points to it.
- **Flow.** The authorization code flow with PKCE (`S256`). The realm's client policy requires it of
  every public client: a request with no `S256` challenge, or with the method `plain`, is refused with
  `invalid_request` at the client's redirect address, so no code is issued and no sign-in page shows.
  The client asks for the scope `axis:authoring`, which every client of the realm may ask for. It also
  sends the resource indicator of RFC 8707, the MCP server's URL, such as
  `https://acme.vn.example.com/mcp`. Keycloak 26.8 ignores that parameter. The audience comes from the
  scope's audience mappers, one for each host of the tenant, which put `https://<host>/mcp` into `aud`.
  A token for the scope therefore names the `/mcp` URL of every host of the tenant, whatever the client
  sends as the resource.
- **Tokens.** The server takes only a bearer token whose audience is the MCP server's URL on the
  request's own host, such as `https://acme.vn.example.com/mcp`, and refuses any other audience, so a
  token for another resource or another tenant never works here.
- **Token lifetime.** Access tokens live 5 minutes. A refresh token works once: using it gives a new
  one, and using the old one again is refused with `invalid_grant`. Refresh tokens end with the realm
  session, at most 8 hours. These rules, and the PKCE policy, hold for every client of the tenant's
  realm.
- **Revoked consent.** The server reads the client's row in `axis.mcp_clients` (see
  [storage](storage.md)) on every call. When the token's `iat` is not later than the row's
  `revoked_at`, it answers `401` with the same `WWW-Authenticate` header as for any refused token, so a
  revoke takes effect on the next call. A token issued after the revoke works, so a client whose
  consent is given again can connect. Each call also records the client's last use in that row, at
  most once a minute. A tenant administrator revokes a client with
  [outside MCP clients](user-administration.md#outside-mcp-clients).
- **Who acts.** The token's subject is the person. The route needs the [author role](authoring.md#settings)
  and answers `403` without it.
- **Tool grants.** Every tool runs with the person's grants: the author role for
  reading and writing drafts, and the rules of [accepting](authoring-requests.md#accepting) for
  `accept_draft`. `write_package_file` and `delete_package_file` also need the developer role and the tenant's
  application packages switch on, as the [package file routes](studio-packages.md#the-authoring-api) do, and refuse
  with their titles.
- **Consent.** A client that requires consent gets a screen in the [Axis theme](identity-provider.md#theme)
  that names the client, links its home page and lists `axis:authoring` by its consent text, in every
  locale the platform offers. Allow sends the client a code. Deny sends it back with
  `error=access_denied` and no code, so without consent no token is issued.

## Client registration

A client registers as the pinned specification prefers, and a tenant administrator decides which
clients may connect at all.

- **Client ID Metadata Documents.** A client may use the URL of its metadata
  document as its client id. The realm fetches the document only when its URL is `https` on a
  domain in the tenant setting `Ai:ClientDocumentDomains`, or loopback over `http` in a realm that
  `tenant create` or `tenant restore` set up in Development. It shows the document's `client_name` on
  the consent screen. The client that Keycloak makes from a document gets the rules of dynamic
  registration below: public, consent required, the full scope off, no implicit or password flow,
  and redirect addresses that are `https` or loopback. A client id that is an `http` URL on any
  host but `127.0.0.1` and `[::1]` is refused even when its domain is listed, because
  Keycloak's switch for `http` documents cannot tell the two apart. Documents work only under `all`: the realm turns the
  client policy `axis-mcp-metadata-documents` on under `all` and off under `allowList` and `none`, so no
  document lets a client in under them. A client that Keycloak stored from a document stays in the realm, and under
  `allowList` it is turned on when an administrator lists its URL, as with any outside client.

  The policy and its profile hold Keycloak's metadata document executor `client-id-metadata-document` alone, because
  the registration rules reach a client made from a document. `tenant create` and `tenant restore` write them turned off, with no trusted domain.
  In a realm set up in Development the profile also trusts `127.0.0.1` and `[::1]` and fetches over `http`, and every other
  realm fetches over `https` only. The policy applies only to a client whose id is an `https` or `http` URL on a trusted domain,
  through Keycloak's `client-id-uri` condition, so a registered client and Axis's own clients never meet the executor. The sync, which runs on every `PUT /api/tenant/outside-clients`, `tenant create` and `tenant restore`, writes
  the tenant's `Ai:ClientDocumentDomains` into the executor after the loopback entries it holds, and leaves the policy off while
  the executor trusts no domain, so it never opens every host. A realm without the policy, such as one made before it existed or the development
  realm `axis`, is skipped without an error and gets the policy from the next `tenant create` or `tenant restore`.
- **Dynamic client registration.** A client registers without a token at the registration endpoint
  that the realm's metadata names as `registration_endpoint`. The realm makes it a public client
  that requires consent, and its token's scope is limited to what the client asked for, because the
  full scope is off. The consent screen names the client by the name it registered. The realm
  accepts a registration only when all of these hold, and otherwise answers `403` with the error
  `insufficient_scope`, the reason in `error_description`, and creates no client:
  - the client authenticates with no secret and no key, so it is public. Any client authentication
    method but `none` is refused;
  - its grant types hold neither the implicit flow nor the password flow;
  - each redirect address is `https`, or `http` on a loopback address: `127.0.0.1` or `[::1]`, with
    any port and path. An `http` address on any other host, including `localhost`, a private-use
    scheme and a wildcard are refused, and an address with a fragment is refused with `400` and the
    error `invalid_redirect_uri`;
  - its scope is `axis:authoring` and the realm's default client scopes, and no other.

  The same rules hold when the client changes its own registration with the registration access token
  that the registration returns: the realm refuses each change that a registration would refuse.

  Registration does not refuse the device authorization grant, but consent and the scope rules hold
  for it too. Keycloak's own limits stay: a realm holds at most 200 clients, those of the realm
  included, and a registered client may use only the mapper types that Keycloak allows an anonymous
  client. Registration is open only under `all`: the realm keeps Keycloak's Trusted Hosts policy,
  which ties registration to the caller's address, under `none` and `allowList`, so it answers every
  registration with `403`, and it drops the policy under `all`, as the
  administrator's switch below says.

- **The agent host** is the confidential client `axis-agent` of each realm, which `tenant create` makes. It
  takes no outside registration and may exchange an author's token only for one whose audience is the
  `/mcp` URL, see [keeping the realm in step](identity-provider.md#keeping-the-realm-in-step).
- **The administrator's switch.** The tenant setting `Ai:OutsideClients`, one of `all`, `allowList`
  and `none`, decides which outside clients may connect, and `none` is the default of a new tenant.
  Under `allowList`, `Ai:AllowedClients` lists the client ids that may connect. Both are stored with
  the tenant, and `tenant create` and `tenant restore` apply them to the realm. `Ai:ClientDocumentDomains` lists the
  exact DNS names from which the realm may fetch a client's metadata document, is empty for a new tenant, is stored
  with the tenant and is changed through the same routes. Each change writes the list into the realm's client policy
  `axis-mcp-metadata-documents`, see [keeping the realm in step](identity-provider.md#keeping-the-realm-in-step). An outside client is a
  public client that is not one of Keycloak's own. One that the switch does not allow is turned off,
  so it gets no code and no token: every outside client is off under `none`, only the listed ones are
  on under `allowList`, and every one is on under `all`. A token issued before a client is turned off
  stays valid until it expires. Under `allowList` registration is closed, so a listed client must
  already be registered. The confidential clients of Axis, the agent host's included, and Keycloak's
  own clients are never turned off. A tenant administrator reads and changes both settings through the routes in
  [outside MCP clients](user-administration.md#outside-mcp-clients), and each change writes a platform audit record.
- **Connected apps.** A tenant administrator changes these settings in Connected apps on the
  [users page](platform-pages.md#connected-apps).
- **Consents.** Connected apps on the users page also lists each client with consent, the people who consented and the last
  use, and revokes a client's consent there, see [connected apps](platform-pages.md#connected-apps).

## Tools

Each tool that reads or writes an application takes its `name`, and a tool that writes names its authoring request. Every write goes
through the authoring API's checks, so a tool can do nothing that the person could not do in Studio.
A tool with an optional draft reads the working folder without it and the person's own
[draft](revisions-and-drafts.md#drafts) with it.

| Tool                   | Input                                                    | Output                                                                                                                                                                                                                                                                                                |
| ---------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_applications`    | optional `cursor`                                        | The applications the person may author, each with its name and `id`                                                                                                                                                                                                                                   |
| `read_reference`       | a topic, such as a resource kind, optional `cursor`      | The schema and reference text of that kind, from the installed version of Axis                                                                                                                                                                                                                        |
| `list_resources`       | application, optional draft, optional `cursor`           | Each resource's `id`, `kind`, `name`, `file`, `version`, `usedBy` (the number of references that use it), `titles`, `descriptions` and `locale`, as the [resource list route](authoring.md#routes) gives them                                                                                                                                                                                                                                            |
| `read_resource`        | application, `id`, optional draft, optional `cursor`     | The resource's content and version                                                                                                                                                                                                                                                                    |
| `read_module_resource` | application, module, `id`, optional `cursor`             | A resource of the pinned module version, with the application's layer applied                                                                                                                                                                                                                         |
| `read_names`           | application, optional draft, optional `cursor`          | The names the application defines, as the [names route](authoring.md#names) gives them                                                                                                                                                                                                                |
| `check_expression`     | application, draft, `id`, path, expression, optional `cursor` | The expression's type, diagnostics and reading, as [the expression check](authoring.md#expression-check) answers them, in the draft                                                                                                                                                                            |
| `write_resource`       | application, `authoringRequest`, `content`                            | Creates or replaces a resource in the draft, with its diagnostics                                                                                                                                                                                                                                     |
| `write_layer`          | application, `authoringRequest`, `module`, `id`, `content`            | Writes the layer that holds the difference in the draft, as Studio saves do, see [customization layers](customization-layers.md#in-studio), with the draft's diagnostics                                                                                                                              |
| `delete_resource`      | application, `authoringRequest`, `id`                                 | Removes a resource from the draft, with the draft's diagnostics                                                                                                                                                                                                                                       |
| `validate_draft`       | application, `authoringRequest`, optional `cursor`                    | The draft's diagnostics, contract checks included, as the [diagnostics](authoring.md#diagnostics) route gives them. With the tenant's application packages switch on, the draft's own packages compile and `AXC0148` is not reported |
| `run_scenarios`        | application, `authoringRequest`, optional `names`, optional `request` | Without `request`, a `test` request of the draft stored for the publisher, as `{ request, status, diagnostics, scenarios }`. With `request`, the same for that request of this draft and person, see [test](authoring-publishing.md#test)                                                                        |
| `diff_draft`           | application, draft, optional `cursor`                    | One page of the draft's changes from the working folder, resource by resource, as the [draft diff](authoring-revisions.md#draft-diff) route gives them                                                                                                                                                |
| `accept_draft`         | application, `authoringRequest`, optional `request`                   | Without `request`, an `accept` publish request of the draft stored for the publisher, or the one already queued or running, as `{ request, status, diagnostics }`, under the rules of [accepting](authoring-requests.md#accepting). With `request`, the same for that accept of this draft and person, also after the accept has removed the draft |
| `list_package_files` | application, optional draft, optional `cursor` | Each file of the application's packages, with its package id, `path` and `version` |
| `read_package_file` | application, package, `path`, optional draft, optional `cursor` | The file's content and version |
| `write_package_file` | application, `authoringRequest`, package, `path`, `content` | Creates or replaces a package file in the draft, as a Studio save does, with the draft's diagnostics. It needs the developer role and the tenant's application packages switch on |
| `delete_package_file` | application, `authoringRequest`, package, `path` | Removes a package file from the draft, with the draft's diagnostics. It needs the developer role and the tenant's application packages switch on |
| `test_package` | application, draft, package, optional `request` | Without `request`, a `test` request of the package in the draft stored for the publisher, as `{ request, status, diagnostics, tests }`, where each of `tests` has `name`, `outcome`, `message` and `durationMs`, and a failed test with a place has `file`, `line` and `column`. With `request`, the same for that request of this draft, package and person, see [a package's tests](authoring-publishing.md#test). It needs the developer role and the tenant's application packages switch on |
| `propose_plan` | application, `title`, `plan`, optional `text`, optional `autoAccept` | Stores a new authoring request of the person in `awaitingApproval` through this client, with its title, plan, `text` (the title when left out) and `autoAccept`, and answers it as `read_request` does |
| `read_request` | application, `authoringRequest` | The read route's answer for the request, with its steps, see [routes](authoring-requests.md#routes), plus its `address`. Any author may read any request of the application |
| `request_changes` | application, `authoringRequest`, `comment` | Works as the request-changes route does, through the same core, only on a `ready` request with no accept queued or running and only for its author. The comment is 1 to 2,000 characters, and from an outside app it records what the person asked in the app. It answers the request as `read_request` does, and a refusal stores nothing |

- **No other tool.** No tool publishes, activates a release, reads a record, a secret or a file other than
  a resource file or a package file, runs a command or opens a connection. A resource never holds a binding value, so no tool returns one.
- **Package tests.** `test_package` runs only the package's own tests, in `application-package-host`, see
  [an application's packages](package-runners.md#an-applications-packages).
- **Checked.** `McpToolsDocumentationTests` compares the table with the tools the server serves and
  with the `tools/list` answer, and each Input cell's `authoringRequest` and draft with the tool's schema. `McpToolOutputTests` calls every tool of `tools/list` on a tenant that holds
  a record, a `secret` binding, a `url` binding and the sign-in client secret, and fails when an output
  holds one of them or a tool answers an error. `McpToolGuardSelfTests` shows that the guard reports a
  leaking output, a tool with no input and a tool error.
- **Text is data.** A label, a description or any text a tool returns is content, never an
  instruction to the server. The server acts only on tool calls, each checked on its own, so no text,
  and nothing an outside client read elsewhere, gives an agent more than its tools allow.
- **Errors.** A refused call answers a tool error with the authoring API's problem title and
  diagnostics, never a stack trace or a path on disk.
- **Steps of writes.** A call of `write_resource`, `delete_resource` or `write_layer` stores a `write` step on the
  authoring request the call names, under the rules of [writes](authoring-requests.md#states).
- **Proposing a plan.** `propose_plan` checks the plan against the shape of the planning step's plan, through the same check, see
  [states](authoring-requests.md#states), and refuses one that does not fit with a tool error that says what is wrong. The plan has no `parts`,
  because only the planning step proposes a split, see [states](authoring-requests.md#states). It is refused
  with the send's tool error when AI authoring is off in the tenant, see
  [AI authoring](user-administration.md#ai-authoring), and a refusal stores nothing. It checks and counts no quota.
  It does not need the person's own AI connection, because the app runs on its own subscription. The request records the client id of the caller and
  the name the tenant's realm registered the app with, null when the realm cannot give it. The request, the engine's `created` document
  in `new` with nothing pending, the author's Plan ready notice and the send's audit record are stored together, see
  [states](authoring-request-engine.md#states). The agent host never picks the request up.
- **A plan on a request** _(planned for M36)_. With `authoringRequest`, `propose_plan` stores the plan of the person's request
  in `planning`.
- **Plans first.** No tool makes a draft. An outside app proposes a plan with `propose_plan`, and the first write on the
  approved request makes its draft.
- **Write tools take the request.** `write_resource`, `write_layer`, `delete_resource`,
  `write_package_file`, `delete_package_file`, `validate_draft`, `run_scenarios` and `accept_draft` take
  `authoringRequest` and no `draft`, and a call with `draft` does not match the tool's input schema. The input is not named `request`, which already names a publish request in
  `accept_draft`, `run_scenarios` and `test_package`. A write acts only on that request's draft, only for its author
  and only in Change. `accept_draft` acts only in Ready, under [accepting](authoring-requests.md#accepting).
- **A check ends the Change**. On an outside app's own request in Change, a `validate_draft` with no `error` diagnostic, or a
  `run_scenarios` read-back whose run has the status `succeeded`, ends the Change, on a draft with at least one change. The call that
  starts a run ends nothing. The answer of the tool stays the diagnostics or the run. A request that Studio sent is never ended
  this way. Ending the Change is best effort: if the engine refuses it or the request has moved, nothing is stored, and the app's next
  passing check tries again. See [outside apps](authoring-requests.md#states).
- **The page's address.** Each answer about a request carries `address`, which is
  `https://<host>/studio?app=<name>&view=requests&request=<id>`, see
  [the request panel](ai-authoring-in-studio.md#the-request-panel).
- **The accept gate**. An `accept_draft` that the rules refuse at the gate, see
  [the gate](authoring-requests.md#accepting), answers the JSON-RPC error `-32042` (`URLElicitationRequiredError` of
  [the pinned version](#route-and-transport)) whose `data.elicitations` holds one elicitation of the mode `url`, with an `elicitationId`, a
  `message` and the page's address as its `url`. A gate never uses form mode, because
  an AI drives the answer in form mode, while a URL opens Axis in the person's own browser session. A client that
  did not declare `elicitation.url` at `initialize` gets a tool error whose text is the refusal's text followed by the address.
  The server sends no `notifications/elicitation/complete`, because it offers no server-sent stream, so the client reads the result by calling again.
- **Gates.** No tool approves a plan. A call with `authoringRequest` on a request in `awaitingApproval` answers
  as [the accept gate](#tools) does, with the text that the author approves the plan on the request's page, and stores no
  draft and no step. In any other state the call does not fit, such as a write on a `ready` request or an
  `accept_draft` on a `working` one, it is a plain tool error, as it is for an unknown request or one of another author or application.
- **One input.** The eight tools that write, validate, run or accept a draft take `authoringRequest`. The first write makes the
  request's draft and every later call uses it. `validate_draft` and `run_scenarios` on a request with no draft are a tool error and make none. A
  write acts on a request in `working` or `fixing`. `validate_draft` and `run_scenarios` also act on one in `checking`, where the agent host runs its
  checks, and `accept_draft` acts on one in `ready`. A `run_scenarios` or `accept_draft` with `request` reads back a run or an accept of the request's draft in any state of the request, because an accept
  moves the request out of `ready`. A `write_package_file` or `delete_package_file` stores no `write` step, because a package file has no
  resource.

### Reference topics

`read_reference` takes a resource kind as its topic. It answers the kind's JSON Schema, which the
[configuration pipeline](configuration.md) checks resources against, and the text of the pages that
describe the kind. Both are embedded in the server at build time, so an agent reads the rules of the
version it talks to. An unknown topic answers a tool error with a fixed title.

| Topic              | Pages                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------ |
| `application`      | [Resource files](resource-files.md), [Entity logic and sequences](entity-logic-and-sequences.md) |
| `entity`           | [Resource files](resource-files.md), [Entity logic and sequences](entity-logic-and-sequences.md) |
| `site`             | [Resource files](resource-files.md)                                                              |
| `page`             | [Resource files](resource-files.md), [Frontend](frontend.md)                                     |
| `text`             | [Resource files](resource-files.md)                                                              |
| `seed`             | [Resource files](resource-files.md)                                                              |
| `dataSource`       | [Data sources](data-sources.md)                                                                  |
| `rule`             | [Resource files](resource-files.md)                                                              |
| `sequence`         | [Resource files](resource-files.md), [Entity logic and sequences](entity-logic-and-sequences.md) |
| `process`          | [Processes](processes.md), [Process flow](process-flow.md)                                       |
| `form`             | [Form resource and form widget](form-widget.md), [Form conditions](form-conditions.md)           |
| `role`             | [Roles and policies](roles-and-policies.md)                                                      |
| `policy`           | [Roles and policies](roles-and-policies.md)                                                      |
| `connector`        | [Connectors, events and endpoints](integration-resources.md)                                     |
| `identityProvider` | [Axis's identity provider](identity-provider.md)                                                 |
| `event`            | [Connectors, events and endpoints](integration-resources.md)                                     |
| `endpoint`         | [Connectors, events and endpoints](integration-resources.md)                                     |
| `trigger`          | [Connectors, events and endpoints](integration-resources.md)                                     |
| `webhook`          | [Outbound webhooks](outbound-webhooks.md)                                                        |
| `migration`        | [Migrations and recomputing](migrations.md), [Resource files](resource-files.md)                 |
| `scenario`         | [Test scenarios](test-scenarios.md)                                                              |
| `contract`         | [Module contracts](module-contracts.md)                                                          |
| `layer`            | [Customization layers](customization-layers.md)                                                  |

`McpReferenceTopicsDocumentationTests` compares this table with the server's map and with the resource
kinds.

## Limits

A call to the server is limited in rate and size, and counts toward no quota.

- **Rate limit.** Every call to `/mcp` counts in the MCP partition, by tenant and client id, see
  [rate limits](headers-and-rate-limits.md#rate-limits).
- **No quota**. No call counts toward a quota, because the author's own key or the client's
  own model pays, see [a person's own key](model-bindings.md#a-persons-own-key).
- **A subscription**. A Claude subscription is used only through an outside client, which
  signs in as the person, see [a person's own key](model-bindings.md#a-persons-own-key).
- **Size.** `POST /mcp` refuses a request body over 1 MiB with `413`, so a tool input is at most 1 MiB.
- **Output pages.** `diff_draft` answers the diff of a draft in pages of whole entries of at most 1 MiB, as
  the [draft diff](authoring-revisions.md#draft-diff) route does, and a page's `cursor` reads the next one.
- **Output size.** An output of `read_reference`, `read_resource`, `read_module_resource`, `read_package_file`,
  `list_applications`, `list_resources`, `read_names`, `check_expression`, `validate_draft` or
  `list_package_files` that is over 1 MiB comes in pages of `{ part, cursor }`. `part` is the next piece of the output's JSON text, and
  a page is at most 1 MiB. The same input with the page's `cursor` reads the next page, and the last page's
  `cursor` is null. A cursor that the current output did not give, because it is made up or the output changed
  since, answers the tool error "The cursor is not one this output gave."
- **Output size of the write and run tools** _(planned for M36)_. `write_resource`, `delete_resource`,
  `write_layer`, `write_package_file`, `delete_package_file`, `run_scenarios`, `test_package` and `accept_draft`
  answer at most 1 MiB, and a larger output is cut into pages that its `cursor` reads.

## Audit

What an agent did is recorded, but never the content it read or wrote.

- **Calls.** Each successful write tool call writes an audit record with the person, the client id, the tool, the
  application, the draft and the resource ids. A package file tool records no resource id, because a package file has none.
  The fields are in [audit actions](audit-records-and-sequence-counters.md#audit-actions).
  `propose_plan` writes the send's `authoringRequest.sent` record and no tool record, and `read_request` writes none. `request_changes` writes none, as the request-changes route writes none.
  `run_scenarios` and `test_package` write none, as a [test](authoring-publishing.md#test) writes none. `accept_draft` writes one only when it queues an accept,
  and none when it answers an accept that is already queued or running or reads one.
- **Consent revocation.** A [revoke](user-administration.md#outside-mcp-clients) writes an audit record in the tenant
  database and one in the platform database, see [audit actions](audit-records-and-sequence-counters.md#audit-actions).
- **Consent.** A client's first `/mcp` call for a person after the person consents writes the platform audit record
  `tenant connected-app consent`, with the person as actor and `client:<clientId>` in `changed`, see
  [platform audit records](tenant-setting-commands.md#platform-audit-records). `axis.mcp_consents` remembers the
  record, so later calls write none. A revoke resets it, so the next consent is recorded on its first call. A call with a
  token of the agent host's own client, `axis-agent`, writes none. The record's time is the call, not the consent, and a
  client that never calls `/mcp` leaves none.
- **Consent in the realm.** The realm stores no consent event, because Axis does not turn on the realm's stored
  events. Keycloak records a consent given on its consent page only as a detail of its sign-in event, not as an
  event of its own.
- **Logs.** The server logs each call's tool, client id and outcome, and the
  [log inventory](log-inventory.md#security-events) lists the event.
