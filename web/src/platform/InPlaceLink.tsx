import type { ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'

/**
 * A link to an address of the current page that a plain click opens in place, see
 * docs/reference/actions-and-controls.md#opening-things. It is a real link, so it has an address, and a Ctrl, Meta,
 * Shift or Alt click, or a click with another button, goes to the browser, which opens a new tab. A plain left click
 * calls `onOpen` and stops the navigation, so the caller opens the item and writes the address itself. `address` gives
 * the parameters the link goes to from the current ones.
 */
export function InPlaceLink({
  address,
  onOpen,
  children,
}: {
  address: (current: URLSearchParams) => URLSearchParams
  onOpen: () => void
  children: ReactNode
}) {
  const [searchParams] = useSearchParams()
  return (
    <Link
      to={{ search: address(searchParams).toString() }}
      onClick={(event) => {
        if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
          event.preventDefault()
          onOpen()
        }
      }}
    >
      {children}
    </Link>
  )
}
