import type { Page } from '@playwright/test'
import { expect, test } from '../test'
import { runAdmin } from '../admin-tool'
import { cellSettings, startCell } from '../cell'
import { startControlPlane, startTokenProxy } from '../control-plane'
import { tenantHttpsPort } from '../directory-server'
import { emailTextTo } from '../mailpit'

// The sign-up journey: a person signs up from the approvals application on a control plane that is connected to a real
// cell, and the cell creates the tenant through the provisioning API, so the progress page reaches ready with no SQL
// change. The spec starts its own control plane, because the shared one has no cell, see docs/testing.md. The tests
// share the cell and the control plane, so they run in order.
test.describe.configure({ mode: 'serial' })

let cell: Awaited<ReturnType<typeof startCell>>
let proxy: Awaited<ReturnType<typeof startTokenProxy>> | undefined
let controlPlane: Awaited<ReturnType<typeof startControlPlane>> | undefined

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

/** Signs up from the Approvals application with a new email and business name, and confirms from the email in Mailpit. */
async function signUpAndConfirm(page: Page, stamp: number) {
  const email = `journey-${stamp}@example.com`
  await page.goto(`${controlPlane!.url}/sign-up`)
  await page.getByRole('textbox', { name: 'Full name', exact: true }).fill('Ana Nguyen')
  await page.getByRole('textbox', { name: 'Work email', exact: true }).fill(email)
  await page.getByRole('textbox', { name: 'Business name', exact: true }).fill(`E2E Journey ${stamp}`)
  // The radio's name holds the application's description, so a pattern matches the title.
  await page.getByRole('radiogroup', { name: 'Start from', exact: true }).getByRole('radio', { name: /^Approvals/ }).check()
  await page.getByRole('checkbox').check()
  await expect(page.getByText('This subdomain is free.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Sign up', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Check your inbox', exact: true })).toBeVisible()

  const link = /https?:\/\/\S+\/sign-up\/verify#[A-Za-z0-9_-]{43}/.exec(await emailTextTo(email))?.[0]
  expect(link, 'the confirm email holds the link of the verify page').toBeTruthy()
  await page.goto(link!)
  await expect(page.getByRole('heading', { name: 'Confirm your sign-up', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
}

test('a person signs up from Approvals, the cell creates the tenant, and its host answers on the cell', async () => {
  test.setTimeout(600_000)
  const stamp = Date.now()
  const subdomain = `e2e-journey-${stamp}`
  // The cell's browser maps every *.localhost host on port 443 to the cell, and the control plane's address is plain
  // http on 127.0.0.1, so one page does both.
  const page = await (await cell.browser.newContext({ ignoreHTTPSErrors: true })).newPage()

  await signUpAndConfirm(page, stamp)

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
