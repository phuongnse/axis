import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

/** How long a field waits for the designer to load, as `slow` in the Studio tests. */
const wait = { timeout: 5000 }

/** Finds the row of field `index` in the Fields table, once it is drawn. */
function entityFieldRow(index: number): Promise<HTMLElement> {
  return screen.findByTestId(`studio-field-/fields/${index}`, {}, wait)
}

/**
 * The name of a field's row, the first link or button of its first cell, which opens the field drawer. A field with no
 * name shows a button, and any other field shows a link to its drawer.
 */
function entityFieldLink(row: HTMLElement): HTMLElement {
  return within(row).getAllByRole('cell')[0].querySelector<HTMLElement>('a, button')!
}

/** Makes field `index` ready to edit: clicks its name in the Fields table and returns the field drawer's dialog. */
export async function openEntityField(index: number): Promise<HTMLElement> {
  await userEvent.click(entityFieldLink(await entityFieldRow(index)))
  return (await screen.findByTestId('studio-field-drawer', {}, wait)).closest('[role="dialog"]') as HTMLElement
}

/** The name of each field in the Fields table, in order, read from the link in each row's first cell. */
export function entityFieldNames(): string[] {
  return screen.getAllByTestId(/^studio-field-\/fields\/\d+$/).map((row) => entityFieldLink(row).textContent ?? '')
}

/** Finds the icon button `action` in the row of field `index`, unclicked. Its name is its tooltip. */
export async function entityFieldButton(
  index: number,
  action: 'Move up' | 'Move down' | 'Delete',
): Promise<HTMLElement> {
  return within(await entityFieldRow(index)).getByRole('button', { name: action })
}

/** Clicks `action`, an icon button in the row of field `index`. */
export async function entityFieldAction(index: number, action: 'Move up' | 'Move down' | 'Delete'): Promise<void> {
  await userEvent.click(await entityFieldButton(index, action))
}

/** Clicks Add field. */
export async function addEntityField(): Promise<void> {
  await userEvent.click(await screen.findByRole('button', { name: 'Add field' }, wait))
}
