import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Browser, BrowserContext } from '@playwright/test'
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
import { allowAllClients, openMcpSession, registerOutsideClient, signInFirstAdmin, signInThroughClient } from '../mcp-client'
import { pickOption } from '../select'
import { platformSecretKey, required } from '../server-settings'
import { escapeRegExp, text, textPattern } from '../texts'
import { waitForDialog } from '../dialogs'
import { agentHostSettings, tenantHost } from '../../../scripts/lib/ai-eval-stack.mjs'

// The AI authoring own-key journey: an author runs an AI request on their own sealed key, from a plan with a question to a Ready
// draft. Then the author previews the draft, reads its line diff, accepts it and finds the notice in the bell. The last test is an
// outside app's request: the app proposes a plan, writes through its request and validates, and a new agent host checks and
// reviews it on the author's key to Ready. The outside client steps come from tests/e2e/mcp-client.ts. See the AI authoring
// own-key journey spec in docs/testing-e2e-stack.md and docs/reference/model-bindings.md#a-persons-own-key.
//
// The tenant is served on the port offset 18, because offsets 1 to 5 and 8 to 17 are taken, and offset 7 is the port of the
// control plane. The server and the agent host both get a KeyFile for the scripted binding, so the binding needs the author's
// own key, and the agent host gets a host key that the spec generates. The preview tenant `<tenant>-preview` is made before the
// server starts, so Preview the draft shows. The four AI authoring specs hold one lock for their whole run, so they never run at once.

// The publisher runs for the checks of the request, which take minutes.
test.setTimeout(900_000)
test.describe.configure({ mode: 'serial' })

const tenant = 'ai-own-key'
const host = tenantHost(tenant)
// The host of the preview tenant `${tenant}-preview`, which Preview the draft publishes into.
const previewHost = tenantHost(`${tenant}-preview`)
const application = 'AiOwnKey'
// The path of the application's Approvals site, which is the application's name in kebab case.
const sitePath = 'ai-own-key'
const request = 'Add a chief financial officer approval for requests above 5000.'
const firstSummary = 'Add an approval step for requests above 5000.'
const question = 'Who approves the large requests?'
const options = ['The chief financial officer', 'The line manager']
const answer = 'The chief financial officer approves them.'
const newSummary =
  'Add the approver kind chief financial officer to the approval steps, with its labels and a scenario: a request above 5000 needs the line manager and then the chief financial officer.'
const decision = 'The kind is added to the module through a customization layer.'
const decisionReason = 'The approvals module already does the approval, so the application only adds a kind.'
const risk = 'Requests that are waiting keep the steps they have.'
const check = 'A request above 5000 needs the line manager and then the chief financial officer.'
const detail = 'Add the kind to the approver field of ApprovalStep, label it in both texts and cover it with a scenario.'
const suggestionText = 'Name the scenario after the amount it uses.'
// The application's text key of the officer's label. It is not under the module's `approvals.` prefix, see docs/testing-e2e-stack.md.
const officerKey = 'approvalStep.approver.chiefFinancialOfficer'
const scenarioName = 'ChiefFinancialOfficerApprovesLargeRequests'
const secretName = 'ANTHROPIC_KEY'
const connectionName = 'My Claude'
const usage = { input_tokens: 1, output_tokens: 1 }
// The outside app of the last test: its registration, the approver kind it adds and the scenario of that kind.
const clientName = 'Journey helper'
const clientRedirect = 'https://ai-own-key.test/callback'
const generalDirectorKey = 'approvalStep.approver.generalDirector'
const clientScenarioName = 'GeneralDirectorApprovesLargeRequests'
const clientPlan = 'Make the general director an approver of the approval step, with its texts and a scenario for large requests.'

// The tenant of the spec, made in beforeAll and stopped in afterAll.
let authoring: AuthoringTenant | undefined
let author: AuthoringAccount
let browser: Browser
// The folder of the binding's key file and the host key file, which the server and the agent host read.
let keyFolder: string | undefined
let bindingKey: string
let hostKeyPem: string
let agent: Awaited<ReturnType<typeof startAgentHost>> | undefined
// The publisher of the test that runs it, see there.
let publisher: Awaited<ReturnType<typeof startSpecPublisher>> | undefined
// A TOTP code cannot be reused within its period, so the author signs in once and the tests share this context.
let authorContext: BrowserContext | undefined
// The lock of the AI authoring specs, held for the whole run, see holdAiSpecLock.
let aiLock: { release(): Promise<void> } | undefined
// The address of the ready request. The preview and accept test opens it again.
let readyRequestUrl: string

test.beforeAll(async () => {
  // Another AI authoring spec may hold the lock for its whole run, see holdAiSpecLock. Waiting for it takes this long.
  test.setTimeout(1_800_000)
  aiLock = await holdAiSpecLock()
  // The server reads only whether the binding has a KeyFile. The agent host reads the host key, and opens the author's key with it.
  keyFolder = await mkdtemp(path.join(os.tmpdir(), `axis-${tenant}-keys-`))
  bindingKey = path.join(keyFolder, 'binding.key')
  hostKeyPem = path.join(keyFolder, 'host-key.pem')
  await writeFile(bindingKey, 'not used: the author connects their own key\n')
  await writeFile(
    hostKeyPem,
    generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }),
  )
  // The author publishes, so the author has the publisher role too, see the Studio__PublisherRole setting of startAuthoringTenant.
  authoring = await startAuthoringTenant(tenant, 18, ['author', 'publisher'], {}, {
    server: { Ai__Bindings__scripted__KeyFile: bindingKey },
    previewHost,
  })
  browser = authoring.browser
  author = authoring.author
})

test.afterAll(async () => {
  await publisher?.stop()
  await agent?.stop()
  await authorContext?.close()
  await authoring?.stop()
  if (keyFolder !== undefined) {
    await rm(keyFolder, { recursive: true, force: true })
  }
  await aiLock?.release()
})

test('an author who has no AI connection finds the AI connection part in Ask AI and no request form', async () => {
  authorContext = await browser.newContext({ ignoreHTTPSErrors: true })
  const page = await signIn(authorContext, host, author)
  try {
    await createApplication(page, application, 'approvals')

    await page.goto(`https://${host}/studio?app=${application}`)
    await page.getByTestId('studio-ask-ai').click()
    await expect(page.getByTestId('studio-ask-ai-connection')).toBeVisible()
    await expect(page.getByTestId('studio-ask-ai-set-up')).toBeVisible()
    await expect(page.getByTestId('studio-ask-ai-form')).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: text('shell.studio.askAi.text'), exact: true })).toHaveCount(0)
  } finally {
    await page.close()
  }
})

test('an author connects their own key, answers the plan of AI and the request reaches Ready on that key', async () => {
  const page = await authorContext!.newPage()
  let requestId: string | null = null
  try {
    const api = `/api/studio/apps/${application}`
    await page.goto(`https://${host}/studio?app=${application}`)
    // The scripted answers name the ids of the application's resources, so they are read here. A template copy may get new ids.
    const { items } = await readJson<{ items: Resource[] }>(page, `${api}/resources`)
    const idOf = (kind: string, name: string) => items.find((item) => item.kind === kind && item.name === name)!.id
    const textsOf = async (name: string) =>
      (await readJson<{ content: Record<string, unknown> }>(page, `${api}/resources/${idOf('text', name)}`)).content
    const textsEn = await textsOf('TextsEn')
    const textsVi = await textsOf('TextsVi')

    // The module's ApprovalStep, with the kind chiefFinancialOfficer added to its approver field and labelled in the application's texts.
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
              values: [...(field.values ?? []), 'chiefFinancialOfficer'],
              valueLabels: { ...field.valueLabels, chiefFinancialOfficer: { textKey: officerKey } },
            }
          : field,
      ),
    }
    // The scenario: a 7500 request goes to the line manager and then to the officer, and a 500 request to the manager alone.
    const scenario = largeRequestScenario(scenarioName, 'chiefFinancialOfficer', 5000, { large: 7500, small: 500 })

    // The first plan has a question and the second one answers it. The work then writes the layer, the two texts and the scenario,
    // and the end of its work. The review meets the plan's check and leaves one suggestion open.
    const answersFile = path.join(authoring!.folder, 'answers-own-key.json')
    await writeFile(
      answersFile,
      JSON.stringify([
        planAnswer(application, firstSummary, usage, { questions: [{ question, options, recommended: 1 }] }),
        planAnswer(application, newSummary, usage, {
          decisions: [{ decision, reason: decisionReason }],
          risks: [risk],
          checks: [check],
          details: [detail],
        }),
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
            {
              type: 'tool_use',
              id: 'texts-en',
              name: 'write_resource',
              input: { application, content: withText(textsEn, officerKey, 'Chief financial officer') },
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
              input: { application, content: withText(textsVi, officerKey, 'Giám đốc tài chính') },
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
        reviewAnswer(usage, {
          checks: [check],
          findings: [{ severity: 'suggestion', text: suggestionText, file: null, path: null }],
        }),
      ]),
    )

    // The host starts before the author adds the secret, because it publishes its public key in the background after it starts
    // and the browser seals the secret to that key. Saving the secret fails until the key is there.
    agent = await startAgentHost({
      ...agentHostSettings({
        healthUrl: `http://127.0.0.1:${await sparePort()}`,
        platform: required('AXIS_E2E_DATABASE', 'the PostgreSQL connection string of the runtime role'),
        secretKey: platformSecretKey,
        proxyUrl: authoring!.proxy.url,
        trustDir: authoring!.trustDir,
        answersFile,
      }),
      Ai__Bindings__scripted__KeyFile: bindingKey,
      Ai__HostKeyFile: hostKeyPem,
    })
    await expect
      .poll(() => page.evaluate(async () => (await fetch('/api/agent-host/key')).status), { timeout: 60_000 })
      .toBe(200)

    // The secret, then the connection that names it.
    await page.goto(`https://${host}/account?tab=secrets`)
    await page.getByTestId('secrets-add').click()
    await page.getByRole('textbox', { name: text('shell.account.secrets.name'), exact: true }).fill(secretName)
    await page.getByRole('textbox', { name: text('shell.account.secrets.value'), exact: true }).fill('sk-ant-not-a-real-key')
    await page.getByTestId('secret-finish').click()
    await expect(page.getByText(secretName, { exact: true })).toBeVisible()

    await page.goto(`https://${host}/account?tab=ai`)
    await page.getByTestId('ai-connections-add').click()
    await page.getByRole('textbox', { name: text('shell.account.ai.name'), exact: true }).fill(connectionName)
    await pickOption(page.getByRole('combobox', { name: text('shell.account.ai.secret'), exact: true }), secretName)
    await page.getByTestId('ai-connection-finish').click()
    await expect(page.getByTestId('ai-connection-name')).toHaveText(connectionName)

    // The plan has a question, which the Questions group and the bar's words show.
    await askAi(page, host, application, request)
    requestId = new URL(page.url()).searchParams.get('request')
    const state = page.getByTestId('studio-ai-request-state')
    await expect(state).toHaveText(text('shell.studio.aiRequest.state.awaitingApproval'), { timeout: 120_000 })
    const plan = page.getByTestId('studio-ai-request-plan-part')
    await expect(plan.getByText(firstSummary, { exact: true })).toBeVisible()
    const questions = plan
      .getByTestId('studio-ai-request-plan-group')
      .filter({ has: page.getByText(text('shell.studio.aiRequest.plan.questions'), { exact: true }) })
    await expect(questions).toContainText(question)
    await expect(page.getByTestId('studio-ai-request-guide')).toContainText(text('shell.studio.aiRequest.guide.questionsOne'))

    // The author answers, which asks AI for a new plan, and the feed shows the answer as a Change of plan part.
    await page.getByTestId('studio-ai-request-answer').click()
    await page.getByRole('textbox', { name: text('shell.studio.aiRequest.answer.label'), exact: true }).fill(answer)
    await page.getByRole('button', { name: text('shell.studio.aiRequest.changePlan.send'), exact: true }).click()
    const change = page.getByTestId('studio-ai-request-change-of-plan')
    await expect(change).toContainText(text('shell.studio.aiRequest.part.changeOfPlan'))
    await expect(change).toContainText(answer)

    // The new plan has every group but Questions.
    await expect(plan.getByText(newSummary, { exact: true })).toBeVisible({ timeout: 120_000 })
    await expect(state).toHaveText(text('shell.studio.aiRequest.state.awaitingApproval'), { timeout: 120_000 })
    for (const key of [
      'shell.studio.aiRequest.plan.changes',
      'shell.studio.aiRequest.plan.decisions',
      'shell.studio.aiRequest.plan.risks',
      'shell.studio.aiRequest.plan.checks',
      'shell.studio.aiRequest.plan.notes',
    ] as const) {
      await expect(plan.getByText(text(key), { exact: true })).toBeVisible()
    }
    await expect(plan.getByText(text('shell.studio.aiRequest.plan.questions'), { exact: true })).toHaveCount(0)
    await expect(plan).toContainText(decision)
    await expect(plan).toContainText(check)

    // The author approves, and the request reaches Ready only if the agent host opened the author's sealed key: a host that could
    // not stops the request with no key.
    publisher = await startSpecPublisher(authoring!.applications)
    try {
      await page.getByRole('button', { name: text('shell.studio.aiRequest.approve'), exact: true }).click()
      try {
        await expect(state).toHaveText(text('shell.studio.aiRequest.state.ready'), { timeout: 300_000 })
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

    // The History of the Work part: the plan, the four writes as one group, the check and the review.
    const history = page.getByTestId('studio-ai-request-history')
    await expect(history).toContainText(text('shell.studio.aiRequest.history.step.plan'))
    await expect(history).toContainText(text('shell.studio.aiRequest.history.step.wroteGroup', { count: 4 }))
    await expect(history).toContainText(text('shell.studio.aiRequest.history.step.check'))
    await expect(history).toContainText(text('shell.studio.aiRequest.history.step.review'))

    // The passed review left its suggestion open: the Review group's Outcome row shows it when it is opened.
    await expect(page.getByTestId('studio-ai-request-checks')).toContainText(text('shell.studio.aiRequest.checks.passed'))
    const review = page.getByTestId('studio-ai-request-review')
    await review
      .locator('[data-gate="outcome"]')
      .getByRole('button', { name: text('shell.table.showDetails'), exact: true })
      .click()
    // A row's details are the table's next row, so the finding is read from the table.
    await expect(review.getByRole('listitem').filter({ hasText: suggestionText })).toContainText(
      `${text('shell.studio.aiRequest.finding.suggestion')}: ${suggestionText}`,
    )
    readyRequestUrl = page.url()
  } finally {
    await page.close()
  }
})

test('the author previews the ready draft, reads its line diff, accepts it and finds its notice in the bell, no longer needing action', async () => {
  const page = await authorContext!.newPage()
  const api = `/api/studio/apps/${application}`
  const requestId = new URL(readyRequestUrl).searchParams.get('request')!
  const state = page.getByTestId('studio-ai-request-state')
  try {
    await page.goto(readyRequestUrl)
    await expect(state).toHaveText(text('shell.studio.aiRequest.state.ready'))
    await expect(page.getByRole('button', { name: text('shell.studio.aiRequest.accept'), exact: true })).toBeVisible()

    // The preview and the accept are the publisher's work, so one publisher runs from just before Preview until the accept ends.
    publisher = await startSpecPublisher(authoring!.applications)
    try {
      await page.getByRole('button', { name: text('shell.studio.aiRequest.previewDraft'), exact: true }).click()
      const result = page.getByTestId('studio-ai-request-result')
      const preview = result.getByTestId('studio-request-status')
      try {
        await expect(preview).toHaveAttribute('data-status', /^(succeeded|failed)$/, { timeout: 300_000 })
        expect(await preview.getAttribute('data-status')).toBe('succeeded')
      } catch (error) {
        await test.info().attach('publisher-output', { body: publisher.output(), contentType: 'text/plain' })
        throw error
      }
      // The link is read, not opened: the browser maps only the main host, see docs/testing-e2e-stack.md. The site's path is the
      // application's name in kebab case, not the template's `approvals`.
      await expect(result.getByTestId('studio-preview-link')).toHaveAttribute('href', `https://${previewHost}/${sitePath}`)

      // The scenario's header counts its added lines, and its line diff marks an added line with its name. The layer block
      // holds the new approver kind. A block is found by its fold button, see expectReadyDiff in the journey spec.
      const block = (name: string) =>
        page.getByTestId('studio-changes-file').filter({
          has: page.getByRole('button', { name: text('shell.studio.changes.hideDiffName', { name }), exact: true }),
        })
      const scenario = block(scenarioName)
      await expect(scenario).toHaveCount(1)
      await expect(
        scenario.getByTestId('studio-changes-header').getByText(textPattern('shell.studio.changes.linesAdded.many')),
      ).toHaveCount(1)
      // The editor draws only the lines in view, and the block is the page's last one. Its header is scrolled to, so the
      // editor's first lines, where the scenario's name is, are in view too.
      await scenario.getByTestId('studio-changes-header').scrollIntoViewIfNeeded()
      await expect(scenario.locator('.cm-changedLine').filter({ hasText: scenarioName }).first()).toBeVisible()
      const step = block('ApprovalStep')
      await expect(step).toHaveCount(1)
      await expect(step.getByRole('textbox')).toContainText('"chiefFinancialOfficer"')

      // The reload drops the preview's status, so the accept's status is the only one on the page while the accept runs.
      await page.goto(readyRequestUrl)
      await expect(state).toHaveText(text('shell.studio.aiRequest.state.ready'))
      const sent = page.waitForResponse(
        (response) => response.request().method() === 'POST' && response.url().endsWith('/accept'),
      )
      await page.getByRole('button', { name: text('shell.studio.aiRequest.accept'), exact: true }).click()
      const answer = await sent
      expect(answer.status()).toBe(202)
      const acceptId = ((await answer.json()) as { id: string }).id

      const accept = page.getByTestId('studio-request-status')
      try {
        await expect(accept).toHaveAttribute('data-status', /^(succeeded|failed)$/, { timeout: 300_000 })
        expect(await accept.getAttribute('data-status')).toBe('succeeded')
      } catch (error) {
        // The cause is in what the publisher printed and in the accept's request.
        const accepted = await readText(page, `${api}/requests/${acceptId}`)
        await test.info().attach('publisher-output', { body: publisher.output(), contentType: 'text/plain' })
        await test.info().attach('accept-request', { body: accepted, contentType: 'application/json' })
        throw error
      }
      await expect(state).toHaveText(text('shell.studio.aiRequest.state.accepted'))
    } finally {
      await publisher.stop()
      publisher = undefined
    }

    // The notice is done, because the request left Ready. It lists as a row with no Needs action tag, and its row opens the request.
    await page
      .getByRole('banner')
      .getByRole('button', { name: new RegExp(`^${escapeRegExp(text('shell.notifications.label'))}`) })
      .click()
    const dialog = await waitForDialog(page, text('shell.notifications.label'))
    const row = dialog.getByRole('button', { name: text('notices.authoringDraftReady.subject'), exact: true })
    await expect(row).toHaveCount(1)
    await expect(row).not.toContainText(text('shell.notifications.needsAction'))
    await row.click()
    await expect.poll(() => new URL(page.url()).searchParams.get('request')).toBe(requestId)
    await expect(state).toHaveText(text('shell.studio.aiRequest.state.accepted'))
  } finally {
    await page.close()
  }
})

test("an outside app proposes a plan, writes through its request and validates, and the agent host checks and reviews it on the author's key to Ready", async () => {
  // The client's calls, the author's approval and the agent host's checks take minutes, so the test waits longer than the default.
  test.setTimeout(1_200_000)
  const contexts: BrowserContext[] = []
  const newContext = async () => {
    const context = await browser.newContext({ ignoreHTTPSErrors: true })
    contexts.push(context)
    return context
  }
  const api = `/api/studio/apps/${application}`

  try {
    // The first administrator allows all clients, and the outside client registers.
    const adminPage = await signInFirstAdmin(await newContext(), tenant, host)
    await allowAllClients(adminPage, host)
    const client = await registerOutsideClient(tenant, clientName, clientRedirect)

    // The author signs in through the client. Their last code was used minutes ago, so the live code is a new one.
    const tokens = await signInThroughClient(await newContext(), client, author)
    const session = await openMcpSession(await newContext(), host, client, tokens)

    // The client proposes a plan. The author approves it on the request's page, in their own session.
    const proposed = (await session.run('propose_plan', planAnswer(application, clientPlan, usage).content[0].input)) as {
      id: string
      address: string
    }
    const authoringRequest = proposed.id
    const requestPage = await authorContext!.newPage()
    try {
      await requestPage.goto(proposed.address)
      // The approval starts the request's checks, so the spec's publisher runs from just before it, as the other tests of this
      // spec start theirs. A publisher that starts later may miss a check that another publisher claims first, see startPublisher.
      publisher = await startSpecPublisher(authoring!.applications)
      await requestPage.getByRole('button', { name: text('shell.studio.aiRequest.approve'), exact: true }).click()
      await expect
        .poll(
          async () => ((await session.run('read_request', { application, authoringRequest })) as { state: string }).state,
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
      const { content: current } = (await session.run('read_module_resource', {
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
      await session.run('write_layer', { application, authoringRequest, module: 'approvals', id: approvalStepId, content: layer })
      const { draft } = (await session.run('read_request', { application, authoringRequest })) as { draft: string }

      // The ids of the application's texts, read through the resources route.
      const page = await authorContext!.newPage()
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
        const { content } = (await session.run('read_resource', { application, id, draft })) as { content: Record<string, unknown> }
        await session.run('write_resource', { application, authoringRequest, content: withText(content, generalDirectorKey, label) })
      }
      // A request from 5000 on needs the general director after the line manager.
      await session.run('write_resource', {
        application,
        authoringRequest,
        content: largeRequestScenario(clientScenarioName, 'generalDirector', 5000, { large: 6000, small: 500 }),
      })

      const validated = (await session.run('validate_draft', { application, authoringRequest })) as {
        diagnostics: { severity: string }[]
      }
      expect(validated.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([])
      // The passing validate_draft ends the client's change, so the request waits in checking for the agent host.
      await expect
        .poll(
          async () => ((await session.run('read_request', { application, authoringRequest })) as { state: string }).state,
          { timeout: 60_000, intervals: [2_000] },
        )
        .toBe('checking')

      // The agent host checks and reviews the request on the author's key. It has one scripted answer, the review, and the
      // publisher runs the checks, so the request reaches Ready only if the host opened the author's sealed key.
      const answersFile = path.join(authoring!.folder, 'answers-outside.json')
      await writeFile(answersFile, JSON.stringify([reviewAnswer(usage)]))
      agent = await startAgentHost({
        ...agentHostSettings({
          healthUrl: `http://127.0.0.1:${await sparePort()}`,
          platform: required('AXIS_E2E_DATABASE', 'the PostgreSQL connection string of the runtime role'),
          secretKey: platformSecretKey,
          proxyUrl: authoring!.proxy.url,
          trustDir: authoring!.trustDir,
          answersFile,
        }),
        Ai__Bindings__scripted__KeyFile: bindingKey,
        Ai__HostKeyFile: hostKeyPem,
      })

      const state = requestPage.getByTestId('studio-ai-request-state')
      try {
        try {
          await expect(state).toHaveText(text('shell.studio.aiRequest.state.ready'), { timeout: 300_000 })
        } catch (error) {
          // The cause is in what the host and the publisher printed and in the request's steps.
          const steps = await readText(requestPage, `${api}/authoring-requests/${authoringRequest}`)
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

      // The review passed, so its Outcome reads passed and not not reviewed, and the heading names the outside app.
      const review = requestPage.getByTestId('studio-ai-request-review')
      await expect(review.locator('[data-gate="outcome"]')).toHaveAttribute('data-verdict', 'passed')
      await expect(requestPage.getByTestId('page-heading')).toContainText(clientName)
    } finally {
      await requestPage.close()
    }
  } finally {
    for (const context of contexts) {
      await context.close()
    }
  }
})
