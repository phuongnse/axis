import { createHash, randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test'
import { expect, test } from '../test'
import { sparePort } from '../activate'
import { startAgentHost } from '../agent-host'
import {
  askAi,
  createApplication,
  holdAiSpecLock,
  largeRequestScenario,
  planAnswer,
  readJson,
  readText,
  signIn,
  startAuthoringTenant,
  startSpecPublisher,
  withText,
  type ApprovalStep,
  type AuthoringAccount,
  type AuthoringTenant,
  type Resource,
} from '../ai-authoring'
import { csrfHeaders } from '../csrf'
import { addAuthenticator, submitCode, submitPassword } from '../keycloak'
import { platformSecretKey, required } from '../server-settings'
import { chooseTheme } from '../shell'
import { setRealmPassword } from '../tenant-realm'
import { text } from '../texts'
import { liveTotp, nextTotp } from '../totp'
import { agentHostSettings, keycloakAdmin, mapPlatformRoles, tenantHost } from '../../../scripts/lib/ai-eval-stack.mjs'

// The AI authoring refusals: an author asks AI for a request that the approvals contract refuses, and the request ends Failed
// with no Accept and writes nothing. An outside MCP client proposes a plan, the developer approves it on the request's page, and
// the client's change passes its checks, but its accept is refused, because the request is not ready. See the AI authoring
// refusals spec in docs/testing.md.
//
// The tenant is served on the port offset 16, because offsets 0 to 6 and 8 to 15 are taken, and offset 7 is the port of the
// control plane. Its certificate, proxy and browser come from startAuthoringTenant, as the AI authoring journey spec's do.
// The three AI authoring specs hold one lock for their whole run, so they never run at once.

// The publisher runs for the checks of the requests, which take minutes.
test.setTimeout(900_000)
test.describe.configure({ mode: 'serial' })

const tenant = 'ai-refusals'
const host = tenantHost(tenant)
const application = 'AiRefusals'
const refusedRequest = 'Let a requester decide their own request when they are its approver.'
const refusedPlan =
  'Change the route step, so a request goes to its approver even when that approver is the person who asked for it.'
// The module's contract scenario that the refused request fails in the checks.
const refusedScenario = 'RequesterCannotDecideOwnRequest'
// The outside client: its registration, the approver kind it adds and the scenario of that kind.
const clientName = 'Journey helper'
const clientRedirect = 'https://ai-refusals.test/callback'
const generalDirectorKey = 'approvalStep.approver.generalDirector'
const clientScenarioName = 'GeneralDirectorApprovesLargeRequests'
const clientPlan = 'Make the general director an approver of the approval step, with its texts and a scenario for large requests.'
const usage = { input_tokens: 1, output_tokens: 1 }

interface Process {
  id: string
  steps: ({ name: string; branches?: { name: string; when: string }[] } & Record<string, unknown>)[]
}

// The tenant of the spec, made in beforeAll and stopped in afterAll.
let authoring: AuthoringTenant | undefined
let folder: string
let trustDir: string
let author: AuthoringAccount
// The developer who signs in through the outside client, an account of its own so that no other account's TOTP code is reused.
let developer: AuthoringAccount
let proxy: AuthoringTenant['proxy']
let browser: Browser
let agent: Awaited<ReturnType<typeof startAgentHost>> | undefined
// The folder of the server's applications, which the spec's own publisher serves too.
let applications: string
// The publisher of the test that runs it, see there.
let publisher: Awaited<ReturnType<typeof startSpecPublisher>> | undefined
// A TOTP code cannot be reused within its period, so the author signs in once and the tests share this context.
let authorContext: BrowserContext
// The lock of the AI authoring specs, held for the whole run, see holdAiSpecLock.
let aiLock: { release(): Promise<void> } | undefined

test.beforeAll(async () => {
  // The other AI authoring specs may hold the lock for their whole run, see holdAiSpecLock. Waiting for them takes this long.
  test.setTimeout(1_800_000)
  aiLock = await holdAiSpecLock()
  // The author only asks for requests and approves their plans, so the author has the author role alone.
  authoring = await startAuthoringTenant(tenant, 16, ['author'], { developer: ['author'] })
  folder = authoring.folder
  trustDir = authoring.trustDir
  applications = authoring.applications
  proxy = authoring.proxy
  browser = authoring.browser
  author = authoring.author
  developer = authoring.accounts.developer

  authorContext = await browser.newContext({ ignoreHTTPSErrors: true })
  const page = await signIn(authorContext, host, author)
  try {
    await createApplication(page, application, 'approvals')

    // A new application has no revision until its first write, see docs/reference/revisions-and-drafts.md#the-repository.
    // The tests read the newest revision, so this write changes nothing. It still records the template as the start of history.
    const api = `/api/studio/apps/${application}`
    const { items } = await readJson<{ items: Resource[] }>(page, `${api}/resources`)
    const role = items.find((item) => item.kind === 'role' && item.name === 'employee')!.id
    const { version, content } = await readJson<{ version: string; content: { label: { textKey: string } } }>(
      page,
      `${api}/resources/${role}`,
    )
    const patched = await page.evaluate(
      async ({ headers, target, version, textKey }) => {
        const response = await fetch(target, {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json-patch+json', 'If-Match': `"${version}"` },
          body: JSON.stringify([{ op: 'replace', path: '/label/textKey', value: textKey }]),
        })
        return response.status
      },
      { headers: csrfHeaders, target: `${api}/resources/${role}`, version, textKey: content.label.textKey },
    )
    expect(patched).toBe(200)
    expect((await readJson<{ items: unknown[] }>(page, `${api}/revisions`)).items.length).toBeGreaterThan(0)
  } finally {
    await page.close()
  }
})

test.afterAll(async () => {
  await publisher?.stop()
  await agent?.stop()
  await authorContext?.close()
  await authoring?.stop()
  await aiLock?.release()
})

/**
 * Expects the refused request to read Failed, with its failure and its checks. Their detail shows, and it has the
 * contract scenario that failed. The request offers no Accept. `scope` is the page, or the root of the dark theme.
 */
async function expectRefused(scope: Page | Locator) {
  await expect(scope.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.failed'))
  const alert = scope.getByTestId('studio-ai-request-failure')
  await expect(alert).toContainText('AI could not finish this request.')
  await expect(alert).toContainText(text('shell.studio.aiRequest.failure.checks'))

  const checks = scope.getByTestId('studio-ai-request-checks')
  await expect(checks).toContainText(text('shell.studio.aiRequest.checks.failed'))
  // A failed Scenarios row opens at first, so its results show under the Checks group.
  const row = checks.getByTestId('studio-test-result').filter({ hasText: refusedScenario })
  await expect(row).toHaveCount(1)
  await expect(row).toHaveAttribute('data-outcome', 'failed')

  await expect(scope.getByRole('button', { name: text('shell.studio.aiRequest.accept'), exact: true })).toHaveCount(0)
}

test("a request that lets a requester decide their own request is refused by the approvals contract: it ends Failed with its checks and no Accept, and nothing is written, in light and dark mode", async () => {
  // Two rounds of checks run every approvals scenario, and each takes minutes, so the test waits longer than the default.
  test.setTimeout(1_200_000)
  const page = await authorContext.newPage()
  try {
    await page.goto(`https://${host}/`)
    const api = `/api/studio/apps/${application}`
    // The newest revision before the request. The refusal must leave it as the newest one.
    const before = (await readJson<{ items: { id: string }[] }>(page, `${api}/revisions`)).items[0].id

    // The module's RequestApproval. The layer changes the route step's toAdmin branch and nothing else, so a requester who
    // is their own step's approver gets the task, and the contract scenario sees it.
    const approval: Process = JSON.parse(
      await readFile(
        path.resolve(import.meta.dirname, '..', '..', '..', 'modules', 'approvals', 'processes', 'request-approval.json'),
        'utf8',
      ),
    )
    const changed = {
      ...approval,
      steps: approval.steps.map((step) =>
        step.name === 'route'
          ? {
              ...step,
              branches: step.branches?.map((branch) =>
                branch.name === 'toAdmin' ? { ...branch, when: 'approverUser == null' } : branch,
              ),
            }
          : step,
      ),
    }

    // The plan, then the work writes the layer, then its end. The one fix round changes nothing, so the checks fail again.
    const answersFile = path.join(folder, 'answers-refused.json')
    await writeFile(
      answersFile,
      JSON.stringify([
        planAnswer(application, refusedPlan, usage),
        {
          content: [
            {
              type: 'tool_use',
              id: 'layer-refused',
              name: 'write_layer',
              input: { application, module: 'approvals', id: approval.id, content: changed },
            },
          ],
          stop_reason: 'tool_use',
          usage,
        },
        { content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn', usage },
        { content: [{ type: 'text', text: 'Nothing to change.' }], stop_reason: 'end_turn', usage },
      ]),
    )
    agent = await startAgentHost({
      ...agentHostSettings({
        healthUrl: `http://127.0.0.1:${await sparePort()}`,
        platform: required('AXIS_E2E_DATABASE', 'the PostgreSQL connection string of the runtime role'),
        secretKey: platformSecretKey,
        proxyUrl: proxy.url,
        trustDir,
        answersFile,
      }),
      Ai__FixRounds: '1',
    })

    await askAi(page, host, application, refusedRequest)
    const requestId = new URL(page.url()).searchParams.get('request')
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(
      text('shell.studio.aiRequest.state.awaitingApproval'),
      { timeout: 120_000 },
    )
    await expect(page.getByText(refusedPlan, { exact: true })).toBeVisible()

    publisher = await startSpecPublisher(applications)
    try {
      await page.getByRole('button', { name: text('shell.studio.aiRequest.approve'), exact: true }).click()
      try {
        await expect(page.getByTestId('studio-ai-request-state')).toHaveText(
          text('shell.studio.aiRequest.state.failed'),
          { timeout: 600_000 },
        )
      } catch (error) {
        // The cause is in what the host and the publisher printed and in the request's steps.
        const steps = await readText(page, `${api}/authoring-requests/${requestId}`)
        await test.info().attach('agent-host-output', { body: agent?.output() ?? '', contentType: 'text/plain' })
        await test.info().attach('publisher-output', { body: publisher.output(), contentType: 'text/plain' })
        await test.info().attach('request', { body: steps, contentType: 'application/json' })
        throw error
      }
    } finally {
      await publisher.stop()
      publisher = undefined
    }
    // The scripted answers are used up, so the host stops.
    await agent?.stop()
    agent = undefined

    // Light mode, then dark mode after a reload, the same checks on the root of the dark theme. The request stays Failed.
    await expectRefused(page)
    await chooseTheme(page, 'shell.theme.dark')
    await page.reload()
    const dark = page.locator('[data-theme-mode="dark"]').first()
    await expect(dark).toBeVisible()
    await expectRefused(dark)
    await chooseTheme(page, 'shell.theme.light')

    // The refusal writes nothing: the newest revision is still the one before the request, and the module's
    // RequestApproval has no customization layer in the application.
    const { items } = await readJson<{ items: { id: string }[] }>(page, `${api}/revisions`)
    expect(items[0].id).toBe(before)
    const resource = await readJson<{ layer: unknown }>(page, `${api}/modules/approvals/resources/${approval.id}`)
    expect(resource.layer).toBeNull()
  } finally {
    await page.close()
  }
})

test("an outside MCP client registers once the administrator allows all clients, and a developer's change through it passes its checks but cannot be accepted", async () => {
  // The checks run every approvals scenario, which takes minutes, so the test waits longer than the default.
  test.setTimeout(1_200_000)
  const contexts: BrowserContext[] = []
  const newContext = async () => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true })
    contexts.push(context)
    return context
  }
  const api = `/api/studio/apps/${application}`
  // The id of the application's newest revision, read in a page of the author's session.
  const newestRevision = async () => {
    const page = await authorContext.newPage()
    try {
      await page.goto(`https://${host}/`)
      return (await readJson<{ items: { id: string }[] }>(page, `${api}/revisions`)).items[0].id
    } finally {
      await page.close()
    }
  }

  try {
    const before = await newestRevision()
    const keycloak = required('AXIS_E2E_KEYCLOAK_URL', 'the address of Keycloak')
    const realmUrl = `${keycloak}/realms/${tenant}`
    // A public client that asks for the code flow and the scope of the MCP server, the registration that the realm allows.
    const register = () =>
      fetch(`${realmUrl}/clients-registrations/openid-connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: clientName,
          redirect_uris: [clientRedirect],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          scope: 'axis:authoring',
        }),
      })

    // Under the default `none` the realm refuses the registration.
    expect((await register()).status).toBe(403)

    // The tenant administrator that tenant create invited chooses All, and the choice survives a reload in dark mode.
    const firstAdmin = await setRealmPassword(tenant, `first-admin@${tenant}.test`)
    const adminPage = await (await newContext()).newPage()
    await adminPage.goto(`https://${host}/api/auth/sign-in?returnUrl=/`)
    await submitPassword(adminPage, firstAdmin.username, firstAdmin.password)
    await addAuthenticator(adminPage)
    await adminPage.waitForURL(`https://${host}/`)
    await adminPage.goto(`https://${host}/users`)
    await adminPage.getByRole('link', { name: text('shell.users.connectedApps.title'), exact: true }).click()
    // The pattern does not match "Allow list".
    const all = adminPage.getByTestId('connected-apps').getByRole('radio', { name: /^All\b/ })
    await all.check()
    await adminPage
      .getByTestId('connected-apps')
      .getByRole('button', { name: text('shell.users.connectedApps.save'), exact: true })
      .click()
    await expect(adminPage.getByTestId('connected-apps-notice')).toHaveText(text('shell.users.connectedApps.saved'))

    await chooseTheme(adminPage, 'shell.theme.dark')
    // The address keeps the view, so the reload shows it again.
    await adminPage.reload()
    const dark = adminPage.locator('[data-theme-mode="dark"]').first()
    await expect(dark.getByTestId('connected-apps').getByRole('radio', { name: /^All\b/ })).toBeChecked()
    await chooseTheme(adminPage, 'shell.theme.light')

    // Registration now answers 201. The client's tokens get the developer's roles through the shared stand-in.
    const registered = await register()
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

    // The developer signs in through the client with PKCE and allows it, and the client gets a code.
    const verifier = randomBytes(32).toString('base64url')
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: clientRedirect,
      response_type: 'code',
      scope: 'openid axis:authoring',
      state: 's',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    })
    const personPage = await (await newContext()).newPage()
    await personPage.goto(`${realmUrl}/protocol/openid-connect/auth?${query}`)
    await submitPassword(personPage, developer.username, developer.password)
    const pkceCode = await liveTotp(developer.secret)
    await submitCode(personPage, pkceCode)
    // Nothing serves the redirect address, so the page fails to load and the test reads the request.
    const redirected = personPage.waitForRequest((candidate) => candidate.url().startsWith(clientRedirect))
    await personPage.getByRole('button', { name: 'Allow', exact: true }).click()
    const code = new URL((await redirected).url()).searchParams.get('code')
    expect(code).toBeTruthy()

    const exchanged = await fetch(`${realmUrl}/protocol/openid-connect/token`, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code: code!,
        redirect_uri: clientRedirect,
        code_verifier: verifier,
      }),
    })
    expect(exchanged.status).toBe(200)
    const tokens = (await exchanged.json()) as { access_token: string; refresh_token: string }
    let accessToken = tokens.access_token
    let refreshToken = tokens.refresh_token

    // The client's calls to /mcp, made from a page on the tenant's origin, because Node's fetch refuses the self-signed
    // certificate. An access token lives 5 minutes and the checks take longer, so a 401 refreshes the token once.
    const mcpPage = await (await newContext()).newPage()
    await mcpPage.goto(`https://${host}/.well-known/oauth-protected-resource/mcp`)
    let session: string | undefined
    let nextId = 0
    const post = (token: string, payload: Record<string, unknown>) =>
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
          const text = await response.text()
          return {
            status: response.status,
            session: response.headers.get('Mcp-Session-Id'),
            body: text.startsWith('{') ? JSON.parse(text) : null,
          }
        },
        { token, session, payload },
      )
    const call = async (method: string, params: Record<string, unknown>, notification = false) => {
      const payload = { jsonrpc: '2.0', method, params, ...(notification ? {} : { id: ++nextId }) }
      let answer = await post(accessToken, payload)
      if (answer.status === 401) {
        const refreshed = await fetch(`${realmUrl}/protocol/openid-connect/token`, {
          method: 'POST',
          body: new URLSearchParams({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken }),
        })
        expect(refreshed.status).toBe(200)
        const renewed = (await refreshed.json()) as { access_token: string; refresh_token: string }
        accessToken = renewed.access_token
        refreshToken = renewed.refresh_token
        answer = await post(accessToken, payload)
      }
      return answer
    }
    interface ToolAnswer {
      isError: boolean
      text: string
      // The tool's output, which an error does not have.
      output: any
    }
    const tool = async (name: string, input: Record<string, unknown>): Promise<ToolAnswer> => {
      const answer = await call('tools/call', { name, arguments: input })
      expect(answer.status, `${name} answered ${answer.status}`).toBe(200)
      const result = answer.body.result
      return { isError: result.isError === true, text: result.content[0].text, output: result.structuredContent }
    }
    // A call that must not be refused.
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

    // The client proposes a plan. The developer approves it on the request's page, in a browser of their own that signs in to Axis
    // with a code that differs from the one the PKCE step used, because a code cannot be used twice in its period.
    const proposed = (await run('propose_plan', planAnswer(application, clientPlan, usage).content[0].input)) as {
      id: string
      address: string
    }
    const authoringRequest = proposed.id
    const developerPage = await (await newContext()).newPage()
    await developerPage.goto(`https://${host}/api/auth/sign-in?returnUrl=/`)
    await submitPassword(developerPage, developer.username, developer.password)
    await submitCode(developerPage, await nextTotp(developer.secret, pkceCode))
    await developerPage.waitForURL(`https://${host}/`)
    await developerPage.goto(proposed.address)
    await developerPage.getByRole('button', { name: text('shell.studio.aiRequest.approve'), exact: true }).click()
    await expect
      .poll(
        async () => ((await run('read_request', { application, authoringRequest })) as { state: string }).state,
        { timeout: 120_000, intervals: [2_000] },
      )
      .toBe('working')

    // The client adds the approver kind generalDirector to the module's ApprovalStep, the whole resource as read. The first
    // write makes the request's draft. The two texts and a scenario follow, all through the request.
    const approvalStepId = (
      JSON.parse(
        await readFile(
          path.resolve(import.meta.dirname, '..', '..', '..', 'modules', 'approvals', 'entities', 'approval-step.json'),
          'utf8',
        ),
      ) as ApprovalStep
    ).id
    const { content: current } = (await run('read_module_resource', {
      application,
      module: 'approvals',
      id: approvalStepId,
    })) as { content: ApprovalStep }
    const layer = {
      ...current,
      fields: current.fields.map((field) =>
        field.name === 'approver'
          ? {
              ...field,
              values: [...(field.values ?? []), 'generalDirector'],
              valueLabels: { ...field.valueLabels, generalDirector: { textKey: generalDirectorKey } },
            }
          : field,
      ),
    }
    await run('write_layer', { application, authoringRequest, module: 'approvals', id: approvalStepId, content: layer })
    const { draft } = (await run('read_request', { application, authoringRequest })) as { draft: string }

    // The ids of the application's texts, read through the resources route.
    const page = await authorContext.newPage()
    let textsIds: Record<string, string>
    try {
      await page.goto(`https://${host}/`)
      const { items } = await readJson<{ items: Resource[] }>(page, `${api}/resources`)
      const idOf = (name: string) => items.find((item) => item.kind === 'text' && item.name === name)!.id
      textsIds = { 'General director': idOf('TextsEn'), 'Tổng giám đốc': idOf('TextsVi') }
    } finally {
      await page.close()
    }
    for (const [label, id] of Object.entries(textsIds)) {
      const { content } = (await run('read_resource', { application, id, draft })) as { content: Record<string, unknown> }
      await run('write_resource', { application, authoringRequest, content: withText(content, generalDirectorKey, label) })
    }
    // A request from 5000 on needs the general director after the line manager.
    await run('write_resource', {
      application,
      authoringRequest,
      content: largeRequestScenario(clientScenarioName, 'generalDirector', 5000, { large: 6000, small: 500 }),
    })

    const validated = (await run('validate_draft', { application, authoringRequest })) as { diagnostics: { severity: string }[] }
    expect(validated.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([])

    // run_scenarios stores a test request that the publisher runs, so the publisher runs until the request ends.
    publisher = await startSpecPublisher(applications)
    try {
      const started = (await run('run_scenarios', { application, authoringRequest })) as { request: string }
      type Run = { status: string; scenarios: { name: string; outcome: string }[] }
      let finished: Run | undefined
      try {
        await expect
          .poll(
            async () => {
              const read = (await run('run_scenarios', { application, authoringRequest, request: started.request })) as Run
              finished = read
              return read.status
            },
            { timeout: 600_000, intervals: [5_000] },
          )
          .toMatch(/^(succeeded|failed)$/)
      } catch (error) {
        await test.info().attach('publisher-output', { body: publisher.output(), contentType: 'text/plain' })
        throw error
      }
      expect(finished?.status, JSON.stringify(finished)).toBe('succeeded')
      expect(finished?.scenarios.filter((scenario) => scenario.outcome === 'failed')).toEqual([])
      expect(finished?.scenarios.find((scenario) => scenario.name === clientScenarioName)?.outcome).toBe('passed')
    } finally {
      await publisher.stop()
      publisher = undefined
    }

    // The request is working, not ready, so the accept is refused and nothing is written.
    const accepted = await tool('accept_draft', { application, authoringRequest })
    expect(accepted.isError).toBe(true)
    expect(accepted.text).toBe('The authoring request is not ready.')
    expect(await newestRevision()).toBe(before)
  } finally {
    for (const context of contexts) {
      await context.close()
    }
  }
})
