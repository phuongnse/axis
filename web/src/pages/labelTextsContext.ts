import { createContext, useCallback, useContext, useMemo, useRef, useState, type ContextType } from 'react'
import { PlatformContext } from './context'
import type { LabelTextDrafts } from '../platform/draftHistory'
import { textIn } from '../platform/studio'
import { StudioNamesContext, textsOf } from '../platform/studioNames'

/**
 * The resource that a label's texts belong to: the application, the resource's file and name, and its saved content,
 * which the label counts its other users against. `texts` holds the label texts of the draft, by key, over the texts
 * the editor wrote, and `onTextsChange` sets one key's texts in the draft, so Save writes them and Undo steps through
 * them, see docs/reference/studio.md#label-texts. The application's names stay in `StudioNamesContext`.
 */
export const LabelTextsContext = createContext<{
  application: string
  file: string
  name: string | null
  saved: Record<string, unknown>
  texts: LabelTextDrafts
  onTextsChange: (pointer: string, key: string, texts: Record<string, string>) => void
} | null>(null)

export type LabelTextsValue = NonNullable<ContextType<typeof LabelTextsContext>>

/**
 * Holds the label texts typed while an item is open, see docs/reference/studio.md#label-texts. `context` is the
 * resource's value with the held texts laid over `labels.texts` and an `onTextsChange` that holds instead of writing, for
 * the item's fields. `put` writes each held key to the draft once, then clears them, and `drop` clears them, so Cancel
 * leaves the texts as they were. `holding` tells whether any text is held, so a panel can ask before Cancel drops it,
 * see docs/reference/shell.md#layout. `labels` is `null` outside Studio's editor, and so is `context`.
 */
export function useHeldTexts(labels: LabelTextsValue | null): {
  context: LabelTextsValue | null
  put: () => void
  drop: () => void
  holding: boolean
} {
  const [held, setHeld] = useState<Record<string, { pointer: string; texts: Record<string, string> }>>({})
  // Mirrors the state, so a `put` called right after a hold in the same event sees the latest texts.
  const latest = useRef(held)
  const set = useCallback((next: typeof held) => {
    latest.current = next
    setHeld(next)
  }, [])
  const onTextsChange = labels?.onTextsChange
  const put = useCallback(() => {
    for (const [key, text] of Object.entries(latest.current)) {
      onTextsChange?.(text.pointer, key, text.texts)
    }
    set({})
  }, [onTextsChange, set])
  const drop = useCallback(() => set({}), [set])
  const context = useMemo(
    () =>
      labels === null
        ? null
        : {
            ...labels,
            texts: { ...labels.texts, ...Object.fromEntries(Object.entries(held).map(([key, h]) => [key, h.texts])) },
            onTextsChange: (at: string, key: string, texts: Record<string, string>) =>
              set({ ...latest.current, [key]: { pointer: at, texts } }),
          },
    [labels, held, set],
  )
  return { context, put, drop, holding: Object.keys(held).length > 0 }
}

/**
 * A label key in words: the drafted texts in the author's language, else English, or an empty text when there is none
 * or the names have not loaded, see docs/reference/studio.md#label-texts.
 */
export function useLabelWords(): (key: string) => string {
  const names = useContext(StudioNamesContext)
  const labels = useContext(LabelTextsContext)
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  return (key) => (names === undefined ? '' : (textIn(labels?.texts[key] ?? textsOf(names, key), locale) ?? ''))
}
