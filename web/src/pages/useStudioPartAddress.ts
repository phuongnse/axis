import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { withStudioPart, type StudioPart } from '../platform/studioAddress'

/**
 * Keeps the address's `field`, `index` or `validation` in step with the part whose side panel is open, by the rules of
 * docs/reference/studio.md#route-and-address. `names` are the names of the list's items by position, `null` for an item
 * with none, and `undefined` while the list cannot be shown. `openName` is the name of the open panel's item, or `null`
 * while the panel is closed or its item has no name. `follow` opens the panel of the item at an index, or closes it for
 * -1. It is called while drawing, when the address changed from outside, such as Back, a link or a reload, so the panel
 * never draws the item of a stale address.
 *
 * A name that no item has is dropped from the address with a replace. A rename, an Undo or the removal of the open item
 * changes the address with a replace, and an edit that names the open item already writes nothing. The returned `write`
 * puts a name into the address, with a replace or as a history entry, and adds none for a write that changes nothing.
 */
export function useStudioPartAddress(
  part: StudioPart,
  names: (string | null)[] | undefined,
  openName: string | null,
  follow: (index: number) => void,
): { write: (name: string | null, replace: boolean) => void } {
  const [searchParams, setSearchParams] = useSearchParams()
  const addressed = searchParams.get(part)
  // The address that the panel last followed.
  const [seenAddress, setSeenAddress] = useState<string | null | undefined>(undefined)
  // The name of the open item that the address holds, as this hook last wrote it or followed it.
  const written = useRef<string | null | undefined>(undefined)
  const latest = useRef({ searchParams, setSearchParams })
  useLayoutEffect(() => {
    latest.current = { searchParams, setSearchParams }
  })

  const write = useCallback(
    (name: string | null, replace: boolean) => {
      const { searchParams: current, setSearchParams: set } = latest.current
      written.current = name
      const next = withStudioPart(current, part, name)
      if (next.toString() !== current.toString()) {
        set(next, { replace, preventScrollReset: true })
      }
    },
    [part],
  )

  if (names !== undefined && addressed !== seenAddress) {
    setSeenAddress(addressed)
    if (addressed !== openName) {
      follow(addressed === null ? -1 : names.indexOf(addressed))
    }
  }

  // An address from outside is the name this hook follows. A name that no item has is dropped with a replace, so it
  // opens nothing and leaves no history entry.
  useEffect(() => {
    if (names === undefined || addressed === written.current) {
      return
    }
    written.current = addressed
    if (addressed !== null && !names.includes(addressed)) {
      write(null, true)
    }
  }, [addressed, names, write])

  useEffect(() => {
    if (names !== undefined && openName !== written.current) {
      write(openName, true)
    }
  }, [openName, names, write])

  return { write }
}
