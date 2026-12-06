import { Avatar, Dropdown } from 'antd'
import { useLocation } from 'react-router'
import { AxisButton } from './AxisButton'
import { startSignIn } from './api'
import { signOut, useCurrentUser } from './currentUser'
import { menuOf, type AxisAction } from './menuActions'
import { licencesPath } from './shellLegalLinks'
import type { SiteLegal } from './site'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'

/**
 * Proposed, #5067: a signed-in account passed to `UserMenu` from outside a tenant, such as the cell console operator,
 * so one menu serves both tenant users and cell console operators.
 */
export interface AccountMenuIdentity {
  displayName: string
  onSignOut: () => void
}

/** Up to two initials of a name: the first letters of its first and last words, in upper case. */
function initials(displayName: string): string {
  const words = displayName.split(/\s+/).filter((word) => word !== '')
  const letters = [words[0], words.length > 1 ? words[words.length - 1] : undefined].map((word) =>
    word === undefined ? '' : (Array.from(word)[0] ?? ''),
  )
  return letters.join('').toUpperCase()
}

/**
 * The account button in the shell header. With nobody signed in, it is a sign-in button that goes
 * to the identity provider and back to the current page. With someone signed in, it shows their
 * initials on an avatar, their name and a caret, with a menu. Its Account entry opens the account page (omitted when
 * `account` is passed for a non-tenant host such as the cell console). Proposed, #5067 (matching #4934 / #5065): the
 * menu holds the Legal group (Privacy and Terms when `legal` sets them, then Licences always), then a divider and Sign
 * out. It renders nothing while the user loads, when loading fails, or with nobody signed in on the home page, which
 * starts sign-in or shows a sign-in card.
 */
export function UserMenu({ account, legal }: { account?: AccountMenuIdentity; legal?: SiteLegal | null }) {
  const t = useText()
  const { colour, spacing } = useDesignTokens()
  const { pathname } = useLocation()
  const user = useCurrentUser(account === undefined)

  if (account === undefined) {
    if (user === undefined) {
      return null
    }

    if (user === null) {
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
  }

  const displayName = account ? account.displayName : user!.displayName
  const onSignOut = account ? account.onSignOut : signOut

  // Proposed, #5067 (matching #4934 / #5065): Account (for tenant users only), then a Legal group (Privacy and Terms
  // when set, then Licences always), then Sign out behind a divider.
  const actions: AxisAction[] = []
  if (account === undefined) {
    actions.push({
      key: 'account',
      labelKey: 'shell.account.title',
      href: '/account',
      selected: pathname === '/account' || pathname.startsWith('/account/'),
    })
  }
  if (legal?.privacyUrl) {
    actions.push({
      key: 'privacy',
      labelKey: 'shell.legal.privacy',
      href: legal.privacyUrl,
      groupKey: 'shell.legal.label',
      selected: false,
    })
  }
  if (legal?.termsUrl) {
    actions.push({
      key: 'terms',
      labelKey: 'shell.legal.terms',
      href: legal.termsUrl,
      groupKey: 'shell.legal.label',
      selected: false,
    })
  }
  actions.push(
    {
      key: 'licences',
      labelKey: 'shell.legal.licences',
      href: licencesPath,
      groupKey: 'shell.legal.label',
      selected: pathname.toLowerCase().replace(/\/+$/, '') === licencesPath,
    },
    { key: 'signOut', labelKey: 'shell.account.signOut', onClick: onSignOut },
  )

  const menu = menuOf(actions, t)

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
          {initials(displayName)}
        </Avatar>
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName}</span>
      </AxisButton>
    </Dropdown>
  )
}
