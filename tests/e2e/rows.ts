import { expect, type Locator } from '@playwright/test'

/**
 * Chooses the action `name` of a table row that folds its actions into the "…" Actions menu, see
 * docs/reference/tables.md#tables. An author's action on a table widget, such as View or Submit for approval, has no
 * icon, so its row holds it in a menu even when it is the only one. The menu closes once its entry is chosen.
 */
export async function chooseRowAction(row: Locator, name: string) {
  await row.getByRole('button', { name: 'Actions', exact: true }).click()
  await row.page().getByRole('menu', { name: 'Actions', exact: true }).getByRole('menuitem', { name, exact: true }).click()
  await expect(row.page().getByRole('menu', { name: 'Actions', exact: true })).toHaveCount(0)
}
