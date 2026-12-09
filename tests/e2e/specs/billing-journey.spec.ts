import type { Page } from '@playwright/test'
import { openNewRequest, submitRequest } from '../approvals'
import { startBillingSystem } from '../billing-system'
import { addOperatorClient, startCell } from '../cell'
import { startControlPlane, startTokenProxy } from '../control-plane'
import { tenantHttpsPort } from '../directory-server'
import { psql } from '../postgres'
import { required } from '../server-settings'
import { expect, test } from '../test'
import { signUpPageText, text } from '../texts'
import { acceptInvitation, addRequestType, signUpAndConfirm } from '../trial-tenant'

// The billing journey, see docs/testing.md: the operator's billing system learns of a new trial tenant, sets its plan and
// its paid-through date, and the tenant gets the plan's quotas with its request kept. The clock then moves with SQL, as in
// the sign-up journey: the subscription goes past due, then read-only with its banner and a refused save, and a new
// paid-through date makes it active again. The spec starts a control plane of its own with a fake billing system, which is
// also the identity provider of the billing client, see tests/e2e/billing-system.ts. The tests share the cell, the control
// plane and the person's state, so they run in order.
test.describe.configure({ mode: 'serial' })

let cell: Awaited<ReturnType<typeof startCell>>
let proxy: Awaited<ReturnType<typeof startTokenProxy>> | undefined
let billing: Awaited<ReturnType<typeof startBillingSystem>> | undefined
let controlPlane: Awaited<ReturnType<typeof startControlPlane>> | undefined
// The state of the person that the first test sets and the later tests use.
let page: Page
let subdomain: string
let email: string
let stamp: number
const requestType = 'Billing request'
const requestTypeCode = 'BILLING'
const trialRequest = 'Request of the trial'

/** The paid-through date that the journey sends: 30 days ahead in UTC, so a run across midnight cannot be refused. */
function paidThroughDate(): string {
  return new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

test.beforeAll(async () => {
  // startCell may wait for the publisher lock while the Ask AI agent spec's publisher runs alone, see startPublisher.
  test.setTimeout(480_000)
  // Offset 15, because the other specs use 0 to 14. The control plane reaches the cell at its https address, which the
  // cell must know before it starts.
  const httpsPort = tenantHttpsPort(15)
  const internalUrl = `https://localhost:${httpsPort}`
  cell = await startCell(15, { Tenancy__RefreshInterval: '00:00:02', Cell__InternalUrl: internalUrl })

  const { clientId, clientSecret } = await addOperatorClient('cp-billing')

  proxy = await startTokenProxy()
  billing = await startBillingSystem()
  const certificate = required('AXIS_E2E_TLS_CERT', 'the path of the certificate of the run')
  controlPlane = await startControlPlane(
    { internalUrl, tokenUrl: proxy.url, clientId, clientSecret },
    {
      name: 'billing',
      env: {
        // The billing system's https address uses the run's self-signed certificate, which .NET trusts through this file.
        SSL_CERT_FILE: certificate,
        ControlPlane__Billing__Authority: billing.url,
        ControlPlane__Billing__Audience: billing.audience,
        ControlPlane__Billing__ClientId: billing.clientId,
        ControlPlane__BillingEvents__Url: billing.eventsUrl,
        // The secret comes from a file under /run/secrets in production. A spec has none, so it goes through the environment, as the cell's secret does.
        ControlPlane__BillingEvents__Secret: billing.secret,
        // The paid plan. It has the quotas of the trial with larger values and 25 included users.
        ControlPlane__Plans__1__Code: 'team',
        ControlPlane__Plans__1__Version: '1',
        ControlPlane__Plans__1__Name__en: 'Team',
        ControlPlane__Plans__1__Name__vi: 'Nhóm',
        ControlPlane__Plans__1__IncludedUsers: '25',
        ControlPlane__Plans__1__Quotas__storage: '10737418240',
        ControlPlane__Plans__1__Quotas__applications: '20',
        ControlPlane__Plans__1__Quotas__emailsPerDay: '2000',
        ControlPlane__Plans__1__Quotas__packageCpuSecondsPerDay: '0',
        ControlPlane__Plans__1__Quotas__concurrentImports: '4',
        ControlPlane__Plans__1__Quotas__concurrentConnectorCalls: '10',
        ControlPlane__Plans__1__Quotas__concurrentQueries: '20',
        ControlPlane__Plans__1__Quotas__workerWeight: '4',
        ControlPlane__Plans__1__Quotas__authoringRequests: '500',
      },
    },
  )
})

test.afterAll(async () => {
  await controlPlane?.stop()
  await billing?.stop()
  await proxy?.stop()
  await cell?.stop()
})

/** The events of the tenant that the fake billing system has verified, oldest first. */
function tenantEvents(type: string) {
  return billing!.events().filter((event) => event.type === type && event.data.tenantId === subdomain)
}

/** True once the billing system has verified a `subscription.stateChanged` of the tenant from `previousState` to `state`. */
function stateChanged(previousState: string, state: string): boolean {
  return tenantEvents('subscription.stateChanged').some(
    (event) => event.data.previousState === previousState && event.data.state === state,
  )
}

/** The subscription's state in the control plane's database. */
function subscriptionState(): string | undefined {
  return psql('axis_cp_billing', `SELECT state FROM control_plane.subscriptions WHERE tenant_id = '${subdomain}'`)[0]
}

/**
 * Moves the subscription's clock past its next date, as the sign-up journey does: the paid-through date and the next date go
 * into the past, and the last run of the clock's job goes back, so the scheduler queues a run at its next check.
 */
function moveClock() {
  psql(
    'axis_cp_billing',
    `UPDATE control_plane.subscriptions SET paid_through = current_date - 1, next_at = now() - interval '1 minute' WHERE tenant_id = '${subdomain}'`,
  )
  psql('axis_cp_billing', `UPDATE control_plane.jobs SET created_at = created_at - interval '2 hours' WHERE kind = 'advanceSubscriptions'`)
}

test('the billing system receives the event of a new trial tenant, and the trial tenant submits a request', async () => {
  test.setTimeout(600_000)
  stamp = Date.now()
  subdomain = `e2e-billing-${stamp}`
  email = `billing-${stamp}@example.com`
  // The cell's browser maps every *.localhost host on port 443 to the cell, and the control plane's address is plain
  // http on 127.0.0.1, so one page does both. The page stays open for the later tests.
  page = await (await cell.browser.newContext({ ignoreHTTPSErrors: true })).newPage()

  await signUpAndConfirm(page, controlPlane!.url, email, `E2E Billing ${stamp}`)
  await expect(page.getByRole('heading', { name: signUpPageText('signUp.progress.ready.title'), exact: true })).toBeVisible({ timeout: 300_000 })

  // The cell reads the tenant directory every 2 seconds, so its host answers 404 until the next read. Node's fetch does
  // not map the host to the cell, so the cell's browser checks it.
  await expect(async () => {
    const first = page.waitForResponse((response) => response.url().startsWith(`https://${subdomain}.localhost/api/auth/sign-in`))
    await page.goto(`https://${subdomain}.localhost/api/auth/sign-in?returnUrl=/`)
    expect((await first).status()).not.toBe(404)
  }).toPass({ timeout: 30_000 })

  // The event is signed, and the receiver keeps it only when the signature checks.
  await expect.poll(() => tenantEvents('tenant.created').length, { timeout: 120_000 }).toBe(1)
  const created = tenantEvents('tenant.created')[0]
  expect(created.apiVersion).toBe('v1')
  expect(created.data.businessName).toBe(`E2E Billing ${stamp}`)

  const origin = `https://${subdomain}.localhost`
  await acceptInvitation(page, origin, email)
  await addRequestType(page, origin, email, requestType, requestTypeCode)
  await submitRequest(page, 'approvals', requestType, trialRequest, '100', origin)
})

test('the billing system sets the plan and the paid-through date, and the tenant gets the plan\'s quotas and keeps its request', async () => {
  test.setTimeout(300_000)
  const origin = `https://${subdomain}.localhost`
  const tenant = `/api/billing/v1/tenants/${subdomain}/subscription`

  // The plan call reads the tenant's usage from its cell, which can lag a little behind the provisioning, so it is
  // repeated with the same key until it answers.
  await expect
    .poll(
      async () => (await billing!.call('PUT', controlPlane!.url, `${tenant}/plan`, { code: 'team', version: 1, addOns: [] }, `plan:${stamp}`)).status,
      { timeout: 120_000 },
    )
    .toBe(200)
  const active = await billing!.call('PUT', controlPlane!.url, `${tenant}/paid-through`, { paidThrough: paidThroughDate() }, `paid-through:${stamp}-1`)
  expect(active.status).toBe(200)
  expect(active.json?.state).toBe('active')

  await expect.poll(() => stateChanged('trialing', 'active'), { timeout: 120_000 }).toBe(true)
  await expect
    .poll(async () => (await billing!.call('GET', controlPlane!.url, tenant)).json?.usage?.users.limit, { timeout: 120_000 })
    .toBe(25)

  // The cell reads the tenant directory every 2 seconds, so the section shows the plan within a few seconds.
  const plan = page.getByRole('region', { name: text('shell.users.usage.plan'), exact: true })
  const quotas = page.getByRole('region', { name: text('shell.users.usage.quotasTitle'), exact: true })
  await expect(async () => {
    await page.goto(`${origin}/users?section=usage`)
    await expect(plan.getByTestId('tenant-usage-plan')).toContainText('Team', { timeout: 5_000 })
    await expect(quotas.getByTestId('tenant-usage-quotas').locator('tr[data-row-key="users"]')).toContainText('25', { timeout: 5_000 })
  }).toPass({ timeout: 60_000 })

  // The record of the trial is kept.
  await page.goto(`${origin}/approvals/approvals/myrequests`)
  await expect(page.getByRole('row', { name: new RegExp(trialRequest) })).toBeVisible()
})

test('the paid-through date passes, the subscription is past due and then read-only, and a save is refused', async () => {
  // The clock's job runs once an hour, so the spec moves the dates into the past and backdates the job's last run.
  test.setTimeout(600_000)
  const origin = `https://${subdomain}.localhost`

  moveClock()
  await expect.poll(subscriptionState, { timeout: 240_000 }).toBe('pastDue')
  await expect.poll(() => stateChanged('active', 'pastDue'), { timeout: 120_000 }).toBe(true)

  // The grace ends at the next date, which is moved into the past again.
  moveClock()
  await expect.poll(subscriptionState, { timeout: 240_000 }).toBe('readOnly')
  await expect.poll(() => stateChanged('pastDue', 'readOnly'), { timeout: 120_000 }).toBe(true)

  // The server reads the tenant directory every 2 seconds, so the banner shows once its next read sees the state.
  await expect(async () => {
    await page.goto(`${origin}/`)
    await expect(page.getByRole('alert').filter({ hasText: text('shell.readOnly.title') })).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 60_000 })

  // The refused save shows the server's title in the form's error area, not a generic failure.
  await openNewRequest(page, 'approvals', requestType, 'Read-only billing request', '50', origin)
  await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()
  await expect(page.getByTestId('form-error')).toHaveText(text('shell.readOnly.title'))
  await expect(page).toHaveURL(/\/approvals\/approvals\/requestform\/new$/)
})

test('a new paid-through date makes the tenant active, the banner is gone and a save goes through', async () => {
  test.setTimeout(300_000)
  const origin = `https://${subdomain}.localhost`
  const tenant = `/api/billing/v1/tenants/${subdomain}/subscription`

  const renewed = await billing!.call('PUT', controlPlane!.url, `${tenant}/paid-through`, { paidThrough: paidThroughDate() }, `paid-through:${stamp}-2`)
  expect(renewed.status).toBe(200)
  expect(renewed.json?.state).toBe('active')
  await expect.poll(() => stateChanged('readOnly', 'active'), { timeout: 120_000 }).toBe(true)

  // The cell resumes the tenant through a job, and the server reads the directory every 2 seconds.
  await expect(async () => {
    await page.goto(`${origin}/`)
    await expect(page.getByRole('banner')).toBeVisible({ timeout: 5_000 })
    await expect(page.getByRole('alert').filter({ hasText: text('shell.readOnly.title') })).toHaveCount(0, { timeout: 2_000 })
  }).toPass({ timeout: 60_000 })

  await openNewRequest(page, 'approvals', requestType, 'Request after the renewal', '50', origin)
  await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()
  await expect(page).toHaveURL(/\/approvals\/approvals\/myrequests$/)
  await expect(page.getByTestId('form-error')).toHaveCount(0)
})
