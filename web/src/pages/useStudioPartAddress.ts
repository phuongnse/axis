import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { studioItemParts, withStudioItem, type StudioItemPart } from '../platform/studioAddress'
import { fieldElement } from './studioFieldElement'

/** The parts of an entity's page, which the address names by `name`. A list's `item` is named by pointer, see ObjectListTable. */
type EntityPart = Exclude<StudioItemPart, 'item'>

/** The list of the entity's draft that each part's items are in, as a diagnostic's path names it. */
const listOf: Record<EntityPart, string> = { field: 'fields', validation: 'validations', index: 'indexes' }

/** The inputs that take focus in a panel's field, in the order a path's element is searched for one. */
export const focusableInput = 'input, textarea, [contenteditable="true"]'

/**
 * Keeps the open item of one part of an entity's page, such as a validation's or an index's side panel, and the address's
 * `&validation=<name>` or `&index=<name>` in step, see docs/reference/studio.md#route-and-address. The caller opens and
 * closes its panel through `follow` and `dismiss`, and tells the address through `write`:
 *
 * - A name that the address gains or loses from outside, such as Back, a link or a reload, opens that item through
 *   `follow(index)`, or closes through `dismiss()` when the name is none. A name that no item has is dropped with a
 *   replace, so it opens nothing and leaves no history entry.
 * - The address names at most one open item, so one that gains another part's parameter closes this part's panel.
 * - A diagnostic's `path` inside an item, such as `/indexes/1/fields`, opens that item once for each path, with its name
 *   put into the address with a replace, and `focusPath` holds the path until the panel has moved the focus to it, see
 *   docs/reference/entity-designer.md#diagnostics. `opensPath` may refuse a path that the panel cannot show.
 *
 * `entries` are the part's items, `undefined` while the list is not one that the designer can edit. `write(name, replace)`
 * puts the open item's name into the address, or removes it for `null`, and remembers it so that the hook does not follow
 * its own write. The callbacks are read when they are used, so they need no care between draws.
 */
export function useStudioPartAddress({
  part,
  entries,
  path,
  follow,
  dismiss,
  opensPath,
}: {
  part: EntityPart
  entries: readonly Record<string, unknown>[] | undefined
  path: string | null | undefined
  follow: (index: number) => void
  dismiss: () => void
  opensPath?: (path: string) => boolean
}) {
  const [searchParams, setSearchParams] = useSearchParams()
  const addressed = searchParams.get(part)
  const claimed = studioItemParts.some((other) => other !== part && searchParams.has(other))
  const latest = useRef({ searchParams, setSearchParams, entries, follow, dismiss, opensPath })
  useLayoutEffect(() => {
    latest.current = { searchParams, setSearchParams, entries, follow, dismiss, opensPath }
  })
  // The name of the open item that the address holds, as this hook last wrote it or followed it.
  const written = useRef<string | null | undefined>(undefined)
  const handledPath = useRef<string | null | undefined>(undefined)
  // The path inside the item that the panel focuses once it has opened.
  const [focusPath, setFocusPath] = useState<string | null>(null)
  const clearFocusPath = useCallback(() => setFocusPath(null), [])

  const write = useCallback(
    (name: string | null, replace: boolean) => {
      const { searchParams: current, setSearchParams: set } = latest.current
      written.current = name
      const next = withStudioItem(current, name === null ? null : { part, name })
      if (next.toString() !== current.toString()) {
        set(next, { replace, preventScrollReset: true })
      }
    },
    [part],
  )

  useEffect(() => {
    if (entries === undefined || addressed === written.current) {
      return
    }
    written.current = addressed
    const index = addressed === null ? -1 : entries.findIndex((entry) => entry.name === addressed)
    if (index !== -1) {
      latest.current.follow(index)
      return
    }
    latest.current.dismiss()
    if (addressed !== null) {
      write(null, true)
    }
  }, [addressed, entries, write])

  useEffect(() => {
    if (claimed) {
      latest.current.dismiss()
    }
  }, [claimed])

  useEffect(() => {
    if (entries === undefined || path === handledPath.current) {
      return
    }
    handledPath.current = path
    const match = path ? new RegExp(`^/${listOf[part]}/(\\d+)/.+`).exec(path) : null
    if (path && match && Number(match[1]) < entries.length && (latest.current.opensPath?.(path) ?? true)) {
      const index = Number(match[1])
      latest.current.follow(index)
      const name = entries[index].name
      write(typeof name === 'string' && name !== '' ? name : null, true)
      setFocusPath(path)
    }
  }, [path, entries, part, write])

  return { write, focusPath, clearFocusPath }
}

/**
 * Moves the focus to the input at `focusPath` inside a panel's `root`, scrolled to, once both are there, and reports it
 * through `onFocused`. The focus on a path comes after the panel's own focus on its first box, see
 * docs/reference/entity-designer.md#diagnostics.
 */
export function useFocusPath(root: HTMLElement | null, focusPath: string | null, onFocused: () => void) {
  useEffect(() => {
    if (root === null || focusPath === null) {
      return
    }
    const target = fieldElement(root, focusPath)
    target?.scrollIntoView?.({ block: 'center' })
    target?.querySelector<HTMLElement>(focusableInput)?.focus()
    onFocused()
  }, [root, focusPath, onFocused])
}
