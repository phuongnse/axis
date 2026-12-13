import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LinkList } from './LinkList'

describe('LinkList', () => {
  it('draws its links in one line with ", " between them, each one still a link', () => {
    render(
      <LinkList
        data-testid="links"
        links={[
          <a key="a" href="/a">
            A
          </a>,
          <a key="b" href="/b">
            B
          </a>,
          <a key="c" href="/c">
            C
          </a>,
        ]}
      />,
    )

    const list = screen.getByTestId('links')
    expect(list.textContent).toBe('A, B, C')
    expect(within(list).getAllByRole('link')).toHaveLength(3)
    expect(within(list).getByRole('link', { name: 'A' })).toHaveAttribute('href', '/a')
    expect(within(list).getByRole('link', { name: 'B' })).toHaveAttribute('href', '/b')
    expect(within(list).getByRole('link', { name: 'C' })).toHaveAttribute('href', '/c')
  })

  it('draws one link with no separator', () => {
    render(
      <LinkList
        data-testid="links"
        links={[
          <a key="a" href="/a">
            A
          </a>,
        ]}
      />,
    )

    expect(screen.getByTestId('links').textContent).toBe('A')
  })
})
