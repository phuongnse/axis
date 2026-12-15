import { randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { giveApplicationRole } from './application-roles'
import { fieldLabel } from './fields'
import { addAuthenticator, signInUsername, submitCode, submitPassword } from './keycloak'
import { emailTextTo } from './mailpit'
import { applicationText } from './picker-labels'
import { pickOption } from './select'
import { approvalsModule } from './server-settings'
import { waitForOneOf } from './states'
import { expect } from './test'
import { signInText, signUpPageText, text } from './texts'
import { nextTotp, totp } from './totp'

// The steps that the sign-up journey and the billing journey share: a person signs up from the Approvals application on a
// control plane that is connected to a cell, accepts the invitation of the tenant that the cell creates and builds a
// request type. Each spec starts its own control plane and cell, see docs/testing-e2e-stack.md.

/**
 * Signs up from the Approvals application at `controlPlaneUrl` as `address` with the business name `businessName`, and
 * confirms from the email in Mailpit. The page ends on the sign-up's progress page.
 */
export async function signUpAndConfirm(page: Page, controlPlaneUrl: string, address: string, businessName: string) {
  await page.goto(`${controlPlaneUrl}/sign-up`)
  await page.getByRole('textbox', { name: signUpPageText('signUp.fullName'), exact: true }).fill('Ana Nguyen')
  await page.getByRole('textbox', { name: signUpPageText('signUp.email'), exact: true }).fill(address)
  await page.getByRole('textbox', { name: signUpPageText('signUp.businessName'), exact: true }).fill(businessName)
  // The radio's name holds the application's description, so a pattern matches the title.
  await page
    .getByRole('radiogroup', { name: signUpPageText('signUp.startFrom'), exact: true })
    .getByRole('radio', { name: /^Approvals/ })
    .check()
  await page.getByRole('checkbox').check()
  await expect(page.getByText(signUpPageText('signUp.subdomain.free'), { exact: true })).toBeVisible()
  await page.getByRole('button', { name: signUpPageText('signUp.submit'), exact: true }).click()
  await expect(page.getByRole('heading', { name: signUpPageText('signUp.inbox.title'), exact: true })).toBeVisible()

  const link = /https?:\/\/\S+\/sign-up\/verify#[A-Za-z0-9_-]{43}/.exec(await emailTextTo(address))?.[0]
  expect(link, 'the confirm email holds the link of the verify page').toBeTruthy()
  await page.goto(link!)
  await expect(page.getByRole('heading', { name: signUpPageText('signUp.verify.title'), exact: true })).toBeVisible()
  await page.getByRole('button', { name: signUpPageText('signUp.verify.confirm'), exact: true }).click()
}

/**
 * Takes the invitation that the tenant's creation sent to `email`: it sets a password and an authenticator at the identity
 * provider and signs in on the tenant at `origin`, where the shell's banner shows.
 */
export async function acceptInvitation(page: Page, origin: string, email: string) {
  // The invitation is the newest email with the identity provider's action link, which the tenant's creation sent.
  const link = /https?:\/\/[^\s<>"]*login-actions\/action-token[^\s<>"]*/.exec(
    await emailTextTo(email, { matching: /login-actions\/action-token/ }),
  )?.[0]
  expect(link, 'the invitation holds the action link of the identity provider').toBeTruthy()
  await page.goto(link!)
  await page.getByRole('link', { name: signInText('axisProceed'), exact: true }).click()

  // The identity provider asks for a password and an authenticator, in an order that it picks, so each page is taken when it shows.
  const password = `Journey-${randomBytes(9).toString('base64url')}-9a`
  let secret: string | undefined
  let used: string | undefined
  for (let step = 0; step < 2; step++) {
    const passwordField = page.locator('#root input[name="password-new"]')
    const deviceName = page.getByLabel(signInText('axisDeviceName'), { exact: true })
    if ((await waitForOneOf({ password: passwordField, authenticator: deviceName })) === 'password') {
      await page.getByLabel(signInText('axisNewPassword'), { exact: true }).fill(password)
      await page.getByLabel(signInText('axisConfirmPassword'), { exact: true }).fill(password)
      await page.getByRole('button', { name: signInText('axisSetPassword'), exact: true }).click()
      // The password page can still show after Set password, so the next step waits until it has gone.
      await expect(passwordField).toBeHidden()
    } else {
      secret = await addAuthenticator(page)
      used = totp(secret)
      await expect(deviceName).toBeHidden()
    }
  }
  expect(secret, 'the invitation asked for an authenticator').toBeTruthy()

  // The identity provider may keep the session of the invitation, so the sign-in form shows only when it does not.
  await page.goto(`${origin}/api/auth/sign-in?returnUrl=/`)
  if ((await waitForOneOf({ signIn: signInUsername(page), shell: page.getByRole('banner') }, { timeout: 60_000 })) === 'signIn') {
    await submitPassword(page, email, password)
    await submitCode(page, await nextTotp(secret!, used!))
  }
  await page.waitForURL(`${origin}/`)
  await expect(page.getByRole('banner')).toBeVisible()
}

/**
 * As the first administrator of the tenant at `origin`, gives `email` the Approvals roles `admin` and `employee` on the
 * users page, and creates the request type `name` with the code `code`, whose one step goes to the department head.
 */
export async function addRequestType(page: Page, origin: string, email: string, name: string, code: string) {
  await giveApplicationRole(page, origin, email, 'Approvals', 'admin')
  await giveApplicationRole(page, origin, email, 'Approvals', 'employee')

  await page.goto(`${origin}/approvals/approvals/requesttypes`)
  await page
    .getByRole('button', { name: await applicationText(approvalsModule, 'approvals.actions.new'), exact: true })
    .click()
  await expect(page).toHaveURL(/\/approvals\/approvals\/requesttypeform\/new$/)
  await page
    .getByRole('textbox', { name: await applicationText(approvalsModule, 'approvals.requestType.name'), exact: true })
    .fill(name)
  await page.getByRole('textbox', { name: 'Code', exact: true }).fill(code)
  await page.getByRole('button', { name: text('shell.form.addRow'), exact: true }).click()
  await page.getByLabel(fieldLabel('Sequence 1')).fill('1')
  // A new tenant has no employee record, so the department head step routes the request to an administrator.
  await pickOption(page.getByRole('combobox', { name: 'Approver 1', exact: true }), 'Department head')
  await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()
  await expect(page).toHaveURL(/\/approvals\/approvals\/requesttypes$/)
  await expect(page.getByRole('row', { name: new RegExp(name) })).toBeVisible()
}
