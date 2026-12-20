# Security headers and rate limits

This page lists the security headers that the server sets on every response, and the rate limits on the routes that a
caller can repeat. The reasons for both are in [D85](../decisions/d85-rate-limits-and-security-headers.md).

## Security headers

The server sets these headers itself, so they are the same under `scripts/dev.sh`, Docker Compose and the Helm chart,
and behind any proxy.

| Header                       | Value                                                                                                                                                                                                                | On                                                             |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `Content-Security-Policy`    | `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'` | Every response                                                 |
| `Strict-Transport-Security`  | `max-age=31536000; includeSubDomains`                                                                                                                                                                                | Only when the request's scheme is `https`                      |
| `X-Content-Type-Options`     | `nosniff`                                                                                                                                                                                                            | Every response                                                 |
| `Referrer-Policy`            | `strict-origin-when-cross-origin`                                                                                                                                                                                    | Every response                                                 |
| `Cross-Origin-Opener-Policy` | `same-origin`                                                                                                                                                                                                        | Every response                                                 |
| `Permissions-Policy`         | `camera=(), microphone=(), geolocation=(), payment=(), usb=()`                                                                                                                                                       | Every response                                                 |
| `Cache-Control`              | `no-store`                                                                                                                                                                                                           | Every response under `/api`                                    |
| `Clear-Site-Data`            | `"cache", "storage"`                                                                                                                                                                                                 | A successful `POST /api/auth/sign-out`                         |
| `Clear-Site-Data`            | `"cache", "storage"`                                                                                                                                                                                                 | A successful `POST /api/cell/auth/sign-out`                                 |

- **Scripts stay strict.** The SPA has no inline script and calls no `eval`, and scripts come only from the server's
  own origin.
- **The import map of custom widgets** _(planned for M22)_. When [custom widgets](custom-widgets.md) are installed,
  `script-src` lists the `sha256` hash of their import map, the one script that is not a file of the server's origin.
- **Styles allow inline.** The UI library writes `<style>` tags at run time, so `style-src` allows `'unsafe-inline'`.
  An injected style cannot run code.
- **HSTS.** The scheme is the one after the [forwarded headers](host-settings.md#forwarded-headers) rules. The server
  never sends the header in `Development`, so a developer's browser does not remember it for `localhost`.
  `includeSubDomains` meets ASVS Level 2 and tells browsers to refuse plain http on every subdomain of a tenant's host,
  so an operator must serve those subdomains over https.
- **Clear-Site-Data.** A successful sign-out tells the browser to drop the site's HTTP cache, `localStorage`,
  `sessionStorage` and IndexedDB (ASVS V14.3.1). A refused sign-out, such as one without the CSRF header, sends no such
  header. See [security](security.md).
- **Base URI.** `base-uri 'none'` meets ASVS V3.4.3. The SPA has no `<base>` element.
- **Content-Type.** Text, JSON and XML answers name `charset=utf-8`, including problem details, the SPA page and static
  files. An answer that already names a charset keeps it. An attachment keeps the file's media type, because the server
  does not know the encoding of an uploaded file.
- **Static files.** The SPA's hashed files under `/assets/` get `Cache-Control: public, max-age=31536000, immutable`.
  `index.html` and the other files keep the revalidation by ETag. `no-store` applies only under `/api`, and replaces any
  `Cache-Control` that an endpoint there sets.
- **Every answer.** The headers are written when the response starts, so error answers, `401`, `403` and the tenant
  `404` carry them too.
- **Under `scripts/dev.sh`.** Vite serves the SPA page on port 5173 without the policy, so only the API answers that it
  proxies carry the headers. A violation then shows up only in the E2E run, Docker Compose or the Helm chart.
- **File download.** A file download keeps to this policy and adds `Content-Disposition: attachment`. A custom widget
  bundle is served from the server's own origin and calls no `eval`.
- **The file origin.** _(planned for M40)_ An inline preview of a file is served from the origin that
  `Files:PreviewOrigin` names, see [preview](file-fields.md#download). Its answers carry a
  `Content-Security-Policy` with no script, a `sandbox` and a `frame-ancestors` that lists only the hosts of the
  tenant, so only the application's own pages can frame a file. They send `Content-Disposition: inline` and
  `X-Content-Type-Options: nosniff`, and a `Cross-Origin-Resource-Policy` that keeps a page of another site from
  embedding the file. The SPA's `img-src` and `frame-src` list that origin and nothing else, so the origin needs
  no change to `script-src`.

### Header tests

- **Integration tests** check the headers on the SPA page, a static file, an API response, a `401` and the `404` for
  an unknown host, and the exact `Content-Type` with its charset on those answers and on a `403`. They check that HSTS
  is missing on plain http and in `Development`, and that HSTS follows the forwarded scheme only from a named proxy.
- **A unit test** shows which types get a charset.
- **The header table.** A unit test reads the table above and compares each header and its value with the headers
  that the server sets on an https answer under `/api`, and with the sign-out `Clear-Site-Data`. It fails on a header
  or value that one side lacks.
- **The Playwright run** uses the shared `test` of `tests/e2e/test.ts`, which fails any test whose pages report a
  Content Security Policy violation.

## Rate limits

The server limits how often a caller may repeat a request, with the ASP.NET Core rate limiter, so that one caller
cannot use up a replica.

| Partition  | Routes                                                                                                                                                                 | Counted by           | Setting                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------- |
| Sign-in    | `GET /api/auth/sign-in` and `GET /api/auth/callback`, and the [cell console](cell-console.md#sign-in)'s `GET /api/cell/auth/sign-in` and `GET /api/cell/auth/callback` | Client address       | `RateLimits:SignIn`     |
| Session    | Every other route that takes a session                                                                                                                                 | Tenant and user      | `RateLimits:Session`    |
| Bearer     | Inbound endpoints, [service accounts](security.md#service-accounts) and [customer-hosted runners](package-runners.md#customer-hosted-runners)                          | Tenant and caller id | `RateLimits:Bearer`     |
| Publishing | Studio validate, publish, preview, draft preview, test, build, run and activate requests                                                                               | Tenant and user      | `RateLimits:Publishing` |
| MCP        | `/mcp`, the [MCP server](mcp-server.md)                                                                                                                                | Tenant and client id | `RateLimits:Mcp`        |

### How a limit counts

- **Per replica.** Each replica counts on its own, in memory. A shared count would need a store that the stack does not
  have, or a database round trip on each request. So the limit an installation sees is the number of replicas times
  the setting.
- **No override per tenant.** Every tenant gets the same limits.
- **Settings.** Each setting is a number of requests per minute for one replica, see
  [rate limit settings](host-settings.md#rate-limit-settings). A value of zero or less, or one that is not a number,
  stops the server's start and names the setting. The defaults are set so that the
  [load test](performance.md#load-test) never reaches them.
- **Short burst.** Each caller has a bucket of request allowances. It holds one minute's worth, which is the setting,
  and gets a sixth of it back every 10 seconds. So a page that makes a burst of API calls passes, and `Retry-After` is
  at most about 10 seconds.
- **Client address.** It follows the [forwarded headers](host-settings.md#forwarded-headers) rules. Requests with no
  client address, such as those on a Unix socket, share one sign-in count.

### Which partition counts a request

- **Where it runs.** The limiter runs after the tenant is resolved, the CSRF check and authentication, so a refused
  write costs nothing and the caller is known. A request that fails the CSRF check, or has no valid session or token,
  still gets its `403` or `401`, never a `429`. The one exception is the sign-in callback.
- **The partition follows the route and the kind of caller.** A bearer request on a route that also takes a session
  counts as bearer. The status poll `GET /api/studio/apps/{application}/requests/{id}`, `POST /api/auth/sign-out` and the
  cell console's `POST /api/cell/auth/sign-out` count as session, not as publishing or sign-in.
- **No valid session or token.** A request on a session or bearer route with no valid session or token counts in that
  route's partition by tenant and client address. So it is not unlimited, and a user's empty bucket never turns an
  anonymous `401` into a `429`. On an MCP route that count is by tenant and client address too.
- **MCP.** A call to `/mcp` counts in the MCP partition, whatever its method. The count key is the tenant and the
  token's client id, which is its `azp` claim, so everyone who uses one client in a tenant shares one count and
  another client of the tenant has its own. A valid token with no `azp` claim counts by tenant and person.
- **The callback.** The OIDC handlers answer `GET /api/auth/callback` and the cell console's `GET /api/cell/auth/callback`
  inside authentication, so the limiter counts each callback just before authentication. It shares the sign-in count of
  its client address.
- **Open routes.** `GET /api/site`, `GET /api/texts/{locale}`, `GET /.well-known/oauth-protected-resource/mcp`, `/health` and
  the SPA's static files and pages have no limit.
- **The control plane**. The [control plane](control-plane.md) is another service with limits of
  its own: the `sign_up` partition of [sign-up](sign-up.md#bots-and-abuse). It counts its refusals in the same metric, with `sign_up` as
  `axis.partition`, see [the control plane's metrics](control-plane.md).
- **The billing API**. The control plane's [billing API](billing-api.md#rate-limits) has a `billing`
  partition, counted by the token's client id. It counts its refusals in the same metric, with `billing` as
  `axis.partition`.
- **Live streams.** _(planned for M43)_ Opening a [live stream](frontend.md#live-pages) counts once in Session. The
  `Live:MaxStreamsPerSession` setting closes the oldest stream of a session when one more opens. The `Live:MaxStreams`
  setting caps the streams that one replica holds, and a stream past it answers `503`, see
  [live page settings](host-settings.md#comment-and-live-page-settings).

### A refused request

- **The answer.** A request over a limit answers `429` problem details titled "Too many requests.", with a
  `Retry-After` header in seconds. The route never runs, so it writes nothing and no audit record.
- **The metric.** `axis.rate_limits.refused` counts the refused requests, with the attribute `axis.partition`:
  `sign_in`, `session`, `bearer`, `publishing` or `mcp`. It carries no tenant, user or address.

### Rate limit tests

- **Billing API tests** (`BillingApiTests`) send billing calls past the limit and expect the `429` with `Retry-After`
  and one refusal in the metric with `axis.partition` `billing`. They show that a refused call with an
  `Idempotency-Key` changes nothing and that its retry after the wait acts once, and that a bad token or a missing
  scope still gets `401` or `403` while the client is over its limit. `BillingLimitsTests` shows that one client id is
  refused once its bucket is empty while another client id is still allowed.
- **Integration tests** send requests past each partition's limit and expect the `429` with `Retry-After`, while a
  request in another partition, of another user, from another client address or of another tenant still passes.
  Another shows that a bearer caller is refused past `RateLimits:Bearer`, and that a refused write still gets its CSRF
  `403` first.
- **MCP integration tests** (`McpRateLimitTests`) send `/mcp` calls past `RateLimits:Mcp` with one client and expect
  the `429` with `Retry-After` and one refusal in the metric with `axis.partition` `mcp`, while another client of the
  same tenant still passes.
- **A unit test** reads every route from the server's endpoint data source and fails on a route that is not open and
  has no partition, that takes a bearer token and has no bearer partition, that is a runner route and has no bearer partition, or that is the MCP route and has no MCP
  partition.
