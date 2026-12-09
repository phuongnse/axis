import { chromium } from '@playwright/test'
import { expect, test } from '../test'
import { runAdmin } from '../admin-tool'
import { startDirectoryServer } from '../directory-server'
import { addAuthenticator, submitCode, submitPassword } from '../keycloak'
import { psql } from '../postgres'
import { addRealmAccount, setRealmPassword } from '../tenant-realm'
import { liveTotp } from '../totp'
import { text } from '../texts'

// tenant create makes a database, two roles and a realm, and the realm step waits on Keycloak.
test.setTimeout(240_000)
test.describe.configure({ mode: 'serial' })

const tenant = 'usage-made'
const host = `${tenant}.localhost`
const signIn = `https://${host}/api/auth/sign-in?returnUrl=/`
const billing = `https://billing.localhost/tenants/${tenant}`
// Not a platform text, so the check of the plan name cannot pass on a badge or a label.
const planName = 'E2E starter'

test('an administrator of a trial cell tenant sees the plan, its state, its next date and each quota in the Plan and usage section, and a member does not', async () => {
  const created = await runAdmin(['tenant', 'create', tenant, '--host', host, '--administrator', `first-admin@${tenant}.test`])
  expect(created.status, `${created.stdout}\n${created.stderr}`).toBe(0)
  const member = await addRealmAccount(tenant, { email: `member@${tenant}.test` })
  // 1 GiB of database and 0.5 GiB of files, which the quota table shows as 1.5 GB used against the 2 GB limit set on the server.
  psql(
    'axis',
    `INSERT INTO platform.tenant_usage_latest (tenant_id, database_bytes, file_bytes, sampled_at)
     VALUES ('${tenant}', 1073741824, 536870912, now())
     ON CONFLICT (tenant_id) DO UPDATE SET database_bytes = EXCLUDED.database_bytes, file_bytes = EXCLUDED.file_bytes, sampled_at = EXCLUDED.sampled_at`,
  )

  // The cell's copy of a trial subscription, which the control plane would send. The E2E stack runs no control plane.
  psql(
    'axis',
    `INSERT INTO platform.tenant_subscriptions (tenant_id, plan_name_en, plan_name_vi, state, next_at, updated_at)
     VALUES ('${tenant}', '${planName}', 'Dùng thử', 'trialing', '2026-12-16T00:00:00Z', now())
     ON CONFLICT (tenant_id) DO UPDATE SET plan_name_en = EXCLUDED.plan_name_en, plan_name_vi = EXCLUDED.plan_name_vi,
       state = EXCLUDED.state, next_at = EXCLUDED.next_at, updated_at = EXCLUDED.updated_at`,
  )

  // Offset 5, because the other specs that start a server use offsets 0 to 4.
  const server = await startDirectoryServer(5, {
    Cell__Id: 'vn-1',
    Cell__Region: 'vn',
    Cell__TenantDomain: 'localhost',
    Quotas__Defaults__storage: '2147483648',
    Cell__BillingPageUrl: 'https://billing.localhost/tenants/{tenantId}',
  })
  const browser = await chromium.launch({
    args: [`--host-resolver-rules=MAP ${host}:443 127.0.0.1:${server.httpsPort}`],
  })
  try {
    const memberPage = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage()
    const adminContext = await browser.newContext({ ignoreHTTPSErrors: true })
    const adminPage = await adminContext.newPage()

    // A member is refused the users page, so it has no Usage section and the usage route answers 403.
    await memberPage.goto(signIn)
    await submitPassword(memberPage, member.username, member.password)
    await submitCode(memberPage, await liveTotp(member.secret))
    await memberPage.waitForURL(`https://${host}/`)
    await memberPage.goto(`https://${host}/users`)
    await expect(memberPage.getByTestId('users-forbidden')).toBeVisible()
    await expect(memberPage.getByRole('region', { name: text('shell.users.usage.plan'), exact: true })).toHaveCount(0)
    await expect(memberPage.getByRole('region', { name: text('shell.users.usage.quotasTitle'), exact: true })).toHaveCount(0)
    const answer = await memberPage.goto(`https://${host}/api/tenant/usage`)
    expect(answer?.status()).toBe(403)

    // The administrator that tenant create invited sees the plan, the state, the next date and each quota.
    const firstAdmin = await setRealmPassword(tenant, `first-admin@${tenant}.test`)
    await adminPage.goto(signIn)
    await submitPassword(adminPage, firstAdmin.username, firstAdmin.password)
    await addAuthenticator(adminPage)
    await adminPage.waitForURL(`https://${host}/`)
    await adminPage.goto(`https://${host}/users?section=usage`)

    const planPart = adminPage.getByRole('region', { name: text('shell.users.usage.plan'), exact: true })
    await expect(planPart.getByRole('heading', { name: text('shell.users.usage.plan'), exact: true })).toBeVisible()
    const plan = planPart.getByTestId('tenant-usage-plan')
    await expect(plan).toContainText(text('shell.users.usage.plan'))
    await expect(plan).toContainText(planName)
    await expect(plan.locator('[data-tone="neutral"]')).toHaveText(text('shell.users.usage.state.trialing'))
    await expect(plan).toContainText(text('shell.users.usage.next.trialing'))
    await expect(plan).toContainText('12/16/2026')
    const quotasPart = adminPage.getByRole('region', { name: text('shell.users.usage.quotasTitle'), exact: true })
    const quotas = quotasPart.getByTestId('tenant-usage-quotas')
    for (const key of [
      'storage',
      'users',
      'applications',
      'emailsPerDay',
      'packageCpuSecondsPerDay',
      'concurrentImports',
      'concurrentConnectorCalls',
      'concurrentQueries',
      'workerWeight',
      'authoringRequests',
    ]) {
      await expect(quotas.locator(`tr[data-row-key="${key}"]`)).toHaveCount(1)
    }
    const storage = quotas.locator('tr[data-row-key="storage"]')
    await expect(storage).toContainText(text('shell.users.usage.quota.storage'))
    await expect(storage).toContainText('1.5 GB')
    await expect(storage).toContainText('2 GB')
    await expect(storage.getByRole('progressbar', { name: text('shell.users.usage.quota.storage'), exact: true })).toBeVisible()

    // The billing link opens the operator's billing page with the tenant's id. The page is not part of the cell, so a
    // stub page stands in for it.
    await adminContext.route('https://billing.localhost/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Billing</title>' }),
    )
    await planPart.getByRole('link', { name: text('shell.users.usage.billing'), exact: true }).click()
    await adminPage.waitForURL(billing)
  } finally {
    await browser.close()
    await server.stop()
  }
})
