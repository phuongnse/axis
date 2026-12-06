import { Result } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Outlet, useLocation } from 'react-router'
import { cellSignInUrl, isSignInCardAddress, startSignIn } from '../platform/api'
import { fetchCellSession, signOutCell, type CellSession } from '../platform/cell'
import { assignLocation } from '../platform/navigation'
import { useText } from '../platform/texts'
import { SignInCard } from './HomePage'
import { PlatformShellRoute } from './PlatformShellRoute'
import type { CellConsoleContext } from './cellConsoleContext'

/** What the session read, or a refusal that a page reported later. `null` is a failed read. */
type Access = { kind: 'ok'; session: CellSession } | { kind: 'unauthorized' } | { kind: 'forbidden' } | null

function Refused({ kind, signedOut }: { kind: 'unauthorized' | 'forbidden' | 'failed'; signedOut: boolean }) {
  const t = useText()
  if (kind === 'forbidden') {
    return (
      <div data-testid="cell-forbidden">
        <Result status="403" title={t('shell.cell.forbidden')} />
      </div>
    )
  }
  if (kind === 'failed') {
    return <AxisAlert data-testid="cell-error" kind="error" message={t('shell.cell.loadFailed')} />
  }
  // Proposed, #5067: signing out sends the operator to `/?signedOut`, which shows the signed-out card rather than refused.
  return <SignInCard state={signedOut ? 'signedOut' : 'refused'} onSignIn={() => startSignIn(cellSignInUrl)} />
}

/**
 * The layout route of the cell console's pages. It reads the operator's session once. Without a session the browser goes
 * to the console's sign-in, except on the sign-in card's address, where the card shows instead so that a refused sign-in
 * does not loop. A person without the operator role sees the forbidden page. A signed-in operator sees the pages in the
 * shell, with their operator menu in the header (Proposed, #5067). A page reports a refusal of its own call through the
 * outlet context.
 */
export function CellConsoleRoute() {
  const { pathname, search } = useLocation()
  const [access, setAccess] = useState<Access | undefined>()
  const onCard = isSignInCardAddress(pathname, search)
  const signedOut = onCard && new URLSearchParams(search).has('signedOut')
  const redirecting = access?.kind === 'unauthorized' && !onCard

  useEffect(() => {
    const controller = new AbortController()
    fetchCellSession(controller.signal).then(
      (result) => setAccess(result.kind === 'ok' ? { kind: 'ok', session: result.value } : result),
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the cell session failed', error)
          setAccess(null)
        }
      },
    )
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (redirecting) {
      assignLocation(cellSignInUrl(pathname + search))
    }
  }, [redirecting, pathname, search])

  const onRefused = useCallback((kind: 'unauthorized' | 'forbidden') => setAccess({ kind }), [])
  const context = useMemo<CellConsoleContext>(() => ({ onRefused }), [onRefused])

  if (access === undefined || redirecting) {
    return null
  }
  if (access?.kind === 'ok') {
    return (
      <PlatformShellRoute account={{ displayName: access.session.displayName, onSignOut: signOutCell }}>
        <Outlet context={context} />
      </PlatformShellRoute>
    )
  }
  return (
    <PlatformShellRoute>
      <Refused kind={access === null ? 'failed' : access.kind} signedOut={signedOut} />
    </PlatformShellRoute>
  )
}
