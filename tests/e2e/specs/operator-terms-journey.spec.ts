import { chromium, request as apiRequest, type APIRequestContext, type Browser, type Page } from '@playwright/test'
import { runAdmin } from '../admin-tool'
import { addOperatorClient, cellSettings, operatorToken } from '../cell'
import { startDirectoryServer, tenantHttpsPort } from '../directory-server'
import { tabTo } from '../keyboard'
import { addAuthenticator, submitCode, submitPassword } from '../keycloak'
import { required } from '../server-settings'
import { expect, test } from '../test'
import { text } from '../texts'
import { addRealmAccount, setRealmPassword, type RealmAccount } from '../tenant-realm'
import { liveTotp, nextTotp, totp } from '../totp'

// The operator's new terms journey: a newer terms version reaches a cell tenant through the provisioning API, and the
// tenant's administrator then gets only the acceptance page. The administrator accepts with the keyboard alone and is
// not asked again after a reload or a new sign-in. A member of the tenant who is not an administrator sees the shell
// throughout. The spec serves its own tenant from a directory server on port offset 14, see docs/testing-e2e-stack.md. The two
// tests share the tenant and its accounts, so they run in order.
// tenant create makes a database and a realm, and the realm step waits on Keycloak.
test.setTimeout(240_000)
test.describe.configure({ mode: 'serial' })

const tenant = 'new-terms-made'
const host = `${tenant}.localhost`
const origin = `https://${host}`
const signIn = `${origin}/api/auth/sign-in?returnUrl=/`
const administratorEmail = `first-admin@${tenant}.test`
const heading = text('shell.operatorTerms.title')
const documentUrls = (name: string) => ({ en: `https://example.com/${name}/en`, vi: `https://example.com/${name}/vi` })

let server: Awaited<ReturnType<typeof startDirectoryServer>>
let browser: Browser
let api: APIRequestContext
let cellUrl: string
let token: string
let member: RealmAccount
// The administrator's password, and the authenticator that the first sign-in added and the code it used.
let administrator: { password: string; secret: string; used: string }
// The pages that the first test opens and the second test uses.
let adminPage: Page
let memberPage: Page

test.beforeAll(async () => {
  test.setTimeout(240_000)
  const created = await runAdmin(['tenant', 'create', tenant, '--host', host, '--administrator', administratorEmail])
  expect(created.status, `${created.stdout}\n${created.stderr}`).toBe(0)
  member = await addRealmAccount(tenant, { email: `member@${tenant}.test` })

  // The spec calls the cell on its `localhost` address, and the cell's internal url is that same address.
  cellUrl = `https://localhost:${tenantHttpsPort(14)}`
  const client = await addOperatorClient('new-terms')
  token = await operatorToken(client.clientId, client.clientSecret)
  server = await startDirectoryServer(14, {
    ...cellSettings,
    Cell__ConsoleClientSecret: 'axis-cell-console-development-secret',
    IdentityProvider__Url: `${required('AXIS_E2E_KEYCLOAK_URL', 'the address of Keycloak')}/`,
    Cell__InternalUrl: cellUrl,
    // The server reads the tenant directory every 2 seconds, so a newer version reaches the tenant's host at its next read.
    Tenancy__RefreshInterval: '00:00:02',
  })
  browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${host}:443 127.0.0.1:${server.httpsPort}`] })
  api = await apiRequest.newContext({ ignoreHTTPSErrors: true })
})

test.afterAll(async () => {
  await api?.dispose()
  await browser?.close()
  await server?.stop()
})

/** Sets a newer terms version through the cell's provisioning route, as the control plane does. The privacy version is sent too. */
async function setNewerTerms() {
  const response = await api.put(`${cellUrl}/api/cell/tenants/${tenant}/operator-terms`, {
    headers: { Authorization: `Bearer ${token}` },
    data: {
      terms: { version: '2026-12', urls: documentUrls('terms'), accepted: '2026-11' },
      dpa: { version: '2026-11', urls: documentUrls('dpa'), accepted: '2026-11' },
      privacy: { version: '2026-11', urls: documentUrls('privacy') },
    },
  })
  expect(response.status(), await response.text()).toBe(200)
}

/** Expects the shell's header and no acceptance page on `page`. */
async function expectShell(page: Page) {
  await expect(page.getByRole('banner')).toBeVisible()
  await expect(page.getByRole('heading', { name: heading, exact: true })).toHaveCount(0)
}

test('after a newer terms version the administrator gets only the acceptance page, and a member gets the shell', async () => {
  await setNewerTerms()

  // The administrator's first sign-in adds an authenticator, as tenant create's invitation asks.
  const account = await setRealmPassword(tenant, administratorEmail)
  adminPage = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage()
  await adminPage.goto(`${origin}/api/auth/sign-in?returnUrl=/users`)
  await submitPassword(adminPage, administratorEmail, account.password)
  const secret = await addAuthenticator(adminPage)
  administrator = { password: account.password, secret, used: totp(secret) }
  await adminPage.waitForURL(`${origin}/users`)

  // The refusal shows once the cell's next read of the directory sees the newer version.
  await expect
    .poll(async () => (await adminPage.goto(`${origin}/api/users`))?.status(), { timeout: 30_000 })
    .toBe(403)
  const refusal = await adminPage.goto(`${origin}/api/users`)
  expect(await refusal?.json()).toMatchObject({ reason: 'operator-terms-pending' })

  // The first page the administrator opens is the acceptance page, with no shell header and nothing ticked.
  await adminPage.goto(`${origin}/users`)
  await expect(adminPage.getByRole('heading', { name: heading, exact: true })).toBeVisible()
  await expect(adminPage.getByRole('banner')).toHaveCount(0)
  await expect(adminPage.getByRole('checkbox')).not.toBeChecked()
  await expect(adminPage.getByRole('link', { name: text('shell.operatorTerms.termsOfService'), exact: true })).toBeVisible()
  await expect(adminPage.getByRole('link', { name: text('shell.operatorTerms.privacyPolicy'), exact: true })).toBeVisible()
  // Only the terms wait, so the data processing agreement is not named.
  await expect(adminPage.getByRole('link', { name: text('shell.operatorTerms.dpa'), exact: true })).toHaveCount(0)

  // A member of the tenant who is not an administrator gets the shell.
  memberPage = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage()
  await memberPage.goto(signIn)
  await submitPassword(memberPage, member.username, member.password)
  await submitCode(memberPage, await liveTotp(member.secret))
  await memberPage.waitForURL(`${origin}/`)
  await expectShell(memberPage)
})

test('the administrator accepts with the keyboard alone and is not asked again', async () => {
  // Nothing is clicked. Tab reaches the box, Space ticks it, and Tab then reaches Continue, which Enter presses.
  const box = adminPage.getByRole('checkbox')
  await tabTo(adminPage, box)
  await adminPage.keyboard.press('Space')
  await expect(box).toBeChecked()

  const continueButton = adminPage.getByRole('button', { name: text('shell.operatorTerms.continue'), exact: true })
  await tabTo(adminPage, continueButton)
  const saved = adminPage.waitForResponse(
    (response) => response.url().endsWith('/api/me/operator-terms') && response.request().method() === 'POST',
  )
  await adminPage.keyboard.press('Enter')
  expect((await saved).status()).toBe(204)

  // The page reloads and the shell takes its place. The administrator's other calls are allowed now.
  await expectShell(adminPage)
  expect((await adminPage.goto(`${origin}/api/users`))?.status()).toBe(200)
  await adminPage.goto(`${origin}/`)
  await adminPage.reload()
  await expectShell(adminPage)

  // A new sign-in in a fresh browser context shows the shell too, with the password and a different code.
  const freshPage = await (await browser.newContext({ ignoreHTTPSErrors: true })).newPage()
  await freshPage.goto(signIn)
  await submitPassword(freshPage, administratorEmail, administrator.password)
  await submitCode(freshPage, await nextTotp(administrator.secret, administrator.used))
  await freshPage.waitForURL(`${origin}/`)
  await expectShell(freshPage)

  // The member's page is still the shell after the acceptance.
  await memberPage.reload()
  await expectShell(memberPage)

  // The provisioning read lists one acceptance, of the terms with the new version and the privacy version that was sent.
  const read = await api.get(`${cellUrl}/api/cell/tenants/${tenant}/operator-terms/acceptances`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  expect(read.status()).toBe(200)
  const { items } = (await read.json()) as { items: { document: string; version: string; privacyVersion: string }[] }
  expect(items).toHaveLength(1)
  expect(items[0]).toMatchObject({ document: 'terms', version: '2026-12', privacyVersion: '2026-11' })
})
