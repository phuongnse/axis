import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfigProvider, DatePicker, Drawer, Table, theme } from 'antd'
import viVN from 'antd/locale/vi_VN'
import dayjs from 'dayjs'
import { useContext, useEffect, useState, type ReactNode } from 'react'
import { MemoryRouter, type InitialEntry } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyDescription, isSelectedItem, isSiderLayout } from '../test/antd'
import { antLocaleFor, dayjsLocaleFor } from './antLocale'
import { resetCurrentUser, sharedCurrentUser } from './currentUserCache'
import { ContentInsetContext } from './contentInsetContext'
import { breakpointTokens, designTokensFor, sizeTokens, spacingTokens } from './designTokens'
import { PreferencesMenu } from './PreferencesMenu'
import { SaveBar } from './SaveBar'
import { PartBoundary, SectionPart, SectionParts } from './SectionParts'
import { Shell } from './Shell'
import type { AccountMenuIdentity } from './UserMenu'
import { ShellNavigation } from './ShellNavigation'
import { ShellAside } from './shellAside'
import { ShellSidebar } from './shellSidebar'
import { useShellSidebar } from './shellSidebarContext'
import { SidePanel } from './SidePanel'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { platformCatalog, text } from '../test/texts'
import { stubWindowWidth } from '../test/windowWidth'

const catalogs = [platformCatalog]

const notesNavigation = [
  { key: 'home', path: '/', labelKey: 'nav.home' },
  { key: 'notes', path: '/e2e/notes', labelKey: 'nav.notes' },
  { key: 'categories', path: '/e2e/categories', labelKey: 'nav.categories' },
]
const navigationTexts = [
  {
    texts: {
      'nav.home': 'Landing',
      'nav.notes': 'Notes',
      'nav.categories': 'Categories',
      'site.title': 'Workspace',
    },
    fallbackTexts: {},
  },
  platformCatalog,
]

/** Shows the content inset that the shell gives the content area, which a band reaches past. */
function InsetReader() {
  const inset = useContext(ContentInsetContext)
  return <span data-testid="inset">{inset}</span>
}

/** Two parts of one section column, so the rule above the second part can be read. */
function twoParts(prefix: string) {
  return (
    <SectionParts>
      {['one', 'two'].map((name) => (
        <SectionPart key={name} testName={`${prefix}-${name}`} heading={{ title: name, line: '' }}>
          <span>Fields</span>
        </SectionPart>
      ))}
    </SectionParts>
  )
}

/** The rule above a part, which is the part's previous sibling, see SectionParts. */
function ruleAbove(testName: string) {
  return screen.getByTestId(`studio-section-${testName}`).previousElementSibling as HTMLElement
}

/** Shows the container background token the theme gives components inside the shell. */
function Background() {
  const { token } = theme.useToken()
  return <span data-testid="background">{token.colorBgContainer}</span>
}

function shellFor(
  navigation: typeof notesNavigation,
  children: ReactNode,
  locale = 'en',
  initialEntries: InitialEntry[] = ['/'],
) {
  return (
    <MemoryRouter initialEntries={initialEntries}>
      <ThemeModeProvider>
        <TextProvider catalogs={navigation.length > 0 ? navigationTexts : catalogs} development={false}>
          <Shell
            titleKey="site.title"
            navigation={navigation}
            locales={['en', 'vi']}
            locale={locale}
            onLocaleChange={() => {}}
          >
            {children}
          </Shell>
        </TextProvider>
      </ThemeModeProvider>
    </MemoryRouter>
  )
}

function renderShell(
  locale: string,
  initialEntries: InitialEntry[] = ['/'],
  navigation: typeof notesNavigation = [],
  children: ReactNode = <DatePicker />,
) {
  return render(shellFor(navigation, children, locale, initialEntries))
}

// Nobody is signed in, so the shell draws its frame at once, as it waits for GET /api/me before it draws anything.
beforeEach(async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ title: 'Not found', status: 404 }), { status: 404 })),
  )
  await sharedCurrentUser(async () => null)
})

afterEach(() => {
  dayjs.locale('en')
})

describe('Shell', () => {
  it('shows Ant Design components in English for en', () => {
    renderShell('en')

    expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', 'Select date')
    expect(dayjs.locale()).toBe('en')
  })

  it('shows Ant Design components in Vietnamese for vi', () => {
    renderShell('vi')

    // The date placeholder of Ant Design's vi_VN locale.
    expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', 'Chọn thời điểm')
    expect(dayjs.locale()).toBe('vi')
  })

  it('shows an empty table in Vietnamese for vi', () => {
    renderShell('vi', ['/'], [], <Table columns={[{ title: 'Name', dataIndex: 'name' }]} dataSource={[]} />)

    expect(emptyDescription(viVN.Empty!.description!)).toBeInTheDocument()
  })
})

describe.each(['light', 'dark'] as const)('Shell in %s mode', (mode) => {
  beforeEach(() => localStorage.setItem('axis.themeMode', mode))

  it('gives components the background token of the mode', () => {
    renderShell('en', ['/'], [], <Background />)

    const expected = theme.getDesignToken({
      algorithm: mode === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm,
    }).colorBgContainer
    expect(screen.getByTestId('background')).toHaveTextContent(expected)
  })

  it('draws the page area on surface', () => {
    renderShell('en')

    expect(screen.getByRole('main')).toHaveStyle({ background: designTokensFor(mode).colour.surface })
  })
})

it('gives dark mode a different background token from light mode', () => {
  expect(theme.getDesignToken({ algorithm: theme.darkAlgorithm }).colorBgContainer).not.toBe(
    theme.getDesignToken({ algorithm: theme.defaultAlgorithm }).colorBgContainer,
  )
})

describe('Shell navigation', () => {
  it('marks the entry above a form page as the current page', () => {
    renderShell('en', ['/e2e/notes/new'], notesNavigation)

    expect(screen.getByRole('link', { name: 'Notes' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Categories' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: 'Landing' })).not.toHaveAttribute('aria-current')
  })

  it('marks the entry of the address a page was opened from when no entry matches the page', () => {
    renderShell('en', [{ pathname: '/e2e/noteform/new', state: { from: '/e2e/notes?page=2' } }], notesNavigation)

    expect(screen.getByRole('link', { name: 'Notes' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Categories' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: 'Landing' })).not.toHaveAttribute('aria-current')
  })

  it('marks no entry for a page that matches no entry and was opened with no address it came from', () => {
    renderShell('en', ['/e2e/noteform/new'], notesNavigation)

    for (const link of screen.getAllByRole('link')) {
      expect(link).not.toHaveAttribute('aria-current')
    }
  })

  it('marks the entry of the page itself rather than the address it was opened from', () => {
    renderShell('en', [{ pathname: '/e2e/categories', state: { from: '/e2e/notes' } }], notesNavigation)

    expect(screen.getByRole('link', { name: 'Categories' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Notes' })).not.toHaveAttribute('aria-current')
  })

  it('matches the site path ignoring letter case', () => {
    renderShell('en', ['/E2E/Notes'], notesNavigation)

    expect(screen.getByRole('link', { name: 'Notes' })).toHaveAttribute('aria-current', 'page')
  })

  it('marks Home only on the home path', () => {
    renderShell('en', ['/studio'], notesNavigation)

    expect(screen.getByRole('link', { name: 'Landing' })).not.toHaveAttribute('aria-current')
  })

  it('marks Home on the home path', () => {
    renderShell('en', ['/'], notesNavigation)

    expect(screen.getByRole('link', { name: 'Landing' })).toHaveAttribute('aria-current', 'page')
  })
})

describe('Shell at narrow width', () => {
  beforeEach(() => {
    stubWindowWidth(breakpointTokens.narrowWidth - 1)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('stacks the right column under the content at the width of the window', async () => {
    renderShell(
      'en',
      ['/'],
      notesNavigation.slice(0, 1),
      <ShellAside>
        <p>Side</p>
      </ShellAside>,
    )

    const column = (await screen.findByText('Side')).closest('#shell-aside')!
    expect(column).toHaveStyle({ width: '100%' })
    expect(column.parentElement).toHaveStyle({ flexDirection: 'column' })
  })

  it('does not give the page zero width, as a sider layout would', async () => {
    renderShell(
      'en',
      ['/'],
      notesNavigation.slice(0, 1),
      <ShellAside>
        <p>Side</p>
      </ShellAside>,
    )

    const row = (await screen.findByText('Side')).closest('#shell-aside')!.parentElement!
    expect(isSiderLayout(row)).toBe(false)
    expect(row.querySelector('main')).not.toHaveStyle({ width: '0px' })
  })

  it('hides the navigation behind a closed Menu button', () => {
    renderShell('en', ['/'], notesNavigation)

    expect(screen.getByRole('button', { name: text('shell.navigation.menu') })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(screen.queryByRole('link', { name: 'Notes' })).not.toBeInTheDocument()
  })

  it('opens the navigation with Enter and closes it with Escape, returning focus to the button', async () => {
    renderShell('en', ['/'], notesNavigation)
    const button = screen.getByRole('button', { name: text('shell.navigation.menu') })

    button.focus()
    await userEvent.keyboard('{Enter}')
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Notes' })).toBeVisible()

    await userEvent.keyboard('{Escape}')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('link', { name: 'Notes' })).not.toBeInTheDocument()
    expect(button).toHaveFocus()
  })

  it('closes the navigation with Escape from inside the panel', async () => {
    renderShell('en', ['/'], notesNavigation)
    const button = screen.getByRole('button', { name: text('shell.navigation.menu') })
    await userEvent.click(button)

    screen.getByRole('link', { name: 'Notes' }).focus()
    await userEvent.keyboard('{Escape}')

    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveFocus()
  })

  it('closes the navigation after a link is followed', async () => {
    renderShell('en', ['/'], notesNavigation)
    const button = screen.getByRole('button', { name: text('shell.navigation.menu') })
    await userEvent.click(button)

    await userEvent.click(screen.getByRole('link', { name: 'Notes' }))

    expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes the navigation when a claimed link changes only ?section=', async () => {
    renderShell(
      'en',
      ['/e2e/notes'],
      notesNavigation,
      <ShellSidebar>
        <ShellNavigation
          entries={[
            { key: 'a', path: '/e2e/notes', label: 'View A' },
            { key: 'b', path: '/e2e/notes?section=b', label: 'View B' },
          ]}
          activeKey="a"
        />
      </ShellSidebar>,
    )
    const button = screen.getByRole('button', { name: text('shell.navigation.menu') })
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')

    await userEvent.click(await screen.findByRole('link', { name: 'View B' }))

    expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  it('moves the language and theme menu into the panel', async () => {
    renderShell('en', ['/'], notesNavigation)
    expect(screen.queryByRole('button', { name: text('shell.preferences.label') })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: text('shell.navigation.menu') }))

    const panel = document.getElementById('shell-menu')!
    expect(within(panel).getByRole('button', { name: text('shell.preferences.label') })).toBeVisible()
    expect(
      within(screen.getByRole('banner')).queryByRole('button', { name: text('shell.preferences.label') }),
    ).toBeNull()
  })
})

describe('PreferencesMenu', () => {
  const preferenceTexts = [platformCatalog]

  function renderPreferences(onLocaleChange = vi.fn()) {
    render(
      <ThemeModeProvider>
        <TextProvider catalogs={preferenceTexts} development={false}>
          <PreferencesMenu locales={['en', 'vi']} locale="en" onLocaleChange={onLocaleChange} />
        </TextProvider>
      </ThemeModeProvider>,
    )
    return onLocaleChange
  }

  async function openMenu() {
    await userEvent.click(screen.getByRole('button', { name: text('shell.preferences.label') }))
    return screen.findByRole('menu', { name: text('shell.preferences.label') })
  }

  it('lists the languages and the themes in two groups, with the current ones marked', async () => {
    localStorage.setItem('axis.themeMode', 'light')
    renderPreferences()

    const menu = within(await openMenu())

    expect(menu.getByText(text('shell.locale.label'))).toBeInTheDocument()
    expect(menu.getByText(text('shell.theme.label'))).toBeInTheDocument()
    expect(menu.getByRole('menuitemradio', { name: text('shell.locale.en') })).toHaveAttribute('aria-checked', 'true')
    expect(menu.getByRole('menuitemradio', { name: text('shell.locale.vi') })).toHaveAttribute('aria-checked', 'false')
    expect(menu.getByRole('menuitemradio', { name: text('shell.theme.system') })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    expect(menu.getByRole('menuitemradio', { name: text('shell.theme.light') })).toHaveAttribute('aria-checked', 'true')
    expect(menu.getByRole('menuitemradio', { name: text('shell.theme.dark') })).toHaveAttribute('aria-checked', 'false')
  })

  it('marks System as the current theme when nothing is stored', async () => {
    localStorage.clear()
    renderPreferences()

    const menu = within(await openMenu())

    expect(menu.getByRole('menuitemradio', { name: text('shell.theme.system') })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(menu.getByRole('menuitemradio', { name: text('shell.theme.light') })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    expect(menu.getByRole('menuitemradio', { name: text('shell.theme.dark') })).toHaveAttribute('aria-checked', 'false')
  })

  it('picks the system setting, stores it and marks it as current', async () => {
    localStorage.setItem('axis.themeMode', 'dark')
    renderPreferences()

    await userEvent.click(within(await openMenu()).getByRole('menuitemradio', { name: text('shell.theme.system') }))

    expect(localStorage.getItem('axis.themeMode')).toBe('system')
    const menu = within(await openMenu())
    expect(menu.getByRole('menuitemradio', { name: text('shell.theme.system') })).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(menu.getByRole('menuitemradio', { name: text('shell.theme.dark') })).toHaveAttribute('aria-checked', 'false')
  })

  it('asks for the picked language, and not for the current one', async () => {
    const onLocaleChange = renderPreferences()

    await userEvent.click(within(await openMenu()).getByRole('menuitemradio', { name: text('shell.locale.en') }))
    expect(onLocaleChange).not.toHaveBeenCalled()

    await userEvent.click(within(await openMenu()).getByRole('menuitemradio', { name: text('shell.locale.vi') }))
    expect(onLocaleChange).toHaveBeenCalledExactlyOnceWith('vi')
  })

  it('marks the current language and theme as selected, with no divider between the groups', async () => {
    localStorage.setItem('axis.themeMode', 'light')
    renderPreferences()

    const menu = within(await openMenu())

    expect(isSelectedItem(menu.getByRole('menuitemradio', { name: text('shell.locale.en') }))).toBe(true)
    expect(isSelectedItem(menu.getByRole('menuitemradio', { name: text('shell.theme.light') }))).toBe(true)
    expect(isSelectedItem(menu.getByRole('menuitemradio', { name: text('shell.locale.vi') }))).toBe(false)
    expect(isSelectedItem(menu.getByRole('menuitemradio', { name: text('shell.theme.dark') }))).toBe(false)
    expect(menu.queryAllByRole('separator')).toHaveLength(0)
  })

  it('switches to the dark theme, stores it and marks it as current', async () => {
    localStorage.setItem('axis.themeMode', 'light')
    renderPreferences()

    await userEvent.click(within(await openMenu()).getByRole('menuitemradio', { name: text('shell.theme.dark') }))

    expect(localStorage.getItem('axis.themeMode')).toBe('dark')
    const menu = within(await openMenu())
    expect(menu.getByRole('menuitemradio', { name: text('shell.theme.dark') })).toHaveAttribute('aria-checked', 'true')
    expect(menu.getByRole('menuitemradio', { name: text('shell.theme.light') })).toHaveAttribute(
      'aria-checked',
      'false',
    )
  })
})

describe('Shell above narrow width', () => {
  it('shows the navigation in a sidebar without a Menu button', () => {
    renderShell('en', ['/'], notesNavigation)

    expect(screen.queryByRole('button', { name: text('shell.navigation.menu') })).not.toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: text('shell.navigation.menu') })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Notes' })).toBeVisible()
    expect(screen.getByRole('button', { name: text('shell.navigation.collapse') })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('links the mark and the title to the first navigation page', () => {
    renderShell('en', ['/e2e/notes'], notesNavigation)

    const home = within(screen.getByRole('banner')).getByRole('link', { name: 'Workspace' })
    expect(home).toHaveAttribute('href', '/')
    expect(home).toHaveTextContent('W')
  })

  it('collapses the sidebar to icons and opens it again, naming what the button does', async () => {
    renderShell('en', ['/'], notesNavigation)

    await userEvent.click(screen.getByRole('button', { name: text('shell.navigation.collapse') }))

    const expand = screen.getByRole('button', { name: text('shell.navigation.expand') })
    expect(expand).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: text('shell.navigation.collapse') })).not.toBeInTheDocument()
    await userEvent.hover(screen.getByRole('menuitem', { name: 'Notes' }))
    await waitFor(() => expect(screen.getAllByRole('tooltip').map((tooltip) => tooltip.textContent)).toContain('Notes'))

    await userEvent.click(expand)

    expect(screen.getByRole('button', { name: text('shell.navigation.collapse') })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('names the collapse button in a tooltip on keyboard focus', async () => {
    renderShell('en', ['/'], notesNavigation)

    await userEvent.tab()

    expect(screen.getByRole('button', { name: text('shell.navigation.collapse') })).toHaveFocus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent(text('shell.navigation.collapse'))
  })

  it('names the language and theme button in a tooltip on keyboard focus', async () => {
    renderShell('en', ['/'], notesNavigation)

    await userEvent.tab()
    await userEvent.tab()
    await userEvent.tab()

    expect(screen.getByRole('button', { name: text('shell.preferences.label') })).toHaveFocus()
    await waitFor(() =>
      expect(screen.getAllByRole('tooltip').map((tooltip) => tooltip.textContent)).toContain(
        text('shell.preferences.label'),
      ),
    )
  })

  it('stays collapsed while the person follows a navigation link', async () => {
    renderShell('en', ['/'], notesNavigation)
    await userEvent.click(screen.getByRole('button', { name: text('shell.navigation.collapse') }))
    // The collapsed entry's tooltip repeats its link outside the navigation, so look inside the navigation.
    const navigation = within(screen.getByRole('navigation', { name: text('shell.navigation.menu') }))

    await userEvent.click(navigation.getByRole('link', { name: 'Categories' }))

    expect(navigation.getByRole('link', { name: 'Categories' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: text('shell.navigation.expand') })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('shows an open entry as its label alone, with no icon and no count', () => {
    renderShell('en', ['/'], notesNavigation)

    const entries = screen.getAllByRole('menuitem')
    expect(entries.map((entry) => entry.textContent)).toEqual(['Landing', 'Notes', 'Categories'])
    for (const entry of entries) {
      expect(entry.querySelector('.anticon')).toBeNull()
    }
  })

  it('shows a collapsed entry as an icon, with the label in a tooltip', async () => {
    renderShell('en', ['/'], notesNavigation)

    await userEvent.click(screen.getByRole('button', { name: text('shell.navigation.collapse') }))

    for (const entry of screen.getAllByRole('menuitem')) {
      expect(entry.querySelector('.anticon')).toHaveAttribute('aria-hidden', 'true')
    }
    await userEvent.hover(screen.getByRole('menuitem', { name: 'Categories' }))
    await waitFor(() =>
      expect(screen.getAllByRole('tooltip').map((tooltip) => tooltip.textContent)).toContain('Categories'),
    )
  })

  it('has no sidebar and no collapse button on a one-page site', () => {
    renderShell('en', ['/'], notesNavigation.slice(0, 1))

    expect(screen.queryByRole('navigation', { name: text('shell.navigation.menu') })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text('shell.navigation.collapse') })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text('shell.navigation.expand') })).not.toBeInTheDocument()
  })
})

describe('Shell sidebar claimed by a page', () => {
  const claimed = [
    { key: 'entities', path: '/studio/entities', label: 'Items' },
    { key: 'releases', path: '/studio/releases', label: 'Shipments' },
  ]

  function ClaimedNavigation() {
    const { collapsed } = useShellSidebar()
    return <ShellNavigation entries={claimed} activeKey="entities" collapsed={collapsed} />
  }

  function claim() {
    return (
      <ShellSidebar>
        <ClaimedNavigation />
      </ShellSidebar>
    )
  }

  it("replaces the site's entries and shows the collapse button on a one-page site", async () => {
    renderShell('en', ['/'], notesNavigation.slice(0, 1), claim())

    const navigation = within(await screen.findByRole('navigation', { name: text('shell.navigation.menu') }))
    expect(navigation.getByRole('link', { name: 'Items' })).toHaveAttribute('aria-current', 'page')
    expect(navigation.getByRole('link', { name: 'Shipments' })).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Landing' })).toBeNull()
    expect(screen.getByRole('button', { name: text('shell.navigation.collapse') })).toBeVisible()
  })

  it("replaces the site's entries on a site with several", async () => {
    renderShell('en', ['/'], notesNavigation, claim())

    await screen.findByRole('link', { name: 'Items' })
    expect(screen.queryByRole('link', { name: 'Notes' })).toBeNull()
  })

  it("gives the sidebar back to the site's entries when the page stops claiming it", async () => {
    const view = renderShell('en', ['/'], notesNavigation.slice(0, 1), claim())
    await screen.findByRole('link', { name: 'Items' })

    view.rerender(shellFor(notesNavigation.slice(0, 1), <p>No claim</p>))

    expect(screen.queryByRole('navigation', { name: text('shell.navigation.menu') })).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.navigation.collapse') })).toBeNull()
  })

  it('collapses the claimed entries to icons with the collapse button', async () => {
    renderShell('en', ['/'], notesNavigation.slice(0, 1), claim())
    await screen.findByRole('link', { name: 'Items' })

    await userEvent.click(screen.getByRole('button', { name: text('shell.navigation.collapse') }))

    for (const entry of screen.getAllByRole('menuitem')) {
      expect(entry.querySelector('.anticon')).toHaveAttribute('aria-hidden', 'true')
    }
    await userEvent.hover(screen.getByRole('menuitem', { name: 'Shipments' }))
    await waitFor(() =>
      expect(screen.getAllByRole('tooltip').map((tooltip) => tooltip.textContent)).toContain('Shipments'),
    )
  })

  it('mounts a page that claims the sidebar once', async () => {
    let mounts = 0
    function Counted() {
      useEffect(() => {
        mounts += 1
      }, [])
      return claim()
    }
    renderShell('en', ['/'], notesNavigation.slice(0, 1), <Counted />)

    await screen.findByRole('link', { name: 'Items' })

    expect(mounts).toBe(1)
  })

  it('gives the content area its inset of spacing-lg, which a page reads, while no page claims the sidebar', () => {
    renderShell('en', ['/'], notesNavigation.slice(0, 1), <InsetReader />)

    expect(screen.getByTestId('inset').textContent).toBe(String(spacingTokens.lg))
  })

  it('gives the content area its inset of spacing-md once a page claims the sidebar', async () => {
    renderShell(
      'en',
      ['/'],
      notesNavigation.slice(0, 1),
      <>
        {claim()}
        <InsetReader />
      </>,
    )

    await waitFor(() => expect(screen.getByTestId('inset').textContent).toBe(String(spacingTokens.md)))
  })

  it("reaches the content inset of spacing-lg with the page's rules, while no page claims the sidebar", () => {
    renderShell('en', ['/'], notesNavigation.slice(0, 1), twoParts('page'))

    expect(ruleAbove('page-two')).toHaveStyle({
      marginLeft: `-${spacingTokens.lg}px`,
      marginRight: `-${spacingTokens.lg}px`,
    })
  })

  it("reaches the content inset of spacing-md with the page's rules once a page claims the sidebar", async () => {
    renderShell(
      'en',
      ['/'],
      notesNavigation.slice(0, 1),
      <>
        {claim()}
        {twoParts('page')}
      </>,
    )

    await waitFor(() =>
      expect(ruleAbove('page-two')).toHaveStyle({
        marginLeft: `-${spacingTokens.md}px`,
        marginRight: `-${spacingTokens.md}px`,
      }),
    )
  })
})

describe("A section's rule inside a side panel or a drawer", () => {
  it("gives a rule in a side panel margins of the panel's padding, and the page rule its inset in the same render", async () => {
    renderShell(
      'en',
      ['/'],
      notesNavigation.slice(0, 1),
      <>
        {twoParts('page')}
        <SidePanel id="panel" title="Panel" testId="panel">
          {twoParts('panel')}
        </SidePanel>
      </>,
    )

    await screen.findByTestId('studio-section-panel-two')
    expect(ruleAbove('panel-two')).toHaveStyle({
      marginLeft: `-${spacingTokens.sm}px`,
      marginRight: `-${spacingTokens.sm}px`,
    })
    expect(ruleAbove('page-two')).toHaveStyle({
      marginLeft: `-${spacingTokens.lg}px`,
      marginRight: `-${spacingTokens.lg}px`,
    })
  })

  it('gives no margin to a rule in an open drawer whose body is a part boundary, and the page rule its inset', async () => {
    renderShell(
      'en',
      ['/'],
      notesNavigation.slice(0, 1),
      <>
        {twoParts('page')}
        <Drawer open title="Drawer">
          <PartBoundary>{twoParts('drawer')}</PartBoundary>
        </Drawer>
      </>,
    )

    await screen.findByTestId('studio-section-drawer-two')
    expect(ruleAbove('drawer-two').style.marginLeft).toBe('')
    expect(ruleAbove('drawer-two').style.marginRight).toBe('')
    expect(ruleAbove('page-two')).toHaveStyle({
      marginLeft: `-${spacingTokens.lg}px`,
      marginRight: `-${spacingTokens.lg}px`,
    })
  })
})

describe('Shell right column claimed by a page', () => {
  it('draws the children of a page in a column, and removes the column with the page', async () => {
    const view = renderShell(
      'en',
      ['/'],
      notesNavigation.slice(0, 1),
      <ShellAside>
        <p>Side</p>
      </ShellAside>,
    )

    const column = await waitFor(() => {
      const found = document.getElementById('shell-aside')
      expect(found).not.toBeNull()
      return found!
    })
    expect(column).toContainElement(await screen.findByText('Side'))
    expect(column).not.toHaveStyle({ width: `${sizeTokens.sidePanel}px` })

    view.rerender(shellFor(notesNavigation.slice(0, 1), <p>No claim</p>))

    expect(document.getElementById('shell-aside')).toBeNull()
    expect(screen.queryByText('Side')).toBeNull()
  })

  it('shows the newest panel a person opened over a panel with no close button, which returns when it ends', async () => {
    function Panels({ opened }: { opened: boolean }) {
      return (
        <>
          <ShellAside closable={false}>
            <p>Stage</p>
          </ShellAside>
          {opened && (
            <ShellAside>
              <p>Issues</p>
            </ShellAside>
          )}
        </>
      )
    }
    const view = renderShell('en', ['/'], notesNavigation.slice(0, 1), <Panels opened={false} />)
    await screen.findByText('Stage')

    view.rerender(shellFor(notesNavigation.slice(0, 1), <Panels opened />))

    await screen.findByText('Issues')
    expect(screen.queryByText('Stage')).toBeNull()

    view.rerender(shellFor(notesNavigation.slice(0, 1), <Panels opened={false} />))

    await screen.findByText('Stage')
    expect(screen.queryByText('Issues')).toBeNull()
  })

  it('closes the panel a person opened when another opens, and the first does not return when the second closes', async () => {
    const firstClosed = vi.fn()
    function Panels({ second }: { second: boolean }) {
      const [first, setFirst] = useState(true)
      return (
        <>
          {first && (
            <SidePanel
              id="first"
              title="First"
              closeNameKey="shell.studio.problems.close"
              onClose={() => {
                firstClosed()
                setFirst(false)
              }}
              testId="first"
            >
              <p>First body</p>
            </SidePanel>
          )}
          {second && (
            <SidePanel
              id="second"
              title="Second"
              closeNameKey="shell.studio.problems.close"
              onClose={() => {}}
              testId="second"
            >
              <p>Second body</p>
            </SidePanel>
          )}
        </>
      )
    }
    const view = renderShell('en', ['/'], notesNavigation.slice(0, 1), <Panels second={false} />)
    await screen.findByText('First body')

    view.rerender(shellFor(notesNavigation.slice(0, 1), <Panels second />))

    await screen.findByText('Second body')
    expect(firstClosed).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('First body')).toBeNull()

    view.rerender(shellFor(notesNavigation.slice(0, 1), <Panels second={false} />))

    await waitFor(() => expect(screen.queryByText('Second body')).toBeNull())
    expect(screen.queryByText('First body')).toBeNull()
  })

  it('mounts a page that claims the right column once', async () => {
    let mounts = 0
    function Counted() {
      useEffect(() => {
        mounts += 1
      }, [])
      return (
        <ShellAside>
          <p>Side</p>
        </ShellAside>
      )
    }
    renderShell('en', ['/'], notesNavigation.slice(0, 1), <Counted />)

    await screen.findByText('Side')

    expect(mounts).toBe(1)
  })
})

describe('ShellNavigation groups', () => {
  const groups = [
    {
      key: 'model',
      label: 'Model',
      entries: [{ key: 'entities', path: '/studio/entities', label: 'Items' }],
    },
  ]

  it('shows the title of an open group above its entries, with no rule', () => {
    render(
      <MemoryRouter>
        <ShellNavigation entries={groups} />
      </MemoryRouter>,
    )

    expect(screen.getByText('Model')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Items' })).toBeVisible()
    expect(screen.queryByRole('separator')).toBeNull()
  })

  it('replaces the title of a collapsed group with a thin rule', () => {
    render(
      <MemoryRouter>
        <ShellNavigation entries={groups} collapsed />
      </MemoryRouter>,
    )

    expect(screen.queryByText('Model')).toBeNull()
    expect(screen.getByRole('separator')).toBeInTheDocument()
  })
})

describe('ShellNavigation parent entries', () => {
  // rc-menu reads the legacy `which` of a key event, which userEvent leaves at 0, so the keys go in with it.
  const press = (key: string, which: number) =>
    fireEvent.keyDown(document.activeElement!, { key, keyCode: which, which })
  const focus = (element: HTMLElement) => act(() => element.focus())

  const requests = {
    key: 'requests',
    label: 'Requests',
    icon: 'inbox',
    children: [
      { key: 'all', path: '/r/all', label: 'Everything' },
      { key: 'mine', path: '/r/mine', label: 'Mine' },
    ],
  }

  it('opens and folds in place with the keyboard', async () => {
    render(
      <MemoryRouter>
        <ShellNavigation entries={[requests]} />
      </MemoryRouter>,
    )
    const parent = screen.getByRole('menuitem', { name: 'Requests' })
    expect(parent).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('link', { name: 'Everything' })).toBeNull()

    focus(parent)
    press('Enter', 13)
    expect(parent).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Everything' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Mine' })).toBeInTheDocument()

    press('Enter', 13)
    expect(parent).toHaveAttribute('aria-expanded', 'false')
    await waitFor(() => expect(screen.getByRole('link', { name: 'Everything', hidden: true })).not.toBeVisible())
  })

  const parents = [
    { key: 'history', path: '/studio?view=history', label: 'Journal' },
    {
      key: 'requests',
      label: 'Assistant asks',
      icon: 'inbox',
      children: [
        { key: 'requests:all', path: '/studio?view=requests', label: 'Every ask' },
        { key: 'requests:needsAction', path: '/studio?view=requests&filter=x', label: 'Waiting on you' },
      ],
    },
  ]
  // Without motion a folded submenu leaves the document at once, as jsdom runs no animations.
  const navigation = (activeKey: string, collapsed = false, entries: typeof parents = parents) => (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <MemoryRouter>
        <ShellNavigation entries={entries} activeKey={activeKey} collapsed={collapsed} />
      </MemoryRouter>
    </ConfigProvider>
  )

  it('opens by itself while one of its entries is marked', () => {
    render(navigation('requests:needsAction'))

    expect(screen.getByRole('link', { name: 'Waiting on you' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Every ask' })).toBeVisible()
  })

  it('stays folded after a click on its title, until another entry is marked', async () => {
    const { rerender } = render(navigation('requests:all'))

    const title = screen.getByRole('menuitem', { name: 'Assistant asks' })
    await userEvent.click(title)
    expect(title).toHaveAttribute('aria-expanded', 'false')

    rerender(navigation('requests:all'))
    expect(title).toHaveAttribute('aria-expanded', 'false')

    rerender(navigation('requests:needsAction'))
    expect(title).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Waiting on you' })).toBeVisible()
  })

  it('opens again after another entry is marked and the parent is marked back', async () => {
    const { rerender } = render(navigation('requests:all'))

    const title = screen.getByRole('menuitem', { name: 'Assistant asks' })
    await userEvent.click(title)
    expect(title).toHaveAttribute('aria-expanded', 'false')

    rerender(navigation('history'))
    rerender(navigation('requests:all'))

    expect(title).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Every ask' })).toBeVisible()
  })

  it('opens when it is drawn after its marked entry, as the reader arrives after the sidebar', () => {
    const { rerender } = render(navigation('requests:all', false, [parents[0]]))
    expect(screen.queryByRole('menuitem', { name: 'Assistant asks' })).toBeNull()

    rerender(navigation('requests:all'))

    expect(screen.getByRole('menuitem', { name: 'Assistant asks' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('link', { name: 'Every ask' })).toBeVisible()
  })

  it('keeps the parent icon when collapsed, and its entries as icons', () => {
    render(navigation('requests:all', true))

    expect(
      screen.getByRole('menuitem', { name: 'Assistant asks' }).querySelector('.anticon[aria-hidden="true"]'),
    ).not.toBeNull()
  })

  it('shows a collapsed parent as its icon, with none of its entries in place', () => {
    render(
      <MemoryRouter>
        <ShellNavigation entries={[requests]} activeKey="mine" collapsed />
      </MemoryRouter>,
    )

    expect(screen.getByRole('menuitem', { name: 'Requests' })).toBeInTheDocument()
    expect(screen.getByRole('img', { hidden: true })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Everything' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Mine' })).toBeNull()
  })
})

describe('Shell scrolling', () => {
  it('is as tall as the window and never scrolls it, so the header stays at the top', () => {
    const { container } = renderShell('en', ['/'], notesNavigation)

    const root = screen.getByRole('banner').parentElement!
    expect(root).toHaveStyle({ height: 'var(--shell-min-height, 100dvh)', overflow: 'hidden' })
    expect(screen.getByRole('banner')).not.toHaveStyle({ position: 'sticky' })
    expect(container.querySelectorAll('[data-shell-scroll]')).toHaveLength(1)
  })

  it('scrolls the page in its own frame, which stops at its end', () => {
    renderShell('en', ['/'], notesNavigation)

    const frame = document.querySelector<HTMLElement>('[data-shell-scroll]')!
    expect(frame).toHaveStyle({ overflowY: 'auto', overscrollBehavior: 'contain' })
    expect(frame).toContainElement(screen.getByRole('main'))
    expect(frame).not.toContainElement(screen.getByRole('banner'))
  })

  it('stops the sidebar navigation at its end, so the page does not scroll', () => {
    renderShell('en', ['/'], notesNavigation)

    expect(screen.getByRole('navigation', { name: text('shell.navigation.menu') })).toHaveStyle({
      overflowY: 'auto',
      overscrollBehavior: 'contain',
    })
  })

  describe.each(['light', 'dark'] as const)('in %s mode', (mode) => {
    it('sets the colour scheme of the page, so scrollbars follow the mode', () => {
      localStorage.setItem('axis.themeMode', mode)
      const { container } = renderShell('en')

      expect(document.documentElement.style.colorScheme).toBe(mode)
      expect(container.querySelector('[data-theme-mode]')).toHaveStyle({ colorScheme: mode })
    })

    it('draws text with no colour of its own in the text token of the mode', () => {
      localStorage.setItem('axis.themeMode', mode)
      renderShell('en', ['/'], [], <span>Plain</span>)

      expect(screen.getByText('Plain')).toHaveStyle({ color: designTokensFor(mode).colour.text })
    })
  })
})

describe('Shell without a footer', () => {
  it('draws no footer beside a sidebar', () => {
    renderShell('en', ['/'], notesNavigation)

    expect(document.querySelector('footer')).toBeNull()
    expect(screen.queryByRole('contentinfo')).toBeNull()
  })

  it('draws no footer on a one-page site', () => {
    renderShell('en', ['/'], notesNavigation.slice(0, 1))

    expect(document.querySelector('footer')).toBeNull()
    expect(screen.queryByRole('contentinfo')).toBeNull()
  })
})

describe('Shell account slot', () => {
  const signedInUser = { id: 'u', displayName: 'Ada', roles: [], studio: true, console: false, users: false }
  const accountCatalogs = [
    {
      texts: {
        'site.title': 'Workspace',
      },
      fallbackTexts: {},
    },
    platformCatalog,
  ]

  function renderWith(account?: AccountMenuIdentity | null) {
    // This user is the one that GET /api/me answers, not the signed-out one that the file's setup settled.
    resetCurrentUser()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) =>
        input === '/api/me'
          ? new Response(JSON.stringify(signedInUser))
          : new Response(JSON.stringify([]), { status: 404 }),
      ),
    )
    return render(
      <MemoryRouter>
        <ThemeModeProvider>
          <TextProvider catalogs={accountCatalogs} development={false}>
            <Shell
              titleKey="site.title"
              navigation={[]}
              locales={['en']}
              locale="en"
              onLocaleChange={() => {}}
              account={account}
            >
              <p>page</p>
            </Shell>
          </TextProvider>
        </ThemeModeProvider>
      </MemoryRouter>,
    )
  }

  it('shows the app switcher without an account', async () => {
    renderWith()

    expect(await screen.findByRole('button', { name: text('shell.appSwitcher.label') })).toBeInTheDocument()
  })

  it('shows the account as the account button, with no app switcher and no request for the user', async () => {
    const signOut = vi.fn()
    renderWith({ displayName: 'Ada Operator', signOut })

    expect(await screen.findByTestId('account-menu')).toHaveTextContent('Ada Operator')
    await waitFor(() => expect(fetch).not.toHaveBeenCalledWith('/api/me', expect.anything()))
    expect(screen.queryByRole('button', { name: text('shell.appSwitcher.label') })).not.toBeInTheDocument()

    await userEvent.click(screen.getByTestId('account-menu'))
    await userEvent.click(await screen.findByRole('menuitem', { name: text('shell.account.signOut') }))

    expect(signOut).toHaveBeenCalledOnce()
  })

  it('shows no account button and no app switcher with the account null', async () => {
    renderWith(null)

    expect(await screen.findByText('page')).toBeInTheDocument()
    expect(screen.queryByTestId('account-menu')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text('shell.appSwitcher.label') })).not.toBeInTheDocument()
  })
})

describe('Shell bar slot', () => {
  it('draws a bar after the page, in the last child of the page frame, which sticks to its foot', async () => {
    renderShell(
      'en',
      ['/'],
      notesNavigation,
      <SaveBar unsaved saveable busy={false} onDiscard={vi.fn()} onSave={vi.fn()} data-testid="bar" />,
    )

    const bar = await screen.findByTestId('bar')

    const main = screen.getByRole('main')
    expect(main).not.toContainElement(bar)
    expect(main.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const slot = bar.closest('[data-shell-bar-slot]')
    expect(slot).toHaveStyle({ position: 'sticky', bottom: '0px' })
    expect(document.querySelector('[data-shell-scroll]')!.lastElementChild).toBe(slot)
  })

  it('draws the bar in the frame of the row at narrow width, which holds the side panel too', async () => {
    stubWindowWidth(breakpointTokens.narrowWidth - 1)
    try {
      renderShell(
        'en',
        ['/'],
        notesNavigation,
        <SaveBar unsaved saveable busy={false} onDiscard={vi.fn()} onSave={vi.fn()} data-testid="bar" />,
      )

      const bar = await screen.findByTestId('bar')

      const frame = document.querySelector('[data-shell-scroll]')!
      expect(frame).toContainElement(bar)
      expect(frame).toHaveStyle({ overflowY: 'auto' })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('antLocaleFor', () => {
  it('maps en and vi in any letter case, and anything else to en_US', () => {
    expect(antLocaleFor('en').locale).toBe('en')
    expect(antLocaleFor('VI').locale).toBe('vi')
    expect(antLocaleFor('fr').locale).toBe('en')
    expect(dayjsLocaleFor('Vi')).toBe('vi')
    expect(dayjsLocaleFor('fr')).toBe('en')
  })
})
