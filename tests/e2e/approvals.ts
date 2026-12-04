import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { expect } from './test'
import { csrfHeaders } from './csrf'
import { waitForDialog } from './dialogs'
import { confirmPublish } from './studio-resources'
import { fieldLabel } from './fields'
import { applicationText } from './picker-labels'
import { chooseRowAction } from './rows'
import { approvalsModule, journeyApplications, journeyURL } from './server-settings'
import { useJourneySession } from './sessions'
import { escapeRegExp, text } from './texts'

interface ResourceItem {
  id: string
  kind: string
  file: string
  version: string
}

const studioApi = (app: string) => `${journeyURL}/api/studio/apps/${app}`
const organization = (app: string, entity: string) =>
  `${journeyURL}/api/apps/${app}/entities/organization/${entity}/records`

async function resources(page: Page, app: string): Promise<ResourceItem[]> {
  const response = await page.request.get(`${studioApi(app)}/resources`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { items: ResourceItem[] }).items
}

async function writeText(page: Page, app: string, key: string, texts: Record<string, string>) {
  const response = await page.request.put(`${studioApi(app)}/texts/${key}`, {
    headers: csrfHeaders,
    data: { texts },
  })
  expect(response.status(), await response.text()).toBe(200)
}

async function expectNoErrors(page: Page, app: string) {
  const response = await page.request.get(`${studioApi(app)}/diagnostics`)
  expect(response.status()).toBe(200)
  const { diagnostics } = (await response.json()) as {
    diagnostics: { severity: string }[]
  }
  expect(diagnostics.filter((diagnostic) => diagnostic.severity === 'error')).toEqual([])
}

/** Opens the lookup of the reference field `field`, searches for `name` and picks the row. */
export async function choose(page: Page, field: string, label: string, name: string) {
  // A button in a table cell is also named by its row, as in "Choose… Employee 1", so the name only starts with the text.
  await page
    .getByTestId(`reference-${field}`)
    .getByRole('button', { name: new RegExp(`^${escapeRegExp(text('shell.form.choose'))}`) })
    .click()
  const dialog = await waitForDialog(page)
  const search = dialog.getByRole('searchbox', { name: text('shell.table.search'), exact: true })
  await search.fill(name)
  await search.press('Enter')
  await dialog.getByRole('row', { name: new RegExp(name) }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByLabel(fieldLabel(label))).toHaveValue(name)
}

/** The folder under the journey applications folder whose manifest is called `name`. */
export async function applicationFolder(name: string): Promise<string> {
  for (const folder of await readdir(journeyApplications)) {
    const directory = path.join(journeyApplications, folder)
    try {
      const manifest = JSON.parse(await readFile(path.join(directory, 'application.json'), 'utf8'))
      if (manifest.name === name) return directory
    } catch {
      // A folder without a manifest is not an application.
    }
  }
  throw new Error(`No application called ${name} under ${journeyApplications}.`)
}

/** Creates the application `name` from the built-in Approvals application and returns the path of its site. */
export async function createFromBuiltIn(page: Page, name: string): Promise<string> {
  await page.goto(`${journeyURL}/studio`)
  await page.getByRole('button', { name: text('shell.studio.newApplication.button'), exact: true }).click()
  const dialog = await waitForDialog(page)
  await dialog.getByRole('textbox', { name: text('shell.studio.newApplication.name'), exact: true }).fill(name)
  await dialog.getByRole('radio', { name: new RegExp('^Approvals') }).click()
  await dialog.getByRole('button', { name: text('shell.studio.newApplication.create'), exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`app=${name}$`))

  const site = (await resources(page, name)).find((item) => item.kind === 'site')!
  const response = await page.request.get(`${studioApi(name)}/resources/${site.id}`)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { content: { path: string } }).content.path
}

/** Maps the admin slot of both modules to the new role department-manager, and checks that the application compiles. */
export async function remapAdmin(page: Page, name: string) {
  const application = (await resources(page, name)).find((item) => item.file === 'application.json')!
  const patch = await page.request.patch(`${studioApi(name)}/resources/${application.id}`, {
    headers: {
      ...csrfHeaders,
      'Content-Type': 'application/json-patch+json',
      'If-Match': `"${application.version}"`,
    },
    data: JSON.stringify([
      {
        op: 'replace',
        path: '/modules/0/roles/admin',
        value: 'department-manager',
      },
      {
        op: 'replace',
        path: '/modules/1/roles/admin',
        value: 'department-manager',
      },
    ]),
  })
  expect(patch.status(), await patch.text()).toBe(200)

  const role = await page.request.post(`${studioApi(name)}/resources`, {
    headers: csrfHeaders,
    data: {
      id: randomUUID(),
      kind: 'role',
      name: 'department-manager',
      formatVersion: 1,
      label: { textKey: 'role.departmentManager' },
    },
  })
  expect(role.status(), await role.text()).toBe(201)
  await writeText(page, name, 'role.departmentManager', { en: 'Department manager', vi: 'Trưởng phòng' })
  await expectNoErrors(page, name)
}

/** Opens Studio on the application `name` and confirms on the publish page, without waiting for the outcome. */
export async function startPublish(page: Page, name: string) {
  await page.goto(`${journeyURL}/studio?app=${name}&view=releases`)
  await page.getByRole('button', { name: text('shell.studio.publish'), exact: true }).click()
  await confirmPublish(page)
}

/** Publishes the application `name` and waits until the publish succeeds and `expectedReleases` rows show. */
export async function publish(page: Page, name: string, expectedReleases: number) {
  await startPublish(page, name)
  await expect(page.getByTestId('studio-request-status')).toHaveAttribute('data-status', 'succeeded', {
    timeout: 300_000,
  })
  await expect(page.getByTestId('studio-release-row')).toHaveCount(expectedReleases)
}

async function create(request: APIRequestContext, app: string, entity: string, values: object): Promise<string> {
  const response = await request.post(organization(app, entity), {
    data: { values },
    headers: csrfHeaders,
  })
  expect(response.status(), await response.text()).toBe(201)
  return ((await response.json()) as { id: string }).id
}

async function update(request: APIRequestContext, app: string, entity: string, id: string, values: object) {
  const current = await request.get(`${organization(app, entity)}/${id}`)
  expect(current.status()).toBe(200)
  const { version } = (await current.json()) as { version: number }
  const response = await request.patch(`${organization(app, entity)}/${id}`, {
    data: { version, values },
    headers: csrfHeaders,
  })
  expect(response.status(), await response.text()).toBe(200)
}

function dateOffset(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

/**
 * Creates the employees `manager-2`, `approver`, `manager` and `employee`, and the department that `employee` heads.
 * It makes `employee` a member of that department, under `manager`.
 */
export async function prepareOrganization(request: APIRequestContext, app: string, stamp: string) {
  const managerTwo = await create(request, app, 'Employee', {
    fullName: `Manager two ${stamp}`,
    workEmail: `manager-2.${stamp}@example.com`,
    user: 'manager-2',
  })
  const approver = await create(request, app, 'Employee', {
    fullName: `Approver ${stamp}`,
    workEmail: `approver.${stamp}@example.com`,
    user: 'approver',
    delegate: managerTwo,
    delegateFrom: dateOffset(-1),
    delegateUntil: dateOffset(1),
  })
  const manager = await create(request, app, 'Employee', {
    fullName: `Manager ${stamp}`,
    workEmail: `manager.${stamp}@example.com`,
    user: 'manager',
  })
  const employee = await create(request, app, 'Employee', {
    fullName: `Employee ${stamp}`,
    workEmail: `employee.${stamp}@example.com`,
    user: 'employee',
    manager,
  })
  const department = await create(request, app, 'Department', {
    code: `HEAD${stamp.toUpperCase()}`,
    name: `Head ${stamp}`,
    head: employee,
  })
  await update(request, app, 'Employee', employee, { department })
  return { approver, manager, employee, department }
}

/** Opens To decide and waits up to 30 seconds for the row of the request `title`. */
async function waitInInbox(page: Page, sitePath: string, title: string) {
  await page.goto(`${journeyURL}/${sitePath}/approvals/todecide`)
  await expect(async () => {
    await page.reload()
    await expect(page.getByRole('row', { name: new RegExp(title) })).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 30_000 })
}

/** Waits for the task of the request `title` in To decide, opens it and approves it. */
export async function decideFromInbox(page: Page, sitePath: string, title: string) {
  await waitInInbox(page, sitePath, title)
  await page
    .getByRole('row', { name: new RegExp(title) })
    .getByRole('link')
    .first()
    .click()
  await expect(page).toHaveURL(new RegExp(`/${sitePath}/approvals/todecide/[0-9a-f-]{36}$`))
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/${sitePath}/approvals/todecide$`))
}

/**
 * Opens a new request from My requests on the site at `baseUrl`, with the type `typeName`, `title` and `amount` filled in.
 * It does not save the form, so the caller clicks Save.
 */
export async function openNewRequest(
  page: Page,
  sitePath: string,
  typeName: string,
  title: string,
  amount: string,
  baseUrl = journeyURL,
) {
  await page.goto(`${baseUrl}/${sitePath}/approvals/myrequests`)
  await page.getByRole('button', { name: 'New request', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/${sitePath}/approvals/requestform/new$`))
  await choose(page, 'type', 'Type', typeName)
  await page
    .getByRole('textbox', { name: await applicationText(approvalsModule, 'approvals.request.title'), exact: true })
    .fill(title)
  await page.getByLabel(fieldLabel('Amount')).fill(amount)
}

/**
 * Saves a draft `title` of the type `typeName` with `amount` from My requests, and submits it. The current user is the
 * requester. `baseUrl` is the site's address, and it defaults to the journey tenant's.
 */
export async function submitRequest(
  page: Page,
  sitePath: string,
  typeName: string,
  title: string,
  amount: string,
  baseUrl = journeyURL,
) {
  await openNewRequest(page, sitePath, typeName, title, amount, baseUrl)
  await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/${sitePath}/approvals/myrequests$`))

  await page
    .getByRole('row', { name: new RegExp(title) })
    .getByRole('link')
    .first()
    .click()
  await expect(page).toHaveURL(new RegExp(`/${sitePath}/approvals/requestform/[0-9a-f-]{36}$`))
  await page.getByRole('button', { name: 'Submit', exact: true }).click()
  await expect(page.getByTestId('form-started')).toHaveText(text('shell.form.processStarted'))
}

/** Opens the detail page of the request `title` from My requests, as the current user. */
export async function openRequestDetail(page: Page, sitePath: string, title: string) {
  await page.goto(`${journeyURL}/${sitePath}/approvals/myrequests`)
  await chooseRowAction(page.getByRole('row', { name: new RegExp(title) }), 'View')
  await expect(page).toHaveURL(new RegExp(`/${sitePath}/approvals/requestdetail\\?request=[0-9a-f-]{36}$`))
}

/** The value shown in the detail widget for the field labelled `label`, read from its own `dd` element. */
export function detailValue(page: Page, label: string): Locator {
  return page
    .getByTestId('detail')
    .locator('dt', { hasText: fieldLabel(label) })
    .locator('xpath=following-sibling::dd[1]')
}

/**
 * Has `employee` submit a request of the type `typeName`, which heads the requester's department. The request must not
 * show in the employee's To decide, and `manager` must approve it there. The employee then sees it approved.
 */
export async function expectHeadRequestGoesToAdmin(page: Page, sitePath: string, typeName: string) {
  const title = `Head request ${Date.now().toString(36)}`

  await useJourneySession(page, 'employee')
  await submitRequest(page, sitePath, typeName, title, '800')

  await useJourneySession(page, 'manager')
  await waitInInbox(page, sitePath, title)

  await useJourneySession(page, 'employee')
  const inboxLoad = page.waitForResponse(
    (response) => /^\/api\/apps\/[^/]+\/tasks$/.test(new URL(response.url()).pathname),
  )
  await page.goto(`${journeyURL}/${sitePath}/approvals/todecide`)
  expect((await inboxLoad).ok()).toBe(true)
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
  await expect(page.getByRole('table')).toBeVisible()
  await expect(page.getByRole('row', { name: new RegExp(title) })).toHaveCount(0)

  await useJourneySession(page, 'manager')
  await decideFromInbox(page, sitePath, title)

  await useJourneySession(page, 'employee')
  await page.goto(`${journeyURL}/${sitePath}/approvals/myrequests`)
  await expect(async () => {
    await page.reload()
    await expect(page.getByRole('row', { name: new RegExp(title) })).toContainText('Approved', { timeout: 1_000 })
  }).toPass({ timeout: 30_000 })

  await openRequestDetail(page, sitePath, title)
  const detail = page.getByTestId('detail')
  await expect(detail).toContainText(title)
  await expect(detail).toContainText('Approved')
  const decisions = page.locator('tbody tr[data-row-key]')
  await expect(decisions).toHaveCount(1)
  await expect(decisions.first()).toContainText('Approved')
  await expect(decisions.first()).toContainText('manager')
}
