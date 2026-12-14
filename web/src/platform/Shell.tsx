import { MenuFoldOutlined, MenuUnfoldOutlined } from '@ant-design/icons'
import { ConfigProvider, Flex, Layout, Typography, type ThemeConfig } from 'antd'
import dayjs from 'dayjs'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { AppSwitcher } from './AppSwitcher'
import { AxisButton } from './AxisButton'
import { antLocaleFor, dayjsLocaleFor } from './antLocale'
import { useCurrentUserLoad } from './currentUser'
import { NotificationBell } from './NotificationBell'
import { OperatorTermsPage } from './OperatorTermsPage'
import { ReadOnlyBanner } from './ReadOnlyBanner'
import { PreferencesMenu } from './PreferencesMenu'
import { attachPageFrame } from './pageFrame'
import { scrollArea } from './scrollArea'
import { isLicencesPath } from './shellLegalLinks'
import { ShellNavigation } from './ShellNavigation'
import { ContentInsetContext } from './contentInsetContext'
import { ShellAsideContext } from './shellAsideContext'
import { ShellBarSlotContext } from './shellBarSlotContext'
import { ShellSidebarContext } from './shellSidebarContext'
import { SiteMark } from './SiteMark'
import type { NavigationItem, SiteLegal } from './site'
import { useText } from './texts'
import { useDesignTokens, useThemeMode } from './themeMode'
import { UserMenu, type AccountMenuIdentity } from './UserMenu'
import { useNarrowWidth } from './useNarrowWidth'

// Never undefined: Ant Design wraps its children only when a theme is given, so a switch would remount the page.
const claimedTheme: ThemeConfig = { components: { Menu: { itemHeight: 32 } } }
const siteTheme: ThemeConfig = {}

/** Marks the element that scrolls the page and tells `PageScroll` where it is. */
const frameProps = { 'data-shell-scroll': '', ref: attachPageFrame } as const

/** What a page that claims a region of the shell needs: whether it is claimed, the element that holds its content, and how to claim it. */
function useRegionClaim() {
  const [claims, setClaims] = useState(0)
  const [target, setTarget] = useState<HTMLElement | null>(null)
  const claim = useCallback(() => {
    setClaims((count) => count + 1)
    return () => setClaims((count) => count - 1)
  }, [])
  return { claimed: claims > 0, target, setTarget, claim }
}

/** What a page that claims the right column needs: the claims in the order they came, which one shows, the element that holds its content, and how to claim. */
function useAsideClaim() {
  const [claims, setClaims] = useState<{ id: string; closable: boolean }[]>([])
  const [target, setTarget] = useState<HTMLElement | null>(null)
  // How each claim that can be ended ends, by its id, kept apart from the state because no render reads it.
  const ends = useRef(new Map<string, () => void>())
  const claim = useCallback((id: string, closable: boolean, end?: () => void) => {
    // Opening a panel the person can close ends the other claims that can be ended, as docs/reference/shell.md#layout
    // says in One side panel frame. It runs over a copy, outside any state update, as an end sets its owner's state.
    if (closable) {
      for (const [other, endOther] of [...ends.current]) {
        if (other !== id) endOther()
      }
    }
    if (end !== undefined) ends.current.set(id, end)
    setClaims((all) => [...all, { id, closable }])
    return () => {
      ends.current.delete(id)
      setClaims((all) => all.filter((claimed) => claimed.id !== id))
    }
  }, [])
  // The newest panel that a person opened shows, else the newest.
  const current = (claims.findLast((claimed) => claimed.closable) ?? claims.at(-1))?.id
  return { claimed: claims.length > 0, target, setTarget, claim, current }
}

interface ShellProps {
  titleKey: string
  navigation: readonly NavigationItem[]
  locales: readonly string[]
  locale: string
  onLocaleChange: (locale: string) => void
  /** Where the notification bell reads, set on an application site and, for every signed-in person, on the platform site. Without it the header has no bell. */
  notifications?: { path: string; sitePath: string }
  /** The privacy and terms links the account menu shows, from the site the shell shows. */
  legal?: SiteLegal | null
  /**
   * Who the account button shows when the shell has no tenant user, such as the cell console's operator. The header then has no app
   * switcher, and the menu has no Account. `null` shows no account button, as nobody is signed in. Leave it out for a tenant's shell,
   * whose button reads `GET /api/me`.
   */
  account?: AccountMenuIdentity | null
  children: ReactNode
}

/**
 * The navigation entry the path belongs to: the one whose path equals it or is a parent of it, and
 * the longest such path when several are. Site paths are matched ignoring letter case, as the server
 * does. Home (`/`) belongs only to `/` itself.
 */
function activeNavigationKey(navigation: readonly NavigationItem[], pathname: string): string | undefined {
  const current = pathname.toLowerCase()
  let best: NavigationItem | undefined
  for (const item of navigation) {
    const path = item.path.toLowerCase()
    const matches = path === '/' ? current === '/' : current === path || current.startsWith(`${path}/`)
    if (matches && (best === undefined || path.length > best.path.length)) {
      best = item
    }
  }
  return best?.key
}

/**
 * The layout of every site, the platform site and application sites alike. A 48 px header holds the
 * collapse button, the site's mark and title, the notification bell, the app switcher, the language
 * and theme menu and the account button. The shell is as tall as the window and the window never scrolls: the header stays
 * at the top, the sidebar's navigation fills the height under it with a scroll of its own, and the page scrolls in its own
 * frame, `[data-shell-scroll]`, which `PageScroll` restores on Back and Forward, see docs/reference/shell.md#layout. At
 * narrow width the frame is the row that stacks the page and the side panel. A site with two or more navigation entries
 * has a sidebar of labels that collapses to a strip of icons. A page can claim the sidebar with `ShellSidebar` and
 * draw its own navigation there, even on a one-page site, and then the page gets the tighter workspace padding.
 * A page can claim a column on the right with `ShellAside`, as wide as the panel it holds, beside the content column, from under the header. At narrow width the column is the window's width and stacks under the content column.
 * A page draws a bar at the foot of the content column with `ShellBarSlot`, which sticks to the page frame's foot.
 * The shell draws no footer: the account menu holds the legal links, see `UserMenu`.
 * The page area draws on `surface`, flush with the frame, and text with no colour of its own takes `text` of the mode,
 * see docs/reference/shell.md#layout.
 * Ant Design components and dayjs follow the locale. At narrow width, below
 * 992 px, the navigation and the language and theme menu sit in a panel that a Menu button opens and closes, and
 * there is no sidebar. The app switcher stays in the header. A shell given `account` has no app switcher, and its account
 * button shows that identity, see `UserMenu`. While the tenant is read-only, a banner tops the content
 * column on every page, see `ReadOnlyBanner`. A shell given `account` has no tenant and shows no banner.
 * A tenant's shell, one given no `account`, draws nothing until `GET /api/me` answers. While the operator's new terms wait for
 * the user, it draws `OperatorTermsPage` in place of the frame and every page, except the Licences page, see
 * docs/reference/shell.md#the-operators-new-terms. When loading the user fails, it draws the frame. A shell given `account`
 * never asks for the user and never draws the page.
 */
export function Shell({
  titleKey,
  navigation,
  locales,
  locale,
  onLocaleChange,
  notifications,
  legal,
  account,
  children,
}: ShellProps) {
  const t = useText()
  const tenant = account === undefined
  const { user, failed } = useCurrentUserLoad(tenant)
  const { mode } = useThemeMode()
  const { pathname, search, state } = useLocation()
  const { colour, spacing, size } = useDesignTokens()
  // A page that matches no entry, such as a form opened from a table, marks the entry of the address it was opened
  // from, which a link passes in history state, see docs/reference/shell.md#layout.
  const from: unknown = (state as { from?: unknown } | null)?.from
  const activeKey =
    activeNavigationKey(navigation, pathname) ??
    (typeof from === 'string' ? activeNavigationKey(navigation, from.split(/[?#]/, 1)[0]) : undefined)
  const narrow = useNarrowWidth()
  // The panel is open for the address it was opened on, path and query, so following a link, choosing a page's own view
  // such as `?section=` or leaving narrow width closes it, see docs/reference/shell.md#layout.
  const at = pathname + search
  const [openOn, setOpenOn] = useState<{ at: string; narrow: boolean } | null>(null)
  const open = narrow && openOn?.at === at && openOn.narrow
  const toggle = useRef<HTMLButtonElement>(null)
  // The sidebar stays collapsed or open while the person moves between pages, as the shell stays mounted.
  const [collapsed, setCollapsed] = useState(false)
  // A page claims the sidebar by rendering ShellSidebar, which draws its content into `target`.
  const { claimed, target, setTarget, claim } = useRegionClaim()
  // A page claims the right column by rendering ShellAside, which says which claim shows.
  const {
    claimed: asideClaimed,
    target: asideTarget,
    setTarget: setAsideTarget,
    claim: claimAside,
    current,
  } = useAsideClaim()
  const sidebarContext = useMemo(
    () => ({ target, collapsed: collapsed && !narrow, claim }),
    [target, collapsed, narrow, claim],
  )
  const asideContext = useMemo(
    () => ({ target: asideTarget, claim: claimAside, current }),
    [asideTarget, claimAside, current],
  )
  // A bar claims the foot of the content column by rendering ShellBarSlot, which draws it into `barTarget`.
  const [barTarget, setBarTarget] = useState<HTMLElement | null>(null)
  const barContext = useMemo(() => ({ target: barTarget }), [barTarget])
  const hasSidebar = claimed || navigation.length > 1
  // The content area's padding, which bands reach past to the page area's edges, see docs/reference/shell.md#layout.
  const inset = claimed ? spacing.md : spacing.lg
  const sidebar = hasSidebar && !narrow
  const home = navigation[0]?.path ?? '/'
  const entries = navigation.map((item) => ({ ...item, label: t(item.labelKey) }))
  // The page's own navigation, or the site's.
  const navigationContent = (iconsOnly: boolean) =>
    claimed ? (
      <div ref={setTarget} />
    ) : (
      <ShellNavigation entries={entries} activeKey={activeKey} collapsed={iconsOnly} />
    )
  const preferences = <PreferencesMenu locales={locales} locale={locale} onLocaleChange={onLocaleChange} />

  const bell = notifications && <NotificationBell path={notifications.path} sitePath={notifications.sitePath} />

  const setOpen = (next: boolean) => setOpenOn(next ? { at, narrow } : null)

  function closeOnEscape(event: KeyboardEvent) {
    if (event.key === 'Escape' && open) {
      setOpen(false)
      toggle.current?.focus()
    }
  }

  useEffect(() => {
    dayjs.locale(dayjsLocaleFor(locale))
  }, [locale])

  const waiting = tenant && user === undefined && !failed
  const termsPage = tenant && user?.operatorTerms && !isLicencesPath(pathname) ? user.operatorTerms : null
  // A design-system frame sets --shell-min-height to its own height, so its states fit their card.
  const frame = (
    <Layout
      style={{
        height: 'var(--shell-min-height, 100dvh)',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <Layout.Header
        style={{
          flex: 'none',
          display: 'flex',
          alignItems: 'center',
          gap: spacing.sm,
          height: size.bar,
          lineHeight: 'normal',
          paddingInline: spacing.md,
          background: colour.surface,
          borderBottom: `1px solid ${colour.borderSubtle}`,
        }}
      >
        {sidebar && (
          <AxisButton
            role="subtle"
            nameKey={collapsed ? 'shell.navigation.expand' : 'shell.navigation.collapse'}
            icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
            aria-expanded={!collapsed}
            aria-controls="shell-sidebar"
            onClick={() => setCollapsed(!collapsed)}
          />
        )}
        <Link
          to={home}
          style={{ display: 'flex', alignItems: 'center', gap: spacing.sm, minWidth: 0, textDecoration: 'none' }}
        >
          <SiteMark title={t(titleKey)} />
          <Typography.Text strong ellipsis>
            {t(titleKey)}
          </Typography.Text>
        </Link>
        <div style={{ flex: 1 }} />
        {narrow ? (
          <>
            {bell}
            {tenant && <AppSwitcher locale={locale} />}
            <UserMenu account={account} legal={legal} />
            <AxisButton
              ref={toggle}
              role="subtle"
              aria-expanded={open}
              aria-controls="shell-menu"
              onClick={() => setOpen(!open)}
              onKeyDown={closeOnEscape}
            >
              {t('shell.navigation.menu')}
            </AxisButton>
          </>
        ) : (
          <Flex align="center" gap={spacing.sm}>
            {bell}
            {tenant && <AppSwitcher locale={locale} />}
            {preferences}
            <UserMenu account={account} legal={legal} />
          </Flex>
        )}
      </Layout.Header>
      {narrow && (
        <nav
          id="shell-menu"
          aria-label={t('shell.navigation.menu')}
          hidden={!open}
          onKeyDown={closeOnEscape}
          style={{
            flex: '0 1 auto',
            minHeight: 0,
            ...scrollArea,
            padding: spacing.lg,
            background: colour.surface,
            borderBottom: `1px solid ${colour.borderSubtle}`,
          }}
        >
          {navigationContent(false)}
          {preferences}
        </nav>
      )}
      <Layout hasSider={sidebar} style={{ flex: 1, minHeight: 0 }}>
        {sidebar && (
          <Layout.Sider
            id="shell-sidebar"
            width={224}
            collapsedWidth={64}
            collapsible
            collapsed={collapsed}
            trigger={null}
            style={{ background: colour.surface, borderInlineEnd: `1px solid ${colour.borderSubtle}` }}
          >
            <nav aria-label={t('shell.navigation.menu')} style={{ height: '100%', ...scrollArea }}>
              {navigationContent(collapsed)}
            </nav>
          </Layout.Sider>
        )}
        <Layout style={{ minHeight: 0 }}>
          {/* The row always wraps the content and the column, so claiming the column never remounts the page. */}
          {/* At narrow width the row is no sider layout: antd gives a sider layout's content `width: 0`, which would
                  collapse the page in a column, see docs/reference/shell.md#layout. */}
          {/* The page's frame scrolls on its own and the window does not, see docs/reference/shell.md#layout: the content
                  column above narrow width, and at narrow width the row, which holds the stacked side panel as well. */}
          <Layout
            hasSider={!narrow}
            {...(narrow ? frameProps : {})}
            style={{
              minWidth: 0,
              minHeight: 0,
              flexDirection: narrow ? 'column' : undefined,
              ...(narrow ? { ...scrollArea, position: 'relative' } : {}),
            }}
          >
            <Layout
              {...(narrow ? {} : frameProps)}
              style={{
                minWidth: 0,
                ...(narrow ? { flex: '1 0 auto' } : { ...scrollArea, flex: 1, position: 'relative' }),
              }}
            >
              {tenant && <ReadOnlyBanner locale={locale} />}
              <Layout.Content style={{ flex: '1 0 auto', background: colour.surface, padding: inset }}>
                <ContentInsetContext.Provider value={inset}>
                  <ShellSidebarContext.Provider value={sidebarContext}>
                    <ShellAsideContext.Provider value={asideContext}>
                      <ShellBarSlotContext.Provider value={barContext}>{children}</ShellBarSlotContext.Provider>
                    </ShellAsideContext.Provider>
                  </ShellSidebarContext.Provider>
                </ContentInsetContext.Provider>
              </Layout.Content>
              <div ref={setBarTarget} data-shell-bar-slot style={{ position: 'sticky', bottom: 0, zIndex: 10 }} />
            </Layout>
            {asideClaimed && (
              <div
                id="shell-aside"
                style={
                  narrow
                    ? {
                        flex: 'none',
                        width: '100%',
                        background: colour.surface,
                        borderBlockStart: `1px solid ${colour.borderSubtle}`,
                      }
                    : {
                        flex: 'none',
                        display: 'flex',
                        flexDirection: 'column',
                        background: colour.surface,
                        borderInlineStart: `1px solid ${colour.borderSubtle}`,
                      }
                }
              >
                {/* The column is as tall as the row, so a side panel fills it and scrolls, see docs/reference/shell.md#layout. */}
                <div
                  ref={setAsideTarget}
                  style={narrow ? undefined : { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
                />
              </div>
            )}
          </Layout>
        </Layout>
      </Layout>
    </Layout>
  )
  const content = waiting ? null : termsPage ? (
    <OperatorTermsPage
      operatorTerms={termsPage}
      legal={legal}
      locales={locales}
      locale={locale}
      onLocaleChange={onLocaleChange}
    />
  ) : (
    frame
  )

  // This provider sets the locale, and the tighter menu items while a page claims the sidebar, as the page draws its
  // own navigation there. It inherits the rest of the theme from the provider in theme.tsx.
  // The text colour is set here, once, so text with no colour of its own in any page follows the mode.
  return (
    <div data-theme-mode={mode} style={{ colorScheme: mode, color: colour.text }}>
      <ConfigProvider locale={antLocaleFor(locale)} theme={claimed ? claimedTheme : siteTheme}>
        {content}
      </ConfigProvider>
    </div>
  )
}
