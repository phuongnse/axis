import { randomUUID } from 'node:crypto'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '../test'
import type { Browser, Page, TestInfo } from '@playwright/test'
import { activateFolder, startServer } from '../activate'
import { csrfHeaders } from '../csrf'
import { chooseDepartment } from '../department-budgets'
import { dragTo } from '../design-drag'
import { confirmDialog, waitForDialog } from '../dialogs'
import { expectShown, fieldLabel, fieldValue } from '../fields'
import { applicationText } from '../picker-labels'
import { guardStep } from '../hang-guard'
import { appPath, createRequest, decide, expectStatus, submit, waitForTask } from '../purchase-requests'
import { chooseRowAction } from '../rows'
import { departmentBudgets, previewURL, purchaseRequests } from '../server-settings'
import { useSession } from '../sessions'
import {
  addMapping,
  confirmPublish,
  openKind,
  openModuleResource,
  openProblems,
  openReleases,
  openTab,
} from '../studio-resources'
import { chooseTheme } from '../shell'
import { logInAtKeycloak } from '../keycloak'
import { text } from '../texts'

// Each activation starts a second server, which takes a few seconds.
test.setTimeout(180_000)

/**
 * Release B is the purchase request sample with a lower finance threshold and a reworded section title of
 * the review form. The threshold falls from 10000 to 1000, and the title "Decision" becomes "Your decision".
 * The journeys use totals of 1, 100, 500, 10000 and 9000000 elsewhere, and all of them fall on the same side
 * of both thresholds. No other spec uses the section title.
 */
async function releaseB(testInfo: TestInfo) {
  const folder = testInfo.outputPath('purchase-requests-b')
  await rm(folder, { recursive: true, force: true })
  await cp(purchaseRequests, folder, { recursive: true })

  const rule = path.join(folder, 'rules', 'finance-threshold.json')
  const ruleJson = JSON.parse(await readFile(rule, 'utf8'))
  ruleJson.expression = '1000'
  await writeFile(rule, JSON.stringify(ruleJson, null, 2) + '\n')

  const texts = path.join(folder, 'texts', 'en.json')
  const textsJson = JSON.parse(await readFile(texts, 'utf8'))
  textsJson.texts['purchaseRequest.sections.decision'] = 'Your decision'
  await writeFile(texts, JSON.stringify(textsJson, null, 2) + '\n')
  return folder
}

/**
 * Starts a second server whose Studio edits a fresh copy of the purchase request sample, and returns it with the
 * copy's folder. The server activates the committed sample when it starts, which also resets the live release.
 * Publishing from it changes the live sample for the whole run, so the journeys that use it sit in the serial
 * group below.
 */
async function studioServer(testInfo: TestInfo) {
  const folder = testInfo.outputPath('studio-publish')
  const revisions = testInfo.outputPath('studio-revisions')
  await rm(folder, { recursive: true, force: true })
  await rm(revisions, { recursive: true, force: true })
  await cp(purchaseRequests, folder, { recursive: true })
  const server = await startServer({ Studio__Folders__0: folder, Studio__RevisionsPath: revisions })
  return { server, folder }
}

/**
 * Edits the JSON of the resource in `file` through Studio's JSON view and saves it. `change` edits the content
 * as it is in the copy `folder`. A click here once waited for the browser until the test timeout ran out, so the
 * edit gets a limit of its own, and a hang leaves a screenshot, the console and the machine state in the report.
 * Only the journey that tests the edit uses it. The others set up their change with `writeInStudio`.
 */
async function editInStudio(
  page: Page,
  serverUrl: string,
  folder: string,
  file: string,
  change: (content: Record<string, any>) => void,
) {
  await guardStep(page, test.info(), `The Studio edit of ${file}`, 60_000, async () => {
    const list = await page.request.get(`${serverUrl}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const resource = items.find((item) => item.file === file)!
    const content = JSON.parse(await readFile(path.join(folder, file), 'utf8'))
    change(content)

    await page.goto(`${serverUrl}/studio?app=PurchaseRequests&resource=${resource.id}`)
    await openTab(page, 'shell.studio.json')
    await page.getByRole('textbox', { name: text('shell.studio.json'), exact: true }).fill(JSON.stringify(content, null, 2))
    await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()
    await expect(page.getByTestId('studio-saved')).toBeVisible()
  })
}

/**
 * Replaces the member at the JSON pointer `pointer` of the resource in `file` through Studio's resource API, as
 * the signed-in author, without the browser. A refused write fails at once with its status.
 */
async function writeInStudio(page: Page, serverUrl: string, file: string, pointer: string, value: unknown) {
  const resources = `${serverUrl}/api/studio/apps/PurchaseRequests/resources`
  const list = await page.request.get(resources)
  expect(list.status()).toBe(200)
  const { items } = (await list.json()) as { items: { id: string; file: string; version: string }[] }
  const resource = items.find((item) => item.file === file)!
  const response = await page.request.patch(`${resources}/${resource.id}`, {
    headers: {
      ...csrfHeaders,
      'Content-Type': 'application/json-patch+json',
      'If-Match': `"${resource.version}"`,
    },
    data: JSON.stringify([{ op: 'replace', path: pointer, value }]),
  })
  expect(response.status(), await response.text()).toBe(200)
}

/** Opens Studio for the purchase request sample and waits for Publish. A hang here leaves evidence. */
async function openStudio(page: Page, serverUrl: string) {
  await guardStep(page, test.info(), 'Opening Studio', 60_000, async () => {
    await page.goto(`${serverUrl}/studio?app=PurchaseRequests&view=releases`)
    await expect(page.getByRole('button', { name: text('shell.studio.publish'), exact: true })).toBeVisible()
  })
}

/** Sets the en and vi texts of the key `key` through Studio's text route, as the signed-in author. */
async function writeTextKey(page: Page, serverUrl: string, key: string, en: string, vi: string) {
  const response = await page.request.put(`${serverUrl}/api/studio/apps/PurchaseRequests/texts/${key}`, {
    headers: csrfHeaders,
    data: { texts: { en, vi } },
  })
  expect(response.status(), await response.text()).toBe(200)
}

/**
 * Opens a new browser context on the preview host of the main E2E server, signs `user` in through Keycloak and
 * returns the context and its page. The caller closes the context.
 */
async function signInToPreview(browser: Browser, baseURL: string, user: string) {
  const context = await browser.newContext({
    baseURL: previewURL(baseURL),
    storageState: { cookies: [], origins: [] },
  })
  const page = await context.newPage()
  await page.goto('/api/auth/sign-in?returnUrl=/')
  await logInAtKeycloak(page, user)
  await page.waitForURL(`${previewURL(baseURL)}/`)
  return { context, page }
}

/** Clicks Publish…, fills the publish page's label and confirms. */
async function publishWithLabel(page: Page, label: string) {
  await page.getByRole('button', { name: text('shell.studio.publish'), exact: true }).click()
  await confirmPublish(page, label)
}

/**
 * Opens the manager's task for the request titled `title` from My tasks, expects the section title `shown`
 * and not `hidden` in light and dark mode, and approves the task. The theme stays in local storage, so it
 * is dark afterwards.
 */
async function reviewAndApprove(page: Page, title: string, shown: string, hidden: string) {
  const row = await waitForTask(page, title)
  await row.getByRole('link', { name: 'Manager approval', exact: true }).click()
  await expectShown(fieldValue(page, 'title'), title)
  for (const mode of ['light', 'dark']) {
    if (mode === 'dark') await chooseTheme(page, 'shell.theme.dark')
    const theme = page.locator(`[data-theme-mode="${mode}"]`)
    await expect(theme.getByRole('heading', { name: shown, exact: true })).toBeVisible()
    await expect(theme.getByRole('heading', { name: new RegExp(hidden) })).toHaveCount(0)
  }
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(page).toHaveURL(/\/purchasing\/mytasks$/)
}

// Both tests change the active release of the sample, so they must not run side by side.
test.describe('the active release of the purchase request sample changes', () => {
  test.describe.configure({ mode: 'serial' })

  // The rest of the run expects the sample as it is committed.
  test.afterAll(async () => {
    test.setTimeout(180_000)
    await activateFolder(purchaseRequests)
  })

  test('a waiting request finishes on the release it started on', async ({ page }, testInfo) => {
    // Starts on the committed sample, whatever an earlier test left active.
    await activateFolder(purchaseRequests)
    await useSession(page, 'requester')
    const { title, id } = await createRequest(page, 'Pinned release', 5000)
    await submit(page, id, title)
    await useSession(page, 'manager-2')
    await waitForTask(page, title)

    await activateFolder(await releaseB(testInfo))

    await reviewAndApprove(page, title, 'Decision', 'Your decision')
    // The old threshold of 10000 still applies, so the manager's approval ends the process.
    await expectStatus(page, id, 'approved')
    await useSession(page, 'finance-reviewer')
    const tasks = await page.request.get(`${appPath}/tasks?pageSize=100`)
    expect(tasks.status()).toBe(200)
    const { items } = (await tasks.json()) as { items: { subject: { id: string } }[] }
    expect(items.filter((item) => item.subject.id === id)).toEqual([])
  })

  test('a request submitted after the new release runs on it', async ({ page }, testInfo) => {
    await activateFolder(await releaseB(testInfo))
    await useSession(page, 'requester')
    const { title, id } = await createRequest(page, 'New release', 5000)
    await submit(page, id, title)

    await useSession(page, 'manager-2')
    await reviewAndApprove(page, title, 'Your decision', 'Decision')

    // The new threshold of 1000 applies, so the request also needs the finance reviewer.
    await useSession(page, 'finance-reviewer')
    await decide(page, title, 'Finance approval', 'Approve')
    await expectStatus(page, id, 'approved')
  })

  test('an author publishes from Studio and the site shows the new release', async ({ page }, testInfo) => {
    test.setTimeout(240_000)
    const { server, folder } = await studioServer(testInfo)
    const heading = `Name ${Date.now().toString(36)}`
    try {
      await useSession(page, 'author')
      const texts = JSON.parse(await readFile(path.join(folder, 'texts/en.json'), 'utf8'))
      expect(texts.texts['supplier.name']).toBe('Name')
      await writeInStudio(page, server.url, 'texts/en.json', '/texts/supplier.name', heading)
      await openStudio(page, server.url)

      await publishWithLabel(page, 'Supplier heading')

      await expect(page.getByTestId('studio-request-status')).toHaveAttribute('data-status', 'succeeded', {
        timeout: 60_000,
      })
      await expect(page.getByTestId('studio-release-number')).toBeVisible()
      await useSession(page, 'requester')
      await page.goto('/purchasing/suppliers')
      await expect(page.getByRole('columnheader', { name: heading, exact: true })).toBeVisible()
    } finally {
      await server.stop()
    }
  })

  test('an author relaxes a contract point and publishes, and Studio and the console mark the release off-standard', async ({
    page,
  }, testInfo) => {
    test.setTimeout(240_000)
    const { server } = await studioServer(testInfo)
    const stamp = Date.now().toString(36)
    const label = `Relaxed ${stamp}`
    const point = 'Budget/transitions/approve'
    const reason = `Approvers decide alone ${stamp}`
    try {
      await useSession(page, 'author')
      await openStudio(page, server.url)
      await openKind(page, 'contract')
      await openModuleResource(page, 'contract', 'Department budgets', 'BudgetContract')
      await page.getByTestId(`studio-contract-relax-${point}`).click()
      const dialog = await waitForDialog(page)
      await dialog.getByRole('textbox', { name: text('shell.studio.contract.relaxReason'), exact: true }).fill(reason)
      await confirmDialog(page, text('shell.studio.contract.relax'))
      await expect(page.getByTestId(`studio-contract-relaxed-${point}`)).toBeVisible()

      await openReleases(page)
      await publishWithLabel(page, label)
      await expect(page.getByTestId('studio-request-status')).toHaveAttribute('data-status', 'succeeded', {
        timeout: 60_000,
      })
      const row = page.getByTestId('studio-release-row').filter({ hasText: label })
      await expect(row).toHaveAttribute('data-off-standard', 'true')
      await expect(row.getByTestId('release-off-standard')).toHaveText(text('shell.studio.offStandard'))
      await expect(row.getByTestId('release-relaxed-point')).toContainText('department-budgets')
      await expect(row.getByTestId('release-relaxed-point')).toContainText(point)
      await expect(row.getByTestId('release-relaxed-point')).toContainText(reason)
      const studio = await new AxeBuilder({ page }).include('[data-testid="studio-releases"]').analyze()
      expect(studio.violations).toEqual([])

      // The console of the main server reads the same database, and the new release is the active one.
      await useSession(page, 'platform-operator')
      await page.goto('/console')
      const publishing = page.getByTestId('console-publishing')
      // The list of this picker reports itself hidden, which pickOption waits for, so the option is clicked by its title.
      await publishing.getByRole('combobox', { name: text('shell.console.publishing.application'), exact: true }).click()
      await page.getByTitle('PurchaseRequests', { exact: true }).click()
      await expect(publishing.getByTestId('console-publishing-releases')).toContainText('#')
      const consoleRow = page.getByTestId('console-publishing-releases').getByRole('row').filter({ hasText: label })
      await expect(consoleRow.getByTestId('release-off-standard')).toHaveText(text('shell.studio.offStandard'))
      await expect(consoleRow.getByTestId('release-relaxed-point')).toContainText('department-budgets')
      await expect(consoleRow.getByTestId('release-relaxed-point')).toContainText(point)
      await expect(consoleRow.getByTestId('release-relaxed-point')).toContainText(reason)
      const operator = await new AxeBuilder({ page }).include('[data-testid="console-publishing"]').analyze()
      expect(operator.violations).toEqual([])
    } finally {
      await server.stop()
    }
  })

  test('an author previews from Studio and the preview host shows the new label while the main host does not', async (
    { baseURL, browser, page },
    testInfo,
  ) => {
    const supplierNameLabel = await applicationText(purchaseRequests, 'supplier.name')
    test.setTimeout(240_000)
    const { server, folder } = await studioServer(testInfo)
    const heading = `Name ${Date.now().toString(36)}`
    try {
      await useSession(page, 'author')
      const texts = JSON.parse(await readFile(path.join(folder, 'texts/en.json'), 'utf8'))
      expect(texts.texts['supplier.name']).toBe('Name')
      await writeInStudio(page, server.url, 'texts/en.json', '/texts/supplier.name', heading)
      await openStudio(page, server.url)

      await page.getByTestId('studio-preview').click()

      await expect(page.getByTestId('studio-request-status')).toHaveAttribute('data-status', 'succeeded', {
        timeout: 60_000,
      })
      await expect(page.getByTestId('studio-release-number')).toHaveCount(0)
      await expect(page.getByTestId('studio-preview-link')).toHaveAttribute(
        'href',
        `${previewURL(server.url)}/purchasing`,
      )

      // The preview tenant shares its database with the main E2E server, which is the one with a Keycloak redirect
      // address, so requester signs in to the preview host of that server, as in the preview tenant journey.
      const { context, page: preview } = await signInToPreview(browser, baseURL!, 'requester')
      try {
        await preview.goto('/purchasing/suppliers')
        await expect(preview.getByRole('columnheader', { name: heading, exact: true })).toBeVisible()
      } finally {
        await context.close()
      }

      await useSession(page, 'requester')
      await page.goto('/purchasing/suppliers')
      await expect(page.getByRole('columnheader', { name: supplierNameLabel, exact: true })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: new RegExp(heading) })).toHaveCount(0)
    } finally {
      await server.stop()
    }
  })

  test('a publish with a missing binding fails with its diagnostic and the site stays as it was', async (
    { page },
    testInfo,
  ) => {
    const supplierNameLabel = await applicationText(purchaseRequests, 'supplier.name')
    test.setTimeout(240_000)
    const { server, folder } = await studioServer(testInfo)
    const heading = `Name ${Date.now().toString(36)}`
    try {
      await useSession(page, 'author')
      const connector = JSON.parse(await readFile(path.join(folder, 'connectors/purchasing-system.json'), 'utf8'))
      expect(connector.baseUrl.binding).toBeDefined()
      await writeInStudio(page, server.url, 'texts/en.json', '/texts/supplier.name', heading)
      await writeInStudio(page, server.url, 'connectors/purchasing-system.json', '/baseUrl/binding', 'NoSuchBinding')
      await openStudio(page, server.url)

      await publishWithLabel(page, 'Missing binding')

      await expect(page.getByTestId('studio-request-status')).toHaveAttribute('data-status', 'failed', {
        timeout: 60_000,
      })
      await expect(page.getByTestId('studio-release-number')).toHaveCount(0)
      await expect(await openProblems(page)).toContainText('AXC0100')
      await useSession(page, 'requester')
      await page.goto('/purchasing/suppliers')
      await expect(page.getByRole('columnheader', { name: supplierNameLabel, exact: true })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: new RegExp(heading) })).toHaveCount(0)
    } finally {
      await server.stop()
    }
  })

  test('an author adds a notify step to a module process and it runs on a new budget, and a start change that breaks the module contract is refused', async ({
    page,
  }, testInfo) => {
    const budgetNewLabel = await applicationText(departmentBudgets, 'department-budgets.actions.new')
    const budgetNameLabel = await applicationText(departmentBudgets, 'department-budgets.budget.name')
    test.setTimeout(300_000)
    const { server } = await studioServer(testInfo)
    const stamp = Date.now().toString(36)
    const labelA = `Notify ${stamp}`
    const labelB = `Refused ${stamp}`
    const name = `Plan ${stamp}`
    const resources = `${server.url}/api/studio/apps/PurchaseRequests/resources`
    const moduleResource = `${server.url}/api/studio/apps/PurchaseRequests/modules/department-budgets/resources/94f1cc25-6a68-435f-9383-36fc43aae860`
    const contract = 'department-budgets/ApprovalRecordsDecision'
    const status = page.getByTestId('studio-request-status')
    const failedScenario = (mode: 'light' | 'dark') =>
      page
        .locator(`[data-theme-mode="${mode}"] [data-testid="studio-test-result"][data-outcome="failed"]`)
        .filter({ hasText: contract })
    try {
      await test.step('the author adds a notify step after review and publishes it', async () => {
        await useSession(page, 'author')
        // The designer's card takes text keys only, so the texts of the keys are written before it opens.
        await writeTextKey(
          page,
          server.url,
          'notify.budgetApproved.subject',
          'Budget {name} approved',
          'Ngân sách {name} đã được duyệt',
        )
        await writeTextKey(
          page,
          server.url,
          'notify.budgetApproved.body',
          'Budget {name} was approved by a second manager',
          'Ngân sách {name} đã được người quản lý thứ hai duyệt',
        )
        await openStudio(page, server.url)
        await openKind(page, 'process')
        await openModuleResource(page, 'process', 'Department budgets', 'BudgetApproval')
        await dragTo(
          page,
          'studio-process-design',
          page.getByTestId('studio-process-palette-notify'),
          page.getByTestId('studio-process-edge-drop-/steps/0/outcomes/0'),
        )
        await expect(page.getByTestId('studio-process-announcement')).toHaveText('Added step notify1 after review.')

        await page
          .getByTestId('studio-field-/steps/4/to')
          .getByRole('button', { name: text('shell.studio.process.addRecipient'), exact: true })
          .click()
        await page
          .getByTestId('studio-field-/steps/4/to/0/user')
          .getByRole('textbox', { name: text('shell.studio.field.process.steps.to.user'), exact: true })
          .fill('requester')
        await page
          .getByTestId('studio-field-/steps/4/channels')
          .getByRole('checkbox', { name: text('shell.studio.process.channelInApp'), exact: true })
          .check()
        await page
          .getByTestId('studio-field-/steps/4/message/subject')
          .getByRole('textbox', { name: text('shell.studio.labelKey'), exact: true })
          .fill('notify.budgetApproved.subject')
        await page
          .getByTestId('studio-field-/steps/4/message/body')
          .getByRole('textbox', { name: text('shell.studio.labelKey'), exact: true })
          .fill('notify.budgetApproved.body')
        const values = page.getByTestId('studio-field-/steps/4/message/values')
        await addMapping(values)
        await values.getByRole('textbox', { name: text('shell.studio.process.placeholder'), exact: true }).fill('name')
        await page
          .getByTestId('studio-field-/steps/4/message/values/name')
          .getByRole('textbox', { name: text('shell.studio.process.expression'), exact: true })
          .fill('name')

        await page.getByTestId('studio-save').click()
        await expect(page.getByTestId('studio-saved')).toBeVisible()
        await expect(page.getByTestId('studio-module-layer')).toBeVisible()

        // The layer holds only the added step and the review step's changed next, and nothing else of the module.
        const list = (await (await page.request.get(resources)).json()) as {
          items: { id: string; file: string }[]
        }
        const layer = list.items.find((item) => item.file === 'customizations/department-budgets/BudgetApproval.json')!
        const { content } = (await (await page.request.get(`${resources}/${layer.id}`)).json()) as {
          content: { changes: Record<string, any> }
        }
        expect(Object.keys(content.changes)).toEqual(['steps'])
        const steps = content.changes.steps as { name: string }[]
        expect(steps.map((step) => step.name).sort()).toEqual(['notify1', 'review'])
        expect(steps.find((step) => step.name === 'review')).toEqual({
          name: 'review',
          outcomes: [{ name: 'approve', next: 'notify1' }],
        })
        expect(steps.find((step) => step.name === 'notify1')).toMatchObject({
          type: 'operation',
          operation: 'notify',
          next: 'markApproved',
        })

        await openReleases(page)
        await publishWithLabel(page, labelA)
        await expect(status).toHaveAttribute('data-status', 'succeeded', {
          timeout: 120_000,
        })
        await expect(page.getByTestId('studio-release-row').filter({ hasText: labelA })).toHaveAttribute(
          'data-active',
          'true',
        )
      })

      await test.step('a manager submits a new budget, a second manager approves it and the requester is notified', async () => {
        await useSession(page, 'manager')
        await page.goto('/purchasing/purchaserequests')
        await page.getByRole('menuitem', { name: 'Budgets', exact: true }).click()
        await expect(page).toHaveURL(/\/purchasing\/department-budgets\/budgets$/)
        await page.getByRole('button', { name: budgetNewLabel, exact: true }).click()
        await page.getByRole('textbox', { name: budgetNameLabel, exact: true }).fill(name)
        await page.getByLabel(fieldLabel('Year')).fill('2027')
        await page.getByLabel(fieldLabel('Amount')).fill('1500.00')
        await chooseDepartment(page, 'Engineering')
        await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()

        const row = page.getByRole('row', { name: new RegExp(name) })
        await expect(row).toBeVisible()
        const started = page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            response.url().endsWith('/processes/department-budgets/BudgetApproval/instances'),
        )
        await chooseRowAction(row, 'Submit for approval')
        expect((await started).status()).toBe(201)

        await useSession(page, 'manager-2')
        await expect(async () => {
          await page.goto('/purchasing/mytasks?pageSize=100')
          await expect(page.getByRole('row', { name: new RegExp(name) })).toBeVisible({ timeout: 1_000 })
        }).toPass({ timeout: 30_000 })
        await page
          .getByRole('row', { name: new RegExp(name) })
          .getByRole('link', { name: 'Review the budget', exact: true })
          .click()
        await expect(page.getByRole('textbox', { name: budgetNameLabel, exact: true })).toHaveValue(name)
        await page.getByRole('button', { name: 'Approve', exact: true }).click()
        await expect(page).toHaveURL(/\/purchasing\/mytasks$/)

        await useSession(page, 'manager')
        await expect(async () => {
          await page.goto('/purchasing/department-budgets/budgets')
          await expect(
            page.getByRole('row', {
              name: new RegExp(`${name}.*approved`, 'i'),
            }),
          ).toBeVisible({
            timeout: 1_000,
          })
        }).toPass({ timeout: 30_000 })
        // The notify step sends the message to the requester, who started the process as this manager.
        await expect(async () => {
          const response = await page.request.get('/api/apps/PurchaseRequests/notifications?pageSize=100')
          expect(response.status()).toBe(200)
          const { items } = (await response.json()) as {
            items: { subject: string }[]
          }
          expect(items.some((item) => item.subject.includes(name))).toBe(true)
        }).toPass({ timeout: 30_000 })
      })

      await test.step('the author saves a start change that sets the budget approved, and the publish is refused', async () => {
        await useSession(page, 'author')
        const response = await page.request.get(moduleResource)
        expect(response.status()).toBe(200)
        const { content, layer } = (await response.json()) as {
          content: { start: string; steps: unknown[] }
          layer: { version: string }
        }
        content.steps.push({
          name: 'approveAtOnce',
          type: 'operation',
          operation: 'updateRecord',
          set: { status: "'approved'" },
          next: 'review',
        })
        content.start = 'approveAtOnce'
        // The process designer has no control for the start step, so the change goes through the module save route.
        const saved = await page.request.put(moduleResource, {
          headers: { ...csrfHeaders, 'If-Match': `"${layer.version}"` },
          data: content,
        })
        expect(saved.status(), await saved.text()).toBe(200)

        await openStudio(page, server.url)
        await publishWithLabel(page, labelB)
        await expect(status).toHaveAttribute('data-status', 'failed', {
          timeout: 120_000,
        })
        await expect(failedScenario('light')).toBeVisible()
        await expect(await openProblems(page)).toContainText('AXC0342')
        await expect(page.getByTestId('studio-release-row').filter({ hasText: labelB })).toHaveCount(0)
        await expect(page.getByTestId('studio-release-row').filter({ hasText: labelA })).toHaveAttribute(
          'data-active',
          'true',
        )
        await chooseTheme(page, 'shell.theme.dark')
        await expect(failedScenario('dark')).toBeVisible()
      })
    } finally {
      await server.stop()
    }
  })

  test('an author activates an earlier release and Studio warns that the folder differs', async ({
    page,
  }, testInfo) => {
    test.setTimeout(300_000)
    const { server } = await studioServer(testInfo)
    const stamp = Date.now().toString(36)
    const headingA = `Name A ${stamp}`
    const headingB = `Name B ${stamp}`
    const status = page.getByTestId('studio-request-status')
    try {
      await useSession(page, 'author')
      await writeInStudio(page, server.url, 'texts/en.json', '/texts/supplier.name', headingA)
      await openStudio(page, server.url)
      await publishWithLabel(page, `First ${stamp}`)
      await expect(status).toHaveAttribute('data-status', 'succeeded', {
        timeout: 60_000,
      })
      // The folder is the active release now, so there is nothing to warn about.
      await expect(page.getByTestId('studio-release-row').filter({ hasText: `First ${stamp}` })).toHaveAttribute(
        'data-active',
        'true',
      )
      await expect(page.getByTestId('studio-folder-differs')).toHaveCount(0)

      await writeInStudio(page, server.url, 'texts/en.json', '/texts/supplier.name', headingB)
      await openStudio(page, server.url)
      await publishWithLabel(page, `Second ${stamp}`)
      // The publisher runs one request of the tenant at a time, and other specs publish to it too, so the wait
      // includes the queue. The trace of a failed run queued this publish for about 50 seconds before it started.
      await expect(page.getByTestId('studio-release-row').filter({ hasText: `Second ${stamp}` })).toHaveAttribute(
        'data-active',
        'true',
        { timeout: 120_000 },
      )

      const first = page.getByTestId('studio-release-row').filter({ hasText: `First ${stamp}` })
      const number = await first.getAttribute('data-number')
      await first.getByRole('button', { name: `Activate release ${number}`, exact: true }).click()
      const dialog = await waitForDialog(page)
      await expect(dialog).toContainText(`Release ${number} replaces live release`)
      await expect((await waitForDialog(page)).getByRole('button', { name: text('shell.studio.activate.confirm'), exact: true })).toBeEnabled({
        timeout: 15_000,
      })
      await confirmDialog(page, text('shell.studio.activate.confirm'))

      // The activation waits in the same queue as the publish above.
      await expect(status).toContainText(text('shell.studio.request.activated'), { timeout: 120_000 })
      await expect(status).toHaveAttribute('data-status', 'succeeded')
      // The activation adds an activation, and the release keeps its one row, which is the live one now.
      await expect(
        page.locator(`[data-testid="studio-release-row"][data-number="${number}"][data-active="true"]`),
      ).toHaveCount(1)
      await expect(page.getByTestId('studio-release-row').and(page.locator('[data-active="true"]'))).toHaveCount(1)
      // The folder still has heading B, so it differs from the release that is active again.
      await expect(page.getByTestId('studio-folder-differs')).toBeVisible()

      // The number opens the release's page.
      await first.getByRole('link', { name: `${number}`, exact: true }).click()
      await expect(page).toHaveURL(new RegExp(`view=release&release=${number}`))
      await expect(page.getByRole('heading', { name: `Release ${number}`, exact: true })).toBeVisible()

      await useSession(page, 'requester')
      await page.goto('/purchasing/suppliers')
      await expect(page.getByRole('columnheader', { name: headingA, exact: true })).toBeVisible()
      await expect(page.getByRole('columnheader', { name: new RegExp(headingB) })).toHaveCount(0)
    } finally {
      await server.stop()
    }
  })

  test('an activation across a rename migration is refused and the later release stays active', async ({
    page,
  }, testInfo) => {
    test.setTimeout(300_000)
    // A throwaway application, because a rename migration in the purchase request sample would stop the
    // committed sample from activating again.
    const name = `Rollback${Date.now().toString(36)}`
    const folder = testInfo.outputPath('studio-rollback')
    const orderId = randomUUID()
    const order = (field: string) =>
      JSON.stringify({
        id: orderId,
        kind: 'entity',
        name: 'Order',
        formatVersion: 1,
        fields: [
          { name: 'number', type: 'text', required: true, maxLength: 20 },
          { name: field, type: 'text' },
        ],
      })
    await rm(folder, { recursive: true, force: true })
    await mkdir(path.join(folder, 'entities'), { recursive: true })
    await mkdir(path.join(folder, 'migrations'), { recursive: true })
    await writeFile(
      path.join(folder, 'application.json'),
      JSON.stringify({
        id: randomUUID(),
        kind: 'application',
        name,
        formatVersion: 1,
      }),
    )
    await writeFile(path.join(folder, 'entities', 'order.json'), order('note'))
    const server = await startServer({ Studio__Folders__0: folder })
    const rows = page.getByTestId('studio-release-row')
    try {
      await useSession(page, 'author')
      await page.goto(`${server.url}/studio?app=${name}&view=releases`)
      await publishWithLabel(page, 'Before the rename')
      await expect(page.getByTestId('studio-request-status')).toHaveAttribute('data-status', 'succeeded', {
        timeout: 60_000,
      })
      await expect(rows).toHaveCount(1)

      await writeFile(path.join(folder, 'entities', 'order.json'), order('remark'))
      await writeFile(
        path.join(folder, 'migrations', '0001-rename-note.json'),
        JSON.stringify({
          id: randomUUID(),
          kind: 'migration',
          name: 'RenameNote',
          formatVersion: 1,
          entity: 'Order',
          changes: [{ type: 'renameField', from: 'note', to: 'remark' }],
        }),
      )
      await publishWithLabel(page, 'After the rename')
      await expect(rows).toHaveCount(2, { timeout: 60_000 })
      await expect(rows.and(page.locator('[data-number="2"]'))).toHaveAttribute('data-active', 'true')

      const earlier = page.locator('[data-testid="studio-release-row"][data-number="1"]')
      await earlier.getByRole('button', { name: 'Activate release 1', exact: true }).click()
      await expect((await waitForDialog(page)).getByRole('button', { name: text('shell.studio.activate.confirm'), exact: true })).toBeEnabled({
        timeout: 15_000,
      })
      await confirmDialog(page, text('shell.studio.activate.confirm'))

      await expect(page.getByTestId('studio-request-status')).toHaveAttribute('data-status', 'failed', {
        timeout: 60_000,
      })
      await expect(await openProblems(page)).toContainText('AXC0174')
      await expect(page.locator('[data-testid="studio-release-row"][data-number="2"]')).toHaveAttribute(
        'data-active',
        'true',
      )
      await expect(page.locator('[data-testid="studio-release-row"][data-number="1"]')).not.toHaveAttribute(
        'data-active',
        'true',
      )
    } finally {
      await server.stop()
    }
  })

  test('an author takes a change from edit to preview, publish and activation of an older release without the admin CLI, and a waiting request finishes on its release', async (
    { baseURL, browser, page },
    testInfo,
  ) => {
    test.setTimeout(600_000)
    const { server, folder } = await studioServer(testInfo)
    const title = `Suppliers ${Date.now().toString(36)}`
    const label = `Journey ${title}`
    const status = page.getByTestId('studio-request-status')
    const suppliers = '/purchasing/suppliers'
    try {
      // A request that waits for its manager before the publish. The total stays under the finance threshold,
      // so the manager's approval ends the process.
      await useSession(page, 'requester')
      const request = await createRequest(page, 'Journey', 500)
      await submit(page, request.id, request.title)
      await useSession(page, 'manager-2')
      await waitForTask(page, request.title)

      // The release that is active now, which the request is pinned to, and the newest number so far.
      await useSession(page, 'author')
      const history = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/releases`)
      expect(history.status()).toBe(200)
      const body = (await history.json()) as {
        active: { releaseId: string; number: number }
        items: { number: number }[]
      }
      const before = body.active
      const maxNumber = Math.max(...body.items.map((item) => item.number))

      await editInStudio(page, server.url, folder, 'texts/en.json', (content) => {
        expect(content.texts['pages.suppliers.title']).toBe('Suppliers')
        content.texts['pages.suppliers.title'] = title
      })

      await page.getByRole('button', { name: text('shell.studio.validate'), exact: true }).click()
      // The publisher runs one request of the application at a time, and other specs publish to it too, so the wait
      // includes the queue. A failed run queued this validate for most of a minute.
      await expect(status).toHaveAttribute('data-status', 'succeeded', { timeout: 120_000 })
      // With no problem left, the band has no problems button.
      await expect(page.getByTestId('studio-problems')).toHaveCount(0)

      await page.getByTestId('studio-preview').click()
      // The status still shows the validate that ended before the click, so wait for the preview link instead.
      await expect(page.getByTestId('studio-preview-link')).toBeVisible({ timeout: 120_000 })
      const preview = await signInToPreview(browser, baseURL!, 'requester')
      try {
        await preview.page.goto(suppliers)
        await expect(preview.page.getByText(title, { exact: true }).first()).toBeVisible()
      } finally {
        await preview.context.close()
      }
      await useSession(page, 'requester')
      await page.goto(suppliers)
      await expect(page.getByText('Suppliers', { exact: true }).first()).toBeVisible()
      await expect(page.getByText(new RegExp(title))).toHaveCount(0)

      await useSession(page, 'author')
      await page.goto(`${server.url}/studio?app=PurchaseRequests&view=releases`)
      await page.getByRole('button', { name: text('shell.studio.publish'), exact: true }).click()
      await expect(page).toHaveURL(/view=publish/)
      await expect(page.getByRole('heading', { name: text('shell.studio.publish.title'), exact: true })).toBeVisible()
      await expect(page.getByText(`Goes live as release ${maxNumber + 1}`, { exact: true })).toBeVisible()
      // The hand save is the only change since the live release, and the author made it.
      await expect(page.getByRole('heading', { name: text('shell.studio.publish.changes'), exact: true })).toBeVisible()
      const changed = page.getByTestId('studio-changes-file')
      await expect(changed).toHaveCount(1)
      await expect(changed).toHaveAttribute('data-file', 'texts/en.json')
      await expect(changed.getByTestId('studio-changes-by')).toHaveText(/^Changed by .+ \(you\)$/)
      await confirmPublish(page, label)
      await expect(page).toHaveURL(/view=releases/)
      await expect(status).toHaveAttribute('data-status', 'succeeded', { timeout: 120_000 })
      const published = page.getByTestId('studio-release-row').filter({ hasText: label })
      await expect(published).toHaveAttribute('data-number', String(maxNumber + 1))
      await expect(published).toHaveAttribute('data-active', 'true')
      await useSession(page, 'requester')
      await page.goto(suppliers)
      await expect(page.getByText(title, { exact: true }).first()).toBeVisible()

      // The request approved after the publish finishes on the release it started on.
      await useSession(page, 'manager-2')
      await decide(page, request.title, 'Manager approval', 'Approve')
      // The manager sees the status read-only, which the helper can read as a value.
      await expectStatus(page, request.id, 'approved')
      await useSession(page, 'operator')
      await expect(async () => {
        const response = await page.request.get(`${appPath}/processes/PurchaseRequestApproval/instances?pageSize=100`)
        expect(response.status()).toBe(200)
        const { items } = (await response.json()) as {
          items: { subjectId: string; state: string; releaseId: string }[]
        }
        const instance = items.find((item) => item.subjectId === request.id)
        expect(instance).toMatchObject({ state: 'completed', releaseId: before.releaseId })
      }).toPass({ timeout: 30_000 })

      await useSession(page, 'author')
      await page.goto(`${server.url}/studio?app=PurchaseRequests&view=releases`)
      await page
        .locator(`[data-testid="studio-release-row"][data-number="${before.number}"]`)
        .first()
        .getByRole('button', { name: `Activate release ${before.number}`, exact: true })
        .click()
      await expect((await waitForDialog(page)).getByRole('button', { name: text('shell.studio.activate.confirm'), exact: true })).toBeEnabled({
        timeout: 15_000,
      })
      await confirmDialog(page, text('shell.studio.activate.confirm'))
      // The activation waits in the same queue.
      await expect(status).toContainText(text('shell.studio.request.activated'), { timeout: 120_000 })
      await expect(status).toHaveAttribute('data-status', 'succeeded')
      await useSession(page, 'requester')
      await page.goto(suppliers)
      await expect(page.getByText('Suppliers', { exact: true }).first()).toBeVisible()
      await expect(page.getByText(new RegExp(title))).toHaveCount(0)
    } finally {
      await server.stop()
    }
  })
})

test('a user without the author role cannot patch a relax entry into application.json', async ({ page }) => {
  await useSession(page, 'author')
  const resources = '/api/studio/apps/PurchaseRequests/resources'
  const list = await page.request.get(resources)
  expect(list.status()).toBe(200)
  const { items } = (await list.json()) as {
    items: { id: string; file: string; version: string }[]
  }
  const resource = items.find((item) => item.file === 'application.json')!

  await useSession(page, 'requester')
  const response = await page.request.patch(`${resources}/${resource.id}`, {
    headers: {
      ...csrfHeaders,
      'Content-Type': 'application/json-patch+json',
      'If-Match': `"${resource.version}"`,
    },
    // Index 1 is department-budgets in the sample's application.json.
    data: JSON.stringify([
      {
        op: 'add',
        path: '/modules/1/relax',
        value: [{ point: 'Budget/transitions/approve', reason: 'x' }],
      },
    ]),
  })
  expect(response.status(), await response.text()).toBe(403)
})
