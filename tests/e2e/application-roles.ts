import type { Page } from '@playwright/test'
import { expect } from './test'
import { waitForDialog } from './dialogs'

/**
 * Gives the user with `email` the `role` of the application `application`, on the users page of the site at `origin`. The
 * spec that signs an administrator in and the spec that gives a person their roles both use it, so each role is given the
 * same way.
 */
export async function giveApplicationRole(page: Page, origin: string, email: string, application: string, role: string) {
  await page.goto(`${origin}/users`)
  const main = page.getByRole('main')
  await main.getByRole('searchbox', { name: 'Search', exact: true }).fill(email)
  await page.keyboard.press('Enter')
  await main.getByRole('row').filter({ hasText: email }).getByRole('link').click()

  const section = page.getByTestId('user-roles').getByRole('region', { name: application, exact: true })
  const userRole = section.getByTestId('user-role').filter({ hasText: role })
  await userRole.getByRole('button', { name: 'Give', exact: true }).click()
  const dialog = await waitForDialog(page, 'Give this role?')
  await expect(dialog).toContainText(`Role: ${role}`)
  await dialog.getByRole('button', { name: 'Give', exact: true }).click()
  await expect(userRole.getByText('Given', { exact: true })).toBeVisible()
}
