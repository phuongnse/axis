import { createHash, randomBytes } from 'node:crypto'
import type { BrowserContext, Page } from '@playwright/test'
import type { AuthoringAccount } from './ai-authoring'
import { expect } from './test'
import { addAuthenticator, submitCode, submitPassword } from './keycloak'
import { required } from './server-settings'
import { setRealmPassword } from './tenant-realm'
import { text } from './texts'
import { liveTotp, nextTotp } from './totp'
import { keycloakAdmin, mapPlatformRoles } from '../../scripts/lib/ai-eval-stack.mjs'

// The outside MCP client that the AI authoring specs use: its registration at the realm, its PKCE sign-in, the administrator's
// Connected apps choice, and the client's calls to /mcp. See the AI authoring refusals spec in docs/testing-e2e-stack.md.

/** An outside client registered in a tenant's realm: its client id, the realm's address and its redirect address. */
export interface OutsideClient {
  clientId: string
  realmUrl: string
  redirect: string
}

/** The answer of one call to /mcp: its HTTP status, its session id and its JSON body, if it has one. */
export interface McpAnswer {
  status: number
  session: string | null
  body: any
}

/** The answer of a tool call: whether it is an error, its text and its structured output, which an error does not have. */
export interface ToolAnswer {
  isError: boolean
  text: string
  output: any
}

/** An initialized session of the MCP server, see openMcpSession. */
export interface McpSession {
  /** A JSON-RPC call, or a notification that has no id. */
  call(method: string, params: Record<string, unknown>, notification?: boolean): Promise<McpAnswer>
  /** A tool call that must reach the tool, whatever its answer. */
  tool(name: string, input: Record<string, unknown>): Promise<ToolAnswer>
  /** A tool call that must not be refused, and answers the tool's structured output. */
  run(name: string, input: Record<string, unknown>): Promise<any>
}

/**
 * Chooses All in Connected apps as the first administrator, in `page` on the tenant's `host`, and expects the choice to be saved.
 * See the AI authoring refusals spec in docs/testing-e2e-stack.md.
 */
export async function allowAllClients(page: Page, host: string): Promise<void> {
  await page.goto(`https://${host}/users`)
  await page.getByRole('link', { name: text('shell.users.connectedApps.title'), exact: true }).click()
  // The pattern does not match "Allow list".
  const all = page.getByTestId('connected-apps').getByRole('radio', { name: /^All\b/ })
  await all.check()
  await page.getByTestId('connected-apps').getByRole('button', { name: text('shell.users.connectedApps.save'), exact: true }).click()
  await expect(page.getByTestId('connected-apps-notice')).toHaveText(text('shell.users.connectedApps.saved'))
}

/**
 * Signs the tenant's first administrator in on `host` in `context`, with a new password and an authenticator, and leaves the page
 * on the tenant's home. See the AI authoring refusals spec in docs/testing-e2e-stack.md.
 */
export async function signInFirstAdmin(context: BrowserContext, tenant: string, host: string): Promise<Page> {
  const firstAdmin = await setRealmPassword(tenant, `first-admin@${tenant}.test`)
  const page = await context.newPage()
  await page.goto(`https://${host}/api/auth/sign-in?returnUrl=/`)
  await submitPassword(page, firstAdmin.username, firstAdmin.password)
  await addAuthenticator(page)
  await page.waitForURL(`https://${host}/`)
  return page
}

/**
 * Posts a registration of a public client named `name`, with the redirect address `redirect`, to the realm at `realmUrl`, and
 * answers the response, so a test can expect 403 before Connected apps allows clients. See the AI authoring refusals spec in docs/testing-e2e-stack.md.
 */
export function registerClient(realmUrl: string, name: string, redirect: string): Promise<Response> {
  return fetch(`${realmUrl}/clients-registrations/openid-connect`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: name,
      redirect_uris: [redirect],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: 'axis:authoring',
    }),
  })
}

/**
 * Registers an outside client named `name` in the tenant `tenant`, which must allow clients already, and gives its tokens the
 * roles of the person who signs in through it, as the agent client has them. See the AI authoring refusals spec in docs/testing-e2e-stack.md.
 */
export async function registerOutsideClient(tenant: string, name: string, redirect: string): Promise<OutsideClient> {
  const keycloak = required('AXIS_E2E_KEYCLOAK_URL', 'the address of Keycloak')
  const realmUrl = `${keycloak}/realms/${tenant}`
  const registered = await registerClient(realmUrl, name, redirect)
  expect(registered.status).toBe(201)
  const clientId = ((await registered.json()) as { client_id: string }).client_id
  await mapPlatformRoles({
    admin: await keycloakAdmin({
      keycloakUrl: keycloak,
      adminSecret: required('AXIS_E2E_IDENTITY_ADMIN_SECRET', 'the secret of the axis-admin client'),
    }),
    realm: tenant,
    clientId,
  })
  return { clientId, realmUrl, redirect }
}

/**
 * Signs `account` in through `client` with PKCE in `context`, clicks Allow on the consent screen and exchanges the code for tokens.
 * `code` is the authenticator code that the sign-in used: a code cannot be used twice in its period, so when `used` is given, the
 * next code after it is used. See the AI authoring refusals spec in docs/testing-e2e-stack.md.
 */
export async function signInThroughClient(
  context: BrowserContext,
  client: OutsideClient,
  account: AuthoringAccount,
  used?: string,
): Promise<{ accessToken: string; refreshToken: string; code: string }> {
  const verifier = randomBytes(32).toString('base64url')
  const query = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: client.redirect,
    response_type: 'code',
    scope: 'openid axis:authoring',
    state: 's',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
  })
  const page = await context.newPage()
  await page.goto(`${client.realmUrl}/protocol/openid-connect/auth?${query}`)
  await submitPassword(page, account.username, account.password)
  const code = used === undefined ? await liveTotp(account.secret) : await nextTotp(account.secret, used)
  await submitCode(page, code)
  // Nothing serves the redirect address, so the page fails to load and the helper reads the request.
  const redirected = page.waitForRequest((candidate) => candidate.url().startsWith(client.redirect))
  await page.getByRole('button', { name: 'Allow', exact: true }).click()
  const authCode = new URL((await redirected).url()).searchParams.get('code')
  expect(authCode).toBeTruthy()

  const exchanged = await fetch(`${client.realmUrl}/protocol/openid-connect/token`, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: client.clientId,
      code: authCode!,
      redirect_uri: client.redirect,
      code_verifier: verifier,
    }),
  })
  expect(exchanged.status).toBe(200)
  const tokens = (await exchanged.json()) as { access_token: string; refresh_token: string }
  return { accessToken: tokens.access_token, refreshToken: tokens.refresh_token, code }
}

/**
 * Opens an MCP session on the tenant's `host` with the client's tokens: the `initialize` and `notifications/initialized` calls
 * must answer 200 and 202, so the returned session is ready for tools. The calls run in a page of `context` on the tenant's origin,
 * because Node's fetch refuses the self-signed certificate. An access token lives 5 minutes and the checks take longer, so a 401
 * refreshes the token once. See the AI authoring refusals spec in docs/testing-e2e-stack.md.
 */
export async function openMcpSession(
  context: BrowserContext,
  host: string,
  client: { realmUrl: string; clientId: string },
  tokens: { accessToken: string; refreshToken: string },
): Promise<McpSession> {
  let accessToken = tokens.accessToken
  let refreshToken = tokens.refreshToken
  const mcpPage = await context.newPage()
  await mcpPage.goto(`https://${host}/.well-known/oauth-protected-resource/mcp`)
  let session: string | undefined
  let nextId = 0
  const post = (token: string, payload: Record<string, unknown>): Promise<McpAnswer> =>
    mcpPage.evaluate(
      async ({ token, session, payload }) => {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        }
        if (session) {
          headers['Mcp-Session-Id'] = session
          headers['MCP-Protocol-Version'] = '2025-11-25'
        }
        const response = await fetch('/mcp', { method: 'POST', headers, body: JSON.stringify(payload) })
        const raw = await response.text()
        return {
          status: response.status,
          session: response.headers.get('Mcp-Session-Id'),
          body: raw.startsWith('{') ? JSON.parse(raw) : null,
        }
      },
      { token, session, payload },
    )
  const call = async (method: string, params: Record<string, unknown>, notification = false): Promise<McpAnswer> => {
    const payload = { jsonrpc: '2.0', method, params, ...(notification ? {} : { id: ++nextId }) }
    let answer = await post(accessToken, payload)
    if (answer.status === 401) {
      const refreshed = await fetch(`${client.realmUrl}/protocol/openid-connect/token`, {
        method: 'POST',
        body: new URLSearchParams({ grant_type: 'refresh_token', client_id: client.clientId, refresh_token: refreshToken }),
      })
      expect(refreshed.status).toBe(200)
      const renewed = (await refreshed.json()) as { access_token: string; refresh_token: string }
      accessToken = renewed.access_token
      refreshToken = renewed.refresh_token
      answer = await post(accessToken, payload)
    }
    return answer
  }
  const tool = async (name: string, input: Record<string, unknown>): Promise<ToolAnswer> => {
    const answer = await call('tools/call', { name, arguments: input })
    expect(answer.status, `${name} answered ${answer.status}`).toBe(200)
    const result = answer.body.result
    return { isError: result.isError === true, text: result.content[0].text, output: result.structuredContent }
  }
  const run = async (name: string, input: Record<string, unknown>) => {
    const answer = await tool(name, input)
    expect(answer.isError, `${name}: ${answer.text}`).toBe(false)
    return answer.output
  }

  const initialized = await call('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'e2e', version: '1' },
  })
  expect(initialized.status).toBe(200)
  expect(initialized.session).toBeTruthy()
  session = initialized.session!
  expect((await call('notifications/initialized', {}, true)).status).toBe(202)

  return { call, tool, run }
}
