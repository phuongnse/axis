import AxeBuilder from '@axe-core/playwright'
import type { Browser, Page } from '@playwright/test'
import { expect, test } from '../test'
import { runAdmin } from '../admin-tool'
import { startCell } from '../cell'
import { confirmDialog, waitForDialog } from '../dialogs'
import { fieldLabel } from '../fields'
import { submitCode, submitPassword } from '../keycloak'
import { psql } from '../postgres'
import { chooseMoreAction, openMoreActions } from '../shell'
import { addRealmAccount, type RealmAccount } from '../tenant-realm'
import { liveTotp, totpSecret } from '../totp'
import { escapeRegExp, text } from '../texts'

// tenant create makes a database, two roles and a realm, and the realm step waits on Keycloak.
test.setTimeout(240_000)
test.describe.configure({ mode: 'serial' })

const tenant = 'console-made'
const tenantHost = `${tenant}.localhost`
const consoleUrl = 'https://console.localhost/'
// The radio that sets a quota to a value, which the page names with its own text followed by the value's words.
const choiceOfQuota = new RegExp(`^${escapeRegExp(text('shell.cell.tenant.quota.choice'))}`)

let cell: Awaited<ReturnType<typeof startCell>>
let browser: Browser
let member: RealmAccount
// The page that the first test signs the operator in on, which the later tests reuse: Keycloak refuses a code twice in one period.
let operator: Page

test.beforeAll(async () => {
  // startCell may wait for the publisher lock while the Ask AI agent spec's publisher runs alone, see startPublisher.
  test.setTimeout(480_000)
  const created = await runAdmin(['tenant', 'create', tenant, '--host', tenantHost, '--administrator', `first-admin@${tenant}.test`])
  expect(created.status, `${created.stdout}\n${created.stderr}`).toBe(0)
  member = await addRealmAccount(tenant, { email: `member@${tenant}.test` })
  // A daily archive that is 30 hours old, so the Tenants view marks it.
  psql(
    'axis',
    `INSERT INTO platform.tenant_backups (tenant_id, last_success_at) VALUES ('${tenant}', now() - interval '30 hours')
     ON CONFLICT (tenant_id) DO UPDATE SET last_success_at = EXCLUDED.last_success_at`,
  )
  // A day three days back, so the worker's sample of today cannot overwrite it.
  psql(
    'axis',
    `INSERT INTO platform.tenant_usage (tenant_id, day, work_items_run) VALUES ('${tenant}', (now() AT TIME ZONE 'UTC')::date - 3, 4321)
     ON CONFLICT (tenant_id, day) DO UPDATE SET work_items_run = EXCLUDED.work_items_run`,
  )

  // Offset 3, because the tenant create spec, the terms spec and the read-only spec serve their tenants on offsets 0 to 2.
  cell = await startCell(3)
  browser = cell.browser
})

test.afterAll(async () => {
  await cell?.stop()
})

async function expectNoViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations).toEqual([])
}

function navigate(page: Page, name: string) {
  return page.getByRole('navigation').getByRole('link', { name, exact: true }).click()
}

test('a platform operator signs in with a password and a code, sees the tenants and opens one', async () => {
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage()
  operator = page

  // The SPA sends a person with no session to the console's sign-in, which sends them to the operator realm.
  await page.goto(consoleUrl)
  await submitPassword(page, 'cell-operator', 'axis')
  await submitCode(page, await liveTotp(totpSecret('cell-operator', 'axis-operators')))
  await page.waitForURL(consoleUrl)
  await expect(page.getByTestId('account-menu')).toContainText('Cell Operator')

  await expect(page.getByTestId('cell-overview')).toBeVisible()
  await expectNoViolations(page)

  await navigate(page, text('shell.cell.nav.jobs'))
  await expect(page.getByTestId('cell-jobs')).toBeVisible()
  await expectNoViolations(page)

  await navigate(page, text('shell.cell.nav.tenants'))
  // Every view's table has a Search box, so the search is found in the Tenants table, which also waits for the view.
  const tenants = page.getByTestId('cell-tenants')
  const search = tenants.getByRole('searchbox', { name: text('shell.table.search'), exact: true })
  await search.fill(tenant)
  await search.press('Enter')
  const link = tenants.getByRole('link', { name: tenant, exact: true })
  await expect(link).toBeVisible()
  await expect(tenants.getByRole('row').filter({ hasText: tenant }).getByTestId('cell-tenants-archive-stale')).toBeVisible()
  await expectNoViolations(page)

  await link.click()
  await expect(page.getByTestId('cell-tenant')).toContainText(tenantHost)
  await expect(page.getByTestId('cell-tenant-usage').getByRole('row').filter({ hasText: '4,321' })).toBeVisible()
  await expectNoViolations(page)
})

test('a user of a tenant is refused on the console host', async () => {
  const page = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage()

  // The member signs in on the tenant's own host first, so a tenant session exists in this browser.
  await page.goto(`https://${tenantHost}/api/auth/sign-in?returnUrl=/`)
  await submitPassword(page, member.username, member.password)
  await submitCode(page, await liveTotp(member.secret))
  await page.waitForURL(`https://${tenantHost}/`)

  // The console host does not count that session, and the operator realm holds no account of the member.
  await page.goto(consoleUrl)
  await page.waitForURL((url) => url.pathname.includes('/realms/axis-operators/'))
  const keycloakOrigin = new URL(page.url()).origin
  await submitPassword(page, member.username, member.password)
  await expect(page.getByRole('alert')).toBeVisible()
  expect(new URL(page.url()).origin).toBe(keycloakOrigin)

  // page.goto, not the context's request, because Node requests ignore the host resolver rules.
  const session = await page.goto('https://console.localhost/api/cell/session')
  expect(session?.status()).toBe(401)
})

// This test runs after the one that signs a member in on the tenant host, which leaves the tenant active.
test('the platform operator suspends a tenant, follows the job and resumes it', async () => {
  const page = operator
  await page.goto(`https://console.localhost/tenants/${tenant}`)
  await expect(page.getByTestId('page-heading')).toContainText(text('shell.cell.tenants.status.active'))

  await chooseMoreAction(page, 'cell-tenant-suspend')
  await expect(await waitForDialog(page)).toContainText(tenant)
  await expectNoViolations(page)
  await confirmDialog(page, text('shell.cell.tenant.suspendOk'))

  const newestJob = page.getByTestId('cell-jobs').getByRole('row').nth(1)
  await expect(newestJob).toContainText('suspend', { timeout: 60_000 })
  await expect(newestJob).toContainText(text('shell.cell.jobs.state.succeeded'), { timeout: 60_000 })
  await expect(page.getByTestId('page-heading')).toContainText(text('shell.cell.tenants.status.suspended'), { timeout: 60_000 })

  await page.getByTestId('cell-tenant-resume').click()
  await confirmDialog(page, text('shell.cell.tenant.resumeOk'))
  await expect(page.getByTestId('cell-jobs').getByRole('row').nth(1)).toContainText('resume', { timeout: 60_000 })
  await expect(page.getByTestId('page-heading')).toContainText(text('shell.cell.tenants.status.active'), { timeout: 60_000 })
})

test('the platform operator sets a quota of a tenant', async () => {
  const page = operator
  await page.goto(`https://console.localhost/tenants/${tenant}`)
  await expect(page.getByTestId('page-heading')).toContainText(text('shell.cell.tenants.status.active'))

  await chooseMoreAction(page, 'cell-tenant-set-quotas')
  const dialog = await waitForDialog(page)
  await expect(dialog).toContainText(tenant)
  await dialog.getByRole('radiogroup', { name: text('shell.cell.tenant.quota.users'), exact: true }).getByRole('radio', { name: choiceOfQuota }).check()
  await dialog.getByRole('spinbutton', { name: text('shell.cell.tenant.quota.valueLabel', { quota: text('shell.cell.tenant.quota.users') }), exact: true }).fill('25')
  await expectNoViolations(page)
  await confirmDialog(page, text('shell.cell.tenant.setQuotasOk'))

  const users = page.getByTestId('cell-tenant-quotas').getByRole('row').filter({ hasText: text('shell.cell.tenant.quota.users') })
  await expect(users).toContainText('25')
  await expect(users).toContainText(text('shell.cell.tenant.quota.overridden'))
})

test('the platform operator adds a host to a tenant and sees the records to add', async () => {
  const page = operator
  const host = `portal.${tenant}.test`
  await page.goto(`https://console.localhost/tenants/${tenant}`)
  await expect(page.getByTestId('page-heading')).toContainText(text('shell.cell.tenants.status.active'))

  await chooseMoreAction(page, 'cell-tenant-add-host')
  const dialog = await waitForDialog(page)
  await expect(dialog).toContainText(tenant)
  await dialog.getByRole('textbox', { name: text('shell.cell.tenant.addHostField'), exact: true }).fill(host)
  await dialog.getByRole('button', { name: text('shell.cell.tenant.addHostOk'), exact: true }).click()

  // The TXT token is random, so the test reads the record names and the CNAME target.
  const records = dialog.getByTestId('cell-tenant-host-records')
  await expect(records).toContainText(`_axis-verify.${host}`)
  await expect(records).toContainText(tenantHost)
  await expectNoViolations(page)
})

test('the platform operator exports a tenant, follows the job and downloads the ZIP after the warning', async () => {
  // The export job reads the tenant's database and writes the ZIP to the export storage.
  const page = operator
  await page.goto(`https://console.localhost/tenants/${tenant}`)

  await page.getByTestId('cell-tenant-export').click()
  await expect(await waitForDialog(page)).toContainText(tenant)
  await expectNoViolations(page)
  await confirmDialog(page, text('shell.cell.tenant.exportOk'))

  const newestJob = page.getByTestId('cell-jobs').getByRole('row').nth(1)
  await expect(newestJob).toContainText('export', { timeout: 60_000 })
  await expect(newestJob).toContainText(text('shell.cell.jobs.state.succeeded'), { timeout: 120_000 })

  await chooseMoreAction(page, 'cell-tenant-download')
  const warning = await waitForDialog(page)
  await expect(warning).toContainText(text('shell.cell.tenant.downloadBody'))
  await expectNoViolations(page)
  const download = page.waitForEvent('download')
  await confirmDialog(page, text('shell.cell.tenant.downloadOk'))
  expect((await download).suggestedFilename()).toMatch(new RegExp(`^${tenant}-[0-9a-f-]{36}\\.zip$`))
})

test('cancelling the download warning downloads nothing', async () => {
  const page = operator
  await page.goto(`https://console.localhost/tenants/${tenant}`)
  // The previous test's export is still among the jobs of the tenant.
  await expect(page.getByTestId('cell-jobs')).toContainText('export')

  const zipRequests: string[] = []
  let downloads = 0
  page.on('request', (request) => {
    if (request.url().includes('/exports/') && (request.headers().accept ?? '').includes('application/zip')) {
      zipRequests.push(request.url())
    }
  })
  page.on('download', () => downloads++)

  await chooseMoreAction(page, 'cell-tenant-download')
  const warning = await waitForDialog(page)
  await warning.getByRole('button', { name: text('shell.users.roles.cancel'), exact: true }).click()
  await expect(warning).toBeHidden()

  // The confirmed download shows that the page handled the cancel before it. A download
  // caused by the cancel would make the counts two.
  await chooseMoreAction(page, 'cell-tenant-download')
  await waitForDialog(page)
  const download = page.waitForEvent('download')
  await confirmDialog(page, text('shell.cell.tenant.downloadOk'))
  await download

  expect(zipRequests).toHaveLength(1)
  expect(downloads).toBe(1)
})

test('the platform operator creates a tenant, follows the create job and opens the new tenant', async () => {
  // The create job makes a database, a realm, an activation and an invitation email, one after another.
  test.setTimeout(420_000)
  const page = operator
  const created = 'console-created'
  await page.goto('https://console.localhost/tenants')
  await page.getByTestId('cell-tenants-create').click()
  const dialog = await waitForDialog(page)
  await dialog.getByLabel(fieldLabel(text('shell.cell.create.id'))).fill(created)
  await dialog.getByLabel(fieldLabel(text('shell.cell.create.application'))).fill('approvals')
  await dialog.getByLabel(fieldLabel(text('shell.cell.create.administrator'))).fill(`first-admin@${created}.test`)
  await expectNoViolations(page)
  await dialog.getByRole('button', { name: text('shell.cell.create.ok'), exact: true }).click()

  const jobs = dialog.getByTestId('cell-jobs')
  await expect(jobs).toContainText('create', { timeout: 60_000 })
  await expect(jobs).toContainText(text('shell.cell.jobs.state.succeeded'), { timeout: 180_000 })
  await dialog.getByRole('button', { name: text('shell.cell.create.close'), exact: true }).last().click()
  await expect(dialog).toBeHidden()

  const tenants = page.getByTestId('cell-tenants')
  const search = tenants.getByRole('searchbox', { name: text('shell.table.search'), exact: true })
  await search.fill(created)
  await search.press('Enter')
  await tenants.getByRole('link', { name: created, exact: true }).click()
  await expect(page.getByTestId('cell-tenant')).toContainText(`${created}.localhost`)
})

test("the create dialog shows the title of the cell's refusal when a tenant already has the id", async () => {
  const page = operator
  await page.goto('https://console.localhost/tenants')
  await page.getByTestId('cell-tenants-create').click()
  const dialog = await waitForDialog(page)
  await dialog.getByLabel(fieldLabel(text('shell.cell.create.id'))).fill(tenant)
  await dialog.getByLabel(fieldLabel(text('shell.cell.create.application'))).fill('approvals')
  await dialog.getByLabel(fieldLabel(text('shell.cell.create.administrator'))).fill(`first-admin@${tenant}.test`)
  await dialog.getByRole('button', { name: text('shell.cell.create.ok'), exact: true }).click()

  await expect(dialog.getByTestId('cell-create-error')).toContainText('A tenant of the cell already has this id.')
  await expect(dialog).toBeVisible()
})

// This test runs last: the 7-day grace period keeps the publisher from purging the tenant, and the cancelled deletion
// leaves the tenant suspended.
test('the platform operator deletes a tenant by typing its id and cancels the deletion', async () => {
  const page = operator
  await page.goto(`https://console.localhost/tenants/${tenant}`)
  await expect(page.getByTestId('page-heading')).toContainText(text('shell.cell.tenants.status.active'))

  await chooseMoreAction(page, 'cell-tenant-delete')
  const dialog = await waitForDialog(page)
  await expect(dialog).toContainText(tenant)
  await expect(dialog.getByRole('button', { name: text('shell.cell.tenant.deleteOk'), exact: true })).toBeDisabled()
  await dialog.getByTestId('cell-tenant-delete-id').fill(tenant)
  await expect(dialog.getByRole('button', { name: text('shell.cell.tenant.deleteOk'), exact: true })).toBeEnabled()
  await expectNoViolations(page)
  await confirmDialog(page, text('shell.cell.tenant.deleteOk'))

  const jobs = page.getByTestId('cell-jobs')
  await expect(jobs.getByRole('row').nth(1)).toContainText('delete', { timeout: 60_000 })
  await expect(jobs.getByRole('row').nth(1)).toContainText(text('shell.cell.jobs.state.succeeded'), { timeout: 60_000 })
  await expect(page.getByTestId('page-heading')).toContainText(text('shell.cell.tenants.status.deleting'), { timeout: 60_000 })
  // A deleting tenant has no Suspend, and its Cancel deletion waits in the More actions menu.
  const more = await openMoreActions(page)
  await expect(more.getByTestId('cell-tenant-suspend')).toHaveCount(0)
  await more.getByTestId('cell-tenant-cancel-deletion').click()
  await expect(more).toHaveCount(0)
  await confirmDialog(page, text('shell.cell.tenant.cancelDeletionOk'))
  await expect(jobs.getByRole('row').nth(1)).toContainText('cancel-deletion', { timeout: 60_000 })
  await expect(jobs.getByRole('row').nth(1)).toContainText(text('shell.cell.jobs.state.succeeded'), { timeout: 60_000 })
  await expect(page.getByTestId('page-heading')).toContainText(text('shell.cell.tenants.status.suspended'), { timeout: 60_000 })
})
