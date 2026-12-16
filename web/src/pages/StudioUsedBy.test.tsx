import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import type { StudioReference, StudioReferenceNode, StudioResourceItem } from '../platform/studio'
import { ThemeModeProvider } from '../platform/theme'
import { TextProvider } from '../platform/TextProvider'
import { useUnsavedChanges } from '../platform/unsavedChanges'
import { renderGuarded } from '../test/leaveGuard'
import { chooseOption, optionTexts } from '../test/antd'
import { clickInDialog, dialog, pick } from '../test/tableFilter'
import { StudioUsedBy } from './StudioUsedBy'
import { text } from '../test/texts'

const application = 'PurchaseRequests'
const folder = `/api/studio/apps/${application}`
const targetId = '5b6c7d8e-9f01-4a2b-8c3d-4e5f60718293'

const resources: StudioResourceItem[] = [
  {
    id: targetId,
    kind: 'entity',
    name: 'Target',
    file: 'entities/target.json',
    version: 'a',
    usedBy: 4,
  },
  {
    id: 'form-request',
    kind: 'form',
    name: 'PurchaseRequestForm',
    file: 'forms/purchase-request.json',
    version: 'b',
    usedBy: 0,
  },
  {
    id: 'entity-request',
    kind: 'entity',
    name: 'PurchaseRequest',
    file: 'entities/purchase-request.json',
    version: 'c',
    usedBy: 0,
    titles: { en: 'Purchase request' },
  },
  {
    id: 'entity-department',
    kind: 'entity',
    name: 'Department',
    file: 'entities/department.json',
    version: 'd',
    usedBy: 0,
  },
  {
    id: 'page-totals',
    kind: 'page',
    name: 'RequestsByDepartment',
    file: 'pages/requests-by-department.json',
    version: 'e',
    usedBy: 0,
    titles: { en: 'Purchase request totals by department' },
  },
]

const node = (id: string): StudioReferenceNode => {
  const item = resources.find((resource) => resource.id === id)!
  return { type: 'resource', id, kind: item.kind, name: item.name, file: item.file }
}

const entry = (relation: string, path: string, id: string): StudioReference => ({
  relation,
  file: `${id}.json`,
  path,
  node: node(id),
})

const usedBy: StudioReference[] = [
  entry('task form', '/steps/1/form', 'form-request'),
  entry('widget form', '/widgets/0/form', 'page-totals'),
  entry('widget form', '/widgets/2/form', 'page-totals'),
  entry('field target', '/fields/3/target', 'entity-request'),
  entry('field target', '/fields/7/target', 'entity-request'),
  entry('field target', '/fields/1/target', 'entity-department'),
]

function stubReferences(answer: { status?: number; usedBy?: StudioReference[] } = { usedBy }) {
  const fetchMock = vi.fn(async (input: string) =>
    input === `${folder}/resources/${targetId}/references`
      ? answer.status
        ? new Response(null, { status: answer.status })
        : new Response(JSON.stringify({ uses: [], usedBy: answer.usedBy ?? [] }), {
            headers: { 'Content-Type': 'application/json' },
          })
      : new Response(null, { status: 404 }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderTab() {
  render(
    <MemoryRouter>
      <ThemeModeProvider>
        <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
          <StudioUsedBy application={application} resourceId={targetId} resources={resources} />
        </TextProvider>
      </ThemeModeProvider>
    </MemoryRouter>,
  )
}

// The table renders before its rows load, so a test waits for a row before it reads the rows.
async function loadedTable() {
  const table = await screen.findByTestId('studio-used-by')
  await within(table).findAllByRole('link')
  return table
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('StudioUsedBy', () => {
  it('names each resource by its label, as a link that opens it at the path of its reference', async () => {
    stubReferences()
    renderTab()

    const table = await loadedTable()
    const link = within(table).getByRole('link', { name: 'Purchase request' })
    expect(link).toHaveAttribute(
      'href',
      `/studio?app=${application}&resource=entity-request&path=%2Ffields%2F3%2Ftarget`,
    )
    expect(within(table).getByRole('link', { name: 'Department' })).toBeInTheDocument()
  })

  it('is one part named Used by, with its line, that holds the table', async () => {
    stubReferences()
    renderTab()

    const table = await loadedTable()
    const part = screen.getByRole('region', { name: text('shell.studio.usedBy') })
    expect(within(part).getByText(text('shell.studio.usedBy.line'))).toBeVisible()
    expect(within(part).getByTestId('studio-used-by')).toBe(table)
  })

  it('shows the kind and the use of each resource in words, with no file, path or relation code', async () => {
    stubReferences()
    renderTab()

    const table = await loadedTable()
    const row = within(table).getByRole('link', { name: 'Purchase request' }).closest('tr')!
    expect(within(row).getByText(text('shell.studio.nav.kindOne.entity'))).toBeInTheDocument()
    expect(within(row).getByText(text('shell.studio.relation.fieldTarget'))).toBeInTheDocument()
    expect(table).not.toHaveTextContent('field target')
    expect(table).not.toHaveTextContent('/fields/')
    expect(table).not.toHaveTextContent('.json')
  })

  it('sorts by sidebar kind and then label, and shows a repeated resource and relation once', async () => {
    stubReferences()
    renderTab()

    const table = await loadedTable()
    const links = within(table).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual([
      'Department',
      'Purchase request',
      'Purchase request totals by department',
      'PurchaseRequestForm',
    ])
    expect(links[1]).toHaveAttribute('href', expect.stringContaining('%2Ffields%2F3%2Ftarget'))
  })

  it('sorts the rows by the Name header, and by the Kind header in the order of the sidebar', async () => {
    stubReferences()
    renderTab()

    const table = await loadedTable()
    const labels = () =>
      within(table)
        .getAllByRole('link')
        .map((link) => link.textContent)
    await userEvent.click(within(table).getByRole('columnheader', { name: text('shell.studio.usedBy.name') }))
    await userEvent.click(within(table).getByRole('columnheader', { name: text('shell.studio.usedBy.name') }))
    expect(labels()).toEqual([
      'PurchaseRequestForm',
      'Purchase request totals by department',
      'Purchase request',
      'Department',
    ])

    await userEvent.click(within(table).getByRole('columnheader', { name: text('shell.studio.kind') }))
    expect(labels()[0]).toBe('Department')
    await userEvent.click(within(table).getByRole('columnheader', { name: text('shell.studio.kind') }))
    expect(labels()[0]).toBe('PurchaseRequestForm')
  })

  it('narrows the rows by search, which applies on Enter, and shows them all again when it is cleared', async () => {
    stubReferences()
    renderTab()

    const table = await loadedTable()
    await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'totals')
    expect(within(table).getAllByRole('link')).toHaveLength(4)
    await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), '{Enter}')
    expect(
      within(table)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Purchase request totals by department'])

    await userEvent.clear(screen.getByRole('searchbox', { name: text('shell.table.search') }))
    await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), '{Enter}')
    expect(within(table).getAllByRole('link')).toHaveLength(4)
  })

  it('pages its rows, and a page-size picker of 10 per page shows 10 rows, then the other 2', async () => {
    const many: StudioReference[] = Array.from({ length: 12 }, (_, index) => ({
      relation: 'task form',
      file: 'steps.json',
      path: `/steps/${index}/form`,
      node: { type: 'resource', id: `page-${index}`, kind: 'page', name: `Page${index}`, file: `pages/${index}.json` },
    }))
    stubReferences({ usedBy: many })
    renderTab()

    const table = await loadedTable()
    expect(within(table).getAllByRole('link')).toHaveLength(12)
    await userEvent.click(within(table).getByRole('combobox'))
    await userEvent.click(await screen.findByTitle('10 / page'))
    expect(within(table).getAllByRole('link')).toHaveLength(10)

    await userEvent.click(within(table).getByRole('button', { name: text('shell.pagination.next') }))
    expect(within(table).getAllByRole('link')).toHaveLength(2)
  })

  it('keeps the rows of one kind through Filter, and keeps the filter in the address', async () => {
    stubReferences()
    const router = renderGuarded(
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <StudioUsedBy application={application} resourceId={targetId} resources={resources} />
      </TextProvider>,
    )

    const table = await loadedTable()
    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await pick('Column', 0, 'Kind')
    await pick('Value', 0, 'Form')
    await clickInDialog('Apply')

    await waitFor(() =>
      expect(
        within(table)
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual(['PurchaseRequestForm']),
    )
    expect(JSON.parse(new URLSearchParams(router.state.location.search).get('filter')!)).toEqual({
      all: [{ field: 'kind', op: 'eq', value: 'form' }],
    })
    expect(screen.queryByRole('combobox', { name: text('shell.studio.kind') })).not.toBeInTheDocument()
  })

  it('offers Filter on Name, Kind and How it is used, and a How filter narrows the rows', async () => {
    stubReferences()
    const router = renderGuarded(
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <StudioUsedBy application={application} resourceId={targetId} resources={resources} />
      </TextProvider>,
    )

    const table = await loadedTable()
    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await userEvent.click(within(dialog()).getByRole('combobox', { name: text('shell.table.filterColumn') }))
    expect(optionTexts()).toEqual(['Name', 'Kind', 'How it is used'])
    await chooseOption('Name')
    expect(within(dialog()).getByRole('textbox', { name: text('shell.table.filterValue') })).toBeVisible()

    await pick('Column', 0, 'Kind')
    expect(within(dialog()).getByRole('combobox', { name: text('shell.table.filterValue') })).toBeVisible()
    await pick('Column', 0, 'How it is used')
    await pick('Value', 0, 'A field refers to it')
    await clickInDialog('Apply')

    await waitFor(() =>
      expect(
        within(table)
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual(['Department', 'Purchase request']),
    )
    expect(JSON.parse(new URLSearchParams(router.state.location.search).get('filter')!)).toEqual({
      all: [{ field: 'how', op: 'eq', value: 'field target' }],
    })
  })

  it('sorts and searches without asking to leave, though a draft is unsaved', async () => {
    stubReferences()
    function UnsavedDraft() {
      useUnsavedChanges(true)
      return null
    }
    const router = renderGuarded(
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <UnsavedDraft />
        <StudioUsedBy application={application} resourceId={targetId} resources={resources} />
      </TextProvider>,
    )

    const table = await loadedTable()
    await userEvent.click(within(table).getByRole('columnheader', { name: text('shell.studio.usedBy.name') }))
    await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'totals{Enter}')

    expect(screen.queryByText(text('shell.studio.leave.title'))).not.toBeInTheDocument()
    expect(router.state.location.search).toBe('?search=totals&sort=label')
    expect(
      within(table)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['Purchase request totals by department'])
  })

  it('filters by kind without asking to leave, though a draft is unsaved', async () => {
    stubReferences()
    function UnsavedDraft() {
      useUnsavedChanges(true)
      return null
    }
    renderGuarded(
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <UnsavedDraft />
        <StudioUsedBy application={application} resourceId={targetId} resources={resources} />
      </TextProvider>,
    )

    const table = await loadedTable()
    await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
    await pick('Column', 0, 'Kind')
    await pick('Value', 0, 'Form')
    await clickInDialog('Apply')

    await waitFor(() =>
      expect(
        within(table)
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual(['PurchaseRequestForm']),
    )
    expect(screen.queryByText(text('shell.studio.leave.title'))).not.toBeInTheDocument()
  })

  it('says that nothing uses the resource when no resource uses it', async () => {
    stubReferences({ usedBy: [] })
    renderTab()

    expect(await screen.findByText(text('shell.studio.usedBy.none'))).toBeInTheDocument()
  })

  it('shows a load error when the references do not load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    stubReferences({ status: 500 })
    renderTab()

    expect(await screen.findByText(text('shell.studio.referencesFailed'))).toBeInTheDocument()
    warn.mockRestore()
  })
})
