import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * The steps that can be undone and redone, oldest first in `past`. `step` names the typing step that is still open,
 * so the next edit of the same key joins it, and it is `null` when the next edit starts a new step.
 */
export interface HistoryState<TSnapshot> {
  past: TSnapshot[]
  future: TSnapshot[]
  step: string | null
}

/** The most steps the history keeps. The oldest step is dropped past this. */
export const historyLimit = 100

/** A history with nothing to undo or redo. */
export function createEmptyHistory<TSnapshot>(): HistoryState<TSnapshot> {
  return { past: [], future: [], step: null }
}

/**
 * Records `before` as a new step, unless `step` is not `null` and equals the open step, which the edit then joins.
 * A new edit drops the steps that could have been redone. A `before` that matches the last step is not saved, because
 * the same event edited the draft twice. The oldest step is dropped past `historyLimit`.
 */
export function recordHistoryStep<TSnapshot>(
  history: HistoryState<TSnapshot>,
  before: TSnapshot,
  step: string | null,
  same: (left: TSnapshot, right: TSnapshot) => boolean = Object.is,
): HistoryState<TSnapshot> {
  const joins = step !== null && step === history.step
  const last = history.past.at(-1)
  const repeats = last !== undefined && same(before, last)
  const past = joins || repeats ? history.past : [...history.past, before].slice(-historyLimit)
  return { past, future: [], step }
}

/** Closes the open typing step, so the next edit starts a new step. */
export function endHistoryStep<TSnapshot>(history: HistoryState<TSnapshot>): HistoryState<TSnapshot> {
  return history.step === null ? history : { ...history, step: null }
}

/** Steps back from `current`. It returns the snapshot to restore, or `null` when there is nothing to undo. */
export function undoHistoryStep<TSnapshot>(
  history: HistoryState<TSnapshot>,
  current: TSnapshot,
): { history: HistoryState<TSnapshot>; snapshot: TSnapshot } | null {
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
export function redoHistoryStep<TSnapshot>(
  history: HistoryState<TSnapshot>,
  current: TSnapshot,
): { history: HistoryState<TSnapshot>; snapshot: TSnapshot } | null {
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
 * Proposed (#4253): handles Ctrl+Z / Ctrl+Shift+Z (Cmd on macOS) and browser `historyUndo` / `historyRedo` inside
 * `rootRef`, the shell's bar slot, or when nothing has focus (`document.body`), before the browser's own undo.
 * Shared by `StudioEditor` and `useRecordForm` (`FormWidget` and `TaskPage`).
 */
export function useUndoShortcuts(
  rootRef: RefObject<HTMLElement | null>,
  onUndo: () => void,
  onRedo: () => void,
  enabled = true,
): void {
  const latest = useRef({ onUndo, onRedo, enabled })
  useLayoutEffect(() => {
    latest.current = { onUndo, onRedo, enabled }
  })

  useEffect(() => {
    const inside = (target: EventTarget | null) =>
      target === document.body ||
      (target instanceof Node && rootRef.current?.contains(target) === true) ||
      (target instanceof Element && target.closest('[data-shell-bar-slot]') !== null)
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !latest.current.enabled ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.key.toLowerCase() !== 'z' ||
        !inside(event.target)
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
        !latest.current.enabled ||
        (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') ||
        !inside(event.target)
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
  }, [rootRef])
}
