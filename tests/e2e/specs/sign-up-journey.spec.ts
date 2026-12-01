import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { runAdmin } from '../admin-tool'
import { openNewRequest, submitRequest } from '../approvals'
import { giveApplicationRole } from '../application-roles'
import { cellSettings, startCell } from '../cell'
import { confirmDialog, waitForDialog } from '../dialogs'
import { fieldLabel } from '../fields'
import { startControlPlane, startTokenProxy } from '../control-plane'
import { tenantHttpsPort } from '../directory-server'
import { emailTextTo } from '../mailpit'
import { addAuthenticator, signInUsername, submitCode, submitPassword } from '../keycloak'
import { psql } from '../postgres'
import { pickOption } from '../select'
import { expect, test } from '../test'
import { nextTotp, totp } from '../totp'

// The sign-up journey: a person signs up from the approvals application on a control plane that is connected to a real
// cell, and the cell creates the tenant through the provisioning API. The person then accepts the invitation, gives
// themselves the Approvals roles and submits a request. The trial's end is moved into the past with SQL, so the tenant
// turns read-only, a save is refused and the administrator downloads an export. The spec starts its own control plane,
// because the shared one has no cell, see docs/testing.md. The tests share the cell, the control plane and the person's
// state, so they run in order.
test.describe.configure({ mode: 'serial' })

let cell: Awaited<ReturnType<typeof startCell>>
let proxy: Awaited<ReturnType<typeof startTokenProxy>> | undefined
let controlPlane: Awaited<ReturnType<typeof startControlPlane>> | undefined
// The state of the person that the first test sets and the later tests use.
let page: Page
let subdomain: string
let email: string
const requestType = 'Journey request'
const requestTypeCode = 'JOURNEY'

test.beforeAll(async () => {
  // startCell may wait for the publisher lock while the Ask AI agent spec's publisher runs alone, see startPublisher.
  test.setTimeout(480_000)
  // Offset 13, because the other specs use 0 to 6 and 8 to 12, and 7 is the port of the shared control plane. The control
  // plane reaches the cell at its https address, which the cell must know before it starts.
  const httpsPort = tenantHttpsPort(13)
  const internalUrl = `https://localhost:${httpsPort}`
  cell = await startCell(13, { Tenancy__RefreshInterval: '00:00:02', Cell__InternalUrl: internalUrl })

  const clientId = `cp-journey-${Date.now()}`
  const added = await runAdmin(['cell', 'operator', 'client', 'add', clientId], 120_000, cellSettings)
  expect(added.status, `cell operator client add printed:\n${added.stdout}\n${added.stderr}`).toBe(0)
  const clientSecret = /client-secret (\S+)/.exec(added.stdout)?.[1]
  expect(clientSecret, 'the tool prints the secret of the new client once').toBeTruthy()

  proxy = await startTokenProxy()
  controlPlane = await startControlPlane({ internalUrl, tokenUrl: proxy.url, clientId, clientSecret: clientSecret! })
})

test.afterAll(async () => {
  await controlPlane?.stop()
  await proxy?.stop()
  await cell?.stop()
})

/** Signs up from the Approvals application with a new email and business name, and confirms from the email in Mailpit. It returns the email. */
async function signUpAndConfirm(signUpPage: Page, stamp: number): Promise<string> {
  const address = `journey-${stamp}@example.com`
  await signUpPage.goto(`${controlPlane!.url}/sign-up`)
  await signUpPage.getByRole('textbox', { name: 'Full name', exact: true }).fill('Ana Nguyen')
  await signUpPage.getByRole('textbox', { name: 'Work email', exact: true }).fill(address)
  await signUpPage.getByRole('textbox', { name: 'Business name', exact: true }).fill(`E2E Journey ${stamp}`)
  // The radio's name holds the application's description, so a pattern matches the title.
  await signUpPage.getByRole('radiogroup', { name: 'Start from', exact: true }).getByRole('radio', { name: /^Approvals/ }).check()
  await signUpPage.getByRole('checkbox').check()
  await expect(signUpPage.getByText('This subdomain is free.', { exact: true })).toBeVisible()
  await signUpPage.getByRole('button', { name: 'Sign up', exact: true }).click()
  await expect(signUpPage.getByRole('heading', { name: 'Check your inbox', exact: true })).toBeVisible()

  const link = /https?:\/\/\S+\/sign-up\/verify#[A-Za-z0-9_-]{43}/.exec(await emailTextTo(address))?.[0]
  expect(link, 'the confirm email holds the link of the verify page').toBeTruthy()
  await signUpPage.goto(link!)
  await expect(signUpPage.getByRole('heading', { name: 'Confirm your sign-up', exact: true })).toBeVisible()
  await signUpPage.getByRole('button', { name: 'Confirm', exact: true }).click()
  return address
}

test('a person signs up from Approvals, the cell creates the tenant, and its host answers on the cell', async () => {
  test.setTimeout(600_000)
  const stamp = Date.now()
  subdomain = `e2e-journey-${stamp}`
  // The cell's browser maps every *.localhost host on port 443 to the cell, and the control plane's address is plain
  // http on 127.0.0.1, so one page does both. The page stays open for the later tests.
  page = await (await cell.browser.newContext({ ignoreHTTPSErrors: true })).newPage()

  email = await signUpAndConfirm(page, stamp)

  // The cell's create job is slow. No SQL moves the sign-up: the control plane provisions it through the cell.
  await expect(page.getByRole('heading', { name: 'The trial is ready', exact: true })).toBeVisible({ timeout: 300_000 })
  await expect(page.getByRole('link', { name: `https://${subdomain}.localhost`, exact: true })).toBeVisible()

  // The cell reads the tenant directory every 2 seconds, so its host answers 404 until the next read. Node's fetch does
  // not map the host to the cell, so the cell's browser checks it.
  await expect(async () => {
    const first = page.waitForResponse((response) => response.url().startsWith(`https://${subdomain}.localhost/api/auth/sign-in`))
    await page.goto(`https://${subdomain}.localhost/api/auth/sign-in?returnUrl=/`)
    expect((await first).status()).not.toBe(404)
  }).toPass({ timeout: 30_000 })
})

test('the person accepts the invitation, gets the Approvals roles and submits a request', async () => {
  test.setTimeout(420_000)
  const origin = `https://${subdomain}.localhost`
  // The invitation is the newest email with the identity provider's action link, which the tenant's creation sent.
  const link = /https?:\/\/[^\s<>"]*login-actions\/action-token[^\s<>"]*/.exec(
    await emailTextTo(email, { matching: /login-actions\/action-token/ }),
  )?.[0]
  expect(link, 'the invitation holds the action link of the identity provider').toBeTruthy()
  await page.goto(link!)
  await page.getByRole('link', { name: 'Continue', exact: true }).click()

  // The identity provider asks for a password and an authenticator, in an order that it picks, so each page is taken when it shows.
  const password = `Journey-${randomBytes(9).toString('base64url')}-9a`
  let secret: string | undefined
  let used: string | undefined
  for (let step = 0; step < 2; step++) {
    const passwordField = page.locator('#root input[name="password-new"]')
    await expect(passwordField.or(page.getByLabel('Device name', { exact: true }))).toBeVisible()
    if (await passwordField.isVisible()) {
      await page.getByLabel('New password', { exact: true }).fill(password)
      await page.getByLabel('Confirm password', { exact: true }).fill(password)
      await page.getByRole('button', { name: 'Set password', exact: true }).click()
    } else {
      secret = await addAuthenticator(page)
      used = totp(secret)
    }
  }
  expect(secret, 'the invitation asked for an authenticator').toBeTruthy()

  // The identity provider may keep the session of the invitation, so the sign-in form shows only when it does not.
  await page.goto(`${origin}/api/auth/sign-in?returnUrl=/`)
  await expect(async () => {
    expect((await signInUsername(page).isVisible()) || (await page.getByRole('banner').isVisible())).toBe(true)
  }).toPass({ timeout: 60_000 })
  if (await signInUsername(page).isVisible()) {
    await submitPassword(page, email, password)
    await submitCode(page, await nextTotp(secret!, used!))
  }
  await page.waitForURL(`${origin}/`)
  await expect(page.getByRole('banner')).toBeVisible()

  // The first administrator gives the person the Approvals roles, so the person can build a request type and submit.
  await giveApplicationRole(page, origin, email, 'Approvals', 'admin')
  await giveApplicationRole(page, origin, email, 'Approvals', 'employee')

  await page.goto(`${origin}/approvals/approvals/requesttypes`)
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await expect(page).toHaveURL(/\/approvals\/approvals\/requesttypeform\/new$/)
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(requestType)
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(requestTypeCode)
  await page.getByRole('button', { name: 'Add row', exact: true }).click()
  await page.getByLabel(fieldLabel('Sequence 1')).fill('1')
  // A new tenant has no employee record, so the department head step routes the request to an administrator.
  await pickOption(page.getByRole('combobox', { name: 'Approver 1', exact: true }), 'Department head')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page).toHaveURL(/\/approvals\/approvals\/requesttypes$/)
  await expect(page.getByRole('row', { name: new RegExp(requestType) })).toBeVisible()

  await submitRequest(page, 'approvals', requestType, 'First journey request', '100', origin)
})

test('the trial ends, the tenant is read-only, a save is refused and the administrator exports', async () => {
  // The control plane's clock moves a subscription once its next date has passed. Its job runs once an hour, so the spec
  // moves the trial's end into the past and backdates the job's last run. The scheduler then queues a run at its next check.
  test.setTimeout(600_000)
  const origin = `https://${subdomain}.localhost`
  psql(
    'axis_cp_journey',
    `UPDATE control_plane.subscriptions SET next_at = now() - interval '1 minute', trial_ends_at = now() - interval '1 minute' WHERE tenant_id = '${subdomain}'`,
  )
  psql('axis_cp_journey', `UPDATE control_plane.jobs SET created_at = created_at - interval '2 hours' WHERE kind = 'advanceSubscriptions'`)
  await expect
    .poll(() => psql('axis_cp_journey', `SELECT state FROM control_plane.subscriptions WHERE tenant_id = '${subdomain}'`)[0], {
      timeout: 240_000,
    })
    .toBe('readOnly')

  // The server reads the tenant directory every 2 seconds, so the banner shows once its next read sees the state.
  await expect(async () => {
    await page.goto(`${origin}/`)
    await expect(page.getByRole('alert').filter({ hasText: 'This workspace is read-only.' })).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 60_000 })

  // The refused save shows the server's title in the form's error area, not a generic failure.
  await openNewRequest(page, 'approvals', requestType, 'Read-only request', '50', origin)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByTestId('form-error')).toHaveText('This workspace is read-only.')
  await expect(page).toHaveURL(/\/approvals\/approvals\/requestform\/new$/)

  // Exports stay open in a read-only tenant, so the administrator starts one and downloads the ZIP.
  await page.goto(`${origin}/users`)
  await page.getByRole('region', { name: 'Export data', exact: true }).getByRole('button', { name: 'Start export…', exact: true }).click()
  await waitForDialog(page, 'Start the export?')
  await confirmDialog(page, 'Start')
  const download = page.getByRole('button', { name: 'Download ZIP', exact: true })
  await expect(download).toBeVisible({ timeout: 180_000 })
  const downloading = page.waitForEvent('download')
  await download.click()
  expect((await downloading).suggestedFilename()).toMatch(/\.zip$/)
})
