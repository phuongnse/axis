import { expect, type Locator } from '@playwright/test'
import { text } from './texts'

/**
 * Chooses the action `name` of a table row that folds its actions into the "…" Actions menu, see
 * docs/reference/tables.md#tables. An author's action on a table widget, such as View or Submit for approval, has no
 * icon, so its row holds it in a menu even when it is the only one. The menu closes once its entry is chosen.
 */
export async function chooseRowAction(row: Locator, name: string) {
  const actions = text('shell.table.rowActions')
  await row.getByRole('button', { name: actions, exact: true }).click()
  await row.page().getByRole('menu', { name: actions, exact: true }).getByRole('menuitem', { name, exact: true }).click()
  await expect(row.page().getByRole('menu', { name: actions, exact: true })).toHaveCount(0)
}
