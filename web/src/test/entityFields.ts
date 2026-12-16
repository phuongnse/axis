import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect } from 'vitest'
import { text } from './texts'

/**
 * Waits until the Fields table's drag code has loaded. The table draws its rows again when that code arrives, so a click
 * on a row drawn before it would reach a row that is gone. Until then each handle is off, with the name Drag to reorder.
 * A read-only table has no handles.
 */
export async function entityFieldsReady(): Promise<void> {
  // A query by attribute, not by role: this runs for every row a test opens, and a role query is slow in jsdom.
  const loading = `button[aria-label="${text('shell.table.dragToReorder')}"]:disabled`
  await waitFor(() => expect(document.querySelector(loading)).toBeNull())
}

/** Finds the row of field `index` in the Fields table, once it is drawn and the table's drag code has loaded. */
async function entityFieldRow(index: number): Promise<HTMLElement> {
  await screen.findByTestId(`studio-field-/fields/${index}`)
  await entityFieldsReady()
  return screen.findByTestId(`studio-field-/fields/${index}`)
}

/**
 * The name of a field's row, the link or button in its name cell, which opens the field drawer. A field with no name
 * shows a button, and any other field shows a link to its drawer. The row's first cell holds the drag handle, so the
 * name is found by its mark.
 */
export function entityFieldLink(row: HTMLElement): HTMLElement {
  return row.querySelector<HTMLElement>('[data-field-name] :is(a, button)')!
}

/** Makes field `index` ready to edit: clicks its name in the Fields table and returns the field's side panel. */
export async function openEntityField(index: number): Promise<HTMLElement> {
  await userEvent.click(entityFieldLink(await entityFieldRow(index)))
  return (await screen.findByTestId('studio-field-drawer')).closest('aside') as HTMLElement
}

/**
 * The part titled `title` of the field panel `panel`: a region named by its level-three heading, see
 * docs/reference/entity-designer.md#the-drawer-and-its-groups.
 */
export function fieldPanelPart(panel: HTMLElement, title: string): HTMLElement {
  const region = within(panel).getByRole('region', { name: title })
  expect(within(region).getByRole('heading', { level: 3, name: title })).toBeInTheDocument()
  return region
}

/**
 * Opens the part Search and privacy of the field panel `panel`, which starts folded, and returns `panel`. A panel with no
 * such part, or with it open, is left as it is.
 */
export async function openSearchPrivacy(panel: HTMLElement): Promise<HTMLElement> {
  const title = text('shell.studio.field.entity.fields.group.searchPrivacy')
  const show = within(panel).queryByRole('button', { name: text('shell.section.show', { title }) })
  if (show !== null) {
    await userEvent.click(show)
  }
  return panel
}

/**
 * Clicks `action`, a button of the open field panel's bar, and waits until the panel is gone. A new field's panel has Add
 * field in place of Done. Cancel asks first when the panel holds typed changes, so when its confirm dialog shows, this
 * clicks Discard in it.
 */
async function finishEntityField(action: 'shell.sidePanel.done' | 'shell.sidePanel.cancel'): Promise<void> {
  const panel = (await screen.findByTestId('studio-field-drawer')).closest('aside') as HTMLElement
  const main =
    action === 'shell.sidePanel.done'
      ? (within(panel).queryByRole('button', { name: text(action) }) ??
        within(panel).getByRole('button', { name: text('shell.studio.entity.addField') }))
      : within(panel).getByRole('button', { name: text(action) })
  await userEvent.click(main)
  const dialog = screen.queryByRole('dialog')
  if (dialog !== null) {
    expect(dialog).toHaveTextContent(text('shell.sidePanel.discardTitle'))
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.sidePanel.discard') }))
  }
  await waitFor(() => expect(screen.queryByTestId('studio-field-drawer')).toBeNull())
}

/**
 * Clicks Done in the open field panel, or Add field in a new field's, which puts the held edits into the draft, and waits
 * until the panel closes.
 */
export const doneEntityField = () => finishEntityField('shell.sidePanel.done')

/**
 * Clicks Cancel in the open field panel, and waits until the panel closes. With held edits, the confirm dialog asks first,
 * and this answers Discard, which drops them.
 */
export const cancelEntityField = () => finishEntityField('shell.sidePanel.cancel')

/** The name of each field in the Fields table, in order, read from the link in each row's name cell. */
export function entityFieldNames(): string[] {
  return screen.getAllByTestId(/^studio-field-\/fields\/\d+$/).map((row) => entityFieldLink(row).textContent ?? '')
}

/** Finds the icon button `action` in the row of field `index`, unclicked. Its name is its tooltip. */
export async function entityFieldButton(index: number, action: string): Promise<HTMLElement> {
  return within(await entityFieldRow(index)).getByRole('button', { name: action })
}

/** Clicks `action`, an icon button in the row of field `index`. */
export async function entityFieldAction(index: number, action: string): Promise<void> {
  await userEvent.click(await entityFieldButton(index, action))
}

/**
 * Clicks Add field on the Fields table's toolbar, never the one in a new field's panel, and returns the New field panel,
 * which has no row yet.
 */
export async function addEntityField(): Promise<HTMLElement> {
  const toolbar = await screen.findByTestId('studio-field-/fields')
  await userEvent.click(within(toolbar).getByRole('button', { name: text('shell.studio.entity.addField') }))
  return screen.findByRole('complementary', { name: text('shell.studio.entity.newField') })
}
