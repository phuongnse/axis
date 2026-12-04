import { expect, test } from '../test'
import type { Page } from '@playwright/test'
import { logInAtKeycloak } from '../keycloak'
import { text } from '../texts'

// The account menu opens the sessions screen, where a person ends another of their own sessions. The test
// signs in as the employee in two fresh browser contexts, because the saved sessions of the other specs must stay alive.
// The sign-in at Keycloak is at most 5 minutes old, so the screen allows ending sessions. The test waits for the
// account page to finish drawing before it ends the session.

/** Signs in as the employee on the Keycloak login page at once from the home page. */
async function signInAsEmployee(page: Page) {
  await page.goto('/')
  await logInAtKeycloak(page, 'employee')
  await expect(page.getByRole('banner').getByRole('button', { name: 'Employee User', exact: true })).toBeVisible()
}

test('a person ends another session of their own from the sessions screen, and that browser shows the sign-in prompt', async ({
  browser,
  baseURL,
}) => {
  const contextA = await browser.newContext({ baseURL })
  const contextB = await browser.newContext({ baseURL })
  try {
    const pageA = await contextA.newPage()
    const pageB = await contextB.newPage()
    await signInAsEmployee(pageA)
    await signInAsEmployee(pageB)

    const listed = await pageB.request.get('/api/me/sessions')
    expect(listed.status()).toBe(200)
    const sessionsOfB = (await listed.json()) as { sessions: { id: string; current: boolean }[] }
    const idOfB = sessionsOfB.sessions.find((session) => session.current)?.id
    expect(idOfB).toBeTruthy()

    await pageA.getByRole('banner').getByRole('button', { name: 'Employee User', exact: true }).click()
    await pageA.getByRole('menuitem', { name: text('shell.account.title'), exact: true }).click()
    await expect(pageA).toHaveURL(`${baseURL}/account`)

    const row = pageA.locator(`tr[data-row-key="${idOfB}"]`)
    await expect(row).toBeVisible()
    // The Change password part arrives after the sessions table and pushes it down the page.
    await expect(pageA.getByRole('button', { name: text('shell.account.password.change'), exact: true })).toBeVisible()
    // The click can be lost while the page still moves, so it is made again until the row is gone.
    await expect(async () => {
      if ((await row.count()) === 0) return
      await row.getByRole('button', { name: text('shell.account.sessions.end'), exact: true }).click({ timeout: 2_000 })
      await expect(row).toHaveCount(0, { timeout: 3_000 })
    }).toPass({ timeout: 20_000 })

    await pageB.goto('/account')
    await expect(pageB.getByTestId('sign-in-prompt')).toBeVisible()
  } finally {
    await contextA.close()
    await contextB.close()
  }
})
