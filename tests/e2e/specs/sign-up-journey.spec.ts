import type { Page } from '@playwright/test'
import { openNewRequest, submitRequest } from '../approvals'
import { addOperatorClient, startCell } from '../cell'
import { confirmDialog, waitForDialog } from '../dialogs'
import { startControlPlane, startTokenProxy } from '../control-plane'
import { tenantHttpsPort } from '../directory-server'
import { psql } from '../postgres'
import { expect, test } from '../test'
import { signUpPageText, text } from '../texts'
import { acceptInvitation, addRequestType, signUpAndConfirm } from '../trial-tenant'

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

  const { clientId, clientSecret } = await addOperatorClient('cp-journey')

  proxy = await startTokenProxy()
  controlPlane = await startControlPlane({ internalUrl, tokenUrl: proxy.url, clientId, clientSecret })
})

test.afterAll(async () => {
  await controlPlane?.stop()
  await proxy?.stop()
  await cell?.stop()
})

test('a person signs up from Approvals, the cell creates the tenant, and its host answers on the cell', async () => {
  test.setTimeout(600_000)
  const stamp = Date.now()
  subdomain = `e2e-journey-${stamp}`
  // The cell's browser maps every *.localhost host on port 443 to the cell, and the control plane's address is plain
  // http on 127.0.0.1, so one page does both. The page stays open for the later tests.
  page = await (await cell.browser.newContext({ ignoreHTTPSErrors: true })).newPage()

  email = `journey-${stamp}@example.com`
  await signUpAndConfirm(page, controlPlane!.url, email, `E2E Journey ${stamp}`)

  // The cell's create job is slow. No SQL moves the sign-up: the control plane provisions it through the cell.
  await expect(page.getByRole('heading', { name: signUpPageText('signUp.progress.ready.title'), exact: true })).toBeVisible({ timeout: 300_000 })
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
  await acceptInvitation(page, origin, email)
  // The first administrator gives the person the Approvals roles, so the person can build a request type and submit.
  await addRequestType(page, origin, email, requestType, requestTypeCode)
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
    await expect(page.getByRole('alert').filter({ hasText: text('shell.readOnly.title') })).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 60_000 })

  // The refused save shows the server's title in the form's error area, not a generic failure.
  await openNewRequest(page, 'approvals', requestType, 'Read-only request', '50', origin)
  await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()
  await expect(page.getByTestId('form-error')).toHaveText(text('shell.readOnly.title'))
  await expect(page).toHaveURL(/\/approvals\/approvals\/requestform\/new$/)

  // Exports stay open in a read-only tenant, so the administrator starts one and downloads the ZIP.
  await page.goto(`${origin}/users`)
  const exportSection = page.getByRole('region', { name: text('shell.users.export.title'), exact: true })
  await exportSection.getByRole('button', { name: text('shell.users.export.start'), exact: true }).click()
  await waitForDialog(page, text('shell.users.export.confirm'))
  await confirmDialog(page, text('shell.users.export.ok'))
  const download = page.getByRole('button', { name: text('shell.users.export.download'), exact: true })
  await expect(download).toBeVisible({ timeout: 180_000 })
  const downloading = page.waitForEvent('download')
  await download.click()
  expect((await downloading).suggestedFilename()).toMatch(/\.zip$/)
})
