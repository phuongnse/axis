import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TermList } from './TermList'
import { NarrowWidthOverride } from './useNarrowWidth'

const facts = [
  { key: 'record', term: 'Parcel', value: 'Laptop' },
  { key: 'due', term: 'Cut-off', value: 'Tomorrow' },
  { key: 'owner', term: 'Owner', value: 'Mai' },
]

describe('TermList', () => {
  it('gives each fact a row of its own, with its term over its value', () => {
    render(<TermList terms={facts} />)

    for (const { term, value } of facts) {
      const dt = screen.getByText(term)
      const dd = screen.getByText(value)
      expect(dt.tagName).toBe('DT')
      expect(dd.tagName).toBe('DD')
      expect(dt.parentElement).toBe(dd.parentElement)
      expect(dt.parentElement).toHaveStyle({ gridColumn: 'span 12' })
      expect(dd).toHaveStyle({ overflowWrap: 'anywhere' })
      expect(dt.compareDocumentPosition(dd) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('draws every fact in one wrapping line with row, each fact as wide as its content', () => {
    const { container } = render(<TermList terms={facts} row />)

    const list = container.querySelector('dl')!
    expect(list).toHaveStyle({ display: 'flex', flexWrap: 'wrap' })
    expect(list.children).toHaveLength(3)
    for (const fact of Array.from(list.children)) {
      expect(fact.querySelector('dt')).not.toBeNull()
      expect(fact.querySelector('dd')).toHaveStyle({ overflowWrap: 'anywhere' })
      expect(fact).toHaveStyle({ flex: '0 1 auto', minWidth: '0px' })
      expect((fact as HTMLElement).style.gridColumn).toBe('')
    }
    expect(list.querySelector('dd')).not.toHaveStyle({ whiteSpace: 'nowrap' })
  })

  it('gives a full fact a line of its own in the same strip, after the short facts', () => {
    const { container } = render(
      <TermList
        row
        terms={[
          { key: 'stage', term: 'Stage', value: 'Approval step' },
          { key: 'remarks', term: 'Remarks', value: 'Adds a step to approve requests.', full: true },
        ]}
      />,
    )

    const list = container.querySelector('dl')!
    expect(list.children).toHaveLength(2)
    expect(screen.getByText('Stage').parentElement).toHaveStyle({ flex: '0 1 auto' })
    expect(screen.getByText('Remarks').parentElement).toHaveStyle({ flex: '1 0 100%', minWidth: '0px' })
    expect(screen.getByText('Remarks').parentElement!.parentElement).toBe(list)
  })

  it('spans a fact over its width in twelfths, and the whole row at narrow width', () => {
    const halves = [
      { key: 'a', term: 'Opens', value: '1 May', width: 6 },
      { key: 'b', term: 'Closes', value: '9 May', width: 6 },
    ]
    const { unmount } = render(<TermList terms={halves} />)

    expect(screen.getByText('Opens').parentElement).toHaveStyle({ gridColumn: 'span 6' })
    expect(screen.getByText('Closes').parentElement).toHaveStyle({ gridColumn: 'span 6' })
    unmount()

    render(
      <NarrowWidthOverride value={true}>
        <TermList terms={halves} />
      </NarrowWidthOverride>,
    )

    expect(screen.getByText('Opens').parentElement).toHaveStyle({ gridColumn: 'span 12' })
    expect(screen.getByText('Closes').parentElement).toHaveStyle({ gridColumn: 'span 12' })
  })
})
