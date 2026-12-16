import { useEffect, useLayoutEffect, useRef } from 'react'
import { getAt } from './jsonPatch'

/** The texts of the labels that the editor holds, by key and then by locale. */
export type LabelTextDrafts = Record<string, Record<string, string>>

/**
 * The draft, the text of the JSON view and the label texts at one moment. `jsonText` is `null` while the view shows the
 * draft. `texts` is the label texts that the draft's labels show, which Save writes before the patch.
 */
export interface DraftSnapshot {
  draft: Record<string, unknown>
  jsonText: string | null
  texts: LabelTextDrafts
}

/**
 * The steps that can be undone and redone, oldest first in `past`, over snapshots of type `S`: Studio's editor keeps
 * `DraftSnapshot`s and a record's form its values and labels. `step` names the typing step that is still open, so the
 * next edit of the same key joins it, and it is `null` when the next edit starts a new step.
 */
export interface DraftHistory<S extends object = DraftSnapshot> {
  past: S[]
  future: S[]
  step: string | null
}

/** The most steps the history keeps. The oldest step is dropped past this. */
export const historyLimit = 100

/** A history with nothing to undo or redo. */
export const emptyHistory: DraftHistory<never> = { past: [], future: [], step: null }

/**
 * Records `before` as a new step, unless `step` is not `null` and equals the open step, which the edit then joins.
 * A new edit drops the steps that could have been redone. A `before` whose every part is the same object as the last
 * step's, such as the draft, JSON text and label texts, is not saved, because the same event edited the draft twice.
 * The oldest step is dropped past `historyLimit`.
 */
export function recordStep<S extends object>(
  history: DraftHistory<S>,
  before: S,
  step: string | null,
): DraftHistory<S> {
  const joins = step !== null && step === history.step
  const last = history.past.at(-1)
  const repeats = last !== undefined && (Object.keys(before) as (keyof S)[]).every((key) => before[key] === last[key])
  const past = joins || repeats ? history.past : [...history.past, before].slice(-historyLimit)
  return { past, future: [], step }
}

/** Closes the open typing step, so the next edit starts a new step. */
export function endStep<S extends object>(history: DraftHistory<S>): DraftHistory<S> {
  return history.step === null ? history : { ...history, step: null }
}

/** Steps back from `current`. It returns the snapshot to restore, or `null` when there is nothing to undo. */
export function undoStep<S extends object>(
  history: DraftHistory<S>,
  current: S,
): { history: DraftHistory<S>; snapshot: S } | null {
  const snapshot = history.past.at(-1)
  if (!snapshot) {
    return null
  }
  return {
    history: { past: history.past.slice(0, -1), future: [...history.future, current], step: null },
    snapshot,
  }
}

/** Steps forward from `current`. It returns the snapshot to restore, or `null` when there is nothing to redo. */
export function redoStep<S extends object>(
  history: DraftHistory<S>,
  current: S,
): { history: DraftHistory<S>; snapshot: S } | null {
  const snapshot = history.future.at(-1)
  if (!snapshot) {
    return null
  }
  return {
    history: { past: [...history.past, current], future: history.future.slice(0, -1), step: null },
    snapshot,
  }
}

/** The step key of an edit made while a text box has focus, so typing in one box is one step. Else `null`. */
export function typingStep(key: string): string | null {
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) {
    return null
  }
  const text =
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLInputElement &&
      !['checkbox', 'radio', 'button', 'submit'].includes(active.type) &&
      active.getAttribute('role') !== 'combobox') ||
    active.closest('[contenteditable="true"]') !== null
  return text ? key : null
}

/**
 * The item that setting `pointer` to `value` removes from `before`, or `null` when it removes none. An item is removed
 * when `value` is `undefined` and the pointer names a held index of an array, or when the list at the pointer
 * becomes one item shorter. In the shorter list it is the first item that differs by reference, or else the last.
 * A shorter list whose items all live on, such as a widget dragged into a section, is a move and removes nothing: the
 * new value holds as many values, at any depth, as the old one.
 */
export function removedItem(before: unknown, pointer: string, value: unknown): { item: unknown } | null {
  const old = getAt(before, pointer)
  if (value === undefined) {
    const parent = getAt(before, pointer.slice(0, pointer.lastIndexOf('/')))
    const index = Number(pointer.slice(pointer.lastIndexOf('/') + 1))
    return Array.isArray(parent) && Number.isInteger(index) && index >= 0 && index < parent.length
      ? { item: parent[index] }
      : null
  }
  if (Array.isArray(old) && Array.isArray(value) && value.length === old.length - 1) {
    const at = old.findIndex((item, index) => index >= value.length || item !== value[index])
    return nodeCount(value) < nodeCount(old) ? { item: old[at === -1 ? old.length - 1 : at] } : null
  }
  return null
}

/** The number of values in `value`, itself and every value nested in it. */
function nodeCount(value: unknown): number {
  const children = Array.isArray(value)
    ? value
    : value !== null && typeof value === 'object'
      ? Object.values(value)
      : []
  return children.reduce<number>((count, child) => count + nodeCount(child), 1)
}

/**
 * Runs `onUndo` for Ctrl+Z and `onRedo` for Ctrl+Shift+Z (Cmd on macOS), and for the browser's own undo and redo input,
 * when the key or input lands on a target that `inside` accepts. A key or input inside an open `[role="dialog"]` is
 * left alone, with no `preventDefault`, so the dialog's own box undoes with the browser's undo. See
 * docs/reference/actions-and-controls.md#undo-rather-than-confirm.
 */
export function useUndoShortcuts(
  inside: (target: EventTarget | null) => boolean,
  onUndo: () => void,
  onRedo: () => void,
): void {
  // The latest callbacks, so the listeners below are set up once. They are read at each key, not captured at setup.
  const latest = useRef({ inside, onUndo, onRedo })
  useLayoutEffect(() => {
    latest.current = { inside, onUndo, onRedo }
  })
  useEffect(() => {
    const insideDialog = (target: EventTarget | null) =>
      target instanceof Element && target.closest('[role="dialog"]') !== null
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.key.toLowerCase() !== 'z' ||
        !latest.current.inside(event.target) ||
        insideDialog(event.target)
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (event.shiftKey) {
        latest.current.onRedo()
      } else {
        latest.current.onUndo()
      }
    }
    const onBeforeInput = (event: InputEvent) => {
      if (
        (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') ||
        !latest.current.inside(event.target) ||
        insideDialog(event.target)
      ) {
        return
      }
      event.preventDefault()
      if (event.inputType === 'historyRedo') {
        latest.current.onRedo()
      } else {
        latest.current.onUndo()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('beforeinput', onBeforeInput, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('beforeinput', onBeforeInput, true)
    }
  }, [])
}
