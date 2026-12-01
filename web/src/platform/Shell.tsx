import { MenuFoldOutlined, MenuUnfoldOutlined } from '@ant-design/icons'
import { ConfigProvider, Flex, Layout, Typography, type ThemeConfig } from 'antd'
import dayjs from 'dayjs'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { AppSwitcher } from './AppSwitcher'
import { AxisButton } from './AxisButton'
import { antLocaleFor, dayjsLocaleFor } from './antLocale'
import { NotificationBell } from './NotificationBell'
import { OperatorTermsPage } from './OperatorTermsPage'
import { licencesPath } from './shellLegalLinks'
import { useCurrentUser } from './currentUser'
import { ReadOnlyBanner } from './ReadOnlyBanner'
import { PreferencesMenu } from './PreferencesMenu'
import { sizeTokens } from './designTokens'
import { ShellFooter } from './ShellFooter'
import { ShellNavigation } from './ShellNavigation'
import { ContentInsetContext } from './contentInsetContext'
import { ShellAsideContext } from './shellAsideContext'
import { ShellBarSlotContext } from './shellBarSlotContext'
import { ShellSidebarContext } from './shellSidebarContext'
import { SiteMark } from './SiteMark'
import type { NavigationItem, SiteLegal } from './site'
import { useText } from './texts'
import { useDesignTokens, useThemeMode } from './themeMode'
import { UserMenu } from './UserMenu'
import { useNarrowWidth } from './useNarrowWidth'

const headerHeight = sizeTokens.bar

// Never undefined: Ant Design wraps its children only when a theme is given, so a switch would remount the page.
const claimedTheme: ThemeConfig = { components: { Menu: { itemHeight: 32 } } }
const siteTheme: ThemeConfig = {}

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
  const claim = useCallback((id: string, closable: boolean) => {
    setClaims((all) => [...all, { id, closable }])
    return () => setClaims((all) => all.filter((claimed) => claimed.id !== id))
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
  /** Where the notification bell reads, set on an application site and, for an administrator, on the platform site. Without it the header has no bell. */
  notifications?: { path: string; sitePath: string }
  /** The privacy and terms links the footer shows, from the site the shell shows. */
  legal?: SiteLegal | null
  /** What the header shows in place of the app switcher and the account button, such as the cell console's operator name. `null` shows nothing there. */
  account?: ReactNode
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
 * and theme menu and the account button. The page keeps the browser's scroll, while the header stays at the top
 * and the sidebar's navigation stays under it with a scroll of its own. A site with two or more navigation entries
 * has a sidebar of labels that collapses to a strip of icons. A page can claim the sidebar with `ShellSidebar` and
 * draw its own navigation there, even on a one-page site, and then the page gets the tighter workspace padding.
 * A page can claim a column on the right with `ShellAside`, as wide as the panel it holds, beside the content column, from under the header to the footer. At narrow width the column is the window's width and stacks under the content column.
 * A page draws a bar at the foot of the content column with `ShellBarSlot`, which sticks to the window's foot and rests above the footer.
 * A footer runs under the page, with the copyright at the start and the legal links at the end. Without a sidebar it
 * runs across the bottom. Beside one it runs under the content column only, so the sidebar reaches the bottom of the window.
 * The page area draws on `surface`, flush with the frame, and text with no colour of its own takes `text` of the mode,
 * see docs/reference/shell.md#layout.
 * Ant Design components and dayjs follow the locale. At narrow width, below
 * 992 px, the navigation and the language and theme menu sit in a panel that a Menu button opens and closes, and
 * there is no sidebar. The app switcher stays in the header. A shell given `account` shows it in place of the app switcher
 * and the account button. While the tenant is read-only, a banner tops the content
 * column on every page, see `ReadOnlyBanner`. A shell given `account` has no tenant and shows no banner.
 */
export function Shell(props: ShellProps) {
  const { mode } = useThemeMode()
  const { colour } = useDesignTokens()
  const { locale, account } = props

  useEffect(() => {
    dayjs.locale(dayjsLocaleFor(locale))
  }, [locale])

  // This provider sets the locale. The text colour is set here, once, so text with no colour of its own in any page
  // follows the mode.
  return (
    <div data-theme-mode={mode} style={{ colorScheme: mode, color: colour.text }}>
      <ConfigProvider locale={antLocaleFor(locale)}>
        {account === undefined ? <TenantShell {...props} /> : <ShellLayout {...props} />}
      </ConfigProvider>
    </div>
  )
}

/**
 * Proposed: a tenant's shell. While the operator's new terms wait for an administrator, their page replaces every page
 * and the shell's frame, see docs/reference/shell.md#layout. A shell given `account` has no tenant, so it never asks.
 */
function TenantShell(props: ShellProps) {
  const operatorTerms = useCurrentUser()?.operatorTerms
  // The legal pages stay readable before anyone accepts, so the Licences link never leads back here.
  const legalPage = useLocation().pathname === licencesPath
  if (!operatorTerms || legalPage) {
    return <ShellLayout {...props} />
  }
  return (
    <OperatorTermsPage
      terms={operatorTerms}
      locales={props.locales}
      locale={props.locale}
      onLocaleChange={props.onLocaleChange}
      legal={props.legal}
    />
  )
}

/** The shell's frame and pages, which `Shell` draws. */
function ShellLayout({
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
  const { pathname, state } = useLocation()
  const { colour, spacing } = useDesignTokens()
  // A page that matches no entry, such as a form opened from a table, marks the entry of the address it was opened
  // from, which a link passes in history state, see docs/reference/shell.md#layout.
  const from: unknown = (state as { from?: unknown } | null)?.from
  const activeKey =
    activeNavigationKey(navigation, pathname) ??
    (typeof from === 'string' ? activeNavigationKey(navigation, from.split(/[?#]/, 1)[0]) : undefined)
  const narrow = useNarrowWidth()
  // The panel is open for the path it was opened on, so following a link or leaving narrow width closes it.
  const [openOn, setOpenOn] = useState<{ pathname: string; narrow: boolean } | null>(null)
  const open = narrow && openOn?.pathname === pathname && openOn.narrow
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
  const hasAccount = account !== undefined
  const preferences = <PreferencesMenu locales={locales} locale={locale} onLocaleChange={onLocaleChange} />

  const bell = notifications && <NotificationBell path={notifications.path} sitePath={notifications.sitePath} />

  const setOpen = (next: boolean) => setOpenOn(next ? { pathname, narrow } : null)

  function closeOnEscape(event: KeyboardEvent) {
    if (event.key === 'Escape' && open) {
      setOpen(false)
      toggle.current?.focus()
    }
  }

  // This provider sets the tighter menu items while a page claims the sidebar, as the page draws its own navigation
  // there. It inherits the rest of the theme, and the locale, from the providers above it.
  return (
    <>
      <ConfigProvider theme={claimed ? claimedTheme : siteTheme}>
        {/* A design-system frame sets --shell-min-height to its own height, so its states fit their card. */}
        <Layout style={{ minHeight: 'var(--shell-min-height, 100vh)' }}>
          <Layout.Header
            style={{
              position: 'sticky',
              top: 0,
              zIndex: 10,
              display: 'flex',
              alignItems: 'center',
              gap: spacing.sm,
              height: headerHeight,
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
                {hasAccount ? account : <AppSwitcher locale={locale} />}
                {!hasAccount && <UserMenu />}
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
                {!hasAccount && <AppSwitcher locale={locale} />}
                {preferences}
                {hasAccount ? account : <UserMenu />}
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
                padding: spacing.lg,
                background: colour.surface,
                borderBottom: `1px solid ${colour.borderSubtle}`,
              }}
            >
              {navigationContent(false)}
              {preferences}
            </nav>
          )}
          <Layout hasSider={sidebar}>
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
                <nav
                  aria-label={t('shell.navigation.menu')}
                  style={{
                    position: 'sticky',
                    top: headerHeight,
                    maxHeight: `calc(var(--shell-min-height, 100vh) - ${headerHeight}px)`,
                    overflowY: 'auto',
                    // A scroll area stops at its end, so the page does not scroll,
                    // see docs/reference/actions-and-controls.md#scroll-areas.
                    overscrollBehavior: 'contain',
                  }}
                >
                  {navigationContent(collapsed)}
                </nav>
              </Layout.Sider>
            )}
            <Layout>
              {/* The row always wraps the content and the column, so claiming the column never remounts the page. */}
              {/* At narrow width the row is no sider layout: antd gives a sider layout's content `width: 0`, which would
                  collapse the page in a column, see docs/reference/shell.md#layout. */}
              <Layout hasSider={!narrow} style={{ minWidth: 0, flexDirection: narrow ? 'column' : undefined }}>
                <Layout style={{ minWidth: 0 }}>
                  {!hasAccount && <ReadOnlyBanner />}
                  <Layout.Content style={{ background: colour.surface, padding: inset }}>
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
                            background: colour.surface,
                            borderInlineStart: `1px solid ${colour.borderSubtle}`,
                          }
                    }
                  >
                    <div ref={setAsideTarget} style={{ position: 'sticky', top: headerHeight }} />
                  </div>
                )}
              </Layout>
              {sidebar && <ShellFooter legal={legal} />}
            </Layout>
          </Layout>
          {!sidebar && <ShellFooter legal={legal} />}
        </Layout>
      </ConfigProvider>
    </>
  )
}
