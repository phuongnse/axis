import { render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { colourTokens, spacingTokens } from '../platform/designTokens'
import { fetchSites, type SiteListItem } from '../platform/site'
import type {
  StudioReleaseChange,
  StudioReleasePartChange,
  StudioReleases,
  StudioResourceItem,
} from '../platform/studio'
import { studioKinds } from '../platform/studioKinds'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import { emptyDescription } from '../test/antd'
import { platformCatalog, text } from '../test/texts'
import { StudioOverview } from './StudioOverview'

vi.mock('../platform/site', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../platform/site')>()),
  fetchSites: vi.fn(),
}))

function resource(id: string, kind: string, name: string, file: string): StudioResourceItem {
  return { id, kind, name, file, version: 'v', usedBy: 0 }
}

function site(path: string, title: string, application: string): SiteListItem {
  return {
    path,
    titleKey: `${path}.title`,
    titles: { en: title },
    descriptions: null,
    application: { name: application, titles: { en: application }, descriptions: null },
  }
}

const live: StudioReleases = {
  active: { releaseId: 'r1', number: 1, contentHash: 'hash-1' },
  folderContentHash: 'hash-1',
  changes: [],
  partChanges: [],
  items: [],
}

const withEntity = [resource('e1', 'entity', 'PurchaseRequest', 'entities/purchase-request.json')]

function renderOverview(props: Partial<ComponentProps<typeof StudioOverview>> = {}) {
  render(
    <ThemeModeProvider>
      <TextProvider catalogs={[platformCatalog]} development={false}>
        <MemoryRouter>
          <StudioOverview
            application="PurchaseRequests"
            title="Purchase requests"
            description="Runs the purchases."
            resources={withEntity}
            moduleKinds={new Set()}
            history={undefined}
            {...props}
          />
        </MemoryRouter>
      </TextProvider>
    </ThemeModeProvider>,
  )
}

function section(name: string) {
  return within(screen.getByRole('region', { name }))
}

beforeEach(() => {
  localStorage.setItem('axis.themeMode', 'light')
  vi.mocked(fetchSites).mockResolvedValue([])
})

afterEach(() => {
  localStorage.clear()
})

describe('Blocks', () => {
  it('draws each block as a panel with its title as its heading', () => {
    renderOverview({ resources: [], history: live })

    const blocks: [string, string][] = [
      ['get-started', 'Get started'],
      ['live', 'Live'],
      ['changes', 'Changes since the live release'],
      ['more', 'More you can add'],
    ]
    for (const [name, title] of blocks) {
      expect(
        within(screen.getByTestId(`studio-section-${name}`)).getByRole('heading', { name: title }),
      ).toBeInTheDocument()
    }
  })

  it('gives each block its line under its title', () => {
    renderOverview({ resources: [], history: live })

    const blocks = [
      ['shell.studio.overview.getStarted', 'shell.studio.overview.getStarted.line'],
      ['shell.studio.overview.live', 'shell.studio.overview.live.line'],
      ['shell.studio.overview.changes', 'shell.studio.overview.changes.line'],
      ['shell.studio.overview.more', 'shell.studio.overview.more.line'],
    ] as const
    for (const [title, line] of blocks) {
      expect(section(text(title)).getByText(text(line))).toBeInTheDocument()
    }
  })
})

describe('Get started', () => {
  it('leads with the four steps while the application has no entity', () => {
    renderOverview({ resources: [] })

    const steps = section('Get started').getAllByRole('link')
    expect(steps.map((link) => link.getAttribute('href'))).toEqual([
      '/studio?app=PurchaseRequests&kind=entity',
      '/studio?app=PurchaseRequests&kind=page',
      '/studio?app=PurchaseRequests&kind=site',
      '/studio?app=PurchaseRequests&view=releases',
    ])
    expect(steps[0]).toHaveTextContent(text('shell.studio.overview.start.entity'))
  })

  it('draws the steps as a numbered list at the indent of a bulleted list, in the text colour', () => {
    renderOverview({ resources: [] })

    const list = section('Get started').getByRole('list')
    expect(list.tagName).toBe('OL')
    expect(list).toHaveStyle({
      listStyleType: 'decimal',
      paddingInlineStart: `${spacingTokens.xl}px`,
    })
    for (const item of within(list).getAllByRole('listitem')) {
      expect(item).toHaveStyle({ color: colourTokens.text.light })
    }
  })

  it('is gone once the application has an entity', () => {
    renderOverview()

    expect(screen.queryByRole('region', { name: text('shell.studio.overview.getStarted') })).not.toBeInTheDocument()
  })

  it('is gone when a module supplies the entity', () => {
    renderOverview({ resources: [], moduleKinds: new Set(['entity']) })

    expect(screen.queryByRole('region', { name: text('shell.studio.overview.getStarted') })).not.toBeInTheDocument()
  })
})

describe('Live', () => {
  it('says that the releases are loading while the history loads', () => {
    renderOverview({ history: undefined })

    expect(section('Live').getByText(text('shell.studio.overview.releasesLoading'))).toBeInTheDocument()
    expect(screen.queryByText(text('shell.value.notSet'))).not.toBeInTheDocument()
    expect(fetchSites).not.toHaveBeenCalled()
  })

  it('says that the releases did not load when the history fails', () => {
    renderOverview({ history: 'failed' })

    expect(section('Live').getByText(text('shell.studio.overview.releasesFailed'))).toBeInTheDocument()
    expect(screen.queryByText(text('shell.value.notSet'))).not.toBeInTheDocument()
    expect(fetchSites).not.toHaveBeenCalled()
  })

  it('is left out when the loaded history has no live release', () => {
    renderOverview({ history: { ...live, active: null, changes: null } })

    expect(screen.queryByRole('region', { name: text('shell.studio.overview.live') })).not.toBeInTheDocument()
    expect(fetchSites).not.toHaveBeenCalled()
  })

  it('says that the live sites are loading while they load', () => {
    vi.mocked(fetchSites).mockReturnValue(new Promise(() => {}))
    renderOverview({ history: live })

    expect(section('Live').getByText(text('shell.studio.overview.live.loading'))).toBeInTheDocument()
  })

  it('shows the sites of this application as tiles that open in a new tab', async () => {
    vi.mocked(fetchSites).mockResolvedValue([
      site('requests', 'Requests', 'PurchaseRequests'),
      site('leave', 'Leave', 'LeaveRequests'),
      site('portal', 'Portal', 'PurchaseRequests'),
    ])
    renderOverview({ history: live })

    const tiles = await section('Live').findAllByRole('link')
    expect(tiles.map((tile) => tile.getAttribute('aria-label'))).toEqual([
      'Portal, opens in a new tab',
      'Requests, opens in a new tab',
    ])
    for (const tile of tiles) {
      expect(tile).toHaveAttribute('target', '_blank')
      expect(tile).toHaveAttribute('rel', 'noopener noreferrer')
    }
  })

  it('says so when the live release has no site of this application', async () => {
    vi.mocked(fetchSites).mockResolvedValue([site('leave', 'Leave', 'LeaveRequests')])
    renderOverview({ history: live })

    await waitFor(() => expect(emptyDescription('This release has no site.')).toBeInTheDocument())
  })

  it('shows a warning when the sites do not load', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(fetchSites).mockRejectedValue(new Error('down'))
    renderOverview({ history: live })

    expect(await section('Live').findByText(text('shell.studio.overview.live.failed'))).toBeInTheDocument()
  })

  it('shows the same warning when the session has ended', async () => {
    vi.mocked(fetchSites).mockResolvedValue(null)
    renderOverview({ history: live })

    expect(await section('Live').findByText(text('shell.studio.overview.live.failed'))).toBeInTheDocument()
  })
})

describe('Changes since the live release', () => {
  it('says that the releases are loading while the history loads', () => {
    renderOverview({ history: undefined })

    expect(
      section('Changes since the live release').getByText(text('shell.studio.overview.releasesLoading')),
    ).toBeInTheDocument()
    expect(screen.queryByText(text('shell.value.notSet'))).not.toBeInTheDocument()
  })

  it('says that the releases did not load when the history fails', () => {
    renderOverview({ history: 'failed' })

    expect(
      section('Changes since the live release').getByText(text('shell.studio.overview.releasesFailed')),
    ).toBeInTheDocument()
    expect(screen.queryByText(text('shell.value.notSet'))).not.toBeInTheDocument()
  })

  it('says the application is not published yet when there is no release', () => {
    renderOverview({ history: { ...live, active: null, changes: null } })

    expect(
      section('Changes since the live release').getByText(text('shell.studio.overview.changes.notPublished')),
    ).toBeInTheDocument()
  })

  it('says everything is live when no change is left', () => {
    renderOverview({ history: live })

    expect(emptyDescription('Everything is live.')).toBeInTheDocument()
  })

  it('lists each change with its kind and a link to a resource that still exists', () => {
    const changes: StudioReleaseChange[] = [
      { path: 'entities/purchase-request.json', change: 'changed', kind: null, name: null, titles: null, locale: null },
      {
        path: 'entities/gone.json',
        change: 'removed',
        kind: 'entity',
        name: 'Gone',
        titles: null,
        locale: null,
      },
    ]
    renderOverview({ history: { ...live, changes } })

    const rows = section('Changes since the live release').getAllByTestId('studio-change-row')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('Gone')
    expect(rows[0]).toHaveTextContent(text('shell.studio.nav.kindOne.entity'))
    expect(rows[0]).toHaveTextContent(text('shell.studio.overview.change.removed'))
    expect(within(rows[0]).queryByRole('link')).not.toBeInTheDocument()
    expect(rows[1]).toHaveTextContent('PurchaseRequest')
    expect(rows[1]).toHaveTextContent(text('shell.studio.nav.kindOne.entity'))
    expect(rows[1]).toHaveTextContent(text('shell.studio.overview.change.changed'))
    expect(within(rows[1]).getByRole('link', { name: 'PurchaseRequest' })).toHaveAttribute(
      'href',
      '/studio?app=PurchaseRequests&resource=e1',
    )
  })

  it('links an added resource and says Added', () => {
    const changes: StudioReleaseChange[] = [
      { path: 'seeds/start.json', change: 'added', kind: null, name: null, titles: null, locale: null },
    ]
    renderOverview({
      resources: [...withEntity, resource('s1', 'seed', 'Opening', 'seeds/start.json')],
      history: { ...live, changes },
    })

    const row = within(section('Changes since the live release').getByTestId('studio-change-row'))
    expect(row.getByRole('link', { name: 'Opening' })).toHaveAttribute(
      'href',
      '/studio?app=PurchaseRequests&resource=s1',
    )
    expect(row.getByText(text('shell.studio.overview.change.added'))).toBeInTheDocument()
  })

  it('lists the modules and packages that differ after the files, modules first, with no line for none differing', () => {
    const changes: StudioReleaseChange[] = [
      { path: 'entities/purchase-request.json', change: 'changed', kind: null, name: null, titles: null, locale: null },
    ]
    const partChanges: StudioReleasePartChange[] = [
      {
        type: 'package',
        id: 'payment-terms',
        label: 'Payment terms',
        change: 'upgraded',
        version: '1.2.0',
        previousVersion: '1.1.0',
      },
      {
        type: 'module',
        id: 'department-budgets',
        label: 'Department budgets',
        change: 'added',
        version: '1.0.0',
        previousVersion: null,
      },
    ]
    renderOverview({ history: { ...live, changes, partChanges } })

    const rows = [
      ...screen
        .getByRole('region', { name: text('shell.studio.overview.changes') })
        .querySelectorAll('[data-testid^="studio-change-"]'),
    ]
    expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
      'studio-change-row',
      'studio-change-part',
      'studio-change-part',
    ])
    expect(rows[1]).toHaveTextContent('Department budgets')
    expect(rows[1]).toHaveTextContent(text('shell.studio.release.type.module'))
    expect(rows[1]).toHaveTextContent('Added at 1.0.0')
    expect(rows[2]).toHaveTextContent('Payment terms')
    expect(rows[2]).toHaveTextContent(text('shell.studio.release.type.package'))
    expect(rows[2]).toHaveTextContent('Upgraded from 1.1.0 to 1.2.0')
    expect(screen.queryByText(text('shell.studio.overview.change.parts.none'))).not.toBeInTheDocument()
  })

  it('shows a module that differs without saying everything is live, when no file differs', () => {
    const partChanges: StudioReleasePartChange[] = [
      {
        type: 'module',
        id: 'department-budgets',
        label: 'Department budgets',
        change: 'removed',
        version: null,
        previousVersion: '1.2.0',
      },
    ]
    renderOverview({ history: { ...live, partChanges } })

    const changesSection = section('Changes since the live release')
    expect(changesSection.getAllByTestId('studio-change-part')).toHaveLength(1)
    expect(changesSection.queryByTestId('studio-change-row')).not.toBeInTheDocument()
    expect(screen.queryByText(text('shell.studio.overview.changes.allLive'))).not.toBeInTheDocument()
  })

  it('links to the releases list', () => {
    renderOverview({ history: live })

    expect(
      section('Changes since the live release').getByRole('link', {
        name: text('shell.studio.overview.changes.releases'),
      }),
    ).toHaveAttribute('href', '/studio?app=PurchaseRequests&view=releases')
  })
})

describe('More you can add', () => {
  it('names each kind the application lacks, with its purpose and when', () => {
    renderOverview()

    const more = section('More you can add')
    expect(more.getByText(text('shell.studio.overview.more.seed.purpose'))).toBeInTheDocument()
    expect(more.getByText(text('shell.studio.overview.more.seed.when'))).toBeInTheDocument()
    expect(more.getByRole('link', { name: text('shell.studio.nav.kind.seed') }).getAttribute('href')).toBe(
      '/studio?app=PurchaseRequests&kind=seed',
    )
  })

  it('leaves out a kind the application has, as a resource or as a module', () => {
    renderOverview({
      resources: [...withEntity, resource('s1', 'seed', 'Opening', 'seeds/start.json')],
      moduleKinds: new Set(['connector']),
    })

    const more = section('More you can add')
    expect(more.queryByText(text('shell.studio.overview.more.seed.purpose'))).not.toBeInTheDocument()
    expect(more.queryByText(text('shell.studio.overview.more.connector.purpose'))).not.toBeInTheDocument()
    expect(more.getByText(text('shell.studio.overview.more.webhook.purpose'))).toBeInTheDocument()
  })

  it('leaves out the kinds Get started leads to while it shows', () => {
    renderOverview({ resources: [] })

    const more = section('More you can add')
    expect(more.queryByText(text('shell.studio.overview.more.entity.purpose'))).not.toBeInTheDocument()
    expect(more.queryByText(text('shell.studio.overview.more.page.purpose'))).not.toBeInTheDocument()
    expect(more.queryByText(text('shell.studio.overview.more.site.purpose'))).not.toBeInTheDocument()
    expect(more.getByText(text('shell.studio.overview.more.seed.purpose'))).toBeInTheDocument()
  })

  it('is left out when the application has every kind', () => {
    renderOverview({
      moduleKinds: new Set(studioKinds.map((entry) => entry.kind)),
    })

    expect(screen.queryByRole('region', { name: text('shell.studio.overview.more') })).not.toBeInTheDocument()
  })
})
