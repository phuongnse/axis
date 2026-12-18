import { Flex, Spin, Typography } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { CardPage } from '../platform/CardPage'
import { createElement, useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { signInCardState, startSignIn, type SignInCardState } from '../platform/api'
import { fetchCurrentUser, type CurrentUser } from '../platform/currentUser'
import { EmptyState } from '../platform/EmptyState'
import { navigationIcon } from '../platform/navigationIcons'
import { SectionPart, SectionParts } from '../platform/SectionParts'
import { SiteMark } from '../platform/SiteMark'
import { useShellLegalLinks } from '../platform/shellLegalLinks'
import { applicationTitle, fetchSites, localized, type SiteLegal, type SiteListItem } from '../platform/site'
import { useText } from '../platform/texts'
import { Tile, TileFocusStyle } from '../platform/Tile'
import { useDesignTokens } from '../platform/themeMode'
import { usePlatform } from './context'
import { useHomeGrid } from './homeGrid'
import { SiteTiles } from './SiteTiles'

/** What the page loaded. `null` means that the call answered 401, and `'failed'` that it failed otherwise. */
interface Loaded {
  user: CurrentUser | null | 'failed'
  sites: SiteListItem[] | null | 'failed'
  /** Which card replaces the page when a call answered 401. */
  card: SignInCardState | null
}

/**
 * The card on `/` that replaces the page when nobody is signed in: after a refused sign-in, a declined terms step or
 * sign-out. Its button runs `onSignIn`, which starts the tenant's sign-in by default. It ends in the legal line, as wide as
 * the card, from `legal`: Privacy and Terms when set, then Licences. The shell's header holds the language and theme gear, so
 * the card leaves that out, see docs/reference/shell.md#the-sign-in-card.
 */
export function SignInCard({
  state,
  legal,
  onSignIn = startSignIn,
}: {
  state: SignInCardState
  legal?: SiteLegal | null
  onSignIn?: () => void
}) {
  const t = useText()
  const legalLinks = useShellLegalLinks(legal)
  const { colour } = useDesignTokens()
  const declined = state === 'declined'
  const refused = state === 'refused' || declined

  return (
    <CardPage title={t(refused ? 'shell.home.signIn.title' : 'shell.home.signedOut.title')} legal={legalLinks}>
      {refused ? (
        <AxisAlert
          data-testid={declined ? 'sign-in-declined' : 'sign-in-failed'}
          kind="warning"
          message={t(declined ? 'shell.home.signInDeclined' : 'shell.home.signInFailed')}
        />
      ) : (
        <Typography.Paragraph style={{ margin: 0, color: colour.textMuted }}>
          {t('shell.home.signedOut.message')}
        </Typography.Paragraph>
      )}
      <AxisButton role="finish" block onClick={() => onSignIn()}>
        {t(refused ? 'shell.account.signIn' : 'shell.home.signedOut.signIn')}
      </AxisButton>
    </CardPage>
  )
}

function ToolTile({ to, icon, title, description }: { to: string; icon: string; title: string; description: string }) {
  const { colour, radius, type } = useDesignTokens()
  return (
    <Tile to={to}>
      <span
        data-testid="tool-icon"
        style={{
          display: 'grid',
          placeItems: 'center',
          flex: 'none',
          width: 32,
          height: 32,
          background: colour.primary,
          color: colour.onPrimary,
          borderRadius: radius.base,
        }}
      >
        {createElement(navigationIcon(icon), {
          'aria-hidden': true,
          style: { fontSize: type.scale.pageHeading.fontSize },
        })}
      </span>
      <Flex vertical style={{ minWidth: 0 }}>
        <Typography.Text strong style={{ color: colour.primaryText }}>
          {title}
        </Typography.Text>
        <Typography.Paragraph
          ellipsis={{ rows: 2, tooltip: description }}
          style={{ margin: 0, color: colour.textMuted }}
        >
          {description}
        </Typography.Paragraph>
      </Flex>
    </Tile>
  )
}

function Tools({ user }: { user: CurrentUser }) {
  const t = useText()
  const grid = useHomeGrid()
  if (!user.studio && !user.console && !user.users) {
    return null
  }
  return (
    <SectionPart testId="home-tools" heading={{ title: t('shell.home.tools.title'), line: t('shell.home.tools.line') }}>
      <div data-testid="home-grid" style={grid}>
        {user.studio && (
          <ToolTile
            to="/studio"
            icon="tool"
            title={t('shell.appSwitcher.studio')}
            description={t('shell.home.studio.description')}
          />
        )}
        {user.console && (
          <ToolTile
            to="/console"
            icon="dashboard"
            title={t('shell.appSwitcher.console')}
            description={t('shell.home.console.description')}
          />
        )}
        {user.users && (
          <ToolTile
            to="/users"
            icon="people"
            title={t('shell.appSwitcher.users')}
            description={t('shell.home.users.description')}
          />
        )}
      </div>
    </SectionPart>
  )
}

function ApplicationCard({
  title,
  description,
  sites,
  locale,
}: {
  title: string
  description: string | null
  sites: SiteListItem[]
  locale: string
}) {
  const { colour, spacing } = useDesignTokens()
  const headingId = useId()

  return (
    <Tile labelledBy={headingId} style={{ display: 'block' }}>
      <Flex
        data-testid="application-card-header"
        align={description === null ? 'center' : 'flex-start'}
        gap={spacing.sm}
      >
        <SiteMark title={title} size={32} />
        <Flex vertical>
          <Typography.Title level={5} id={headingId} style={{ margin: 0 }}>
            {title}
          </Typography.Title>
          {description !== null && <Typography.Text style={{ color: colour.textMuted }}>{description}</Typography.Text>}
        </Flex>
      </Flex>
      <div style={{ borderTop: `1px solid ${colour.divider}`, marginBlock: spacing.md }} />
      <SiteTiles sites={sites} locale={locale} />
    </Tile>
  )
}

function Applications({ sites, locale }: { sites: SiteListItem[] | 'failed'; locale: string }) {
  const t = useText()
  const { spacing } = useDesignTokens()
  const groups = useMemo(() => {
    if (sites === 'failed') {
      return []
    }
    const byName = new Map<string, { title: string; description: string | null; sites: SiteListItem[] }>()
    for (const site of sites) {
      const group = byName.get(site.application.name)
      if (group) {
        group.sites.push(site)
      } else {
        byName.set(site.application.name, {
          title: applicationTitle(site.application, locale),
          description: localized(site.application.descriptions, locale),
          sites: [site],
        })
      }
    }
    return [...byName.entries()]
      .map(([name, group]) => ({ name, ...group }))
      .sort((a, b) => a.title.localeCompare(b.title, locale))
  }, [sites, locale])

  let body: ReactNode
  if (sites === 'failed') {
    body = <AxisAlert data-testid="applications-error" kind="error" message={t('shell.home.applications.loadFailed')} />
  } else if (groups.length === 0) {
    body = <EmptyState text={t('shell.home.applications.empty')} />
  } else {
    body = groups.map((group) => (
      <ApplicationCard
        key={group.name}
        title={group.title}
        description={group.description}
        sites={group.sites}
        locale={locale}
      />
    ))
  }

  return (
    <SectionPart
      testId="home-applications"
      heading={{ title: t('shell.home.applications.title'), line: t('shell.home.applications.line') }}
    >
      <Flex vertical gap={spacing.md}>
        {body}
      </Flex>
    </SectionPart>
  )
}

export function HomePage() {
  const { current, site } = usePlatform()
  const { locale } = current
  const { spacing } = useDesignTokens()
  const [loaded, setLoaded] = useState<Loaded>()
  const { pathname, search } = useLocation()
  // The card is the one the address asked for when the page opened.
  const [card] = useState(() => signInCardState(pathname, search))

  useEffect(() => {
    const controller = new AbortController()
    Promise.allSettled([fetchCurrentUser(controller.signal), fetchSites(controller.signal)]).then(([user, sites]) => {
      if (controller.signal.aborted) {
        return
      }
      if (user.status === 'rejected') {
        console.warn('Loading the current user failed', user.reason)
      }
      if (sites.status === 'rejected') {
        console.warn('Loading the sites failed', sites.reason)
      }
      const loadedUser = user.status === 'fulfilled' ? user.value : 'failed'
      const loadedSites = sites.status === 'fulfilled' ? sites.value : 'failed'
      // Either call answering 401 means there is no session. Without a card address, sign-in starts at once
      // and the spinner stays until the browser leaves.
      if ((loadedUser === null || loadedSites === null) && card === null) {
        startSignIn()
        return
      }
      setLoaded({ user: loadedUser, sites: loadedSites, card })
    })
    return () => controller.abort()
  }, [card])

  if (loaded === undefined) {
    return <Spin />
  }
  // Either call answering 401 means the session is gone, even if the other call went through before it ended.
  if (loaded.user === null || loaded.sites === null) {
    return loaded.card === null ? <Spin /> : <SignInCard state={loaded.card} legal={site.legal} />
  }

  return (
    <Flex vertical gap={spacing.lg}>
      <TileFocusStyle />
      <SectionParts>
        <Applications sites={loaded.sites} locale={locale} />
        {loaded.user !== 'failed' && <Tools user={loaded.user} />}
      </SectionParts>
    </Flex>
  )
}
