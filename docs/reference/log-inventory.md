# Log inventory

This page lists every log Axis writes: what it records, its format, where it goes, who reads it and how long it is
kept. The design of telemetry is in [telemetry](../architecture.md#telemetry), and the rows of the
[ASVS](asvs-data-and-operations.md#v16-security-logging-and-error-handling) chapter on logging point here. OTLP is the OpenTelemetry export protocol.

## Logs

Axis writes eight logs: five streams of log entries for the operator, and three kinds of rows in a database.


| Log                                | Events                                                                                                                           | Format                                                              | Where it goes                                                                                          | Who reads it                                   | Kept for                                            |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------- | --------------------------------------------------- |
| Server console                     | Startup, failed requests, query timeouts, refused bearer tokens, `403` answers, refused provisioning calls and MCP tool calls, see [logs](telemetry.md#logs)          | One line per entry, with a UTC timestamp, a level, a category, the scopes and the message. A line feed in the message or an exception becomes a space | Standard output of the server                                                                          | The operator                                   | The operator's: the container runtime or log driver |
| Worker console                     | Startup, failed steps, failed work items, skipped trigger starts, see [logs](telemetry.md#logs)                            | The same as the server console                                      | Standard output of the worker                                                                          | The operator                                   | The operator's                                      |
| Agent host console                 | Startup, tenant directory reads, authoring request claims and leases, engine turns and their failures, refused or missing request tokens, and model calls with their token counts, see [the agent host](authoring-requests.md#the-agent-host) | The same as the server console | Standard output of the agent host only, with no OTLP export | The operator | The operator's |
| OTLP logs of both hosts            | The same entries as the consoles                                                                                                 | OpenTelemetry log records with the scopes as attributes             | The operator's collector, when an endpoint is set. Outside Development the endpoint must be `https`, see [telemetry export](host-settings.md#telemetry-export) | The operator, in the collector's tools         | The operator's: the collector's store               |
| Axis.Admin output                  | One line per tenant and step of each command, including the publisher's loops, such as `<tenant> scenario <name> skipped: …`, see [output and exit codes](administration.md#output-and-exit-codes) and [the publisher](publisher.md#publisher) | Plain text lines with no timestamp, level or scope, such as `<tenant> <step> ok`. Errors go to standard error | Standard output and standard error of the command, or of the publisher's container | The operator, and the scripts that run the commands | The operator's: the terminal, the Job's pod log or the container runtime |
| Tenant audit records               | Examples, such as record writes, imports and exports, process steps, task actions, operator commands, publish and activation, webhook deliveries, user commands, application settings, MCP tool calls and consent revokes, and sign-in, sign-out and refused sign-in. [Audit records](audit-records-and-sequence-counters.md#audit-records) names the writers, and the [audit actions](audit-records-and-sequence-counters.md#audit-actions) list gives the action names | Rows of `axis.audit_records` in the tenant database, see [audit records](audit-records-and-sequence-counters.md#audit-records-and-sequence-counters) | The tenant database, in the same transaction as the action                                             | Users with a grant, through the record history, the operator, and administrators through the users list, which shows the time and actor of each person's newest user command | Forever. The database rejects every update and delete |
| Platform audit records             | Every `Axis.Admin` command that acts on a tenant, see [platform audit records](tenant-setting-commands.md#platform-audit-records) | Rows of `platform.audit_records`                                    | The platform database                                                                                  | `Axis.Admin` only. The server and the worker cannot read them | Forever. The database rejects every update, delete and truncate |
| Step history and call attempt rows | Every step run and every connector, package or lookup call attempt, with the `trace_id` of the run, see [tables](process-tables.md#tables) | Rows in the tenant database                                         | The tenant database                                                                                    | Users who may inspect the instance, and the operator | As long as the instance's rows                      |

- **Keycloak.** The events of the identity provider that Axis ships belong to it. Its sign-in and
  admin events are the operator's, see [Axis's identity provider](identity-provider.md). Axis does not turn on a
  realm's stored events, so a realm stores no consent event, see [audit](mcp-server.md#audit).
- **Access.** Console and OTLP logs, and the output of Axis.Admin, are the operator's to protect. Axis writes no log file, so no
  file permission is needed. The database rejects changes to the audit tables, see the
  [ASVS](asvs-data-and-operations.md#v16-security-logging-and-error-handling) row for protected logs.
- **Storage and retention.** The operator owns the storage and the retention of console output, OTLP
  logs and the output of Axis.Admin. Axis sets neither, and ships no collector.
- **Nothing else.** The hosts and Axis.Admin store or send logs nowhere else than the rows above.

## Security events

Each security event is logged in one of the logs above, or counted by a metric.

| Event                                      | Logged as                                                                                                             |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Sign-in, sign-out and a refused sign-in    | Tenant audit records `session.signedIn`, `session.signedOut` and `session.signInRefused`, with the reason and the client address |
| A refused bearer token                     | A warning with the tenant, the caller kind and the reason. The reason is a fixed text or the type of the exception that the token library threw, never its message or any part of the token |
| A `403` answer                             | A warning with the HTTP method and the route template, such as `/api/apps/{app}/entities/{entity}/records`, and no path or query string in its message or properties. It covers a missing grant, a record outside the user's filters, a missing CSRF header and the Studio role checks |
| A refused provisioning call                | A warning with the HTTP method, the route template, the operator's id, the status and a fixed reason, and no path, query string, body or `Idempotency-Key` in its message or its own properties, see [the provisioning API](tenant-lifecycle.md#provisioning-api). Like every entry written while a request runs, it carries the framework's `RequestPath` scope, which holds the path. It covers a `4xx` other than `401`, `403` and `429` for a signed-in caller |
| A rate-limit refusal (`429`)               | The counter `axis.rate_limits.refused`, by partition, see [rate limits](headers-and-rate-limits.md#rate-limits)         |
| An MCP tool call                           | An information entry with the tool, the client id and the outcome, never the input or the output. A tool the server does not know is logged as `unknown` |
| Publish and activation                     | Tenant audit records, when they succeed and when they fail                                                            |
| A platform setting command                 | A platform audit record, see [platform audit records](tenant-setting-commands.md#platform-audit-records)               |

- **No entry for an anonymous `401`.** A request with no token, and one with no session, writes no
  entry. It carries no signal beyond noise.
- **A valid token.** It writes no entry of its own. The audit records of the actions it performs
  name the caller.
- **Alerts** _(planned for M32)_. Each event above is also a metric, and the Helm chart ships alert
  rules for a spike of refused sign-ins, refused tokens, `403` answers and `429` refusals per
  tenant, a failing health check and a failed startup check.

## Entry metadata and time

Each entry says when, where, what and, for an audit record, who, so that entries of different hosts line up.

- **When.** The console of each of the three hosts shows a UTC timestamp, such as
  `2026-01-31T09:30:12.345Z`. Lines of Axis.Admin carry none. OTLP records carry their own timestamp. An audit record's `occurred_at` is `timestamptz`.
- **Where.** The service name, and the `TenantId` in the scope of a request.
- **What.** The message names things and never holds a value, see
  [what telemetry never holds](telemetry.md#what-telemetry-never-holds).
- **Correlation.** The `TraceId` and `SpanId` in the scope, and the `traceId` of a problem details
  answer, see [correlation](telemetry.md#correlation).
- **Who.** A log entry holds no user id, by design, with two exceptions. A refused provisioning call names its
  operator caller, a platform caller and no tenant user. A notify step or an escalation that finds no
  email for a user logs that user's id, never the address, see [email](notifications.md#email). The
  audit record holds the actor.
- **Clocks.** The operator keeps the clocks of the hosts in sync, for example with NTP, so the
  timestamps of the server, the worker, the database and the collector line up.
