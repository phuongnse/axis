import { useState } from 'react'
import { setAt } from '../platform/jsonPatch'

/** The item being added (`index` null) or edited, as a copy that nothing reads until Done. */
export interface ItemEditing<Item> {
  index: number | null
  copy: Item
  /** Whether a click on Done has found problems, so their messages show. */
  checked: boolean
  /** Whether `change` has run since the item opened, so the copy holds an edit that Cancel would drop. */
  changed: boolean
}

/**
 * Stages a new item of a list or holds an open item's edits as a copy, see
 * docs/reference/studio-resource-form.md#lists-of-objects. Nothing reaches the draft until `done`, which checks the
 * copy and puts it with `put`. `cancel` drops the copy. A `done` that finds problems keeps the item open, shows them and
 * counts the failed click in `failedDone`, so the dialog or panel can move the focus to the first error. The hook holds
 * no DOM code. `onPut` is called right after `put`, in the same event, and `onDrop` when the copy is dropped, so the
 * caller can write or drop what it held for the copy, such as label texts, see docs/reference/studio.md#label-texts.
 * `changed` tells whether `change` has run since the item opened, so a panel can ask before Cancel drops an edit.
 */
export function useItemEditing<Item extends Record<string, unknown>>({
  items,
  newItem,
  problems,
  put,
  onPut,
  onDrop,
}: {
  items: readonly Item[]
  newItem: () => Item
  /** The names of the problems of a copy and the index of its item, null for a new one: empty when Done may put it. */
  problems: (copy: Item, index: number | null) => string[]
  /** Puts the copy into the draft: `index` null adds it. */
  put: (index: number | null, copy: Item) => void
  onPut?: () => void
  onDrop?: () => void
}) {
  const [editing, setEditing] = useState<ItemEditing<Item> | null>(null)
  const [failedDone, setFailedDone] = useState(0)

  const open = (next: ItemEditing<Item>) => {
    setEditing(next)
    setFailedDone(0)
  }
  const close = () => {
    setEditing(null)
    setFailedDone(0)
  }

  return {
    editing,
    /** The problems of the copy once a click on Done has found some, else none. */
    shownProblems: editing?.checked ? problems(editing.copy, editing.index) : [],
    /** How many clicks on Done found problems since the item opened. */
    failedDone,
    /** Stages a new item, which starts as `start` when given, such as a validation already set to its field, else as `newItem()`. */
    openAdd: (start?: Item) => open({ index: null, copy: start ?? newItem(), checked: false, changed: false }),
    openEdit: (index: number) => open({ index, copy: structuredClone(items[index]), checked: false, changed: false }),
    /**
     * Follows an open item that moved to `index` in the list, such as a row moved, dragged or shifted by a delete above it,
     * so the panel stays on its item. An item being added has no row and stays as it is.
     */
    moveTo: (index: number) =>
      setEditing((current) =>
        current && current.index !== null && current.index !== index ? { ...current, index } : current,
      ),
    /** Sets the value at a pointer relative to the item in the copy. */
    change: (relative: string, value: unknown) =>
      setEditing(
        (current) => current && { ...current, changed: true, copy: setAt(current.copy, relative, value) as Item },
      ),
    /** Puts the copy and returns true, or keeps the item open with its problems shown and returns false. */
    done: (): boolean => {
      if (editing === null) return false
      if (problems(editing.copy, editing.index).length > 0) {
        setEditing({ ...editing, checked: true })
        setFailedDone((count) => count + 1)
        return false
      }
      put(editing.index, editing.copy)
      close()
      onPut?.()
      return true
    },
    cancel: () => {
      close()
      onDrop?.()
    },
  }
}
