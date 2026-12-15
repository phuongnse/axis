import { expect, type Page } from '@playwright/test'
import { confirmDialog, waitForDialog } from './dialogs'
import { addAuthenticator, submitCode, submitPassword } from './keycloak'
import { pickOption } from './select'
import { text } from './texts'
import type { RealmAccount } from './tenant-realm'
import { liveTotp } from './totp'

/** The keys of the package languages, as the Language list of the New package dialog draws them. */
export type PackageLanguage =
  | 'shell.studio.packages.language.csharp'
  | 'shell.studio.packages.language.node'
  | 'shell.studio.packages.language.python'

// The steps that the Studio package specs share: the sign-ins, the switch and roles of a tenant, and a new application
// and package. See the new package spec and the package run spec in docs/testing-e2e-stack.md.

/** Signs `account` in on the tenant's `host` with its password and a code, and waits for the tenant's home. */
export async function signInWithCode(page: Page, host: string, account: RealmAccount) {
  await page.goto(`https://${host}/api/auth/sign-in?returnUrl=/`)
  await submitPassword(page, account.username, account.password)
  await submitCode(page, await liveTotp(account.secret))
  await page.waitForURL(`https://${host}/`)
}

/** Signs the first administrator of the tenant's `host` in with its password, and adds the authenticator for its codes. */
export async function signInAdministrator(page: Page, host: string, account: { username: string; password: string }) {
  await page.goto(`https://${host}/api/auth/sign-in?returnUrl=/`)
  await submitPassword(page, account.username, account.password)
  await addAuthenticator(page)
  await page.waitForURL(`https://${host}/`)
}

/** Whether `GET /api/me` in `page` says the signed-in person may write application packages. */
export function studioDeveloper(page: Page): Promise<boolean> {
  return page.evaluate(async () => (await (await fetch('/api/me')).json()).studioDeveloper as boolean)
}

/** Turns on application packages for the tenant on `host`, from the users page of its administrator, and waits until it says so. */
export async function turnOnApplicationPackages(administratorPage: Page, host: string) {
  await administratorPage.goto(`https://${host}/users?section=ai-and-packages`)
  const switchSection = administratorPage.getByRole('region', {
    name: text('shell.users.applicationPackages.title'),
    exact: true,
  })
  await switchSection.getByRole('button', { name: text('shell.users.applicationPackages.turnOn'), exact: true }).click()
  await confirmDialog(administratorPage, text('shell.users.applicationPackages.turnOn.ok'))
  await expect(switchSection.getByText(text('shell.users.applicationPackages.state.on'), { exact: true })).toBeVisible()
}

/** Gives the user `userId` of the tenant on `host` each role in `roles` in the Platform region, and waits until each reads Given. */
export async function giveRoles(administratorPage: Page, host: string, userId: string, roles: string[]) {
  await administratorPage.goto(`https://${host}/users/${userId}`)
  const platform = administratorPage
    .getByTestId('user-roles')
    .getByRole('region', { name: text('shell.users.roles.platform'), exact: true })
  for (const role of roles) {
    const row = platform.getByTestId('user-role').filter({ has: administratorPage.getByText(role, { exact: true }) })
    await row.getByRole('button', { name: text('shell.users.roles.give'), exact: true }).click()
    await confirmDialog(administratorPage, text('shell.users.roles.give'))
    await expect(row.getByText(text('shell.users.roles.given'), { exact: true })).toBeVisible()
  }
}

/** Makes the application `name` from the New application… button of the Studio on `host`, and expects it open. */
export async function newApplication(page: Page, host: string, name: string) {
  await page.goto(`https://${host}/studio`)
  await page.getByRole('button', { name: text('shell.studio.newApplication.button'), exact: true }).click()
  const dialog = await waitForDialog(page)
  await dialog.getByRole('textbox', { name: text('shell.studio.newApplication.name'), exact: true }).fill(name)
  await dialog.getByRole('button', { name: text('shell.studio.newApplication.create'), exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`app=${name}$`))
}

/**
 * Makes the package `id` in `language` in the open application, from its Packages view, and returns once the dialog
 * closes.
 * `language` is the key of its option in the Language list, such as `shell.studio.packages.language.node`.
 */
export async function newPackage(page: Page, id: string, language: PackageLanguage) {
  await page
    .getByRole('navigation', { name: text('shell.navigation.menu'), exact: true })
    .getByRole('link', { name: text('shell.studio.nav.packages'), exact: true })
    .click()
  await expect(page).toHaveURL(/[?&]view=packages(&|$)/)

  await page.getByRole('button', { name: text('shell.studio.newPackage.button'), exact: true }).click()
  const dialog = await waitForDialog(page, text('shell.studio.newPackage.title'))
  await dialog.getByRole('textbox', { name: text('shell.studio.newPackage.id'), exact: true }).fill(id)
  await pickOption(
    dialog.getByRole('combobox', { name: text('shell.studio.newPackage.language'), exact: true }),
    text(language),
  )
  await dialog.getByRole('button', { name: text('shell.studio.newResource.create'), exact: true }).click()
  // The dialog closes once the last file is written, so the package is complete by then.
  await expect(dialog).toBeHidden({ timeout: 30_000 })
}
