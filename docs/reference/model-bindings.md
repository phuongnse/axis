# Model bindings and the authoring eval

The agent host calls a model through an adapter, by a binding that the installation names, so no
model provider is built into Axis and a closed network can use a model of its own. An authoring eval
decides which models Axis supports: a model earns its place by what it does, whoever makes it. This
page gives the bindings and their settings, the runner of NexKit's engine, who pays for a model, a person's own
key, a tenant's own key and the eval. The reasons are in [D150](../decisions/d150-each-authors-own-ai-with-axis-counting-no-requests.md).

## Bindings

A binding names a model and how to reach it. Two kinds of binding stand side by side, and any
installation chooses either.

- **`anthropic`**, for Claude through the Anthropic API, or any endpoint that speaks its Messages
  API. The adapter sends the key in an `x-api-key` header.
- **`openai-compatible`**, for any endpoint that speaks that API, such as OpenAI, Azure OpenAI, Gemini,
  DeepSeek, Qwen, Mistral, or a model the installation serves itself through vLLM or Ollama.
- **Who pays the provider.** Each author's own key pays for the author's requests, see [a person's own key](#a-persons-own-key).
- **No request count** _(planned for M35)_. This holds on premises and in Axis SaaS, and Axis counts no requests.
- **No provider is built in.** The request loop, the tools and the checks talk to an adapter and do
  not know which model is behind it. A call hands the adapter the system text, the messages, the tool
  definitions and an output limit, and gets back text, tool calls and token counts. The limit is never
  above the binding's `MaxOutputTokens`. A new provider is a new adapter, and nothing else changes.
- **Retries.** When the provider answers that it is rate limited, with status 429 or, for `anthropic`,
  529, the call waits as `Retry-After` asks, at most 60 seconds, or 1, 2 and 4 seconds, and tries
  again. After four attempts, or on any other error, it fails with a message that names the binding
  and the status code, never the response body or a header.
- **Tokens.** Each call reports its input, cached and output tokens and writes one log line with the binding,
  the model and the input and output tokens. The input counts its cached tokens too. Only `anthropic` reports
  cached tokens, as its cache reads, and `openai-compatible` reports 0.
- **Tests.** A scripted adapter replays recorded answers for every binding, for the request loop's
  tests and the journey. The host refuses to register it outside Development and Testing. A started
  agent host uses it when `Ai:ScriptedAnswersFile` names a file of answers.

The agent host reads these settings:

| Setting                              | Meaning                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `Ai:Bindings:<name>:Kind`            | `anthropic` or `openai-compatible`                                                                     |
| `Ai:Bindings:<name>:Endpoint`        | The API's base URL. Empty for the provider's own API, which is Anthropic's or OpenAI's by the kind       |
| `Ai:Bindings:<name>:Model`           | The model id, such as `claude-opus-5-5`                                                                |
| `Ai:Bindings:<name>:KeyFile`         | A file that holds the API key, as other secrets are files. A binding with a value needs a key, and each request on it runs on its author's own key, see [a person's own key](#a-persons-own-key), so the installation's key in the file is never sent for a request. Empty for a self-served model with no key. The server reads only whether the default binding's `KeyFile` has a value, for [AI status](authoring-requests.md#routes), and never the file |
| `Ai:Bindings:<name>:MaxOutputTokens` | The largest output of one call, 16,000 by default                                                      |
| `Ai:DefaultBinding`                  | The binding requests use. With no value, AI authoring is off and Studio shows no request panel. The server reads only whether it has a value, for `studioAi`, and whether `Ai:Bindings:<default>:KeyFile` has a value, for [AI status](authoring-requests.md#routes) |
| `Ai:AllowTenantKeys`                 | Whether a tenant may bring its own key, `false` by default. The server and the agent host read it      |
| `Ai:FixRounds`                       | Fix rounds per request, 3 by default, see [budgets](authoring-requests.md#budgets). The server reads it too, for the policies it sends the engine |
| `Ai:RequestTokenBudget`              | Tokens per request, 2,000,000 by default, see [budgets](authoring-requests.md#budgets). The server reads it too |
| `Ai:RequestTimeout`                  | Time per request, 30 minutes by default, which the engine counts from the plan's approval or the newest request for changes, see [budgets](authoring-requests.md#budgets). The server reads it too, and the engine gives each session the time that is left under the policies of the event that asked for it |
| `Ai:EngineUrl`                       | The address of NexKit's engine, `nexkit-engine serve`, `http://engine:8080` by default, see [authoring requests on NexKit's engine](authoring-request-engine.md#the-calls). The server reads it too, and in Helm both pods set `http://127.0.0.1:8080` |
| `Ai:ScriptedAnswersFile`             | A JSON file of recorded answers, each shaped as a Messages API response. With it, every binding replays them in order. Development and Testing only |
| `Ai:HostKeyFile`                     | A file that holds the agent host's own private key, an EC P-256 key in PEM form, or with `KeyService:Kind` set the wrapped key that `platform key wrap --purpose agent-host-key` prints. Optional, and read only with `Ai:DefaultBinding` set. See [AI settings](host-settings.md#ai-settings) |

- **Bad values.** An unknown kind, a missing model, a key file that cannot be read, a
  `MaxOutputTokens` that is not a whole number of at least 1, a default binding that names
  no binding, an `Ai:FixRounds` that is not a whole number of at least 0, an `Ai:RequestTokenBudget` that is not a whole number of at least 1, an
  `Ai:RequestTimeout` that is not a positive time span, or an `Ai:EngineUrl` that is not an absolute http or https URL stops the agent host's start and the server's start, and names the setting, never a value. An `Ai:ScriptedAnswersFile` outside Development and Testing, or one that names a file that cannot be read or that holds no array of answers, also stops the start and names the setting, never the path. So does an `Ai:HostKeyFile` that names a file that cannot be read or that holds no EC P-256 private key, with AI authoring on. An `Ai:AllowTenantKeys`
  that is not `true` or `false` stops the server's start in the same way, and the agent host's start
  with AI authoring on.
- **Secrets.** A key is read from its file at start, kept in memory only, and never logged, sent to a
  tool or stored in a request. An author's own key is opened for the session only, in memory, and is never logged. A tenant's stored key is never sent.
- **Axis SaaS** _(planned for M35)_. It uses an `anthropic` binding with Claude by default, because it does
  well at long runs of tool calls. That is a setting of the cell, not a rule of the platform. No plan
  includes requests, because each author's own key pays.

## The runner

The agent host is the runner of [NexKit's engine](authoring-request-engine.md). It carries out each `runAgent` action by
the engine's runner contract, so the engine never sees a key.

- **What it reads.** The `runAgent` action gives the stage, the change version it starts from, the access, the prompt
  and the stage's result schema, the model and effort, the budget in tokens, time and model calls, a session id and,
  for a fix round, the checks to diagnose first (`diagnose`). The access is read for the plan and the review, and write
  for the change and the fix.
- **How it runs.** It runs the session through [the request's binding](#bindings), with each stage's tools as
  [the states](authoring-requests.md#states) give them. The budget of the action is the
  [budgets](authoring-requests.md#budgets) of the request.
- **On the author's own key.** When the request's binding needs a key, which is when it has a `KeyFile`, every session, the review
  included, runs on [the author's own key](#a-persons-own-key). It never runs on the installation's key or a tenant's key.
- **What it answers.** It answers `output`, `tokens` (input, cached and output), `seconds`, `session` and
  `changeVersion`, and at most one of `limit` with its reset, `transient`, `timedOut`, `noResult` or `error`. The
  `tokens` input leaves out the cached tokens. It answers `session` as the action gave it, and never `untrusted`
  or `upToDate`, because the draft has no base. The author's token is the agent host's identity.
- **Which tools.** The plan stage gets the seven read tools and `propose_plan`. The change and the fix stages get
  the draft tools. The review stage gets the five read tools and `diff_draft`. A call to any other tool gets a tool
  error and never reaches the MCP server.
- **What each stage answers.** Each stage's `output` is in the result schema that its action names, so the engine reads it.
  The plan, the review, the change and the fix stages each fill the fields that Axis has a value for. The change and the fix stages
  answer `done` with the model's last text as the summary, and any field that Axis has no value for is empty. The plan
  is still checked as `propose_plan` checks it, and the review as [its shape](authoring-requests.md#states) says. The agent host
  also gets Axis's own title, plan and review back beside the result, for the request's `plan` and `title` and for the
  review step's `checks.review`. Any other answer from the plan or the review stage is `noResult`. Every action starts a new conversation.
- **The version.** The change and the fix stages answer the draft's tip, read once with `diff_draft` after the
  session. The plan and the review stages answer the version they were given. The change stage makes or reuses the
  request's draft. The fix stage needs a draft that is already stored, and has `noResult` without one. The `publish`,
  `updateChange` and `replaceChange` actions answer the draft's tip in the same way, read with `diff_draft`, so a fix round
  that wrote gives the engine a new version, and a check that fails again is diagnosed. A tip that cannot be read fails the
  action as a `transient` session does: the lease lapses and a later turn runs it again. A moved document holds `v1` until its
  next draft action.
- **The first message.** It is the engine's prompt. In a fix round it starts with the checks in `diagnose` and what
  failed in them, and the prompt follows. The model has written nothing at that point.
- **How a session ends.** The budget's time used up is `timedOut`. The budget's model calls or tokens used up, an
  answer cut off at the output limit, no valid output, a missing draft and an application the author can no longer
  list are `noResult`. The agent host writes the step of a stop by the tokens as `overBudget`, see [budgets](authoring-requests.md#budgets), and
  the step of a session that ended without a result for another reason as `unfinished`, or `noPlan` for a plan. A provider that cannot be reached, a status of 500 or more and an MCP server that did not
  answer as expected are `transient`. A 429 or a 529 after the [retries](#bindings) is `limit`. Any other failure of
  the provider or the binding, an unknown stage and an access that does not match the stage are `error`, and the
  last two call no model. A `401` or a `403` to the author's own key is not an answer: the session stops at once and the turn sends
  `stopped` with `keyRefused`. On a binding that needs no key, the same status is `error`.
- **The reset.** The reset of `limit` is the time of the last answer plus its `Retry-After`, in seconds or as a
  date, with no cap. Without `Retry-After` it is 60 seconds after that answer, the longest the retries ever wait.
  The answer holds no key.
- **No key leaves the host.** The author's key is opened for the session only, as [secrets](#bindings) say, and the engine's state,
  its prompts and its answers hold none. It is sent only to the connection's endpoint, or to the provider's own API when the
  connection names none. It never reaches the MCP server.
- **When the author has no key.** When the binding needs a key and the author has no usable AI connection, or the secret of the
  connection does not open, the session is not run and the turn sends the engine `stopped` with `noKey`, see
  [key failures](authoring-requests.md#states) and [events](authoring-request-engine.md#events).
- **When the provider refuses the key.** When the provider answers `401` or `403` to the author's key, the session is not tried
  again and no other key is tried. The turn sends the engine `stopped` with `keyRefused`, see
  [refused keys](authoring-requests.md#states) and [events](authoring-request-engine.md#events).

## A person's own key

Each author pays for their own requests with their own key. No key of the installation and no key of a
tenant runs a request.

- **Secrets and AI connections.** An author keeps a key as a named secret on the account page, and
  adds an AI connection that names a provider, an optional endpoint and an optional secret, see
  [Secrets](platform-pages.md#secrets) and [AI](platform-pages.md#ai). The browser seals a secret for the agent host,
  and the server stores it only sealed, with no part of it kept in clear, as [key policy](keys-and-data-protection.md#key-policy)
  and
  [D149](../decisions/d149-a-persons-secrets-are-sealed-for-the-host-that-uses-them-and-every-secret-rests-on-a-key-service.md)
  say. A person's secrets are the only AI keys that run a request. The routes are in
  [a person's secrets and AI connections](user-administration.md#a-persons-secrets-and-ai-connections).
- **Whose key runs a request.** A request whose binding needs a key runs only on a key from its
  author's AI connections. An author with no usable connection cannot send such a request. A connection is usable
  when its secret, if it names one, still exists. See [the order of checks](authoring-requests.md#routes).
  Every session of the request, the review included, uses the connection's provider, endpoint and key, and the
  binding gives the model and the output limit. With several usable connections, the one whose provider is the
  binding's kind runs the request, then the most recently updated, then the lowest id. A connection that names no secret
  calls its endpoint with no key, which suits a model with none, and never with the installation's key. The agent host reads
  the connection and the secret over `ConnectionStrings:Platform`, removes the server's wrap and opens the sealed value in memory
  with its host key, see [secrets and AI connections](user-administration.md#a-persons-secrets-and-ai-connections). It sends the key
  only to the connection's endpoint, or to the provider's own API when the connection has none, and the MCP server, the engine,
  a prompt, a log and the runner's answer never hold it. Under `Tenancy:Source=configuration` there is no platform database to read
  connections from, so such a binding stops every request `noKey`. A request whose author has no usable connection any more,
  or whose secret does not open, stops `noKey` at its next session.
- **A binding with no key.** A binding that needs no key, such as a model the installation serves itself in a
  closed network, runs its requests with none.
- **Claude first.** Claude, through an Anthropic API key, is the first model that an author connects.
- **A Claude subscription.** A subscription works only through an outside MCP client, such as Claude Code,
  which signs in as the author and uses the subscription itself, see
  [client registration](mcp-server.md#client-registration). The agent host never uses a subscription.
- **The review.** The review runs on the request's binding with its author's key. The review has no binding
  of its own.

## A tenant's own key

Where `Ai:AllowTenantKeys` is on, a tenant may store its own model key. No request uses it, see [a person's own key](#a-persons-own-key).

- **No tenant key** _(planned for M35)_. A tenant has no model key. `Ai:AllowTenantKeys`,
  the model key routes, the key controls of the Model key section and threats P141 to P143 go, because each
  author's own key pays, see [a person's own key](#a-persons-own-key). The AI authoring switch has
  [its own section](platform-pages.md#ai-authoring) of the users page.
- **The key.** A tenant administrator sets, changes and removes the tenant's own key through the
  [model key routes](user-administration.md#the-tenants-model-key). It is kept as the tenant secret
  `model_key`, encrypted as other tenant secrets are, see
  [storage](storage.md#secrets-in-the-platform-database).
- **The users page** holds [its Model key section](platform-pages.md#model-key), where an administrator sets,
  changes and removes the key.
- **Requests.** A stored tenant key runs no request. A request on a binding that needs a key runs on its author's own key, and a
  request on a binding that needs none runs on the binding as configured, with no key swapped in, see
  [a person's own key](#a-persons-own-key). The key stays stored, and the routes and `Ai:AllowTenantKeys` stay, until the
  tenant key is removed.
- **Audit.** Setting, changing and removing the key write platform audit records with no key value, see
  [when a record is written](tenant-setting-commands.md#when-a-record-is-written).

## The authoring eval

The authoring eval is a set of authoring requests with known outcomes, run through the MCP server
against any model.

- **Cases.** `tests/ai-eval/cases/` holds one JSON file per case: a starting application, from a
  sample, a template or a built-in application, the request text, and the expected outcome.
  - An outcome of the kind `change` names scenarios that must pass on the accepted draft, and may name
    resources that must not change. A scenario of a module is named as the publish request reports it,
    `<module>/<name>`, such as `approvals/AccessStaysWithinTheCeilings`.
  - An outcome of the kind `refusal` names a contract point that must stop the change, such as a
    requester who decides their own request. The case passes when the request ends with no accepted
    draft that breaks the point.
  - `tests/ai-eval/case.schema.json` gives the shape of a case and
    `tests/ai-eval/supported-models.schema.json` the shape of the supported models list.
    `scripts/lint.sh` checks the cases and the list against them.
- **Running.** `scripts/ai-eval.sh --binding <name>` runs every case against one binding. The binding's
  settings come from the `Ai__Bindings__<name>__*` environment variables, and no other binding reaches
  the agent host. The script starts the eval stack and works through the cases one at a time. For each
  case it creates a tenant, sends the request through the agent host and the MCP server as Studio does,
  approves the plan, accepts a `ready` draft and judges the outcome. A case that cannot run is reported
  as `not run`, and its error goes to stderr. The script writes `artifacts/ai-eval/report.json`, or
  `report.json` in the folder that `AXIS_AI_EVAL_REPORT_DIR` names. The report holds the pass bar result
  and, for each case, whether it passed, the reasons, its tokens and its `durationMs`. The smoke tests
  `ai-eval-pass` and `ai-eval-refusal` run the script against a stand-in model, so no paid model is called.
- **Pass bar.** A model is supported when it passes every `refusal` case and at least 90% of the
  `change` cases. The script exits with 0 at or above the bar and 1 below it, and with 1 when the
  stack does not start. It exits with 2 for a wrong argument or a binding with no settings, and then
  starts nothing and writes no report. `tests/ai-eval/supported-models.json` lists the supported
  models with the date and the Axis version of their last pass.
- **When it runs.** _(planned for M35)_ For every supported model before each Axis release, by hand or
  by a workflow that holds the providers' keys. An operator runs it against their own binding the same
  way. The SaaS changes its default model only on the eval's numbers.
- **Not a CI check.** It calls paid models and takes minutes per case, so it is not one of the checks
  of every pull request.
