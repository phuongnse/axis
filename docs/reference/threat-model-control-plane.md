# Threat model: the control plane

This page holds the threats to the control plane, the **C** scope of the
[threat model](threat-model.md). The control plane runs sign-up, trials, subscriptions and plans for Axis SaaS,
apart from the cells. How its rows are found, rated and checked is in
[threat model method](threat-model-method.md).

## The control plane

The control plane has five trust boundaries. Each has its own diagram and table below: the sign-up
page and API, the calls to the cells, the directory's DNS writes, the billing API and the billing events.

```mermaid
flowchart LR
    subgraph people [People]
        Visitor[Visitor who signs up]
    end
    subgraph control [Regional control plane]
        SignUp[Sign-up page and API]
        Directory[Region directory, DNS jobs and cell client]
        Billing[Billing API]
        Events[Billing event jobs]
    end
    subgraph dns [DNS provider]
        Records[(Tenant subdomain CNAME records)]
    end
    subgraph cell [Cell]
        Internal[Internal listener with mutual TLS]
    end
    subgraph operator [Operator]
        BillingSystem[Billing system]
    end
    Visitor -->|HTTPS| SignUp
    SignUp -->|creates tenants through| Directory
    Directory -->|signed DNS updates| Records
    Directory -->|calls over mutual TLS| Internal
    BillingSystem -->|bearer token to| Billing
    Events -->|signed events over HTTPS| BillingSystem
```

### Sign-up page and API

The sign-up page and its API take requests from anyone on the internet, before anyone signs in.
The control plane serves the page and takes the form, see [sign-up](sign-up.md).

```mermaid
flowchart LR
    subgraph people [People on the internet]
        Visitor[Visitor who fills in the form]
        Bot[Bot or script]
    end
    subgraph signup [Sign-up on the control plane]
        Page[Sign-up page]
        Api[Sign-up API and challenge]
        Pending[(Pending sign-ups and held subdomains)]
        Mail[Verification email]
    end
    Visitor -->|form and subdomain check| Page
    Page -->|calls| Api
    Bot -->|repeated requests| Api
    Api -->|stores pending sign-up| Pending
    Api -->|queues the link| Mail
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| C1 | Sign-up spam fills the cells with tenants that nobody uses. | Sign-up page and API | Denial of service | High | **Mitigated** | `SignUpTests` covers the limits: the sixth try in an hour from one client address and the 21st in a day for one company domain answer 429, a verified address gets the trial-used email and nothing is stored, and a disposable domain is refused. `SignUpChallengeTests` covers the proof of work: a forged or expired solution is refused. |
| C3 | A sign-up answer for a verified email reveals whether that email has signed up. | Sign-up page and API | Information disclosure | Medium | **Mitigated** | The answer is `202` with a `{ resend }` token for every address. The token is encrypted, so it looks alike for a new address and one that already had a trial, and `POST /api/sign-up/resend` answers `202` for every token, good or not. An address that already verified a sign-up gets the trial-used email and nothing is stored. Each address gets at most three sign-up emails in 24 hours, and past that the answer is still `202`. `SignUpTests` shows each of these. |
| C4 | A replayed or leaked verification link creates a tenant for someone else. | Sign-up page and API | Spoofing | High | **Mitigated** | The link is single-use and works for 24 hours. Verification changes nothing, the first confirm sets `verified` in one conditional update and a second answers `409`, and both routes refuse an expired or unknown token. Only the SHA-256 of the token is stored. The token travels after `#` and in the request body, so no request line holds it. The confirm answers a random progress secret and stores only its SHA-256. `SignUpTests` shows each of these. |
| C5 | A forged or replayed proof of work passes the bot check. | Sign-up page and API | Tampering | Medium | **Mitigated** | The control plane signs each challenge with its own key and it expires after 10 minutes. `POST /api/sign-up` checks the solution before the limits and the form, and refuses a missing, malformed, wrong, expired or used one under `/altcha`. It stores each accepted solution in the database until it expires, so the solution works once across replicas, and a try without a good solution never uses up the address's limit. `SignUpTests` shows each of these. |
| C20 | Someone who guesses or copies a sign-up's id learns how far its trial is and its address. | Sign-up page and API | Information disclosure | Low | **Mitigated** | `GET /api/sign-up/{id}` answers only a caller that sends the progress secret in the `Sign-Up-Secret` header, and the control plane compares the SHA-256 of that secret with the stored hash in constant time. An unknown id, a malformed id, a pending sign-up, a missing secret and a wrong secret all get the same `404` with no body. The secret is in no request line. `SignUpTests` shows this. |

Open threats, which no issue closes yet, see [threat model method](threat-model-method.md#how-it-is-filled):

- C2 (Information disclosure, Medium): the subdomain check reveals which tenant subdomains exist.

Repudiation and elevation of privilege do not apply to the page itself. A new tenant's records and grants
are covered by P3 and P7 in the [product threat model](threat-model-product.md).

### Control plane to cells

The control plane reaches each cell only over the cell's internal listener, with mutual TLS. The
control plane's side of that call is in [reaching the cells](control-plane.md#reaching-the-cells).

```mermaid
flowchart LR
    subgraph cp [Regional control plane]
        Client[Cell client with its certificate and secret]
    end
    subgraph cell [Cell]
        Internal[Internal listener]
        Api[Provisioning API under /api/cell/]
    end
    subgraph attacker [Someone with a stolen credential]
        Thief[Holder of a copied certificate or secret]
    end
    Client -->|mutual TLS and bearer token| Internal
    Internal -->|serves| Api
    Thief -->|calls the listener| Internal
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| C6 | A stolen control plane client certificate or secret acts on every tenant of a cell. | Control plane to cells | Spoofing | Critical | **Mitigated** | `CellInternalListenerTests` shows that a call needs both the region authority's client certificate and an operator-realm token. The control plane's secrets reach it only as projected files, see `scripts/helm-controlplane.test.mjs`. Theft of both is still possible, so the threat is reduced, not removed. |
| C7 | The control plane calls a cell without mutual TLS. | Control plane to cells | Information disclosure | High | **Mitigated** | `CellClientTests` (the client presents its certificate and a bearer token over https, a client without the certificate fails, a certificate of another authority is not trusted, and http is never called) and `ControlPlaneOptionsTests` (an http internal or token URL of a cell, and a listed cell without its client certificate, stop the start). |
| C8 | A cell's internal listener accepts a call without the control plane's certificate. | Control plane to cells | Spoofing | Critical | **Mitigated** | `CellInternalListenerTests` shows that a call without a client certificate fails, a certificate of another authority fails, and a valid certificate with a tenant-realm token answers 401. |

Repudiation does not need a row: each job writes a platform audit record with its actor, see
[provisioning API](tenant-lifecycle.md#provisioning-api).

### Region directory and DNS

The region directory's jobs write each tenant's subdomain record to its cell's ingress, through the DNS
provider's dynamic update interface. See [routing a host](region-directory.md#routing-a-host).

```mermaid
flowchart LR
    subgraph cp [Regional control plane]
        Jobs[Region directory DNS jobs]
    end
    subgraph dns [DNS provider]
        Server[Authoritative DNS server]
        Zone[(Tenant subdomain CNAME records)]
    end
    subgraph cell [Cell]
        Ingress[Ingress of the cell]
    end
    Jobs -->|signed dynamic update| Server
    Server -->|writes or removes| Zone
    Zone -->|CNAME to| Ingress
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| C9 | A hijacked `CNAME` sends a tenant's traffic to another host. | Region directory and DNS | Tampering | High | **Mitigated** | `Rfc2136DnsRecordsTests` (the adapter signs its dynamic updates with TSIG, a server refuses an update signed with a wrong key, and an answer without a valid signature is a failure) and `CellPickerTests` (placing a tenant writes its record to its own cell's ingress). |
| C10 | A record left behind after a tenant's deletion lets someone take over the subdomain. | Region directory and DNS | Spoofing | High | **Mitigated** | `DirectoryCorrectionTests` (a tenant the correction drops gets an idempotent removal job, and a removal for a tenant that is back keeps its record) and `CellPickerTests` (a late write for a tenant that is gone writes nothing). |

Information disclosure and elevation of privilege do not apply to a `CNAME` record, which holds only a
name and a target.

### Billing API

The operator's billing system drives a tenant's commercial life through the billing API. The control plane
checks the billing client's token and scope on each call and keeps the answer of each call under its
idempotency key, see [signing in](billing-api.md#signing-in) and [idempotency](billing-api.md#idempotency).

```mermaid
flowchart LR
    subgraph operator [Operator]
        BillingSystem[Billing system with the billing client]
        Provider[Identity provider]
    end
    subgraph attacker [Attacker]
        Other[Holder of another client's token or a token without the billing scope]
        Replayer[Retrying or replaying caller]
    end
    subgraph cp [Regional control plane]
        Route[Billing routes: PUT paid-through and plan, POST end, GET subscription, under /api/billing/v1/tenants/id]
        Check[Token and scope check]
        Keys[(control_plane.billing_requests)]
        Subs[(Subscriptions)]
        Audit[(Audit records)]
        Queue[(Job queue)]
    end
    subgraph cellRead [Cell]
        Cell[Tenant read]
    end
    BillingSystem -->|gets a token from| Provider
    BillingSystem -->|bearer token and Idempotency-Key| Route
    Other -->|calls| Route
    Replayer -->|repeats a call| Route
    Route -->|checked by| Check
    Route -->|keeps the answer in| Keys
    Route -->|changes| Subs
    Route -->|appends to| Audit
    Route -->|queues writeQuotas, writeSubscription and resumeTenant in| Queue
    Route -->|reads usage from| Cell
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| C21 | A token of another client, or without the billing scope, changes a subscription. | Billing API | Spoofing | Critical | **Mitigated** | `BillingApiTests` shows that a call with no token, another client's token, a wrong audience or a key of another signer answers `401`, a billing client's token without `axis-billing` answers `403`, and each leaves the subscription, the audit records and the jobs unchanged. `BillingApiTests` shows the same for the end call and the read. `ControlPlaneOptionsTests` shows that without the billing settings every route answers `401`. |
| C22 | A retried call makes a change twice. | Billing API | Tampering | High | **Mitigated** | `BillingApiTests` shows that the same `Idempotency-Key` with the same body answers the first answer again and leaves one audit record and one `writeQuotas` job, five parallel retries act once, and the same key with another body answers `422`. It also shows that the same key sent twice to the end call answers the same text and leaves one audit record, and that a key first used on the paid-through call answers `422` on the end call. |
| C23 | A read shows which tenants exist in another region. | Billing API | Information disclosure | Medium | **Mitigated** | `BillingApiTests` shows that a read, and an end call, for a tenant that another region holds or that no region holds answer `404` alike, and that the cell is not called. |
| C24 | A billing system in a loop floods the control plane. | Billing API | Denial of service | Medium | **Mitigated** | The billing API counts each billing client's calls by the token's client id, after the token check, with a token bucket of 600 calls for each replica. `BillingApiTests` shows that a call past the limit answers `429` with `Retry-After` and counts one refusal in the `billing` partition, that a refused call with an `Idempotency-Key` changes no subscription and writes no audit record, that its retry after the wait acts once, and that a bad token or a missing scope still answers `401` or `403` while the client is over its limit. `BillingLimitsTests` shows that a client whose bucket is empty is refused while another client is still allowed. |

Repudiation does not need a row: each change writes an audit record with the billing client as actor, see
[audit records](billing-api.md#audit-records).

### Billing events

The control plane sends the operator's billing system signed [events](billing-api.md#events) as jobs on its
queue. They flow outward, the opposite way to the billing API's calls.

```mermaid
flowchart LR
    subgraph cp [Regional control plane]
        Change[Change that queues the event job]
        Queue[(Job queue)]
        Job[Event job with the secret file]
    end
    subgraph operator [Operator]
        Receiver[Billing system's receiver]
    end
    subgraph attacker [Attacker]
        Forger[Forger or replayer of an event]
        Reader[Reader of an event in transit]
    end
    Change -->|queues in the same transaction| Queue
    Queue -->|runs| Job
    Job -->|signed POST over HTTPS| Receiver
    Forger -->|sends a forged or replayed event to| Receiver
    Reader -->|reads the event on| Job
```

| Id | Threat | Boundary | Category | Rating | Status | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| C25 | A forged event, or one signed with a leaked secret, tells the billing system something false. | Billing events | Spoofing | High | **Mitigated** | `BillingEventTests` shows a delivered event signed with the secret from its file, so a receiver recomputes the signature from `webhook-id`, `webhook-timestamp` and the body with each of the two secrets that the setting may hold, and a retry keeps the same `webhook-id`. A secret that starts with `whsec_` and is not base64 stops the start, as `ControlPlaneOptionsTests` shows. |
| C26 | An event's personal data is read in transit or sent to the wrong receiver. | Billing events | Information disclosure | Medium | **Mitigated** | `BillingEventTests` shows that an event's body holds no secret, token or password. `ControlPlaneOptionsTests` shows that an address that is not an absolute `https` URL stops the start with a message that names the setting and not its value. The address comes only from the setting, the client follows no redirect and the handler's errors and logs hold neither the address nor the body. |
| C27 | A receiver that is down loses events, and the billing system acts on an old state. | Billing events | Denial of service | Medium | **Mitigated** | `BillingEventTests` shows that a refused event is sent again with the same id and body, and that its last failure ends the job `failed` and is counted by `axis.controlplane.jobs.failed`, as `sendBillingEvent`. |
