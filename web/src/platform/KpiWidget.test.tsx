import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { cards } from '../test/antd'
import { designTokensFor } from './designTokens'
import { KpiWidget } from './KpiWidget'
import type { KpiMetadata, NavigateAction, WidgetMetadata } from './site'
import { TextProvider } from './TextProvider'
import { platformCatalog, text } from '../test/texts'
import { escapeRegExp } from '../test/textPattern'

const rowsPath = '/api/apps/E2eApp/data-sources/NoteTotals/rows'

const showNotes: NavigateAction = {
  type: 'navigate',
  page: 'Notes',
  labelKey: 'kpi.showNotes',
  parameters: {},
  record: null,
  opensForm: false,
  paths: {},
  visibleWhen: null,
}

const withComparison: KpiMetadata = {
  measure: 'openCount',
  labelKey: 'kpi.open',
  comparison: { measure: 'urgentCount', labelKey: 'kpi.urgent' },
  navigate: null,
}

function kpiWidget(kpi: KpiMetadata): WidgetMetadata {
  return {
    type: 'kpi',
    entity: null,
    form: null,
    tasksPath: null,
    process: null,
    instancesPath: null,
    deadLettersPath: null,
    actions: [],
    rowActions: [],
    toolbarActions: [],
    parameters: {},
    priorities: {},
    access: null,
    detail: null,
    kpi,
    chart: null,
    dataSource: {
      name: 'NoteTotals',
      rowsPath,
      entity: 'Note',
      parameters: [],
      pageSize: 1,
      search: false,
      columns: [
        { name: 'openCount', type: 'decimal', labelKey: null, values: null, target: null },
        { name: 'urgentCount', type: 'integer', labelKey: null, values: null, target: null },
      ],
    },
  }
}

// Written by hand, as the server writes it, so the decimal keeps its source text.
function totalRow(values: string) {
  return `{"items":[{"id":"6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7","version":1,"values":${values},"labels":{}}],"page":1,"pageSize":1,"totalCount":1}`
}

const texts = {
  'kpi.open': 'Unresolved',
  'kpi.urgent': 'Urgent',
  'kpi.showNotes': 'Show notes',
}
const catalogs = [{ texts, fallbackTexts: texts }, platformCatalog]

function stubRows(body: string, status = 200) {
  const fetchMock = vi.fn(async (_input: string) => new Response(body, { status }))
  vi.stubGlobal('fetch', fetchMock)
  return () => fetchMock.mock.calls.map(([url]) => url)
}

function CurrentLocation() {
  const location = useLocation()
  return <output data-testid="path">{location.pathname + location.search}</output>
}

/** A kpi widget whose data source has two parameters, of which `parameters` binds only `inRegion`. */
function boundKpiWidget(kpi: KpiMetadata): WidgetMetadata {
  const widget = kpiWidget(kpi)
  const parameter = (name: string) => ({
    name,
    type: 'text' as const,
    required: false,
    labelKey: null,
    values: null,
    target: null,
  })
  widget.dataSource!.parameters = [parameter('inRegion'), parameter('other')]
  widget.parameters = { inRegion: 'region' }
  return widget
}

function renderKpi(kpi: KpiMetadata, pageValues?: Record<string, string>, widget = kpiWidget(kpi)) {
  return render(
    <MemoryRouter initialEntries={['/e2e/notetotals']}>
      <TextProvider catalogs={catalogs} development={false}>
        <KpiWidget sitePath="e2e" widget={widget} locale="en" pageValues={pageValues} />
      </TextProvider>
      <CurrentLocation />
    </MemoryRouter>,
  )
}

describe('KpiWidget', () => {
  it('shows the labelled measure and comparison as the server wrote them', async () => {
    const requested = stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))

    renderKpi(withComparison)

    await waitFor(() => expect(screen.getByTestId('kpi-value')).toHaveTextContent(/^Unresolved: 12\.50$/))
    expect(screen.getByTestId('kpi-comparison')).toHaveTextContent(/^Urgent: 3$/)
    expect(requested()).toEqual([rowsPath])
  })

  it('hides the comparison colon in transparent text, and sets the comparison value in tabular figures', async () => {
    stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))

    renderKpi(withComparison)

    const comparison = await screen.findByTestId('kpi-comparison')
    expect(comparison).toHaveTextContent(/^Urgent: 3$/)
    expect(within(comparison).getByText(':', { selector: 'span span' })).toHaveStyle({ color: 'rgba(0, 0, 0, 0)' })
    expect(within(comparison).getByText('3')).toHaveStyle({ fontVariantNumeric: 'tabular-nums' })
  })

  it('asks for the row with the value of each bound page parameter under the data source parameter name', async () => {
    const requested = stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))

    renderKpi(withComparison, { region: 'north', other: 'ignored' }, boundKpiWidget(withComparison))

    await waitFor(() => expect(screen.getByTestId('kpi-value')).toBeInTheDocument())
    expect(requested()).toEqual([`${rowsPath}?inRegion=north`])
  })

  it('leaves out a bound parameter whose page parameter has no value', async () => {
    const requested = stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))

    renderKpi(withComparison, {}, boundKpiWidget(withComparison))

    await waitFor(() => expect(screen.getByTestId('kpi-value')).toBeInTheDocument())
    expect(requested()).toEqual([rowsPath])
  })

  it('asks again when the page parameter value changes', async () => {
    const requested = stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))
    const widget = boundKpiWidget(withComparison)
    const view = renderKpi(withComparison, { region: 'north' }, widget)
    await waitFor(() => expect(screen.getByTestId('kpi-value')).toBeInTheDocument())

    view.rerender(
      <MemoryRouter initialEntries={['/e2e/notetotals']}>
        <TextProvider catalogs={catalogs} development={false}>
          <KpiWidget sitePath="e2e" widget={widget} locale="en" pageValues={{ region: 'south' }} />
        </TextProvider>
        <CurrentLocation />
      </MemoryRouter>,
    )

    await waitFor(() => expect(requested()).toEqual([`${rowsPath}?inRegion=north`, `${rowsPath}?inRegion=south`]))
  })

  it('shows one line without a comparison', async () => {
    stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))

    renderKpi({ ...withComparison, comparison: null })

    await waitFor(() => expect(screen.getByTestId('kpi-value')).toHaveTextContent(/^Unresolved: 12\.50$/))
    expect(screen.queryByTestId('kpi-comparison')).not.toBeInTheDocument()
  })

  it('shows the empty text for a null measure', async () => {
    stubRows(totalRow('{"openCount":null,"urgentCount":3}'))

    renderKpi(withComparison)

    await waitFor(() =>
      expect(screen.getByTestId('kpi-value')).toHaveTextContent(
        new RegExp(`^Unresolved: —${escapeRegExp(text('shell.kpi.empty'))}$`),
      ),
    )
    expect(screen.getByTestId('kpi-comparison')).toHaveTextContent(/^Urgent: 3$/)
  })

  it('shows the measure large and in tabular figures, under a label in the field label style', async () => {
    stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))

    renderKpi(withComparison)

    const measure = await screen.findByTestId('kpi-measure')
    expect(measure).toHaveTextContent(/^12\.50$/)
    expect(measure).toHaveStyle({
      fontSize: '24px',
      lineHeight: '32px',
      fontWeight: '600',
      fontVariantNumeric: 'tabular-nums',
    })
    expect(screen.getByTestId('kpi-value')).toContainElement(measure)
    expect(screen.getByText('Unresolved', { selector: 'div' })).toHaveStyle({ fontWeight: '500' })
  })

  it('shows a muted italic dash at the measure size, with the empty text hidden for assistive technology', async () => {
    stubRows(totalRow('{"openCount":null,"urgentCount":3}'))

    renderKpi(withComparison)

    const dash = await screen.findByText('—')
    expect(dash).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByTestId('kpi-measure')).toContainElement(dash)
    expect(dash.parentElement).toHaveStyle({ fontStyle: 'italic' })
    expect(dash).toHaveStyle({ fontWeight: '400' })
    // The hidden text stays in the accessibility tree but is clipped out of sight.
    expect(screen.getByText(text('shell.kpi.empty'))).toHaveStyle({ position: 'absolute', width: '1px' })
  })

  it('shows the empty text when the data source returns no row', async () => {
    stubRows('{"items":[],"page":1,"pageSize":1,"totalCount":0}')

    renderKpi(withComparison)

    await waitFor(() =>
      expect(screen.getByTestId('kpi-value')).toHaveTextContent(
        new RegExp(`^Unresolved: —${escapeRegExp(text('shell.kpi.empty'))}$`),
      ),
    )
  })

  it('shows the loading text and is busy until the row arrives', async () => {
    stubRows(totalRow('{"openCount":1,"urgentCount":2}'))

    renderKpi(withComparison)

    expect(screen.getByTestId('kpi-tile')).toHaveAttribute('aria-busy', 'true')
    expect(screen.getByText(text('shell.kpi.loading'))).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId('kpi-value')).toBeInTheDocument())
    expect(screen.getByTestId('kpi-tile')).toHaveAttribute('aria-busy', 'false')
    expect(screen.queryByText(text('shell.kpi.loading'))).not.toBeInTheDocument()
  })

  it('shows the error text when the request fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    stubRows('', 500)

    renderKpi(withComparison)

    expect(await screen.findByTestId('kpi-error')).toHaveTextContent(text('shell.kpi.loadFailed'))
    expect(screen.queryByTestId('kpi-value')).not.toBeInTheDocument()
  })

  it('is a link to the target page when it has a navigate action', async () => {
    stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))
    const user = userEvent.setup()

    renderKpi({ ...withComparison, navigate: showNotes })

    const link = await screen.findByRole('link', { name: /Unresolved: 12\.50/ })
    expect(link).toHaveTextContent('Show notes')
    await user.click(link)
    expect(screen.getByTestId('path')).toHaveTextContent('/e2e/notes')
  })

  it('is exactly one link, the tile itself, with no link inside it', async () => {
    stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))

    renderKpi({ ...withComparison, navigate: showNotes })

    const tile = await screen.findByTestId('kpi-tile')
    expect(screen.getAllByRole('link')).toEqual([tile])
    expect(tile.tagName).toBe('A')
    expect(tile).toHaveAttribute('data-tile')
    expect(tile.querySelector('a')).toBeNull()
    expect(within(tile).getByText('Show notes')).toHaveStyle({ color: designTokensFor('light').colour.primaryText })
  })

  it('draws the focus ring of a link tile on keyboard focus', async () => {
    stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))

    renderKpi({ ...withComparison, navigate: showNotes })

    await screen.findByTestId('kpi-tile')
    const rule = Array.from(document.querySelectorAll('style'))
      .map((element) => element.textContent ?? '')
      .find((line) => line.includes('[data-tile]:focus-visible'))
    expect(rule).toContain(`outline: 2px solid ${designTokensFor('light').colour.focusRing}`)
  })

  it('is a tile on a border, not a card', async () => {
    stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))

    renderKpi(withComparison)

    const tile = await screen.findByTestId('kpi-tile')
    expect(tile.tagName).not.toBe('A')
    expect(cards(tile)).toEqual([])
    expect(tile).toHaveStyle({ borderStyle: 'solid', borderWidth: '1px' })
  })

  it('sets the text colour itself, so its text reads on surface in dark mode too', async () => {
    stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))

    renderKpi(withComparison)

    expect(await screen.findByTestId('kpi-tile')).toHaveStyle({ color: designTokensFor('light').colour.text })
  })

  it('gives the navigate action the page values', async () => {
    stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))

    renderKpi({ ...withComparison, navigate: { ...showNotes, parameters: { kind: 'region' } } }, { region: 'north' })

    expect(await screen.findByRole('link')).toHaveAttribute('href', '/e2e/notes?kind=north')
  })

  it('is plain without a navigate action', async () => {
    stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))

    renderKpi(withComparison)

    await waitFor(() => expect(screen.getByTestId('kpi-value')).toBeInTheDocument())
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('is plain when the navigate expressions cannot be worked out', async () => {
    stubRows(totalRow('{"openCount":12.50,"urgentCount":3}'))

    renderKpi({ ...withComparison, navigate: { ...showNotes, parameters: { kind: 'missing' } } })

    await waitFor(() => expect(screen.getByTestId('kpi-value')).toBeInTheDocument())
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
