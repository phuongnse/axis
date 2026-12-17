import { expect, test } from '../test'
import { text } from '../texts'
import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { startServer } from '../activate'
import { openSelect, pickOption } from '../select'
import { e2eApp, purchaseRequests } from '../server-settings'
import { useSession } from '../sessions'
import {
  doneEntityField,
  openEntityField,
  openFormTab,
  openKind,
  openListItem,
  openProblems,
  openTab,
  saveResource,
  waitForExpressions,
  writeLabel,
} from '../studio-resources'

// A server starts in beforeAll, which takes a few seconds.
test.setTimeout(180_000)

type ProcessStep = {
  name: string
  type: string
  next?: string
  otherwise?: string
  branches?: { next: string }[]
  outcomes?: { next: string }[]
}

// A transition draws an edge only when its target step exists, and names match ignoring letter case.
function drawnEdgePaths(steps: ProcessStep[]): string[] {
  const names = new Set(steps.map((step) => step.name.toUpperCase()))
  const transitions = steps.flatMap((step, i) => [
    ...(step.branches ?? []).map((branch, j) => [`/steps/${i}/branches/${j}`, branch.next] as const),
    [`/steps/${i}/otherwise`, step.otherwise] as const,
    [`/steps/${i}/next`, step.next] as const,
    ...(step.outcomes ?? []).map((outcome, j) => [`/steps/${i}/outcomes/${j}`, outcome.next] as const),
  ])
  return transitions
    .filter(([, target]) => target !== undefined && names.has(target.toUpperCase()))
    .map(([transitionPath]) => transitionPath)
}

test.describe('Studio on a copy of its own', () => {
  // The tests share one server and one folder, and they change files in it, so they run in order in one worker.
  test.describe.configure({ mode: 'default' })

  let copy: string
  let server: Awaited<ReturnType<typeof startServer>>

  test.beforeAll(async () => {
    copy = await mkdtemp(path.join(os.tmpdir(), 'axis-studio-'))
    await cp(purchaseRequests, copy, { recursive: true })
    server = await startServer({ ActivateOnStartup__0: e2eApp, Studio__Folders__0: copy })
  })

  test.afterAll(async () => {
    await server?.stop()
    if (copy) {
      await rm(copy, { recursive: true, force: true })
    }
  })

  test('an author opens a kind from the sidebar, opens a resource from its list, and keeps it after a reload', async ({
    page,
  }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const entity = items.find((item) => item.file === 'entities/purchase-request.json')!
    const entitiesLink = page
      .getByRole('navigation', { name: text('shell.navigation.menu'), exact: true })
      .getByRole('link', { name: text('shell.studio.nav.kind.entity'), exact: true })

    await page.goto(`${server.url}/`)
    await page.getByRole('banner').getByRole('button', { name: text('shell.appSwitcher.label'), exact: true }).click()
    await page.getByRole('menuitem', { name: text('shell.appSwitcher.studio'), exact: true }).click()
    // Studio lists the applications as tiles, even when there is only one, so the author picks it.
    await page.getByTestId('studio-app-PurchaseRequests').click()
    await expect(page).toHaveURL(/\/studio\?app=PurchaseRequests$/)
    await openKind(page, 'entity')
    await page.getByTestId(`studio-resource-${entity.id}`).click()

    await expect(page).toHaveURL(new RegExp(`/studio\\?app=PurchaseRequests&resource=${entity.id}$`))
    await expect(entitiesLink).toHaveAttribute('aria-current', 'page')

    await page.reload()
    await expect(page).toHaveURL(new RegExp(`/studio\\?app=PurchaseRequests&resource=${entity.id}$`))
    await expect(entitiesLink).toHaveAttribute('aria-current', 'page')
    await expect(page.getByTestId('studio-resource-details')).toHaveAttribute('data-file', 'entities/purchase-request.json')
    await expect(page.getByTestId('studio-band')).toBeVisible()
  })

  test("an author on a narrow window keeps the page no wider than the window and runs Validate from the band's More actions menu", async ({
    page,
  }) => {
    await useSession(page, 'author')
    const band = page.getByTestId('studio-band')
    const more = band.getByRole('button', { name: text('shell.actionRow.more'), exact: true })

    // The row folds when the band's actions do not fit, so the window narrows until they fold.
    // Each attempt gives More actions up to 1 s to show, and a retry narrows the window by 40 px, never below 360 px.
    let width = 768
    let attempts = 0
    await page.setViewportSize({ width: 768, height: 900 })
    await page.goto(`${server.url}/studio?app=PurchaseRequests`)
    await expect(band.getByRole('button', { name: text('shell.studio.newResource.button'), exact: true })).toBeVisible()
    await expect(async () => {
      width = Math.max(768 - 40 * attempts, 360)
      attempts++
      await page.setViewportSize({ width, height: 900 })
      await expect(more).toBeVisible({ timeout: 1_000 })
    }).toPass({ intervals: [0], timeout: 30_000 })

    await expect(more).toBeVisible()
    await expect(band.getByRole('button', { name: text('shell.studio.validate'), exact: true })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await more.click()
    await page.getByRole('menuitem', { name: text('shell.studio.validate'), exact: true }).click()

    await expect(page.getByTestId('studio-request-status')).toBeVisible()
  })

  test('an author changes the maxLength of an entity field and the file holds only that change', async ({ page }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const entity = items.find((item) => item.file === 'entities/purchase-request.json')!
    const file = path.join(copy, 'entities/purchase-request.json')
    const before = JSON.parse(await readFile(file, 'utf8')) as { fields: { name: string; maxLength: number }[] }
    const index = before.fields.findIndex((field) => field.name === 'title')
    // One more than the file holds, so the value always changes.
    const next = before.fields[index].maxLength + 1

    await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${entity.id}`)
    await openEntityField(page, index)
    await page.getByTestId(`studio-field-/fields/${index}/maxLength`).getByRole('spinbutton').fill(String(next))
    await doneEntityField(page)
    await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()
    // This is the first write on a fresh server. It compiles the sample with its modules, which can take longer than the
    // default wait on a busy machine.
    await expect(page.getByTestId('studio-saved')).toBeVisible({ timeout: 60_000 })

    const after: unknown = JSON.parse(await readFile(file, 'utf8'))
    before.fields[index].maxLength = next
    // The string form also compares the order of the keys.
    expect(JSON.stringify(after)).toBe(JSON.stringify(before))
  })

  test('an author sees an expression error as they type, and its type once fixed, without saving', async ({ page }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const entity = items.find((item) => item.file === 'entities/purchase-request.json')!
    const file = path.join(copy, 'entities/purchase-request.json')
    const before = await readFile(file, 'utf8')

    await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${entity.id}`)
    // The validation's expression is in its side panel, which its name opens.
    await page
      .getByTestId('studio-field-/validations')
      .getByRole('link', { name: 'totalAmountPositive', exact: true })
      .click()
    const field = page.getByTestId('studio-field-/validations/0/expression')
    const editor = field.getByRole('textbox')
    // The editors check their text once they mount, which takes longer than the default wait on a busy machine.
    await expect(field.getByTestId('studio-expression-reading')).toBeVisible({ timeout: 60_000 })

    await editor.fill('title > 5')
    await expect(field.locator('.cm-lintRange-error')).toBeVisible()
    await expect(field.getByTestId('studio-expression-error')).toBeVisible()

    await editor.fill('totalAmount > 0')
    await expect(field.locator('.cm-lintRange-error')).toHaveCount(0)
    await expect(field.getByTestId('studio-expression-reading')).toContainText('is greater than 0')

    expect(await readFile(file, 'utf8')).toBe(before)
  })

  test('an author adds, opens, edits, drags and deletes a validation through its table and panel, each held until Done', async ({
    page,
  }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const entity = items.find((item) => item.file === 'entities/purchase-request.json')!
    const files = ['entities/purchase-request.json', 'texts/en.json', 'texts/vi.json'].map((name) =>
      path.join(copy, name),
    )
    const originals = await Promise.all(files.map((file) => readFile(file, 'utf8')))

    try {
      await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${entity.id}`)
      const table = page.getByTestId('studio-field-/validations')
      const panel = page.getByTestId('studio-validation-panel')
      const rows = table.locator('[data-testid^="studio-field-/validations/"]')
      const nameBox = panel.getByRole('textbox', {
        name: text('shell.studio.field.entity.validations.name'),
        exact: true,
      })
      const addValidation = text('shell.studio.entity.addValidation')
      await expect(rows).toHaveCount(1)

      // Add: nothing reaches the table until Add validation in the panel, and an empty Field leaves the dash.
      await page
        .getByTestId('studio-section-validations')
        .getByRole('button', { name: addValidation, exact: true })
        .click()
      await expect(panel).toBeVisible()
      await nameBox.fill('titleGiven')
      await page.getByTestId('studio-field-/validations/1/expression').getByRole('textbox').fill('title is not null')
      await writeLabel(panel, 'studio-field-/validations/1/message', { en: 'Enter a title.', vi: 'Nhập tiêu đề.' })
      await expect(rows).toHaveCount(1)
      await panel.getByRole('button', { name: addValidation, exact: true }).click()
      await expect(panel).toBeHidden()
      await expect(rows).toHaveCount(2)
      await expect(rows.nth(1).getByRole('cell').nth(3)).toHaveText('—')

      // Open and edit: the message in the table stays as it was until Done.
      await table.getByRole('link', { name: 'totalAmountPositive', exact: true }).click()
      await expect(panel).toBeVisible()
      await writeLabel(panel, 'studio-field-/validations/0/message', { en: 'Total must be above zero.' })
      await expect(rows.nth(0).getByRole('cell').nth(2)).toHaveText('Total amount must be greater than zero.')
      await panel.getByRole('button', { name: text('shell.sidePanel.done'), exact: true }).click()
      await expect(panel).toBeHidden()
      await expect(rows.nth(0).getByRole('cell').nth(2)).toHaveText('Total must be above zero.')

      // Drag: the second row goes first, with the keyboard.
      const handle = rows.nth(1).getByRole('button', { name: text('shell.table.dragToReorder'), exact: true })
      await expect(handle).toBeEnabled()
      await handle.focus()
      // The drag library measures the rows after the pick up, and a key pressed before that moves nothing. Each step waits
      // for the announcement of the one before it.
      const announced = (key: 'shell.table.reorderPickedUp' | 'shell.table.reorderOver' | 'shell.table.reorderDropped') => {
        const position = key === 'shell.table.reorderPickedUp' ? 2 : 1
        const heard = text(key, { name: 'titleGiven', position, count: 2 })
        return expect(page.getByRole('status').filter({ hasText: heard })).toBeVisible()
      }
      await page.keyboard.press('Space')
      await announced('shell.table.reorderPickedUp')
      await page.keyboard.press('ArrowUp')
      await announced('shell.table.reorderOver')
      await page.keyboard.press('Space')
      await announced('shell.table.reorderDropped')
      await expect(rows.nth(0).getByRole('link')).toHaveText('titleGiven')

      // Delete the validation that was there before, and save.
      await rows
        .filter({ hasText: 'totalAmountPositive' })
        .getByRole('button', { name: text('shell.studio.entity.removeValidation'), exact: true })
        .click()
      await expect(rows).toHaveCount(1)
      await saveResource(page)

      const saved = JSON.parse(await readFile(files[0], 'utf8')) as { validations: Record<string, unknown>[] }
      expect(saved.validations).toHaveLength(1)
      expect(saved.validations[0]).toMatchObject({ name: 'titleGiven', expression: 'title is not null' })
      expect(Object.hasOwn(saved.validations[0], 'field')).toBe(false)
    } finally {
      await Promise.all(files.map((file, index) => writeFile(file, originals[index])))
    }
  })

  test('an author completes the names of a policy filter without saving', async ({ page }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const policy = items.find((item) => item.file === 'policies/employee-access.json')!
    const file = path.join(copy, 'policies/employee-access.json')
    const before = await readFile(file, 'utf8')

    await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${policy.id}`)
    await openListItem(page, '/grants', 0)
    const field = page.getByTestId('studio-field-/grants/0/filter')
    await expect(field.getByTestId('studio-expression-reading')).toBeVisible()
    const editor = field.getByRole('textbox')
    await editor.click()
    await editor.press('ControlOrMeta+A')
    await editor.pressSequentially('req')
    await expect(page.getByRole('option', { name: /^requester/ })).toBeVisible()

    await editor.press('ControlOrMeta+A')
    await editor.pressSequentially('cur')
    await expect(page.getByRole('option', { name: /^currentUser\(\)/ })).toBeVisible()

    expect(await readFile(file, 'utf8')).toBe(before)
  })

  test('an author follows a Used by entry from a supplier to the entity that uses it', async ({ page }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const supplier = items.find((item) => item.file === 'entities/supplier.json')!
    const entity = items.find((item) => item.file === 'entities/purchase-request.json')!

    await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${supplier.id}`)
    await openTab(page, 'shell.studio.usedBy')
    await page
      .getByTestId('studio-used-by')
      .getByRole('link', { name: 'Purchase request', exact: true })
      .click()

    await expect(page).toHaveURL(new RegExp(`resource=${entity.id}&path=`))
    await expect(page.getByTestId('studio-resource-details')).toHaveAttribute('data-file', 'entities/purchase-request.json')
  })

  test('an author picks a data source of a page from the names and the data source lists the page as used by', async ({
    page,
  }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string; kind: string; name: string }[] }
    const pageResource = items.find((item) => item.file === 'pages/requests-by-department.json')!
    const dataSource = items.find((item) => item.kind === 'dataSource' && item.name === 'PurchaseRequestList')!
    const file = path.join(copy, 'pages/requests-by-department.json')
    const original = await readFile(file, 'utf8')

    try {
      await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${pageResource.id}`)
      await openFormTab(page)
      await pickOption(
        page.getByTestId('studio-field-/widgets/0/dataSource').getByRole('combobox'),
        'PurchaseRequestList',
      )
      await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()
      await expect(page.getByTestId('studio-saved')).toBeVisible()

      await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${dataSource.id}`)
      await openTab(page, 'shell.studio.usedBy')
      await expect(
        page
          .getByTestId('studio-used-by')
          .getByRole('link', { name: 'Purchase request totals by department', exact: true }),
      ).toBeVisible()
    } finally {
      await writeFile(file, original)
    }
  })

  test('an author opens a grant field picker and it offers the fields of the granted entity', async ({ page }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const policy = items.find((item) => item.file === 'policies/employee-access.json')!
    const names = (await (await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/names`)).json()) as {
      entities: { name: string; fields: { name: string; labelKey?: string }[] }[]
      texts: { key: string; texts: Record<string, string> }[]
    }
    // The picker names a field by its label in English, else by its name.
    const expected = names.entities
      .find((entity) => entity.name === 'PurchaseRequest')!
      .fields.map((field) => names.texts.find((text) => text.key === field.labelKey)?.texts.en || field.name)

    await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${policy.id}`)
    await openListItem(page, '/grants', 1)
    const choices = await openSelect(page.getByTestId('studio-field-/grants/1/fields/0').getByRole('combobox'))

    await expect(choices.getByRole('option')).toHaveText(expected)
  })

  test('an author sees what the employee role may do in the policy matrix', async ({ page }) => {
    await useSession(page, 'author')

    await page.goto(`${server.url}/studio?app=PurchaseRequests&view=policies`)

    const entity = page.getByTestId('studio-matrix-cell-employee-entity-PurchaseRequest')
    await expect(entity).toContainText('read')
    await expect(entity).toContainText('create')
    await expect(entity).toContainText('update')
    await expect(page.getByTestId('studio-matrix-cell-employee-process-PurchaseRequestApproval')).toContainText('start')
  })

  test('an author gives a new role read on Supplier in the policy matrix and the access policy is created', async ({
    page,
  }) => {
    await useSession(page, 'author')
    const roleFile = path.join(copy, 'roles/matrix-tester.json')
    const policyFile = path.join(copy, 'policies/matrix-tester-access.json')
    await rm(roleFile, { force: true })
    await rm(policyFile, { force: true })

    try {
      await writeFile(
        roleFile,
        JSON.stringify({
          id: randomUUID(),
          kind: 'role',
          name: 'matrix-tester',
          formatVersion: 1,
          label: { textKey: 'role.employee' },
        }),
      )
      const diagnosticsBefore = await (
        await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/diagnostics`)
      ).json()

      await page.goto(`${server.url}/studio?app=PurchaseRequests&view=policies`)
      await page.getByTestId('studio-matrix-cell-matrix-tester-entity-Supplier').click()
      await page.getByRole('button', { name: text('shell.studio.matrix.addGrant'), exact: true }).click()
      await page.getByTestId('studio-matrix-actions').getByRole('checkbox', { name: 'read', exact: true }).check()
      await page.getByRole('button', { name: text('shell.studio.matrix.save'), exact: true }).click()
      await expect(page.getByTestId('studio-matrix-saved')).toBeVisible()

      const written = JSON.parse(await readFile(policyFile, 'utf8')) as Record<string, unknown>
      expect(written).toEqual({
        id: expect.any(String),
        kind: 'policy',
        name: 'MatrixTesterAccess',
        formatVersion: 1,
        roles: ['matrix-tester'],
        grants: [{ name: 'supplier1', entity: 'Supplier', actions: ['read'] }],
      })
      const diagnosticsAfter = await (
        await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/diagnostics`)
      ).json()
      expect(diagnosticsAfter).toEqual(diagnosticsBefore)
    } finally {
      await rm(roleFile, { force: true })
      await rm(policyFile, { force: true })
    }
  })

  test('an author gives a new role read and export on a data source in the policy matrix and finds both in the policy file', async ({
    page,
  }) => {
    await useSession(page, 'author')
    const roleFile = path.join(copy, 'roles/matrix-exporter.json')
    const policyFile = path.join(copy, 'policies/matrix-exporter-access.json')
    await rm(roleFile, { force: true })
    await rm(policyFile, { force: true })

    try {
      await writeFile(
        roleFile,
        JSON.stringify({
          id: randomUUID(),
          kind: 'role',
          name: 'matrix-exporter',
          formatVersion: 1,
          label: { textKey: 'role.employee' },
        }),
      )
      const diagnosticsBefore = await (
        await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/diagnostics`)
      ).json()

      await page.goto(`${server.url}/studio?app=PurchaseRequests&view=policies`)
      await page.getByTestId('studio-matrix-cell-matrix-exporter-dataSource-PurchaseRequestList').click()
      await page.getByRole('button', { name: text('shell.studio.matrix.addGrant'), exact: true }).click()
      const actions = page.getByTestId('studio-matrix-actions')
      await actions.getByRole('checkbox', { name: 'read', exact: true }).check()
      await actions.getByRole('checkbox', { name: 'export', exact: true }).check()
      await expect(actions.getByRole('checkbox', { name: 'import', exact: true })).toHaveCount(0)
      await page.getByRole('button', { name: text('shell.studio.matrix.save'), exact: true }).click()
      await expect(page.getByTestId('studio-matrix-saved')).toBeVisible()

      const written = JSON.parse(await readFile(policyFile, 'utf8')) as Record<string, unknown>
      expect(written).toEqual({
        id: expect.any(String),
        kind: 'policy',
        name: 'MatrixExporterAccess',
        formatVersion: 1,
        roles: ['matrix-exporter'],
        grants: [{ name: 'purchaseRequestList1', dataSource: 'PurchaseRequestList', actions: ['read', 'export'] }],
      })
      const diagnosticsAfter = await (
        await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/diagnostics`)
      ).json()
      expect(diagnosticsAfter).toEqual(diagnosticsBefore)
    } finally {
      await rm(roleFile, { force: true })
      await rm(policyFile, { force: true })
    }
  })

  test('an author saves a resource while the server restarts, and sees the saved version after the reconnect', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    // A second server on a spare port, so the restart does not touch the server the other tests use.
    let restarted = await startServer({ ActivateOnStartup__0: e2eApp, Studio__Folders__0: copy })
    try {
      await useSession(page, 'author')
      expect((await page.request.get(`${restarted.url}/api/me`)).status()).toBe(200)
      const list = await page.request.get(`${restarted.url}/api/studio/apps/PurchaseRequests/resources`)
      const { items } = (await list.json()) as { items: { id: string; file: string }[] }
      const supplier = items.find((item) => item.file === 'entities/supplier.json')!
      const lineItem = items.find((item) => item.file === 'entities/line-item.json')!
      const file = path.join(copy, 'entities/supplier.json')
      const before = JSON.parse(await readFile(file, 'utf8')) as { fields: { maxLength: number }[] }
      const next = before.fields[1].maxLength + 1

      await page.goto(`${restarted.url}/studio?app=PurchaseRequests&resource=${supplier.id}`)
      await openEntityField(page, 1)
      await page.getByTestId('studio-field-/fields/1/maxLength').getByRole('spinbutton').fill(String(next))
      await doneEntityField(page)
      await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()
      await expect(page.getByTestId('studio-saved')).toBeVisible()

      // The kind list is loaded from the server, so it is opened before the server stops.
      await openKind(page, 'entity')
      const lineItemLink = page.getByTestId(`studio-resource-${lineItem.id}`)
      await expect(lineItemLink).toBeVisible()
      const { port } = restarted
      await restarted.stop()
      await lineItemLink.click()
      await expect(page.getByTestId('studio-reconnecting')).toBeVisible()

      restarted = await startServer({ ActivateOnStartup__0: e2eApp, Studio__Folders__0: copy }, port)
      await expect(page.getByTestId('studio-reconnecting')).toBeHidden({ timeout: 90_000 })
      await openKind(page, 'entity')
      await page.getByTestId(`studio-resource-${supplier.id}`).click()
      await openEntityField(page, 1)
      await expect(page.getByTestId('studio-field-/fields/1/maxLength').getByRole('spinbutton')).toHaveValue(
        String(next),
      )
    } finally {
      await restarted.stop()
    }
  })

  test("an author follows a diagnostic's link to the field at its path, in place and in a new tab", async ({ page }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const endpoint = items.find((item) => item.file === 'endpoints/submit-purchase-request.json')!
    const file = path.join(copy, 'endpoints/submit-purchase-request.json')
    const original = await readFile(file, 'utf8')

    try {
      const content = JSON.parse(original) as { input: { target?: string }[] }
      content.input[2].target = 'NoSuchEntity'
      await writeFile(file, `${JSON.stringify(content, null, 2)}\n`)
      await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${endpoint.id}`)
      // The input is a list of objects, so the unknown reference shows in the panel of its third row.
      await openListItem(page, '/input', 2)
      await expect(
        page.getByTestId('studio-field-/input/2/target').getByTestId('studio-reference-unknown'),
      ).toBeVisible()

      await page.goto(`${server.url}/studio?app=PurchaseRequests`)
      const panel = await openProblems(page)
      await expect(panel).toContainText('AXC0012')
      // The link's address ends in the problem's path, so it finds the link however the panel groups its problems.
      const link = panel.locator('a[href$="path=%2Finput%2F2%2Ftarget"]')
      await expect(link).toBeVisible()

      // Ctrl+click opens the link's address in a new tab, and the panel stays open here. Opening the tab is the
      // browser's job, and Playwright reports a background tab only about nine times in ten, so the spec checks
      // what the page owns: the link's address names the resource and the path, and the page leaves a modified
      // click to the browser. The listener runs after the router's, then stops the click, so no tab is left open.
      await expect(link).toHaveAttribute('href', new RegExp(`resource=${endpoint.id}&path=%2Finput%2F2%2Ftarget$`))
      await page.evaluate(() => {
        window.addEventListener(
          'click',
          (event) => {
            ;(window as unknown as { leftToBrowser: boolean }).leftToBrowser = !event.defaultPrevented
            event.preventDefault()
          },
          { once: true },
        )
      })
      await link.click({ modifiers: ['ControlOrMeta'] })
      expect(await page.evaluate(() => (window as unknown as { leftToBrowser: boolean }).leftToBrowser)).toBe(true)
      await expect(page).not.toHaveURL(/path=/)

      await link.click()
      await expect(page).toHaveURL(/path=%2Finput%2F2%2Ftarget/)
      // A path inside an item of a list lands on the list that holds the item.
      await expect(page.getByTestId('studio-field-/input')).toBeInViewport()
    } finally {
      await writeFile(file, original)
    }
  })

  test('an author adds a supplier in the seed grid and the file holds only that new record', async ({ page }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const seed = items.find((item) => item.file === 'seeds/suppliers.json')!
    const file = path.join(copy, 'seeds/suppliers.json')
    const original = await readFile(file, 'utf8')
    const before = JSON.parse(original) as { records: { id: string; values: Record<string, unknown> }[] }
    const diagnosticsBefore = await (
      await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/diagnostics`)
    ).json()
    // Short and unique, because the code holds at most 20 characters.
    const code = `T${Date.now().toString(36)}`

    try {
      await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${seed.id}`)
      await expect(page.getByTestId('studio-seed-row')).toHaveCount(before.records.length)
      await page.getByRole('button', { name: text('shell.studio.seed.addRecord'), exact: true }).click()
      const row = page.getByTestId('studio-seed-row').nth(before.records.length)
      await row.getByRole('textbox', { name: 'code', exact: true }).fill(code)
      await row.getByRole('textbox', { name: 'name', exact: true }).fill('Test supplier')
      await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()
      await expect(page.getByTestId('studio-saved')).toBeVisible()

      const diagnosticsAfter = await (
        await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/diagnostics`)
      ).json()
      expect(diagnosticsAfter).toEqual(diagnosticsBefore)
      const after = JSON.parse(await readFile(file, 'utf8')) as typeof before
      expect(after.records).toHaveLength(before.records.length + 1)
      expect(after.records.slice(0, before.records.length)).toEqual(before.records)
      const added = after.records[before.records.length]
      expect(added.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
      expect(added.values).toEqual({ code, name: 'Test supplier' })
    } finally {
      await writeFile(file, original)
    }
  })

  test('an author adds a text key in the text table and both locales hold it', async ({ page }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const english = items.find((item) => item.file === 'texts/en.json')!
    const files = ['texts/en.json', 'texts/vi.json'].map((name) => path.join(copy, name))
    const originals = await Promise.all(files.map((file) => readFile(file, 'utf8')))
    const key = `e2e.key${Date.now().toString(36)}`

    try {
      await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${english.id}`)
      const add = page.getByTestId('studio-text-add')
      await add.getByRole('textbox', { name: text('shell.studio.texts.newKey'), exact: true }).fill(key)
      await add.getByRole('textbox', { name: 'en', exact: true }).fill('E2E text')
      await add.getByRole('textbox', { name: 'vi', exact: true }).fill('Văn bản E2E')
      await add.getByRole('button', { name: text('shell.studio.texts.addKey'), exact: true }).click()
      // A new key sorts past the first page, so the table is searched for it before its row is looked for.
      const search = page.getByTestId('studio-text-table').getByRole('searchbox', { name: text('shell.table.search'), exact: true })
      await search.fill(key)
      await search.press('Enter')
      await expect(page.locator(`[data-testid="studio-text-row"][data-key="${key}"]`)).toBeVisible()

      const [en, vi] = await Promise.all(
        files.map(async (file) => JSON.parse(await readFile(file, 'utf8')) as { texts: Record<string, string> }),
      )
      expect(en.texts[key]).toBe('E2E text')
      expect(vi.texts[key]).toBe('Văn bản E2E')
    } finally {
      await Promise.all(files.map((file, index) => writeFile(file, originals[index])))
    }
  })

  test('an author adds a connector operation in the connector editor and the file keeps the others', async ({
    page,
  }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const connector = items.find((item) => item.file === 'connectors/purchasing-system.json')!
    const file = path.join(copy, 'connectors/purchasing-system.json')
    const original = await readFile(file, 'utf8')
    const before = JSON.parse(original) as { operations: { name: string }[] }
    const diagnosticsBefore = await (
      await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/diagnostics`)
    ).json()
    const name = `ping${Date.now().toString(36)}`

    try {
      await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${connector.id}`)
      await expect(page.getByTestId('studio-field-/baseUrl/binding')).toContainText('PurchasingSystemUrl')
      await page.getByRole('button', { name: text('shell.studio.connector.addOperation'), exact: true }).click()
      const added = before.operations.length
      await page.getByTestId(`studio-field-/operations/${added}/name`).getByRole('textbox').fill(name)
      await page.getByTestId(`studio-field-/operations/${added}/path`).getByRole('textbox').fill('/ping')
      await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()
      await expect(page.getByTestId('studio-saved')).toBeVisible()

      const diagnosticsAfter = await (
        await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/diagnostics`)
      ).json()
      expect(diagnosticsAfter).toEqual(diagnosticsBefore)
      const after = JSON.parse(await readFile(file, 'utf8')) as {
        operations: Record<string, unknown>[]
        baseUrl: unknown
        auth: unknown
      }
      expect(after.operations).toHaveLength(added + 1)
      expect(after.operations.slice(0, added)).toEqual(before.operations)
      expect(after.operations[added]).toEqual({ name, method: 'POST', path: '/ping' })
      expect(after.baseUrl).toEqual({ binding: 'PurchasingSystemUrl' })
      expect(after.auth).toEqual({
        type: 'oauth2',
        tokenUrl: { binding: 'PurchasingSystemTokenUrl' },
        clientId: { binding: 'PurchasingSystemClientId' },
        clientSecret: { binding: 'PurchasingSystemClientSecret' },
      })
    } finally {
      await writeFile(file, original)
    }
  })

  test('an author edits an endpoint mapping row and the file holds only that expression changed', async ({ page }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const endpoint = items.find((item) => item.file === 'endpoints/submit-purchase-request.json')!
    const file = path.join(copy, 'endpoints/submit-purchase-request.json')
    const original = await readFile(file, 'utf8')
    const before = JSON.parse(original) as { values: Record<string, string> }
    const diagnosticsBefore = await (
      await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/diagnostics`)
    ).json()

    try {
      await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${endpoint.id}`)
      const row = page.getByTestId('studio-field-/values/title')
      // The editor shows only once CodeMirror has replaced the read-only Suspense fallback.
      await expect(row.locator('.cm-editor')).toBeVisible()
      await waitForExpressions(page)
      const expression = row.getByRole('textbox', { name: text('shell.studio.endpoint.expression'), exact: true })
      await expression.click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.type('trim(title)')
      await expect(expression).toHaveText('trim(title)')
      await saveResource(page)

      const diagnosticsAfter = await (
        await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/diagnostics`)
      ).json()
      expect(diagnosticsAfter).toEqual(diagnosticsBefore)
      const after = JSON.parse(await readFile(file, 'utf8')) as typeof before
      expect(after.values).toEqual({ ...before.values, title: 'trim(title)' })
      expect(Object.keys(after.values)).toEqual(Object.keys(before.values))
    } finally {
      await writeFile(file, original)
    }
  })

  test('an author gives a new page a title in two locales and saves', async ({ page }) => {
    await useSession(page, 'author')
    const pageFile = path.join(copy, 'pages/label-texts-e2e.json')
    const textFiles = ['en', 'vi'].map((locale) => path.join(copy, `texts/${locale}.json`))
    const [originalEn, originalVi] = await Promise.all(textFiles.map((file) => readFile(file, 'utf8')))
    const id = randomUUID()
    await writeFile(
      pageFile,
      JSON.stringify({ id, kind: 'page', name: 'LabelTextsE2e', formatVersion: 1, widgets: [{ type: 'taskInbox', name: 'taskInbox' }] }),
    )

    try {
      await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${id}`)
      await openFormTab(page)
      await writeLabel(page, 'studio-field-/title', { en: 'Label texts', vi: 'Văn bản nhãn' })
      await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()
      await expect(page.getByTestId('studio-saved')).toBeVisible()

      const [en, vi] = await Promise.all(
        textFiles.map(
          async (file) => (JSON.parse(await readFile(file, 'utf8')) as { texts: Record<string, string> }).texts,
        ),
      )
      expect(en['pages.labelTextsE2e.title']).toBe('Label texts')
      expect(vi['pages.labelTextsE2e.title']).toBe('Văn bản nhãn')
      const saved = JSON.parse(await readFile(pageFile, 'utf8')) as { title: { textKey: string } }
      expect(saved.title.textKey).toBe('pages.labelTextsE2e.title')
    } finally {
      await rm(pageFile, { force: true })
      await Promise.all([writeFile(textFiles[0], originalEn), writeFile(textFiles[1], originalVi)])
    }
  })

  test('an author selects the steps of a process on its graph', async ({ page }) => {
    await useSession(page, 'author')
    const list = await page.request.get(`${server.url}/api/studio/apps/PurchaseRequests/resources`)
    const { items } = (await list.json()) as { items: { id: string; file: string }[] }
    const process = items.find((item) => item.file === 'processes/purchase-request-approval.json')!
    const file = path.join(copy, 'processes/purchase-request-approval.json')
    const { steps } = JSON.parse(await readFile(file, 'utf8')) as { steps: ProcessStep[] }
    const expected = drawnEdgePaths(steps)

    await page.goto(`${server.url}/studio?app=PurchaseRequests&resource=${process.id}`)
    const graph = page.getByTestId('studio-process-graph')
    await expect(graph.locator('[data-testid^="studio-graph-node-"]')).toHaveCount(steps.length)
    for (const [index, step] of steps.entries()) {
      await expect(page.getByTestId(`studio-graph-node-${index}`)).toHaveAccessibleName(`${step.name}, ${step.type}`)
    }
    const edges = graph.locator('[data-testid^="rf__edge-"]')
    await expect(edges).toHaveCount(expected.length)
    const ids = await edges.evaluateAll((elements) => elements.map((element) => element.getAttribute('data-testid')))
    expect(ids.sort()).toEqual(expected.map((transitionPath) => `rf__edge-${transitionPath}`).sort())

    const panel = page.getByTestId('studio-process-panel')
    await page.getByRole('button', { name: 'financeApproval, task', exact: true }).click()
    await expect(panel.getByTestId('studio-step-3')).toBeVisible()
    await expect(page.getByTestId('studio-graph-node-3')).toHaveAttribute('aria-current', 'true')

    await page.getByTestId('rf__edge-/steps/3/outcomes/0').locator('.react-flow__edge-textwrapper').click()
    await expect(panel.getByTestId('studio-step-3')).toBeVisible()
    await expect(page.getByTestId('studio-graph-node-3')).toHaveAttribute('aria-current', 'true')
  })

  test('someone without the author role finds no Studio in the app switcher and sees a forbidden page', async ({ page }) => {
    await useSession(page, 'requester')

    await page.goto(`${server.url}/`)
    const banner = page.getByRole('banner')
    await expect(banner.getByRole('button', { name: 'Requester User', exact: true })).toBeVisible()
    await banner.getByRole('button', { name: text('shell.appSwitcher.label'), exact: true }).click()
    await expect(page.getByRole('menu', { name: text('shell.appSwitcher.label'), exact: true })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: /studio/i })).toHaveCount(0)
    await page.goto(`${server.url}/studio`)

    await expect(page.getByTestId('studio-forbidden')).toBeVisible()
  })

  test('an author without the publisher role sees Validate and no Publish', async ({ page }) => {
    // A second server whose publisher role nobody holds, so author is an author but not a publisher.
    const noPublisher = await startServer({
      ActivateOnStartup__0: e2eApp,
      Studio__PublisherRole: 'release-manager',
      Studio__Folders__0: copy,
    })
    try {
      await useSession(page, 'author')

      await page.goto(`${noPublisher.url}/studio?app=PurchaseRequests`)

      await expect(page.getByRole('button', { name: text('shell.studio.validate'), exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: /publish/i })).toHaveCount(0)
    } finally {
      await noPublisher.stop()
    }
  })

  test('an author opens the overview and finds the live sites of the application, each in a new tab', async ({ page }) => {
    await useSession(page, 'author')

    await page.goto(`${server.url}/studio?app=PurchaseRequests`)

    await expect(page.getByTestId('studio-band')).toBeVisible()
    await expect(page.getByRole('region', { name: text('shell.studio.overview.getStarted'), exact: true })).toHaveCount(0)
    const live = page.getByRole('region', { name: text('shell.studio.overview.live'), exact: true })
    const purchasing = live.getByRole('link', { name: 'Purchasing, opens in a new tab', exact: true })
    await expect(purchasing).toBeVisible()
    await expect(purchasing).toHaveAttribute('target', '_blank')
    const tiles = live.getByRole('link', { name: /opens in a new tab$/ })
    for (const tile of await tiles.all()) {
      await expect(tile).toHaveAttribute('target', '_blank')
    }

    await page
      .getByRole('navigation', { name: text('shell.navigation.menu'), exact: true })
      .getByRole('link', { name: text('shell.studio.releases'), exact: true })
      .click()
    await expect(page.getByTestId('studio-releases')).toBeVisible()
  })
})
