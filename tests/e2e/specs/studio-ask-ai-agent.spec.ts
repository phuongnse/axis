import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { chromium, type Browser, type BrowserContext } from '@playwright/test'
import { expect, test } from '../test'
import { sparePort } from '../activate'
import { runAdmin } from '../admin-tool'
import { startAgentHost } from '../agent-host'
import { askAi, holdAiSpecLock, planAnswer, reviewAnswer, signIn, startSpecPublisher, type AuthoringAccount } from '../ai-authoring'
import { csrfHeaders } from '../csrf'
import { confirmDialog, waitForDialog } from '../dialogs'
import { startDirectoryServer } from '../directory-server'
import { platformSecretKey, required } from '../server-settings'
import { text } from '../texts'
import {
  agentHostSettings,
  issueTenantCertificate,
  addAuthoringAccount,
  keycloakAdmin,
  prepareAuthoringRealm,
  startTunnelProxy,
  tenantHost,
} from '../../../scripts/lib/ai-eval-stack.mjs'

// tenant create makes a database, two roles and a realm, and the realm step waits on Keycloak. The agent host starts
// later, and planning the request takes a moment more, so the spec needs the longer limit.
test.setTimeout(300_000)
test.describe.configure({ mode: 'serial' })

const tenant = 'ask-ai-agent'
const host = tenantHost(tenant)
const application = 'AskAiAgent'
const request = 'Add a cost centre field to the request.'
const secondRequest = 'Add a supplier field to the request.'
// The scripted answers come in this order: the first request's plan, the second request's plan and its new plan.
const plan = 'Add a text field costCentre to the Request entity and show it on its form.'
const secondPlan = 'Add a required text field supplier to the Request entity.'
const newPlan = 'Add a list field supplier to the Request entity, with the suppliers the company buys from.'
const failingRequest = 'Add a cost centre that refers to a department.'
const failingPlan = 'Add a CostCentre entity with an owner that refers to the Department entity.'
// The second application comes from the approvals template, which pins the organization module.
const approvalsApplication = 'AskAiApprovals'
const layerRequest = 'Add a cost centre field to the department.'
const layerPlan = 'Add a text field costCentre to the Department entity of the organization module.'
const usage = { input_tokens: 1, output_tokens: 1 }

let folder: string
let trustDir: string
let answersFile: string
let author: AuthoringAccount
let colleague: AuthoringAccount
// The lock of the AI authoring specs, held for the whole run, see holdAiSpecLock.
let aiLock: { release(): Promise<void> } | undefined
let server: Awaited<ReturnType<typeof startDirectoryServer>>
let proxy: Awaited<ReturnType<typeof startTunnelProxy>>
let browser: Browser
let agent: Awaited<ReturnType<typeof startAgentHost>> | undefined
// The folder of the server's applications, which the spec's own publisher serves too.
let applications: string
// The publisher that the layer test runs for its checks, see there.
let publisher: Awaited<ReturnType<typeof startSpecPublisher>> | undefined
// A TOTP code cannot be reused within its period, so the author signs in once and the tests share this context.
let authorContext: BrowserContext
// The address of the first request, which the later tests open again.
let firstRequestUrl: string
// The address of the layer test's ready request. The Accept tests that follow it open it.
let readyRequestUrl: string
// The colleague's context, which the tests share, so the colleague signs in once. See the tests that use it.
let colleagueContext: BrowserContext
// The id of the approvals application's employee role. The layer test's draft reads it, and the conflict test changes it.
let employeeRole: string

test.beforeAll(async () => {
  // Another AI authoring spec may hold the lock for its whole run, see holdAiSpecLock. Waiting for it takes this long.
  test.setTimeout(1_800_000)
  aiLock = await holdAiSpecLock()
  const created = await runAdmin(['tenant', 'create', tenant, '--host', host])
  expect(created.status, `${created.stdout}\n${created.stderr}`).toBe(0)
  const admin = await keycloakAdmin({
    keycloakUrl: required('AXIS_E2E_KEYCLOAK_URL', 'the address of Keycloak'),
    adminSecret: required('AXIS_E2E_IDENTITY_ADMIN_SECRET', 'the secret of the axis-admin client'),
  })
  author = await prepareAuthoringRealm({
    admin,
    realm: tenant,
    redirectUris: [`https://${host}/*`],
    roles: ['author'],
    username: `author@${tenant}.test`,
  })
  colleague = await addAuthoringAccount({ admin, realm: tenant, roles: ['author'], username: `colleague@${tenant}.test` })

  // The spec's own certificate for `*.eval.localhost`: OpenSSL in the agent host refuses the run's `*.localhost` wildcard, see tenantDomain.
  folder = await mkdtemp(path.join(os.tmpdir(), 'axis-ask-ai-agent-'))
  const tls = issueTenantCertificate(folder)
  trustDir = tls.trustDir
  // The scripted answers are plans with no questions, each a `propose_plan` call.
  answersFile = path.join(folder, 'answers.json')
  await writeFile(
    answersFile,
    JSON.stringify(
      [plan, secondPlan, newPlan].map((summary) => planAnswer(application, summary, usage)),
    ),
  )

  // Offset 9, because the other specs that start a server use offsets 0 to 6 and 8, and offset 7 is the port of the control plane.
  applications = path.join(folder, 'applications')
  await mkdir(applications)
  server = await startDirectoryServer(9, {
    Studio__AuthorRole: 'author',
    Studio__ApplicationsPath: applications,
    Ai__DefaultBinding: 'scripted',
    Kestrel__Certificates__Default__Path: path.join(tls.serverDir, 'server.crt'),
    Kestrel__Certificates__Default__KeyPath: path.join(tls.serverDir, 'server.key'),
  })
  proxy = await startTunnelProxy(server.httpsPort)
  browser = await chromium.launch({
    args: [`--host-resolver-rules=MAP ${host}:443 127.0.0.1:${server.httpsPort}`],
  })
})

test.afterAll(async () => {
  await publisher?.stop()
  await agent?.stop()
  await authorContext?.close()
  await colleagueContext?.close()
  proxy?.close()
  await browser?.close()
  await server?.stop()
  if (folder) {
    await rm(folder, { recursive: true, force: true })
  }
  await aiLock?.release()
})

test('an author sends a request from Ask AI, sees it in Planning and then in Awaiting approval with its plan', async () => {
  authorContext = await browser.newContext({ ignoreHTTPSErrors: true })
  const page = await signIn(authorContext, host, author)
  try {
    // The call runs in the page, because the browser maps the tenant host to the server and the request context does not.
    const made = await page.evaluate(
      async ({ headers, name }) => {
        const response = await fetch('/api/studio/apps', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        })
        return response.status
      },
      { headers: csrfHeaders, name: application },
    )
    expect(made).toBe(201)

    await askAi(page, host, application, request)
    firstRequestUrl = page.url()
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.planning'))
    await expect(
      page.getByText(text('shell.studio.aiRequest.plan.writing'), {
        exact: true,
      }),
    ).toBeVisible()

    // The agent host starts only now. Running before the page's first read, it could plan the request before Planning shows.
    agent = await startAgentHost(
      agentHostSettings({
        healthUrl: `http://127.0.0.1:${await sparePort()}`,
        platform: required('AXIS_E2E_DATABASE', 'the PostgreSQL connection string of the runtime role'),
        secretKey: platformSecretKey,
        proxyUrl: proxy.url,
        trustDir,
        answersFile,
      }),
    )
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.awaitingApproval'), { timeout: 120_000 })
    await expect(page.getByText(plan, { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: text('shell.studio.aiRequest.approve'), exact: true })).toBeVisible()
  } finally {
    await page.close()
  }
})

test('another author sees the plan with no bar and no actions', async () => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  try {
    const page = await signIn(context, host, colleague)
    await page.goto(firstRequestUrl)
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.awaitingApproval'))
    await expect(page.getByText(plan, { exact: true })).toBeVisible()
    await expect(page.getByTestId('studio-ai-request-guide')).toHaveCount(0)
    for (const name of [
      text('shell.studio.aiRequest.approve'),
      text('shell.studio.aiRequest.changePlan'),
      text('shell.studio.aiRequest.drop'),
    ]) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
    }
  } finally {
    await context.close()
  }
})

test('an author asks for another plan with a comment, sees the new plan, and drops the request', async () => {
  const page = await authorContext.newPage()
  try {
    await askAi(page, host, application, secondRequest)
    await expect(page.getByText(secondPlan, { exact: true })).toBeVisible({ timeout: 120_000 })
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.awaitingApproval'))

    await page.getByRole('button', { name: text('shell.studio.aiRequest.changePlan'), exact: true }).click()
    const dialog = await waitForDialog(page, text('shell.studio.aiRequest.changePlan.title'))
    await dialog
      .getByRole('textbox', { name: text('shell.studio.aiRequest.changePlan.label'), exact: true })
      .fill('Let the author pick the supplier from a list.')
    await confirmDialog(page, text('shell.studio.aiRequest.changePlan.send'))
    await expect(page.getByText(newPlan, { exact: true })).toBeVisible({ timeout: 120_000 })
    await expect(page.getByText(secondPlan, { exact: true })).toHaveCount(0)
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.awaitingApproval'))

    await page.getByRole('button', { name: text('shell.studio.aiRequest.drop'), exact: true }).click()
    await waitForDialog(page, text('shell.studio.aiRequest.drop.title'))
    await confirmDialog(page, text('shell.studio.aiRequest.drop.confirm'))
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.dropped'))
    await expect(page.getByTestId('studio-ai-request-guide')).toHaveCount(0)
  } finally {
    await page.close()
  }
})

test('an author approves the plan and the request is Working', async () => {
  // The agent host stops first: running, it would carry the approved request past Working.
  await agent?.stop()
  agent = undefined
  const page = await authorContext.newPage()
  try {
    await page.goto(firstRequestUrl)
    await page.getByRole('button', { name: text('shell.studio.aiRequest.approve'), exact: true }).click()
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.working'))
    await expect(page.getByTestId('studio-ai-request-guide').getByRole('button', { name: text('shell.studio.aiRequest.drop'), exact: true })).toBeVisible()
  } finally {
    await page.close()
  }
})

test('a request whose compile check fails in every fix round ends Failed, with why it failed and its draft\'s diff', async () => {
  // The first request's agent host is stopped, and the request is dropped, so the new host claims only this request.
  const dropping = await authorContext.newPage()
  try {
    await dropping.goto(firstRequestUrl)
    await dropping.getByRole('button', { name: text('shell.studio.aiRequest.drop'), exact: true }).click()
    await waitForDialog(dropping, text('shell.studio.aiRequest.drop.title'))
    await confirmDialog(dropping, text('shell.studio.aiRequest.drop.confirm'))
    await expect(dropping.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.dropped'))
  } finally {
    await dropping.close()
  }

  // The plan, then the work writes an entity that refers to a department the application lacks, then its end. Each fix round
  // ends with no change, so the compile fails again. The one fix round stops the request as Failed.
  const failingAnswers = path.join(folder, 'answers-failing.json')
  const failingEntity = {
    id: randomUUID(),
    kind: 'entity',
    name: 'CostCentre',
    formatVersion: 1,
    fields: [{ name: 'owner', type: 'reference', target: 'Department' }],
  }
  await writeFile(
    failingAnswers,
    JSON.stringify([
      planAnswer(application, failingPlan, usage),
      {
        content: [
          {
            type: 'tool_use',
            id: 'entity-1',
            name: 'write_resource',
            input: { application, content: failingEntity },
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
      answersFile: failingAnswers,
    }),
    Ai__FixRounds: '1',
  })

  const page = await authorContext.newPage()
  try {
    await askAi(page, host, application, failingRequest)
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.awaitingApproval'), { timeout: 120_000 })
    await expect(page.getByText(failingPlan, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: text('shell.studio.aiRequest.approve'), exact: true }).click()

    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.failed'), { timeout: 120_000 })
    const alert = page.getByTestId('studio-ai-request-failure')
    await expect(alert).toContainText('AI could not finish this request.')
    await expect(alert).toContainText(text('shell.studio.aiRequest.failure.checks'))

    const checks = page.getByTestId('studio-ai-request-checks')
    // The failed Compile row opens at first, with its problems, and the review did not run, so its Outcome reads Not run.
    const compile = checks.locator('[data-gate="compile"]')
    await expect(compile).toHaveAttribute('data-verdict', 'failed')
    // The problems are the row's details, the table's next row, so they are looked for in the table.
    await expect(checks.getByTestId('studio-problem').first()).toBeVisible()
    const review = page.getByTestId('studio-ai-request-review')
    await expect(review.locator('[data-gate="outcome"]')).toContainText(text('shell.studio.aiRequest.gate.notRun'))

    // The draft's diff lists the entity the work wrote, open at first. The block is found by its fold button, as the
    // JSON of another file may name the entity too.
    const written = page.getByTestId('studio-changes-file').filter({
      has: page.getByRole('button', { name: 'Hide changes to CostCentre', exact: true }),
    })
    await expect(written).toHaveCount(1)
    await expect(written.getByRole('textbox')).toContainText('"CostCentre"')
  } finally {
    await page.close()
  }
})

// The layer test runs its own publisher, because the check's scenarios run as `test` publish requests, which only a
// publisher that reads the tenant directory serves. The run's shared publisher reads the configured tenants. That
// publisher claims the queued `platform.jobs` and publish requests of every directory tenant, whatever their kind. With
// no cell settings, it would fail a cell spec's `create`, `purge` and `export` jobs, and a cell spec's publisher would
// claim this request's `test` request and look for the application under its own folder, where it is not. So
// `startPublisher` holds a lock for each publisher's whole life: this one holds it alone, the cell specs' publishers share
// it, and each side waits for the other. This publisher runs from the approval until the request reads Ready, and the
// Accept test runs it again, from just before Accept until the accept ends, because it runs the accept too.
test("a request whose work adds a field to a module entity's layer reaches Ready with its checks passed and the layer marked in its diff", async () => {
  // The scenarios of the module's contract run in the check, and a cell spec's publisher may hold the lock for a while.
  test.setTimeout(600_000)
  // The first request's host would plan this request with the wrong answers.
  await agent?.stop()
  agent = undefined

  // The module's own Department, with a text field added: the layer holds the difference to it.
  const department = JSON.parse(
    await readFile(
      path.resolve(import.meta.dirname, '..', '..', '..', 'modules', 'organization', 'entities', 'department.json'),
      'utf8',
    ),
  )
  // The approvals application comes first, because the scripted answers name the id of its employee role.
  const setup = await authorContext.newPage()
  try {
    // The call runs in a page of the tenant's host, as the first test's does.
    await setup.goto(`https://${host}/`)
    const made = await setup.evaluate(
      async ({ headers, name, template }) => {
        const response = await fetch('/api/studio/apps', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, template }),
        })
        return response.status
      },
      {
        headers: csrfHeaders,
        name: approvalsApplication,
        template: 'approvals',
      },
    )
    expect(made).toBe(201)

    // The employee role's id, which the scripted read names. A template copy may get new ids, so it is read here.
    employeeRole = await setup.evaluate(
      async (url) => {
        const { items } = (await (await fetch(url)).json()) as {
          items: { id: string; kind: string; name: string | null }[]
        }
        return items.find((item) => item.kind === 'role' && item.name === 'employee')!.id
      },
      `/api/studio/apps/${approvalsApplication}/resources`,
    )
  } finally {
    await setup.close()
  }

  const layerAnswers = path.join(folder, 'answers-layer.json')
  await writeFile(
    layerAnswers,
    JSON.stringify([
      planAnswer(approvalsApplication, layerPlan, usage),
      {
        content: [
          {
            type: 'tool_use',
            id: 'layer-1',
            name: 'write_layer',
            input: {
              application: approvalsApplication,
              module: 'organization',
              id: department.id,
              content: {
                ...department,
                fields: [...department.fields, { name: 'costCentre', type: 'text' }],
              },
            },
          },
        ],
        stop_reason: 'tool_use',
        usage,
      },
      // The work writes the layer first, which makes its draft, and then reads the employee role through that draft, so the
      // draft records the role's version. The conflict test changes the role after AI reads it, and the accept then meets that
      // change, see there. A read before the first write goes to the folder, and no draft records it.
      {
        content: [
          {
            type: 'tool_use',
            id: 'read-1',
            name: 'read_resource',
            input: { application: approvalsApplication, id: employeeRole },
          },
        ],
        stop_reason: 'tool_use',
        usage,
      },
      {
        content: [{ type: 'text', text: 'Done.' }],
        stop_reason: 'end_turn',
        usage,
      },
      reviewAnswer(usage),
    ]),
  )
  agent = await startAgentHost(
    agentHostSettings({
      healthUrl: `http://127.0.0.1:${await sparePort()}`,
      platform: required('AXIS_E2E_DATABASE', 'the PostgreSQL connection string of the runtime role'),
      secretKey: platformSecretKey,
      proxyUrl: proxy.url,
      trustDir,
      answersFile: layerAnswers,
    }),
  )

  const page = await authorContext.newPage()
  try {
    await askAi(page, host, approvalsApplication, layerRequest)
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.awaitingApproval'), { timeout: 120_000 })
    await expect(page.getByText(layerPlan, { exact: true })).toBeVisible()

    publisher = await startSpecPublisher(applications)
    try {
      await page.getByRole('button', { name: text('shell.studio.aiRequest.approve'), exact: true }).click()
      try {
        await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.ready'), { timeout: 300_000 })
      } catch (error) {
        // The cause is in what the host and the publisher printed and in the request's steps.
        const steps = await page.evaluate(
          async (url) => (await fetch(url)).text(),
          `/api/studio/apps/${approvalsApplication}/authoring-requests/${new URL(page.url()).searchParams.get('request')}`,
        )
        await test.info().attach('agent-host-output', {
          body: agent?.output() ?? '',
          contentType: 'text/plain',
        })
        await test.info().attach('publisher-output', {
          body: publisher.output(),
          contentType: 'text/plain',
        })
        await test.info().attach('request', { body: steps, contentType: 'application/json' })
        throw error
      }
    } finally {
      await publisher.stop()
      publisher = undefined
    }

    await expect(page.getByTestId('studio-ai-request-checks')).toContainText(text('shell.studio.aiRequest.checks.passed'))
    // The feed tells the story as parts, the approved plan and the result among them, with no marks.
    const feed = page.getByTestId('studio-ai-request-feed')
    await expect(feed.getByRole('region', { name: text('shell.studio.aiRequest.part.plan'), exact: true })).toBeVisible()
    await expect(feed.getByRole('region', { name: text('shell.studio.aiRequest.part.result'), exact: true })).toBeVisible()
    await expect(feed.getByRole('img')).toHaveCount(0)
    // The diff lists the module's Department once, with the field the layer added marked.
    const changed = page.getByTestId('studio-changes-file').filter({
      has: page.getByRole('button', { name: 'Hide changes to Department', exact: true }),
    })
    await expect(changed).toHaveCount(1)
    await expect(
      changed.getByRole('note', {
        name: 'costCentre, added by this application',
        exact: true,
      }),
    ).toHaveText(text('shell.studio.module.added'))

    // The Accept tests that follow rely on this request, which stays Ready and belongs to the author.
    readyRequestUrl = page.url()
  } finally {
    await page.close()
  }
})

test('another author sees the ready request and its diff, and whose accept it waits for, with no actions', async () => {
  // The colleague's context stays open for the conflict test that follows, which acts as the colleague, so it signs in once.
  colleagueContext = await browser.newContext({ ignoreHTTPSErrors: true })
  const page = await signIn(colleagueContext, host, colleague)
  try {
    await page.goto(readyRequestUrl)
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.ready'))
    const changed = page.getByTestId('studio-changes-file').filter({
      has: page.getByRole('button', { name: 'Hide changes to Department', exact: true }),
    })
    await expect(changed).toHaveCount(1)
    await expect(
      changed.getByRole('note', {
        name: 'costCentre, added by this application',
        exact: true,
      }),
    ).toHaveText(text('shell.studio.module.added'))
    await expect(page.getByTestId('studio-ai-request-guide')).toHaveCount(0)
    for (const name of [
      text('shell.studio.aiRequest.accept'),
      text('shell.studio.aiRequest.drop'),
    ]) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
    }
  } finally {
    await page.close()
  }
})

test("an author's accept after another author changed a resource the draft read shows who changed it, and nothing is accepted", async () => {
  let changed: { id: string; author: string; time: string } | undefined
  const colleaguePage = await colleagueContext.newPage()
  try {
    await colleaguePage.goto(`https://${host}/`)
    // The colleague changes the employee role, which the draft read, as another author does while AI's draft waits.
    const outcome = await colleaguePage.evaluate(
      async ({ headers, application, role }) => {
        const api = `/api/studio/apps/${application}`
        const { version } = (await (await fetch(`${api}/resources/${role}`)).json()) as { version: string }
        const patch = await fetch(`${api}/resources/${role}`, {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json-patch+json', 'If-Match': `"${version}"` },
          body: JSON.stringify([{ op: 'replace', path: '/label/textKey', value: 'role.admin' }]),
        })
        const { items } = (await (await fetch(`${api}/revisions`)).json()) as {
          items: { id: string; author: string; time: string }[]
        }
        return { status: patch.status, revision: items[0] }
      },
      { headers: csrfHeaders, application: approvalsApplication, role: employeeRole },
    )
    expect(outcome.status).toBe(200)
    changed = outcome.revision

    // The accept is the publisher's work, so the spec's publisher runs from just before Accept until the accept ends.
    const page = await authorContext.newPage()
    try {
      await page.goto(readyRequestUrl)
      await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.ready'))
      publisher = await startSpecPublisher(applications)
      try {
        await page.getByRole('button', { name: text('shell.studio.aiRequest.accept'), exact: true }).click()
        try {
          await expect(page.getByTestId('studio-ai-request-conflict')).toBeVisible({ timeout: 300_000 })
        } catch (error) {
          await test.info().attach('publisher-output', {
            body: publisher.output(),
            contentType: 'text/plain',
          })
          throw error
        }
      } finally {
        await publisher.stop()
        publisher = undefined
      }

      // One bullet names the role by its title now, which the colleague's change set to Administrator, then the colleague
      // who changed it and the time of that change.
      const items = page.getByTestId('studio-ai-request-conflict-item')
      await expect(items).toHaveCount(1)
      await expect(items).toContainText('Administrator')
      await expect(items).toContainText(changed.author)
      const datetime = await items.locator('time').getAttribute('datetime')
      expect(new Date(datetime!).getTime()).toBe(new Date(changed.time).getTime())

      // The bar offers Drop… and no Accept, and the request stays Ready.
      const guide = page.getByTestId('studio-ai-request-guide')
      await expect(guide).toContainText(text('shell.studio.aiRequest.guide.conflict'))
      await expect(guide.getByRole('button', { name: text('shell.studio.aiRequest.accept'), exact: true })).toHaveCount(0)
      await expect(guide.getByRole('button', { name: text('shell.studio.aiRequest.drop'), exact: true })).toBeVisible()
      await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.ready'))
    } finally {
      await page.close()
    }
  } finally {
    // The colleague undoes the change, so the draft's recorded version matches again and the Accept test can accept.
    if (changed !== undefined) {
      const undone = await colleaguePage.evaluate(
        async ({ headers, application, revision }) =>
          (
            await fetch(`/api/studio/apps/${application}/revisions/${revision}/undo`, {
              method: 'POST',
              headers,
            })
          ).status,
        { headers: csrfHeaders, application: approvalsApplication, revision: changed.id },
      )
      expect(undone).toBe(200)
    }
    await colleaguePage.close()
  }
})

test('the author accepts the ready layer change, sees Accepted and finds its revision first in History', async () => {
  // The accept runs the module's contract scenarios and the template's own, as the layer test's check does.
  test.setTimeout(600_000)
  const page = await authorContext.newPage()
  try {
    await page.goto(readyRequestUrl)
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.ready'))
    await expect(page.getByRole('button', { name: text('shell.studio.aiRequest.accept'), exact: true })).toBeVisible()
    const changed = page.getByTestId('studio-changes-file').filter({
      has: page.getByRole('button', { name: 'Hide changes to Department', exact: true }),
    })
    await expect(
      changed.getByRole('note', {
        name: 'costCentre, added by this application',
        exact: true,
      }),
    ).toHaveText(text('shell.studio.module.added'))

    // The accept is the publisher's work, so the spec's publisher runs from just before Accept until the accept ends.
    let acceptId: string
    publisher = await startSpecPublisher(applications)
    try {
      const sent = page.waitForResponse(
        (response) => response.request().method() === 'POST' && response.url().endsWith('/accept'),
      )
      await page.getByRole('button', { name: text('shell.studio.aiRequest.accept'), exact: true }).click()
      const answer = await sent
      expect(answer.status()).toBe(202)
      acceptId = ((await answer.json()) as { id: string }).id

      const status = page.getByTestId('studio-request-status')
      try {
        await expect(status).toHaveAttribute('data-status', /^(succeeded|failed)$/, { timeout: 300_000 })
        expect(await status.getAttribute('data-status')).toBe('succeeded')
      } catch (error) {
        // The cause is in what the publisher printed and in the accept's publish request.
        const accepted = await page.evaluate(
          async (url) => (await fetch(url)).text(),
          `/api/studio/apps/${approvalsApplication}/requests/${acceptId}`,
        )
        await test.info().attach('publisher-output', {
          body: publisher.output(),
          contentType: 'text/plain',
        })
        await test.info().attach('accept-request', { body: accepted, contentType: 'application/json' })
        throw error
      }
    } finally {
      await publisher.stop()
      publisher = undefined
    }

    await expect(page.getByTestId('studio-request-status')).toHaveText(
      text('shell.studio.request.accepted'),
    )
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.accepted'))

    // The newest revision is the accept's. It names the accept's publish request and the request's author.
    const read = (path: string) =>
      page.evaluate(async (url) => (await fetch(url)).json(), `/api/studio/apps/${approvalsApplication}${path}`)
    const requestId = new URL(readyRequestUrl).searchParams.get('request')
    const requested = (await read(`/authoring-requests/${requestId}`)) as { author: string }
    const { items } = (await read('/revisions')) as {
      items: { id: string; request: string | null; userId: string | null }[]
    }
    expect(items[0]).toMatchObject({ request: acceptId, userId: requested.author })

    await page.goto(`https://${host}/studio?app=${approvalsApplication}&view=history`)
    const first = page.getByTestId('studio-revision-row').first()
    await expect(first).toHaveAttribute('data-id', items[0].id)
    await expect(first.getByTestId('studio-revision-link')).toHaveText('Accept draft')
    await expect(first.getByText(text('shell.studio.title'), { exact: true })).toBeVisible()
  } finally {
    await page.close()
  }
})
