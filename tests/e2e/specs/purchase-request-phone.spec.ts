import { expect, test } from '../test'
import type { Page } from '@playwright/test'
import { waitForDialog } from '../dialogs'
import { expectShown, fieldLabel, fieldValue } from '../fields'
import { movedLinesClear, noSideways, phoneWidth } from '../phone'
import { applicationText } from '../picker-labels'
import { pickOption } from '../select'
import { purchaseRequests } from '../server-settings'
import { sessionFile } from '../sessions'
import { text } from '../texts'

// requester saves a new request as a draft, because the requester may write only draft and returned requests.
test.use({ storageState: sessionFile('requester'), viewport: { width: phoneWidth, height: 812 } })

/** Opens the lookup of the reference field `field`, labelled `label`, and picks the row named `name`. */
async function choose(page: Page, field: string, label: string, name: string) {
  await page.getByTestId(`reference-${field}`).getByRole('button', { name: text('shell.form.choose'), exact: true }).click()
  const dialog = await waitForDialog(page)
  await dialog.getByRole('row', { name: new RegExp(name) }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByLabel(fieldLabel(label))).toHaveValue(name)
}

/** Opens a select and picks the option with the given value. */
async function select(page: Page, label: string, value: string) {
  await pickOption(page.getByRole('combobox', { name: label, exact: true }), value)
}

test('a purchase request is created and reopened at phone width, without the page scrolling sideways', async ({
  page,
}) => {
  const title = `Phone ${Date.now()}-${test.info().retry}`
  const titleLabel = await applicationText(purchaseRequests, 'purchaseRequest.title')
  const statusLabel = await applicationText(purchaseRequests, 'purchaseRequest.status')
  const newLabel = await applicationText(purchaseRequests, 'actions.new')
  const cell = (label: string) => page.getByLabel(fieldLabel(label))
  await page.goto('/purchasing/purchaserequests?pageSize=100&sort=-title')

  await expect(page.getByRole('table').first()).toBeVisible()
  await noSideways(page)

  // The shell's navigation sits behind a Menu button that the keyboard opens and closes.
  const menu = page.getByRole('button', { name: text('shell.navigation.menu'), exact: true })
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
  await menu.focus()
  await page.keyboard.press('Enter')
  await expect(menu).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('link', { name: 'Suppliers', exact: true })).toBeVisible()
  await noSideways(page)
  await page.keyboard.press('Escape')
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('link', { name: 'Suppliers', exact: true })).toBeHidden()
  await expect(menu).toBeFocused()

  await page.getByRole('button', { name: newLabel, exact: true }).click()
  await expect(page).toHaveURL(/\/purchasing\/purchaserequestform\/new$/)
  await page.getByRole('textbox', { name: titleLabel, exact: true }).fill(title)
  await choose(page, 'department', 'Department', 'Finance')
  await select(page, statusLabel, 'draft')
  await page.getByRole('button', { name: text('shell.form.addRow'), exact: true }).click()
  await cell('Description 1').fill('Paper')
  await cell('Quantity 1').fill('2')
  await cell('Unit price 1').fill('10')
  await noSideways(page)
  await page.getByRole('button', { name: text('shell.studio.save'), exact: true }).click()

  // The title is the link that opens the row. This table has no other row actions, so there is no Actions menu.
  await expect(page).toHaveURL(/\/purchasing\/purchaserequests\?pageSize=100&sort=-title$/)
  const row = page.getByRole('row', { name: new RegExp(`${title} `) })
  // The columns that do not fit the phone's width moved under their row, which the page still holds without scrolling.
  await expect(row.locator('[data-moved-cells]')).toBeVisible()
  await noSideways(page)
  await movedLinesClear(page)
  await row.getByRole('link', { name: title, exact: true }).click()
  await expect(page.getByRole('textbox', { name: titleLabel, exact: true })).toHaveValue(title)
  await expectShown(fieldValue(page, 'totalAmount'), '20.00')
  await noSideways(page)
})
