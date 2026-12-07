import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { presetRange, useTimeRange, utcToday, type TimeRange, type TimeRangePreset } from './timeRange'

const minDate = '2025-11-06'
const maxDate = '2026-12-06'
const presets: TimeRangePreset[] = ['7d', '30d', '3m']

function Probe({ prefix = '' }: { prefix?: string }) {
  const { range, setRange } = useTimeRange({ presets, defaultPreset: '30d', minDate, maxDate, prefix })
  const location = useLocation()
  const navigate = useNavigate()
  const choose = (next: TimeRange) => () => setRange(next)
  return (
    <>
      <output data-testid="range">{`${range.preset} ${range.from} ${range.to}`}</output>
      <output data-testid="search">{location.search}</output>
      <output data-testid="navigation">{useNavigationType()}</output>
      <button type="button" onClick={choose({ preset: '7d', ...presetRange('7d', minDate, maxDate) })}>
        seven days
      </button>
      <button type="button" onClick={choose({ preset: 'custom', from: '2026-10-01', to: '2026-10-31' })}>
        custom
      </button>
      <button type="button" onClick={choose({ preset: '30d', ...presetRange('30d', minDate, maxDate) })}>
        thirty days
      </button>
      <button type="button" onClick={() => void navigate(-1)}>
        back
      </button>
    </>
  )
}

function renderProbe(search: string, prefix?: string) {
  return render(
    <MemoryRouter initialEntries={[`/page${search}`]}>
      <Probe prefix={prefix} />
    </MemoryRouter>,
  )
}

const defaultRange = '30d 2026-11-07 2026-12-06'

describe('presetRange', () => {
  it.each([
    ['1d', '2026-12-06'],
    ['3d', '2026-12-04'],
    ['7d', '2026-11-30'],
    ['30d', '2026-11-07'],
    ['3m', '2026-09-07'],
  ] as const)('ends %s on the latest day and starts on %s', (preset, from) => {
    expect(presetRange(preset, minDate, maxDate)).toEqual({ from, to: maxDate })
  })

  it('never starts before the earliest day', () => {
    expect(presetRange('3m', '2026-11-20', maxDate)).toEqual({ from: '2026-11-20', to: maxDate })
  })
})

describe('useTimeRange', () => {
  it('reads a preset from the address with its resolved dates', () => {
    renderProbe('?range=7d')

    expect(screen.getByTestId('range')).toHaveTextContent('7d 2026-11-30 2026-12-06')
    expect(screen.getByTestId('search')).toHaveTextContent('?range=7d')
  })

  it('reads a custom range from the address', () => {
    renderProbe('?from=2026-10-01&to=2026-10-31')

    expect(screen.getByTestId('range')).toHaveTextContent('custom 2026-10-01 2026-10-31')
    expect(screen.getByTestId('search')).toHaveTextContent('?from=2026-10-01&to=2026-10-31')
  })

  it('uses the default preset and leaves the query empty without a value', () => {
    renderProbe('')

    expect(screen.getByTestId('range')).toHaveTextContent(defaultRange)
    expect(screen.getByTestId('search')).toBeEmptyDOMElement()
    expect(screen.getByTestId('navigation')).toHaveTextContent('POP')
  })

  it('removes the default preset from the address', () => {
    renderProbe('?range=30d&x=1')

    expect(screen.getByTestId('range')).toHaveTextContent(defaultRange)
    expect(screen.getByTestId('search')).toHaveTextContent('?x=1')
    expect(screen.getByTestId('navigation')).toHaveTextContent('REPLACE')
  })

  it.each([
    ['a preset the screen does not list', 'range=1d'],
    ['an unknown preset', 'range=bogus'],
    ['a malformed date', 'from=2026-13-01&to=2026-12-01'],
    ['a date that is not written in full', 'from=2026-1-1&to=2026-12-01'],
    ['a start after the end', 'from=2026-11-20&to=2026-11-10'],
    ['a start before the earliest day', 'from=2025-11-05&to=2026-11-10'],
    ['an end after the latest day', 'from=2026-11-10&to=2026-12-07'],
    ['a start without an end', 'from=2026-11-10'],
  ])('corrects %s in place and keeps the other keys', (_name, query) => {
    renderProbe(`?x=1&${query}`)

    expect(screen.getByTestId('range')).toHaveTextContent(defaultRange)
    expect(screen.getByTestId('search')).toHaveTextContent(/^\?x=1$/)
    expect(screen.getByTestId('navigation')).toHaveTextContent('REPLACE')
  })

  it('reads and writes the names under its prefix only', () => {
    renderProbe('?range=7d&usage.range=7d', 'usage.')

    expect(screen.getByTestId('range')).toHaveTextContent('7d 2026-11-30 2026-12-06')
    expect(screen.getByTestId('search')).toHaveTextContent('?range=7d&usage.range=7d')
  })

  it('ignores the names without its prefix', () => {
    renderProbe('?range=7d', 'usage.')

    expect(screen.getByTestId('range')).toHaveTextContent(defaultRange)
    expect(screen.getByTestId('search')).toHaveTextContent('?range=7d')
    expect(screen.getByTestId('navigation')).toHaveTextContent('POP')
  })

  it('adds a history entry for a person’s change, and Back returns to the earlier range', async () => {
    renderProbe('')

    await userEvent.click(screen.getByRole('button', { name: 'seven days' }))
    expect(screen.getByTestId('range')).toHaveTextContent('7d 2026-11-30 2026-12-06')
    expect(screen.getByTestId('search')).toHaveTextContent('?range=7d')
    expect(screen.getByTestId('navigation')).toHaveTextContent('PUSH')

    await userEvent.click(screen.getByRole('button', { name: 'custom' }))
    expect(screen.getByTestId('range')).toHaveTextContent('custom 2026-10-01 2026-10-31')
    expect(screen.getByTestId('search')).toHaveTextContent('?from=2026-10-01&to=2026-10-31')

    await userEvent.click(screen.getByRole('button', { name: 'back' }))
    expect(screen.getByTestId('range')).toHaveTextContent('7d 2026-11-30 2026-12-06')
    expect(screen.getByTestId('search')).toHaveTextContent('?range=7d')

    await userEvent.click(screen.getByRole('button', { name: 'back' }))
    expect(screen.getByTestId('range')).toHaveTextContent(defaultRange)
    expect(screen.getByTestId('search')).toBeEmptyDOMElement()
  })

  it('leaves the query empty when a person chooses the default preset again', async () => {
    renderProbe('?range=7d&x=1')

    await userEvent.click(screen.getByRole('button', { name: 'thirty days' }))

    expect(screen.getByTestId('range')).toHaveTextContent(defaultRange)
    expect(screen.getByTestId('search')).toHaveTextContent(/^\?x=1$/)
  })
})

describe('utcToday', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is the UTC date of the browser’s clock', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-06T23:30:00Z'))

    expect(utcToday()).toBe('2026-12-06')
  })
})
