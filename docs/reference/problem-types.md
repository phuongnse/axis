# Problem types

Every refusal and failure of an Axis API is problem details, as RFC 9457 defines. Its `type` names the kind of
problem, so a client tells one problem from another without reading the English title, which may be reworded. This
page lists the types with their status and meaning, and says how an answer gets its type.

## Problem types

A client acts on a kind of problem, so a type names a kind and not a title or a route. The same kind has the same type
wherever it is answered. The title still tells the cases of one kind apart.

| Type                            | Status | Meaning                                                                                                                         |
| ------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `unexpected-error`              | 500    | The server failed in a way the client cannot act on.                                                                            |
| `invalid-request`               | 400    | The request is malformed, or a value in it breaks a rule that its title or errors name.                                         |
| `authentication-required`       | 401    | The request has no valid session or token, so the client must authenticate.                                                     |
| `no-grant`                      | 403    | The caller's grants or platform roles do not allow the action, the record or the fields.                                        |
| `csrf-header-missing`           | 403    | A browser write under `/api` did not carry the `X-Axis-Csrf` header.                                                            |
| `tenant-read-only`              | 403    | The tenant is read-only, so the write is refused.                                                                               |
| `quota-exceeded`                | 403    | The tenant has reached a quota that refuses the request.                                                                        |
| `operator-terms-pending`        | 403    | The operator's new terms wait for a tenant administrator to accept them.                                                        |
| `recent-sign-in-required`       | 403    | The action needs a recent sign-in at the identity provider.                                                                     |
| `origin-not-allowed`            | 403    | The request comes from an origin the route does not serve.                                                                      |
| `network-not-allowed`           | 403    | The request comes from a network address the route does not serve.                                                              |
| `not-assignee`                  | 403    | The task is assigned to someone else, so the caller cannot act on it.                                                           |
| `not-found`                     | 404    | Nothing is served at this host or path, or the thing asked for does not exist.                                                  |
| `access-check-pending`          | 409    | Access cannot be decided yet, because a field it depends on is being recomputed.                                                |
| `stale-version`                 | 409    | The thing changed since the version the request names was read, so the client reads it again.                                   |
| `field-recomputing`             | 409    | A field the request sorts, searches, filters or groups on is being recomputed.                                                  |
| `value-not-unique`              | 409    | A value repeats one that must be unique, such as a unique field, a view name or an email address.                               |
| `state-conflict`                | 409    | The current state of the thing the request changes does not allow the change.                                                   |
| `cell-full`                     | 409    | The cell holds as many tenants as it may, so the control plane picks another cell.                                              |
| `gone`                          | 410    | The thing existed but was deleted for good, such as an export after 7 days.                                                     |
| `content-too-large`             | 413    | The request body or a file in it is larger than the limit.                                                                      |
| `unsupported-media-type`        | 415    | The request body, or a file in it, has a media type the route does not accept.                                                  |
| `unprocessable-value`           | 422    | The request is well formed, but a value in it names nothing known or breaks a rule that its title names.                        |
| `idempotency-key-reused`        | 422    | The idempotency key was used before with a different input.                                                                     |
| `version-required`              | 428    | The write must name the version it was made from in `If-Match`, or send `If-None-Match: *` for a thing that does not exist yet. |
| `too-many-requests`             | 429    | The caller has used up its rate limit and must wait for the `Retry-After` time.                                                 |
| `identity-provider-failed`      | 502    | The identity provider failed, so the action was not done.                                                                       |
| `cell-unreachable`              | 502    | A cell that the request needs could not be read, so the action was not done.                                                    |
| `query-timeout`                 | 503    | A database query ran past its time limit.                                                                                       |
| `tenant-unavailable`            | 503    | The tenant's host is known, but the tenant cannot be served now.                                                                |
| `tenant-busy`                   | 503    | The tenant has no free query lease, so the client waits for the `Retry-After` time.                                             |
| `release-changed`               | 503    | The application's active release changed on every attempt, so nothing was written and the client sends the request again.       |
| `not-configured`                | 503    | A setting the route needs is missing, so an operator must configure it.                                                         |
| `temporarily-unavailable`       | 503    | A read failed for now, so nothing was changed and the client tries again in a moment.                                           |
| `write-lock-unavailable`        | 503    | The application's write lock could not be taken, so nothing was written and the client tries again.                             |
| `identity-provider-unavailable` | 503    | The identity provider did not answer, so nothing was done and the client tries again later.                                     |

- **The three `reason` values stay.** An answer of `tenant-read-only`, `quota-exceeded` or `operator-terms-pending`
  also carries a `reason` member with the same name as its type, see [record API errors](record-api.md#errors),
  [the read-only tenant](subscriptions.md#the-read-only-tenant), [quota refusals](tenant-quotas.md#refusals) and
  [the operator's new terms](security.md#the-operators-new-terms).
- **Every answer has a type.** _(planned, #5480)_ Every problem details answer of the server and the control plane has a
  type of this list, whatever its status.

## The URI

The `type` of an answer is the link to its row on this page, `https://github.com/phuongnse/axis/blob/main/docs/reference/problem-types.md#<name>`,
so a person who follows it reads what the type means. The URI never changes, so this page keeps its path. GitHub gives
a table row no anchor, so the `#<name>` part opens the page and does not scroll to the row.

## One status per type

A type has one status, and the code that answers it takes the status from the type, so a type is never answered with
another status.

## Defaults

The answer of an unexpected exception is a `500` with the type `unexpected-error`. A `400` that has no type of this
list, such as a body the framework cannot read, has the type `invalid-request`. An answer of any other status that has
no type of this list keeps the type that the framework gives it.

## How the list stays true

The table is the list of types in `Axis.Hosting`, in the same order, and a test fails when the two differ in a name or a
status. The code builds an answer through `ProblemAnswer`, and `scripts/check-problem-types.mjs` refuses a problem built
any other way. A baseline, `scripts/problem-types-baseline.txt`, lists the files that do not use the builder yet. It may
only shrink: the script also refuses an entry for a file that no longer builds a problem by hand.
