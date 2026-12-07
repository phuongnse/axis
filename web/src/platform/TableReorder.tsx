import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type Modifier,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { TableProps } from 'antd'
import { createContext, useContext, useMemo, useRef, type HTMLAttributes, type ReactNode } from 'react'
import { fillText } from './fillText'
import { RowGripContext, type RowGrip } from './tableReorderGrip'
import { useText } from './texts'

/** The drag code of a table that reorders its rows, see docs/reference/tables.md#tables. */
export interface TableReorderProps {
  /** The key of every row of the table, in the list's order. */
  all: string[]
  /** The keys of the rows the table shows, in the order it shows them. They are a part of `all` when the table pages. */
  page: string[]
  /** The name of a row that a screen reader hears. */
  nameOf: (key: string) => string
  /** Called on a drop with every key in its new order. */
  onReorder: (keys: string[]) => void
  /** Whether no row can be dragged, such as while a search or a filter is applied. */
  disabled: boolean
  /** Draws the table with the components that make its body rows sortable. */
  children: (components: NonNullable<TableProps['components']>) => ReactNode
}

/** The rows that can be dragged, and whether none can. A row outside it stays a plain row. */
const Draggable = createContext<{ keys: ReadonlySet<string>; disabled: boolean }>({ keys: new Set(), disabled: true })

/** A row of the body. An expanded row and a row outside the page's keys have no `data-row-key` or no place to move. */
function SortableRow(props: HTMLAttributes<HTMLTableRowElement> & { 'data-row-key'?: string }) {
  const key = props['data-row-key']
  const { keys, disabled } = useContext(Draggable)
  return key !== undefined && keys.has(key) ? (
    <SortableBodyRow {...props} id={key} disabled={disabled} />
  ) : (
    <tr {...props} />
  )
}

function SortableBodyRow({
  id,
  disabled,
  style,
  ...props
}: HTMLAttributes<HTMLTableRowElement> & { id: string; disabled: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled,
  })
  const grip = useMemo<RowGrip>(() => {
    const { role: _role, ...rest } = attributes
    return { handlers: { ...rest, ...listeners } as RowGrip['handlers'], ref: setActivatorNodeRef }
  }, [attributes, listeners, setActivatorNodeRef])
  return (
    <RowGripContext.Provider value={grip}>
      <tr
        {...props}
        ref={setNodeRef}
        style={{
          ...style,
          transform: CSS.Translate.toString(transform),
          transition,
          // The row that is dragged stays above the rows it passes.
          ...(isDragging ? { position: 'relative', zIndex: 1 } : {}),
        }}
      />
    </RowGripContext.Provider>
  )
}

const components: NonNullable<TableProps['components']> = { body: { row: SortableRow } }

/** A row moves up and down only. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 })

/**
 * Makes the rows of the table it draws sortable, on `@dnd-kit/sortable`. `AxisTable` loads it lazily and only for a table
 * with `reorder`, so the drag library stays out of the main bundle, see docs/development.md#bundle-budget. A row's
 * handle picks it up with the mouse, or with Space, and then the arrow keys move it, Space drops it and Escape cancels.
 * A screen reader hears the platform's texts in the page's language, naming the row and its place, in place of the
 * drag library's English.
 */
export default function TableReorder({ all, page, nameOf, onReorder, disabled, children }: TableReorderProps) {
  const t = useText()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] },
      // The default scrolls the page smoothly to the next row and drops there when the key is pressed again before the
      // scroll ends, so the row would not move. The jump is at once, and the next key press finds the row in place.
      scrollBehavior: 'auto',
    }),
  )
  const draggable = useMemo(() => ({ keys: new Set(page), disabled }), [page, disabled])

  const say = (key: string, id: unknown, place: unknown) =>
    fillText(t(key), {
      name: nameOf(String(id)),
      position: all.indexOf(String(place)) + 1,
      count: all.length,
    })
  // The drag library reports the row over itself right after the pick up, which would replace the pick up text.
  const justPicked = useRef(false)
  const announcements: Announcements = {
    onDragStart: ({ active }) => {
      justPicked.current = true
      return say('shell.table.reorderPickedUp', active.id, active.id)
    },
    onDragOver: ({ active, over }) => {
      const first = justPicked.current
      justPicked.current = false
      return over && !(first && over.id === active.id) ? say('shell.table.reorderOver', active.id, over.id) : undefined
    },
    onDragEnd: ({ active, over }) => (over ? say('shell.table.reorderDropped', active.id, over.id) : undefined),
    onDragCancel: ({ active }) => say('shell.table.reorderCancelled', active.id, active.id),
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[verticalOnly]}
      accessibility={{ screenReaderInstructions: { draggable: t('shell.table.reorderInstructions') }, announcements }}
      onDragEnd={({ active, over }) => {
        // The whole list moves, not the page, so paging keeps the order.
        const from = all.indexOf(String(active.id))
        const to = over ? all.indexOf(String(over.id)) : -1
        if (from >= 0 && to >= 0 && from !== to) {
          onReorder(arrayMove(all, from, to))
        }
      }}
    >
      <SortableContext items={page} strategy={verticalListSortingStrategy} disabled={disabled}>
        <Draggable.Provider value={draggable}>{children(components)}</Draggable.Provider>
      </SortableContext>
    </DndContext>
  )
}
