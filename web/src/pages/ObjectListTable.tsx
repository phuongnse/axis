import { Flex } from 'antd'
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { AxisButton } from '../platform/AxisButton'
import { AxisTable, type AxisColumn, type ColumnKind } from '../platform/AxisTable'
import { HeadingAction } from '../platform/HeadingAction'
import { HeadingActionSlot } from '../platform/headingActionSlot'
import { InPlaceLink } from '../platform/InPlaceLink'
import { ItemPanel } from '../platform/ItemPanel'
import { PartBoundary } from '../platform/SectionParts'
import { withStudioItem } from '../platform/studioAddress'
import { useText } from '../platform/texts'
import type { ChangeHandler } from './SchemaForm'
import { useItemEditing } from './useItemEditing'

/** A column of the list: one property of the item, named by its field text. */
export interface ObjectListColumn {
  /** The item's property. */
  key: string
  /** Its field text. */
  title: string
  kind: ColumnKind
  /** What the cell shows, such as a label or a nested list in words. Without it the cell shows the raw value. */
  render?: (item: Record<string, unknown>) => ReactNode
}

type Item = Record<string, unknown>

interface Row {
  key: string
  index: number
  item: Item
}

function isEmpty(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    value === '' ||
    (Array.isArray(value) && value.length === 0) ||
    (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)
  )
}

// JSON Schema's `required` asks only that the property is present, so an empty list or object is a value.
function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && !(typeof value === 'string' && value.trim() === '')
}

/**
 * The table and side panel of a list of objects, see docs/reference/studio-resource-form.md#lists-of-objects. The table
 * leaves out a column that is empty on every row, except the first, which is a real link to the item's address,
 * `&item=<pointer of the item>`, such as `&item=/modules/0`. A plain click on it and Add… open an `ItemPanel` that edits a
 * copy of the item, so nothing changes until Done, which writes the copy with one change. Cancel and the close button drop
 * the copy, asking first when it holds edits. Remove writes `undefined` at the item's index. The caller draws the
 * panel's fields, so the component knows no JSON Schema.
 *
 * The address follows the panel, see docs/reference/studio.md#route-and-address. Opening and closing an item add a history
 * entry, so Back closes the panel, and an address that names an item opens it again on reload. A write is made when the
 * item differs from this list's last write, even if the committed address already matches. So an address still on its way
 * cannot reopen a closed panel. An `item` of this list that no row has is dropped with a replace. A new item has no
 * address, so Add… writes none. The address names at most one open item, so another list's `item` closes this list's
 * panel. Removing the open item's row closes its panel, and removing a row above it moves the panel to the item's new
 * index.
 *
 * Done stays on. A click on it with a required field empty shows the field's message, focuses the first such field and
 * keeps the panel open, see docs/reference/actions-and-controls.md#fields. `PartBoundary` keeps a nested list's Add…
 * inside the panel.
 * Add… is the list's main action. It is drawn through `HeadingAction` on the heading row of the section or field group that
 * holds the list, or on the table's toolbar where no heading row is its own, see
 * docs/reference/studio-resource-form.md#lists-of-objects.
 */
export function ObjectListTable({
  pointer,
  items,
  columns,
  itemName,
  required,
  newItem,
  fields,
  onChange,
  onDone,
  onCancel,
  holding = false,
  firstCellMark,
  testId,
}: {
  /** The JSON Pointer of the list. */
  pointer: string
  items: Item[]
  columns: ObjectListColumn[]
  /** The item's name in the panel's title and in Add…, such as "module". */
  itemName: string
  /** The property names the item must have a value for, which a click on Done checks. */
  required: string[]
  newItem: () => Item
  /**
   * Draws the panel's fields on the copy, for the item at `index`, or `items.length` for Add. Its `change` takes a pointer
   * relative to the item. `problem(name)` is the message of a required property that is empty after a click on Done, or
   * `null`. The caller passes it as the `error` of the property's field, which marks the input in error.
   */
  fields: (copy: Item, change: ChangeHandler, index: number, problem: (name: string) => string | null) => ReactNode
  onChange: ChangeHandler
  /** Called right after Done writes the item, in the same event, so the caller can write what it held for the copy. */
  onDone?: () => void
  /** Called when the panel closes without Done, so the caller can drop what it held for the copy. */
  onCancel?: () => void
  /** Whether the caller holds edits made outside the copy, such as label texts, so Cancel asks before it drops them. */
  holding?: boolean
  /** What the first cell of row `index` shows after its link, such as a layer's tag. */
  firstCellMark?: (index: number) => ReactNode
  testId?: string
}) {
  const t = useText()
  // The heading row of the part or field group that holds the list, or null where no heading row is its own.
  const headingSlot = useContext(HeadingActionSlot)
  const named = (text: string) => text.replace('{name}', itemName)
  const { editing, shownProblems, openAdd, openEdit, moveTo, change, done, cancel } = useItemEditing<Item>({
    items,
    newItem,
    problems: (copy) => required.filter((name) => !hasValue(copy[name])),
    put: (index, copy) =>
      onChange(index === null ? pointer : `${pointer}/${index}`, index === null ? [...items, copy] : copy),
    onPut: onDone,
    onDrop: onCancel,
  })

  const [searchParams, setSearchParams] = useSearchParams()
  const addressed = searchParams.get('item')
  const itemPattern = useMemo(
    () => new RegExp(`^${pointer.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/(\\d+)$`),
    [pointer],
  )
  // What the handlers read when they run, so they stay the same between draws.
  const latest = useRef({ searchParams, setSearchParams, items, editing, openEdit, cancel, onCancel })
  useLayoutEffect(() => {
    latest.current = { searchParams, setSearchParams, items, editing, openEdit, cancel, onCancel }
  })
  // The `item` that the address holds, as this list last wrote it or followed it.
  const written = useRef<string | null | undefined>(undefined)

  const write = useCallback((name: string | null, replace: boolean) => {
    const { searchParams: current, setSearchParams: set } = latest.current
    const previous = written.current
    written.current = name
    const next = withStudioItem(current, name === null ? null : { part: 'item', name })
    // The committed address can still lack this list's last write, so a write that changes the item is made even when
    // `next` equals the committed address. Otherwise that pending address would reopen a panel that is closed. Such a
    // write replaces the entry, so it adds no history entry at the same address.
    const same = next.toString() === current.toString()
    if (!same || (previous !== undefined && name !== previous)) {
      set(next, { replace: replace || same, preventScrollReset: true })
    }
  }, [])

  // An `item` that the address gains or loses from outside, such as Back, a link or a reload, opens or closes the panel.
  // The panel of an item being added has no address, so only a panel of an existing item closes with it.
  useEffect(() => {
    if (addressed === written.current) return
    written.current = addressed
    const { items: current, editing: open, openEdit: edit, cancel: drop, onCancel: dropTexts } = latest.current
    const match = addressed === null ? null : itemPattern.exec(addressed)
    const index = match === null ? -1 : Number(match[1])
    if (index !== -1 && index < current.length) {
      if (open?.index !== index) {
        if (open !== null) dropTexts?.()
        edit(index)
      }
      return
    }
    if (open !== null && open.index !== null) drop()
    if (index !== -1) write(null, true)
  }, [addressed, itemPattern, write])
  const open = (index: number) => {
    // The texts that the item left open held are not the next item's.
    if (editing !== null) onCancel?.()
    openEdit(index)
    write(`${pointer}/${index}`, false)
  }
  const add = () => {
    if (editing !== null) onCancel?.()
    openAdd()
    // The address names at most one open item, and a new item has none.
    write(null, false)
  }
  // Cancel, the close button and an ended panel drop the copy. The address changes only while it still names this item.
  const close = () => {
    cancel()
    const current = latest.current.searchParams.get('item')
    if (current !== null && itemPattern.test(current)) write(null, false)
  }
  const finish = (): boolean => {
    const put = done()
    if (put) write(null, false)
    return put
  }
  // An open index past the end of the list, as after an Undo or an edit of the JSON, shows no panel.
  const panelItem = editing !== null && (editing.index === null || editing.index < items.length) ? editing : null

  const rows: Row[] = items.map((item, index) => ({ key: String(index), index, item }))
  const cellOf = (column: ObjectListColumn, item: Item) => (column.render ? column.render(item) : item[column.key])
  const present = (column: ObjectListColumn, item: Item) => {
    const value = cellOf(column, item)
    return column.render ? value !== null && value !== undefined && value !== '' : !isEmpty(value)
  }
  const shown = columns.filter(
    (column, at) => at === 0 || rows.length === 0 || rows.some((row) => present(column, row.item)),
  )

  const addButton = (
    <AxisButton role="main" onClick={add}>
      {named(t('shell.studio.list.add'))}
    </AxisButton>
  )

  const tableColumns: AxisColumn<Row>[] = shown.map((column, at) => ({
    key: column.key,
    title: column.title,
    kind: column.kind,
    render: (_value, row) => {
      const content = cellOf(column, row.item)
      const text = content === null || content === undefined || content === '' ? null : content
      const shownText = typeof text === 'object' ? (text as ReactNode) : text === null ? null : String(text)
      if (at > 0) return shownText
      const mark = firstCellMark?.(row.index)
      const link = (
        <InPlaceLink
          address={(current) => withStudioItem(current, { part: 'item', name: `${pointer}/${row.index}` })}
          onOpen={() => open(row.index)}
        >
          {shownText ?? named(t('shell.studio.list.editTitle'))}
        </InPlaceLink>
      )
      return mark ? (
        <Flex gap="small" align="center" wrap>
          {link}
          {mark}
        </Flex>
      ) : (
        link
      )
    },
  }))

  return (
    <>
      <AxisTable<Row>
        testId={testId}
        rowKey={(row) => row.key}
        columns={tableColumns}
        dataSource={rows}
        emptyText={t('shell.table.empty')}
        toolbar={headingSlot ? undefined : { main: addButton }}
        rowActions={{
          configured: 1,
          actions: (row) => [
            {
              key: 'remove',
              labelKey: 'shell.studio.list.remove',
              meaning: 'remove',
              nameSuffix: String(row.index + 1),
              onClick: () => {
                // Removing the open item's row closes its panel, and a row above it moves the panel up a row.
                if (editing !== null && editing.index !== null) {
                  if (editing.index === row.index) {
                    cancel()
                    write(null, true)
                  } else if (editing.index > row.index) {
                    moveTo(editing.index - 1)
                    write(`${pointer}/${editing.index - 1}`, true)
                  }
                }
                onChange(`${pointer}/${row.index}`, undefined)
              },
            },
          ],
        }}
      />
      {headingSlot && <HeadingAction>{addButton}</HeadingAction>}
      {panelItem !== null && (
        <ItemPanel
          key={panelItem.index ?? 'new'}
          id="studio-item-panel"
          testId="studio-item-panel"
          title={named(t(panelItem.index === null ? 'shell.studio.list.addTitle' : 'shell.studio.list.editTitle'))}
          mainText={panelItem.index === null ? named(t('shell.studio.list.addTitle')) : undefined}
          edited={panelItem.changed || holding}
          onCancel={close}
          onDone={finish}
        >
          <PartBoundary>
            {fields(panelItem.copy, change, panelItem.index ?? items.length, (name) =>
              shownProblems.includes(name) ? t('shell.studio.list.required') : null,
            )}
          </PartBoundary>
        </ItemPanel>
      )}
    </>
  )
}
