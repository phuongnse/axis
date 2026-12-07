import { Result } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Outlet, useLocation } from 'react-router'
import { cellSignInUrl, signInCardState, startSignIn, type SignInCardState } from '../platform/api'
import { fetchCellSession, signOutOperator, type CellSession } from '../platform/cell'
import { assignLocation } from '../platform/navigation'
import { isLicencesPath } from '../platform/shellLegalLinks'
import { useText } from '../platform/texts'
import { usePlatform } from './context'
import { SignInCard } from './HomePage'
import { PlatformShellRoute } from './PlatformShellRoute'
import type { CellConsoleContext } from './cellConsoleContext'

/** What the session read, or a refusal that a page reported later. `null` is a failed read. */
type Access = { kind: 'ok'; session: CellSession } | { kind: 'unauthorized' } | { kind: 'forbidden' } | null

function Refused({ kind, card }: { kind: 'unauthorized' | 'forbidden' | 'failed'; card: SignInCardState | null }) {
  const t = useText()
  const { site } = usePlatform()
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
  return <SignInCard state={card ?? 'refused'} legal={site.legal} onSignIn={() => startSignIn(cellSignInUrl)} />
}

/**
 * The layout route of the cell console's pages. It reads the operator's session once. Without a session the browser goes
 * to the console's sign-in, except on a sign-in card's address, where that card shows instead, so that a refused sign-in
 * does not loop and `/?signedOut` shows the signed-out card, and except on `/licences`, which stays open to everyone
 * and never goes to sign-in. A person without the operator role sees the forbidden page. A signed-in operator sees the
 * pages in the shell, with the account button of their display name in the header. Its menu holds Licences and Sign
 * out, which ends the console session. A page reports a refusal of its own call through the outlet context. See
 * docs/reference/cell-console.md#views.
 */
export function CellConsoleRoute() {
  const { pathname, search } = useLocation()
  const [access, setAccess] = useState<Access | undefined>()
  const card = signInCardState(pathname, search)
  const licences = isLicencesPath(pathname)
  const redirecting = access?.kind === 'unauthorized' && card === null && !licences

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
      <PlatformShellRoute account={{ displayName: access.session.displayName, signOut: signOutOperator }}>
        <Outlet context={context} />
      </PlatformShellRoute>
    )
  }
  if (licences) {
    // Licences is open without a session, so no account button shows.
    return (
      <PlatformShellRoute>
        <Outlet context={context} />
      </PlatformShellRoute>
    )
  }
  return (
    <PlatformShellRoute>
      <Refused kind={access === null ? 'failed' : access.kind} card={card} />
    </PlatformShellRoute>
  )
}
