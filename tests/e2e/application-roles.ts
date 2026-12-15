import type { Page } from '@playwright/test'
import { expect } from './test'
import { waitForDialog } from './dialogs'
import { text } from './texts'

/**
 * Gives the user with `email` the `role` of the application `application`, on the users page of the site at `origin`. The
 * spec that signs an administrator in and the spec that gives a person their roles both use it, so each role is given the
 * same way.
 */
export async function giveApplicationRole(page: Page, origin: string, email: string, application: string, role: string) {
  const give = text('shell.users.roles.give')
  await page.goto(`${origin}/users`)
  const main = page.getByRole('main')
  await main.getByRole('searchbox', { name: text('shell.table.search'), exact: true }).fill(email)
  await page.keyboard.press('Enter')
  await main.getByRole('row').filter({ hasText: email }).getByRole('link', { name: email, exact: true }).click()

  const section = page.getByTestId('user-roles').getByRole('region', { name: application, exact: true })
  const userRole = section.getByTestId('user-role').filter({ hasText: role })
  await userRole.getByRole('button', { name: give, exact: true }).click()
  const dialog = await waitForDialog(page, text('shell.users.roles.confirmGive'))
  await expect(dialog).toContainText(`${text('shell.users.roles.role')}: ${role}`)
  await dialog.getByRole('button', { name: give, exact: true }).click()
  await expect(userRole.getByText(text('shell.users.roles.given'), { exact: true })).toBeVisible()
}
