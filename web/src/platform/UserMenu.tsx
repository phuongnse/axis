import { Avatar, Dropdown } from 'antd'
import { useLocation } from 'react-router'
import { AxisButton } from './AxisButton'
import { startSignIn } from './api'
import { signOut, useCurrentUser } from './currentUser'
import { menuOf, type AxisAction } from './menuActions'
import { shellLegalActions } from './shellLegalLinks'
import type { SiteLegal } from './site'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'

/** Up to two initials of a name: the first letters of its first and last words, in upper case. */
function initials(displayName: string): string {
  const words = displayName.split(/\s+/).filter((word) => word !== '')
  const letters = [words[0], words.length > 1 ? words[words.length - 1] : undefined].map((word) =>
    word === undefined ? '' : (Array.from(word)[0] ?? ''),
  )
  return letters.join('').toUpperCase()
}

/**
 * Who the account button shows when the shell has no tenant user, such as the cell console's operator: their display
 * name and what its Sign out entry does.
 */
export interface AccountMenuIdentity {
  displayName: string
  signOut: () => void
}

/**
 * The account button in the shell header. With nobody signed in, it is a sign-in button that goes
 * to the identity provider and back to the current page. With someone signed in, it shows their
 * initials on an avatar, their name and a caret, with a menu. The menu holds Account, which opens the account page, the
 * Legal group, see `shellLegalActions`, and Sign out, which ends the session, then sends the browser to the identity
 * provider's sign-out page. It renders nothing while the user loads, when loading fails, or with nobody signed in on the
 * home page, which starts sign-in or shows a sign-in card.
 *
 * A shell with no tenant user, the cell console, gives the `account` it knows. The button then shows that identity
 * without asking `GET /api/me`, and its menu has no Account, as the console has no account page: it holds the Legal
 * group and Sign out, which runs `account.signOut`. `account` as `null` renders nothing, see
 * docs/reference/shell.md#account-button.
 */
export function UserMenu({ account, legal }: { account?: AccountMenuIdentity | null; legal?: SiteLegal | null }) {
  const t = useText()
  const { colour, spacing } = useDesignTokens()
  const { pathname } = useLocation()
  const user = useCurrentUser(account === undefined)

  if (account === null) {
    return null
  }

  const identity = account ?? user
  if (identity === undefined) {
    return null
  }

  if (identity === null) {
    // The home page starts sign-in at once, or shows a card with its own button.
    if (pathname === '/') {
      return null
    }
    return (
      <AxisButton role="subtle" onClick={() => startSignIn()}>
        {t('shell.account.signIn')}
      </AxisButton>
    )
  }

  // Account is the one ungrouped choice, marked while the account page is open, and the Legal group follows it behind a
  // divider. Sign out is an action after another divider.
  const signOutAction: AxisAction = {
    key: 'signOut',
    labelKey: 'shell.account.signOut',
    onClick: account === undefined ? signOut : account.signOut,
  }
  const accountChoice: AxisAction[] =
    account === undefined
      ? [
          {
            key: 'account',
            labelKey: 'shell.account.title',
            href: '/account',
            selected: pathname === '/account' || pathname.startsWith('/account/'),
          },
        ]
      : []
  const menu = menuOf([...accountChoice, ...shellLegalActions(legal, pathname), signOutAction], t)

  return (
    <Dropdown trigger={['click']} menu={{ ...menu, 'aria-label': t('shell.account.label') }}>
      <AxisButton
        role="subtle"
        caret
        data-testid="account-menu"
        style={{ display: 'inline-flex', alignItems: 'center', gap: spacing.xs, minWidth: 0, maxWidth: 200 }}
      >
        {/* The avatar is hidden from assistive technology, so the name alone names the button. */}
        <Avatar aria-hidden size={24} style={{ background: colour.primary, color: colour.onPrimary, flex: 'none' }}>
          {initials(identity.displayName)}
        </Avatar>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {identity.displayName}
        </span>
      </AxisButton>
    </Dropdown>
  )
}
