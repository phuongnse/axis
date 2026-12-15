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
  reviewAnswer,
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
import { platformSecretKey, required } from '../server-settings'
import { chooseTheme } from '../shell'
import { confirmPublish } from '../studio-resources'
import { liveTotp } from '../totp'
import { text } from '../texts'
import { agentHostSettings, tenantHost } from '../../../scripts/lib/ai-eval-stack.mjs'

// The AI authoring journey: an author asks AI for a director's approval above a threshold, a colleague's change meets the
// author's accept, and the author accepts and publishes. See the AI authoring journey spec in docs/testing-e2e-stack.md. The refused
// request and the outside MCP client are in the AI authoring refusals spec, on a tenant of their own.
//
// The tenant is served on the port offset 10, because offsets 0 to 6, 8 and 9 are taken, and offset 7 is the port of the
// control plane. The agent host and the publisher are the same as the Ask AI agent spec's, see the comments there. The four
// AI authoring specs hold one lock for their whole run, so they never run at once.

// The publisher runs for the checks of the request and for its accept and publish, which take minutes.
test.setTimeout(900_000)
test.describe.configure({ mode: 'serial' })

const tenant = 'ai-journey'
const host = tenantHost(tenant)
const application = 'AiJourney'
const request = 'Add a director approval for requests above 1000.'
const plan =
  'Add the approver kind director to the approval steps, with its labels and a scenario: a request above 1000 needs the line manager and then the director.'
// The application's text key of the director's label. It is not under the module's `approvals.` prefix, see docs/testing-e2e-stack.md.
const directorKey = 'approvalStep.approver.director'
const scenarioName = 'DirectorApprovesLargeRequests'
const usage = { input_tokens: 1, output_tokens: 1 }

// The tenant of the spec, made in beforeAll and stopped in afterAll.
let authoring: AuthoringTenant | undefined
let folder: string
let trustDir: string
let author: AuthoringAccount
let colleague: AuthoringAccount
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
// The address of the ready request. The tests after the first one open it again.
let readyRequestUrl: string
// The id of the approvals application's employee role. The draft reads it, and the colleague changes it.
let employeeRole: string

test.beforeAll(async () => {
  // Another AI authoring spec may hold the lock for its whole run, see holdAiSpecLock. Waiting for it takes this long.
  test.setTimeout(1_800_000)
  aiLock = await holdAiSpecLock()
  // The author publishes, so the author has the publisher role too, see the Studio__PublisherRole setting of startAuthoringTenant.
  authoring = await startAuthoringTenant(tenant, 10, ['author', 'publisher'], { colleague: ['author'] })
  folder = authoring.folder
  trustDir = authoring.trustDir
  applications = authoring.applications
  proxy = authoring.proxy
  browser = authoring.browser
  author = authoring.author
  colleague = authoring.accounts.colleague
})

test.afterAll(async () => {
  await publisher?.stop()
  await agent?.stop()
  await authorContext?.close()
  await authoring?.stop()
  await aiLock?.release()
})

/**
 * Expects the ready request's checks to pass, and its diff to hold the layer on ApprovalStep and the scenario. The diff
 * marks whole fields of a keyed list, not the values of an enum, so the layer marks `approver` Changed, and `director` is
 * found in that field's opened diff. `scope` is the page, or the root of the dark theme.
 */
async function expectReadyDiff(scope: Page | Locator) {
  await expect(scope.getByTestId('studio-ai-request-checks')).toContainText(text('shell.studio.aiRequest.checks.passed'))

  // A block is found by its fold button, because an open diff puts every file's JSON in the page, and another file's
  // JSON may name ApprovalStep too. The button is found from the page, as a filter's `has` is relative to the block.
  const page = 'page' in scope ? scope.page() : scope
  const block = (name: string) =>
    scope
      .getByTestId('studio-changes-file')
      .filter({ has: page.getByRole('button', { name: text('shell.studio.changes.hideDiffName', { name }), exact: true }) })
  const step = block('ApprovalStep')
  await expect(step).toHaveCount(1)
  await expect(step.getByRole('note', { name: text('shell.studio.module.changedName', { name: 'approver' }), exact: true })).toHaveText(
    text('shell.studio.module.changed'),
  )
  await expect(step.getByRole('textbox')).toContainText('"director"')

  await expect(block(scenarioName)).toHaveCount(1)
}

test("an author asks AI for a director's approval above a threshold, and the request reaches Ready with the layer and its scenario in its diff, in light and dark mode", async () => {
  authorContext = await browser.newContext({ ignoreHTTPSErrors: true })
  const page = await signIn(authorContext, host, author)
  let requestId: string | null = null
  try {
    await createApplication(page, application, 'approvals')

    // The scripted answers name the ids of the application's resources, so they are read here. A template copy may get new ids.
    const api = `/api/studio/apps/${application}`
    const { items } = await readJson<{ items: Resource[] }>(page, `${api}/resources`)
    const idOf = (kind: string, name: string) => items.find((item) => item.kind === kind && item.name === name)!.id
    employeeRole = idOf('role', 'employee')
    const textsOf = async (name: string) =>
      (await readJson<{ content: Record<string, unknown> }>(page, `${api}/resources/${idOf('text', name)}`)).content
    const textsEn = await textsOf('TextsEn')
    const textsVi = await textsOf('TextsVi')

    // The module's ApprovalStep, with the kind director added to its approver field and labelled in the application's texts.
    const approvalStep: ApprovalStep = JSON.parse(
      await readFile(
        path.resolve(import.meta.dirname, '..', '..', '..', 'modules', 'approvals', 'entities', 'approval-step.json'),
        'utf8',
      ),
    )
    const layer = {
      ...approvalStep,
      fields: approvalStep.fields.map((field) =>
        field.name === 'approver'
          ? {
              ...field,
              values: [...(field.values ?? []), 'director'],
              valueLabels: { ...field.valueLabels, director: { textKey: directorKey } },
            }
          : field,
      ),
    }
    // The scenario: a 1500 request goes to the line manager and then to the director, and a 500 request to the manager alone.
    const scenario = largeRequestScenario(scenarioName, 'director', 1000, { large: 1500, small: 500 })

    // The plan, then the work writes the layer, which makes its draft, reads the employee role through that draft, writes the
    // two texts and the scenario, then its end, then the review. The conflict test changes the role after AI reads it, and the
    // accept then meets that change. A read before the first write goes to the folder, and no draft records it.
    const answersFile = path.join(folder, 'answers-director.json')
    await writeFile(
      answersFile,
      JSON.stringify([
        planAnswer(application, plan, usage),
        {
          content: [
            {
              type: 'tool_use',
              id: 'layer-1',
              name: 'write_layer',
              input: { application, module: 'approvals', id: approvalStep.id, content: layer },
            },
          ],
          stop_reason: 'tool_use',
          usage,
        },
        {
          content: [
            { type: 'tool_use', id: 'read-1', name: 'read_resource', input: { application, id: employeeRole } },
          ],
          stop_reason: 'tool_use',
          usage,
        },
        {
          content: [
            {
              type: 'tool_use',
              id: 'texts-en',
              name: 'write_resource',
              input: { application, content: withText(textsEn, directorKey, 'Director') },
            },
          ],
          stop_reason: 'tool_use',
          usage,
        },
        {
          content: [
            {
              type: 'tool_use',
              id: 'texts-vi',
              name: 'write_resource',
              input: { application, content: withText(textsVi, directorKey, 'Giám đốc') },
            },
          ],
          stop_reason: 'tool_use',
          usage,
        },
        {
          content: [
            { type: 'tool_use', id: 'scenario-1', name: 'write_resource', input: { application, content: scenario } },
          ],
          stop_reason: 'tool_use',
          usage,
        },
        { content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn', usage },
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
        answersFile,
      }),
    )

    await askAi(page, host, application, request)
    requestId = new URL(page.url()).searchParams.get('request')
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.awaitingApproval'), { timeout: 120_000 })
    await expect(page.getByText(plan, { exact: true })).toBeVisible()

    publisher = await startSpecPublisher(applications)
    try {
      await page.getByRole('button', { name: text('shell.studio.aiRequest.approve'), exact: true }).click()
      try {
        await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.ready'), { timeout: 300_000 })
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
    // The scripted answers are used up, so the host stops. A running host could only pick up stray work.
    await agent?.stop()
    agent = undefined

    // Light mode, then dark mode after a reload, the same checks on the root of the dark theme. The request stays Ready.
    await expectReadyDiff(page)
    await chooseTheme(page, 'shell.theme.dark')
    await page.reload()
    const dark = page.locator('[data-theme-mode="dark"]').first()
    await expect(dark).toBeVisible()
    await expectReadyDiff(dark)
    await chooseTheme(page, 'shell.theme.light')
    readyRequestUrl = page.url()
  } finally {
    await page.close()
  }
})

test("an author's accept after a colleague changed the employee role shows the conflict, and the colleague's revision stays the newest", async () => {
  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  const colleaguePage = await signIn(context, host, colleague)
  let changed: { id: string } | undefined
  try {
    // The colleague changes the employee role, which AI's draft read, as another author does while the draft waits.
    const outcome = await colleaguePage.evaluate(
      async ({ headers, application, role }) => {
        const api = `/api/studio/apps/${application}`
        const { version } = (await (await fetch(`${api}/resources/${role}`)).json()) as { version: string }
        const patch = await fetch(`${api}/resources/${role}`, {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json-patch+json', 'If-Match': `"${version}"` },
          body: JSON.stringify([{ op: 'replace', path: '/label/textKey', value: 'role.admin' }]),
        })
        const { items } = (await (await fetch(`${api}/revisions`)).json()) as { items: { id: string }[] }
        return { status: patch.status, revision: items[0] }
      },
      { headers: csrfHeaders, application, role: employeeRole },
    )
    expect(outcome.status).toBe(200)
    changed = outcome.revision

    // The accept is the publisher's work, so the publisher runs from just before Accept until the accept ends.
    const page = await authorContext.newPage()
    try {
      await page.goto(readyRequestUrl)
      await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.ready'))
      publisher = await startSpecPublisher(applications)
      try {
        await page.getByRole('button', { name: text('shell.studio.aiRequest.accept'), exact: true }).click()
        await expect(page.getByTestId('studio-ai-request-conflict')).toBeVisible({ timeout: 300_000 })
      } catch (error) {
        await test.info().attach('publisher-output', { body: publisher.output(), contentType: 'text/plain' })
        throw error
      } finally {
        await publisher.stop()
        publisher = undefined
      }

      // The conflict writes nothing, so the newest revision is still the colleague's, and the request stays Ready.
      const { items } = await readJson<{ items: { id: string }[] }>(page, `/api/studio/apps/${application}/revisions`)
      expect(items[0].id).toBe(changed.id)
      await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.ready'))
    } finally {
      await page.close()
    }
  } finally {
    // The colleague undoes the change, so the draft's recorded version matches again and the next test can accept.
    if (changed !== undefined) {
      const undone = await colleaguePage.evaluate(
        async ({ headers, application, revision }) =>
          (await fetch(`/api/studio/apps/${application}/revisions/${revision}/undo`, { method: 'POST', headers })).status,
        { headers: csrfHeaders, application, revision: changed.id },
      )
      expect(undone).toBe(200)
    }
    await colleaguePage.close()
    await context.close()
  }
})

test("after the colleague undoes the change, the author accepts the request and publishes one active release", async () => {
  const page = await authorContext.newPage()
  try {
    await page.goto(readyRequestUrl)
    await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.ready'))
    await expect(page.getByRole('button', { name: text('shell.studio.aiRequest.accept'), exact: true })).toBeVisible()

    // The accept and the publish are the publisher's work, so it runs from just before Accept until the publish ends.
    publisher = await startSpecPublisher(applications)
    try {
      const sent = page.waitForResponse(
        (response) => response.request().method() === 'POST' && response.url().endsWith('/accept'),
      )
      await page.getByRole('button', { name: text('shell.studio.aiRequest.accept'), exact: true }).click()
      const answer = await sent
      expect(answer.status()).toBe(202)
      const acceptId = ((await answer.json()) as { id: string }).id

      const status = page.getByTestId('studio-request-status')
      try {
        await expect(status).toHaveAttribute('data-status', /^(succeeded|failed)$/, { timeout: 300_000 })
        expect(await status.getAttribute('data-status')).toBe('succeeded')
      } catch (error) {
        // The cause is in what the publisher printed and in the accept's publish request.
        const accepted = await readText(page, `/api/studio/apps/${application}/requests/${acceptId}`)
        await test.info().attach('publisher-output', { body: publisher.output(), contentType: 'text/plain' })
        await test.info().attach('accept-request', { body: accepted, contentType: 'application/json' })
        throw error
      }
      await expect(page.getByTestId('studio-ai-request-state')).toHaveText(text('shell.studio.aiRequest.state.accepted'))

      // Publish from the Releases page, which the approvals application journey uses too.
      await page.goto(`https://${host}/studio?app=${application}&view=releases`)
      await page.getByRole('button', { name: text('shell.studio.publish'), exact: true }).click()
      await confirmPublish(page)
      await expect(page.getByTestId('studio-request-status')).toHaveAttribute('data-status', 'succeeded', {
        timeout: 300_000,
      })
    } finally {
      await publisher.stop()
      publisher = undefined
    }

    const rows = page.getByTestId('studio-release-row')
    await expect(rows).toHaveCount(1)
    await expect(rows).toHaveAttribute('data-active', 'true')
  } finally {
    await page.close()
  }
})
