import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { designTokensFor, spacingTokens } from './designTokens'
import { PaneHeader } from './PaneHeader'
import { ThemeModeProvider } from './theme'

function renderHeader(...args: Parameters<typeof PaneHeader>) {
  const [props] = args
  return render(
    <ThemeModeProvider>
      <PaneHeader {...props} />
    </ThemeModeProvider>,
  )
}

const light = designTokensFor('light').colour

describe('PaneHeader title mode', () => {
  it('draws its title as a level-two heading with a borderSubtle rule under it', () => {
    renderHeader({ title: 'Sample pane' })

    expect(screen.getByRole('heading', { level: 2, name: 'Sample pane' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Sample pane' }).parentElement?.parentElement).toHaveStyle({
      borderBottom: `1px solid ${light.borderSubtle}`,
    })
  })

  it('draws a level-three heading inside a section, with its id and status tag and actions', () => {
    renderHeader({
      title: 'Sample block',
      level: 3,
      id: 'input-heading',
      tag: <span>Sample tag</span>,
      actions: <button type="button">Sample action</button>,
    })

    expect(screen.getByRole('heading', { level: 3, name: 'Sample block' })).toHaveAttribute('id', 'input-heading')
    expect(screen.getByText('Sample tag')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sample action' })).toBeInTheDocument()
  })

  it('is not sticky and has no margin of its own', () => {
    renderHeader({ title: 'Sample pane' })

    const row = screen.getByRole('heading', { name: 'Sample pane' }).parentElement!.parentElement!
    expect(row.style.position).toBe('')
    expect(row.style.marginTop).toBe('')
  })
})

describe('PaneHeader options', () => {
  it('is held at the top of its scroll on surface when sticky', () => {
    renderHeader({ title: 'Sample pane', sticky: true, testId: 'head' })

    expect(screen.getByTestId('head')).toHaveStyle({
      position: 'sticky',
      top: '0px',
      background: light.surface,
    })
  })

  it('reaches past the padding of its region when bleed, by the inset it is given', () => {
    renderHeader({ title: 'Sample pane', inset: 16, bleed: true, testId: 'head' })

    expect(screen.getByTestId('head')).toHaveStyle({
      marginTop: '-16px',
      marginLeft: '-16px',
      marginRight: '-16px',
      paddingLeft: '16px',
      paddingRight: '16px',
    })
  })

  it('has no margin without bleed', () => {
    renderHeader({ title: 'Sample pane', inset: 16, testId: 'head' })

    expect(screen.getByTestId('head').style.marginTop).toBe('')
  })

  it('takes its children in place of the title', () => {
    renderHeader({ children: <span>Custom head</span>, testId: 'head' })

    expect(screen.getByText('Custom head')).toBeInTheDocument()
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('has no fixed height and takes the inset on every side when its height is auto', () => {
    renderHeader({ children: <span>Head</span>, height: 'auto', inset: spacingTokens.sm, testId: 'head' })

    const head = screen.getByTestId('head')
    expect(head.style.height).toBe('')
    expect(head).toHaveStyle({ padding: `${spacingTokens.sm}px` })
  })

  it('has the height it is given', () => {
    renderHeader({ title: 'Sample pane', height: 48, testId: 'head' })

    expect(screen.getByTestId('head')).toHaveStyle({ height: '48px' })
  })
})
