import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { CountBadge } from './CountBadge'

describe('CountBadge', () => {
  it('is the only place that gives Ant Design a Badge a count, so the bell and the table filter draw theirs through it', () => {
    const sources = import.meta.glob(['../**/*.tsx', '!../**/*.test.tsx', '!./CountBadge.tsx'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }) as Record<string, string>
    expect(Object.keys(sources)).toEqual(expect.arrayContaining(['./NotificationBell.tsx', './TableFilter.tsx']))
    expect(sources['./NotificationBell.tsx']).toContain('<CountBadge')
    expect(sources['./TableFilter.tsx']).toContain('<CountBadge')
    const counted = Object.entries(sources)
      .filter(([, text]) => /<Badge\b[^>]*\bcount=/.test(text))
      .map(([file]) => file)
    expect(counted).toEqual([])
  })

  it('draws the count beside what it counts', () => {
    render(
      <CountBadge count={3}>
        <span>Bell</span>
      </CountBadge>,
    )

    expect(screen.getByText('Bell')).toBeInTheDocument()
    expect(screen.getByText('3')).toBeInTheDocument()
  })

  it('draws no number at zero', () => {
    const { container } = render(
      <CountBadge count={0}>
        <span>Bell</span>
      </CountBadge>,
    )

    expect(screen.getByText('Bell')).toBeInTheDocument()
    expect(container).not.toHaveTextContent(/\d/)
    expect(container.querySelector('sup')).toBeNull()
  })
})
