import { render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Chart, type ChartKind } from './Chart'
import { designTokensFor } from './designTokens'
import { ThemeModeProvider } from './theme'

const categories = ['Hardware', 'Software']
const series = [
  { label: 'Approved', values: [4, 7] },
  { label: 'Rejected', values: [1, 2] },
]

async function drawn(kind: ChartKind, format?: (value: number) => string) {
  render(
    <ThemeModeProvider>
      <Chart
        title="Requests by category"
        categoryTitle="Category"
        kind={kind}
        categories={categories}
        series={series}
        format={format}
      />
    </ThemeModeProvider>,
  )
  // The chart library loads lazily, which can take longer than the default second under a full test run.
  const chart = await screen.findByLabelText('Requests by category', undefined, { timeout: 5000 })
  const svg = await waitFor(() => {
    const found = chart.querySelector('svg')
    expect(found).not.toBeNull()
    return found as SVGSVGElement
  })
  return { chart, svg }
}

function texts(svg: SVGSVGElement) {
  return Array.from(svg.querySelectorAll('text')).map((text) => text.textContent)
}

describe('the shared chart', () => {
  // jsdom reports a zero size, so the library hides the axis labels. Give the chart's element a size.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(320)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows a busy placeholder while the library loads', () => {
    const { container } = render(
      <Chart title="Requests" categoryTitle="Category" kind="bar" categories={categories} series={series} />,
    )
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
  })

  it.each(['bar', 'line'] as const)('draws a %s chart with its categories and series labels', async (kind) => {
    const { svg } = await drawn(kind)
    expect(svg.querySelectorAll('path').length).toBeGreaterThan(0)
    expect(texts(svg)).toEqual(expect.arrayContaining(['Hardware', 'Software', 'Approved', 'Rejected']))
  })

  it('draws a pie chart with its categories', async () => {
    const { svg } = await drawn('pie')
    expect(svg.querySelectorAll('path').length).toBeGreaterThan(0)
    expect(texts(svg)).toEqual(expect.arrayContaining(['Hardware', 'Software']))
  })

  it('writes the value axis through the format', async () => {
    const { svg } = await drawn('bar', (value) => `${value} MB`)
    const labels = texts(svg).filter((text) => text?.endsWith(' MB'))
    expect(labels.length).toBeGreaterThan(0)
    expect(texts(svg)).not.toContain('0')
  })

  it('writes the value axis as plain numbers without a format', async () => {
    const { svg } = await drawn('bar')
    expect(texts(svg)).toContain('0')
    expect(texts(svg).filter((text) => text?.endsWith(' MB'))).toEqual([])
  })

  it('has exactly one data table, named by the title, with the category title and the series as columns', async () => {
    await drawn('line', (value) => `${value} MB`)
    const tables = screen.getAllByRole('table')
    expect(tables).toHaveLength(1)
    const table = screen.getByRole('table', { name: 'Requests by category' })
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Category', 'Approved', 'Rejected'])
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map((row) => Array.from(row.children).map((cell) => cell.textContent))).toEqual([
      ['Hardware', '4 MB', '1 MB'],
      ['Software', '7 MB', '2 MB'],
    ])
  })

  it('shows the table before the library loads, and writes values as the series give them', () => {
    render(
      <Chart
        title="Requests"
        categoryTitle="Category"
        kind="bar"
        categories={['Hardware', 'Software']}
        series={[{ label: 'Amount', values: [12.5, null], texts: ['12.50', ''] }]}
      />,
    )
    const rows = within(screen.getByRole('table', { name: 'Requests' }))
      .getAllByRole('row')
      .slice(1)
    expect(rows.map((row) => Array.from(row.children).map((cell) => cell.textContent))).toEqual([
      ['Hardware', '12.50'],
      ['Software', ''],
    ])
  })

  it('writes a value as a plain text in the table when there is no format and no text', () => {
    render(
      <Chart
        title="Requests"
        categoryTitle="Category"
        kind="bar"
        categories={['Hardware', 'Software']}
        series={[{ label: 'Amount', values: [12.5, null] }]}
      />,
    )
    const rows = within(screen.getByRole('table', { name: 'Requests' }))
      .getAllByRole('row')
      .slice(1)
    expect(rows.map((row) => Array.from(row.children).map((cell) => cell.textContent))).toEqual([
      ['Hardware', '12.5'],
      ['Software', ''],
    ])
  })

  it('fills the first series with the primary colour', async () => {
    const { svg } = await drawn('bar')
    const fills = Array.from(svg.querySelectorAll('path')).map((path) => path.getAttribute('fill'))
    expect(fills).toContain(designTokensFor('light').colour.primary)
  })
})
