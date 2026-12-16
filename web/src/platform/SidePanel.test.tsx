import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfigProvider } from 'antd'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { stubWindowWidth } from '../test/windowWidth'
import { breakpointTokens, designTokensFor, sizeTokens, spacingTokens } from './designTokens'
import { SectionPart } from './SectionParts'
import { SidePanel } from './SidePanel'
import { ShellAsideContext, type ShellAsideState } from './shellAsideContext'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { text } from '../test/texts'

let aside: HTMLDivElement | undefined

/** Renders a panel in the shell's right column, which is `aside`. */
function renderPanel({
  onClose,
  onEnded,
  claim = () => () => {},
  status,
  line,
  actions,
  disabled = false,
  body,
}: {
  onClose?: () => void
  onEnded?: () => void
  claim?: ShellAsideState['claim']
  status?: string
  line?: string
  actions?: ReactNode
  disabled?: boolean
  body?: ReactNode
} = {}) {
  aside = document.createElement('div')
  document.body.append(aside)
  return render(
    <ThemeModeProvider>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <ShellAsideContext.Provider value={{ target: aside, claim }}>
          <ConfigProvider componentDisabled={disabled}>
            {onClose ? (
              <SidePanel
                id="panel"
                title="Issues"
                status={status}
                line={line}
                closeNameKey="shell.studio.problems.close"
                onClose={onClose}
                onEnded={onEnded}
                testId="panel-test"
                actions={actions}
                closeTestId="panel-close"
              >
                {body ?? <p>Body text</p>}
              </SidePanel>
            ) : (
              <SidePanel id="panel" title="Issues" status={status} line={line} testId="panel-test" actions={actions}>
                {body ?? <p>Body text</p>}
              </SidePanel>
            )}
          </ConfigProvider>
        </ShellAsideContext.Provider>
      </TextProvider>
    </ThemeModeProvider>,
  )
}

/** The element that holds `element` and is sticky, which is the panel's head. */
function stickyAncestor(element: HTMLElement): HTMLElement {
  let node: HTMLElement | null = element
  while (node && window.getComputedStyle(node).position !== 'sticky') node = node.parentElement
  if (!node) throw new Error('No sticky ancestor')
  return node
}

beforeEach(() => {
  localStorage.clear()
  window.innerWidth = 1280
})

afterEach(() => {
  aside?.remove()
  aside = undefined
})

describe('SidePanel', () => {
  it('is drawn in the right column, named by its title', () => {
    renderPanel({ onClose: vi.fn() })

    expect(aside).toContainElement(screen.getByRole('complementary', { name: 'Issues' }))
    expect(screen.getByTestId('panel-test')).toHaveAttribute('id', 'panel')
  })

  it('is the scroll area of the panel, as tall as the column, with its scrollbar at its edge', () => {
    renderPanel({ onClose: vi.fn() })

    expect(screen.getByTestId('panel-test')).toHaveStyle({
      height: '100%',
      overflowY: 'auto',
      overscrollBehavior: 'contain',
      scrollbarGutter: 'stable',
    })
  })

  it('holds its head at the top of the scroll on surface, with a borderSubtle rule under it, and the body scrolls under it', () => {
    renderPanel({ onClose: vi.fn() })

    const heading = screen.getByRole('heading', { name: 'Issues' })
    const head = stickyAncestor(heading)
    const colour = designTokensFor('light').colour
    expect(head).toHaveStyle({
      position: 'sticky',
      top: '0px',
      background: colour.surface,
      borderBottom: `1px solid ${colour.borderSubtle}`,
    })
    expect(head).toContainElement(heading)
    expect(head).toContainElement(screen.getByTestId('panel-close'))
    expect(head).not.toContainElement(screen.getByText('Body text'))
  })

  it('runs onClose from the close button', async () => {
    const onClose = vi.fn()
    renderPanel({ onClose })

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.problems.close') }))

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps its close button on inside a read-only page, whose buttons are all off', async () => {
    const onClose = vi.fn()
    renderPanel({ onClose, disabled: true })

    const close = screen.getByRole('button', { name: text('shell.studio.problems.close') })
    expect(close).toBeEnabled()
    await userEvent.click(close)

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('has no close button without onClose', () => {
    renderPanel()

    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows its status beside the title', () => {
    renderPanel({ status: 'Paused' })

    expect(screen.getByText('Paused').parentElement).toContainElement(screen.getByRole('heading', { name: 'Issues' }))
  })
})

describe('SidePanel actions', () => {
  const actions = (
    <>
      <button type="button">First action</button>
      <button type="button">Main action</button>
    </>
  )

  it('draws a bar at its foot after the body, sticky at the bottom, with Cancel before the main action', () => {
    renderPanel({ onClose: vi.fn(), actions })

    const bar = screen.getByTestId('panel-test-actions')
    const panel = screen.getByTestId('panel-test')
    expect(bar.parentElement).toHaveStyle({ position: 'sticky', bottom: '0px' })
    expect(panel.lastElementChild).toBe(bar.parentElement)
    expect(screen.getByText('Body text').compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const cancel = screen.getByRole('button', { name: 'First action' })
    const main = screen.getByRole('button', { name: 'Main action' })
    expect(bar).toContainElement(cancel)
    expect(cancel.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it("ends its actions where the body's content ends", () => {
    renderPanel({ onClose: vi.fn(), actions })

    expect(screen.getByTestId('panel-test-actions')).toHaveStyle({ paddingInline: `${spacingTokens.sm}px` })
  })

  it('draws no bar without actions', () => {
    renderPanel({ onClose: vi.fn() })

    expect(screen.queryByTestId('panel-test-actions')).toBeNull()
  })

  it('is not sticky at 360 px, where the bar sits at the end of the panel', () => {
    stubWindowWidth(360)
    window.innerWidth = 360

    renderPanel({ onClose: vi.fn(), actions })

    expect(screen.getByTestId('panel-test-actions').parentElement).not.toHaveStyle({ position: 'sticky' })
  })
})

describe('SidePanel ended by another panel', () => {
  it('runs onClose when another side panel takes the column, as onEnded defaults to it', () => {
    const onClose = vi.fn()
    const claimed: { end?: () => void } = {}
    renderPanel({
      onClose,
      claim: (_id, _closable, end) => {
        claimed.end = end
        return () => {}
      },
    })

    act(() => claimed.end?.())

    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('runs onEnded instead of onClose when another side panel takes the column', () => {
    const onClose = vi.fn()
    const onEnded = vi.fn()
    const claimed: { end?: () => void } = {}
    renderPanel({
      onClose,
      onEnded,
      claim: (_id, _closable, end) => {
        claimed.end = end
        return () => {}
      },
    })

    act(() => claimed.end?.())

    expect(onEnded).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('SidePanel line', () => {
  it('shows its line under the title, in the muted colour', () => {
    renderPanel({ line: 'Calls a service' })

    const line = screen.getByText('Calls a service')
    expect(line).toHaveStyle({ color: designTokensFor('light').colour.textMuted })
    expect(
      screen.getByRole('heading', { name: 'Issues' }).compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })
})

describe('SidePanel headings', () => {
  it('draws its title as a level-two heading at 18px and 26px, bold', () => {
    renderPanel()

    expect(screen.getByRole('heading', { level: 2, name: 'Issues' })).toHaveStyle({
      fontSize: '18px',
      lineHeight: '26px',
      fontWeight: '600',
    })
  })

  it('draws a part inside it as a level-three heading', () => {
    renderPanel({
      body: (
        <SectionPart testName="p" heading={{ title: 'Part', line: '' }}>
          <p>Part body</p>
        </SectionPart>
      ),
    })

    expect(screen.getByRole('heading', { level: 3, name: 'Part' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 2, name: 'Part' })).not.toBeInTheDocument()
  })
})

describe('SidePanel at narrow width', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('takes the width of the window and has no resize handle at 360 px', () => {
    stubWindowWidth(360)
    window.innerWidth = 360

    renderPanel({ onClose: vi.fn() })

    expect(screen.getByTestId('panel-test')).toHaveStyle({ width: '100%' })
    expect(screen.queryByRole('separator')).toBeNull()
  })

  it('is as tall as its content and has no scroll of its own at 360 px, so the page scrolls it', () => {
    stubWindowWidth(360)
    window.innerWidth = 360

    renderPanel({ onClose: vi.fn() })

    expect(screen.getByTestId('panel-test')).not.toHaveStyle({ overflowY: 'auto' })
    expect(screen.getByTestId('panel-test')).not.toHaveStyle({ height: '100%' })
  })

  it('keeps the sidePanel width and its handle at 992 px', () => {
    stubWindowWidth(breakpointTokens.narrowWidth)
    window.innerWidth = breakpointTokens.narrowWidth

    renderPanel()

    expect(screen.getByTestId('panel-test')).toHaveStyle({ width: `${sizeTokens.sidePanel}px` })
    expect(screen.getByRole('separator', { name: text('shell.sidePanel.resize') })).toBeInTheDocument()
  })

  it('keeps the width stored by the handle, so the panel returns to it when the window widens', () => {
    localStorage.setItem('axis.sidePanelWidth', '400')
    stubWindowWidth(360)
    window.innerWidth = 360
    const narrow = renderPanel()
    expect(screen.getByTestId('panel-test')).toHaveStyle({ width: '100%' })
    narrow.unmount()
    aside?.remove()

    stubWindowWidth(breakpointTokens.narrowWidth)
    window.innerWidth = breakpointTokens.narrowWidth
    renderPanel()

    expect(screen.getByTestId('panel-test')).toHaveStyle({ width: '400px' })
  })
})

describe('SidePanel width', () => {
  it('opens at the sidePanel width, with a named handle that reports it', () => {
    renderPanel()

    const handle = screen.getByRole('separator', { name: text('shell.sidePanel.resize') })
    expect(screen.getByTestId('panel-test')).toHaveStyle({ width: `${sizeTokens.sidePanel}px` })
    expect(handle).toHaveAttribute('data-resize-handle')
    expect(handle).toHaveAttribute('aria-orientation', 'vertical')
    expect(handle).toHaveAttribute('aria-valuemin', String(sizeTokens.sidePanel))
    expect(handle).toHaveAttribute('aria-valuemax', '640')
    expect(handle).toHaveAttribute('aria-valuenow', String(sizeTokens.sidePanel))
  })

  it('keeps a width set with the arrow keys for a panel mounted afterwards', async () => {
    const first = renderPanel()
    screen.getByRole('separator', { name: text('shell.sidePanel.resize') }).focus()

    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')

    const widened = sizeTokens.sidePanel + 2 * spacingTokens.md
    expect(screen.getByTestId('panel-test')).toHaveStyle({ width: `${widened}px` })
    first.unmount()
    aside?.remove()

    renderPanel()

    expect(screen.getByTestId('panel-test')).toHaveStyle({ width: `${widened}px` })
    expect(screen.getByRole('separator', { name: text('shell.sidePanel.resize') })).toHaveAttribute(
      'aria-valuenow',
      String(widened),
    )
  })

  it('narrows with ArrowRight, but never under the sidePanel width', async () => {
    renderPanel()
    screen.getByRole('separator', { name: text('shell.sidePanel.resize') }).focus()

    await userEvent.keyboard('{ArrowLeft}{ArrowRight}{ArrowRight}')

    expect(screen.getByTestId('panel-test')).toHaveStyle({ width: `${sizeTokens.sidePanel}px` })
  })

  it('goes to the most with End, half the window, and back to the least with Home', async () => {
    renderPanel()
    screen.getByRole('separator', { name: text('shell.sidePanel.resize') }).focus()

    await userEvent.keyboard('{End}')
    expect(screen.getByTestId('panel-test')).toHaveStyle({ width: '640px' })

    await userEvent.keyboard('{ArrowLeft}')
    expect(screen.getByTestId('panel-test')).toHaveStyle({ width: '640px' })

    await userEvent.keyboard('{Home}')
    expect(screen.getByTestId('panel-test')).toHaveStyle({ width: `${sizeTokens.sidePanel}px` })
  })

  it('opens at the sidePanel width when the stored width is not a number', () => {
    localStorage.setItem('axis.sidePanelWidth', 'wide')

    renderPanel()

    expect(screen.getByTestId('panel-test')).toHaveStyle({ width: `${sizeTokens.sidePanel}px` })
  })

  it('clamps a stored width to half the window', () => {
    localStorage.setItem('axis.sidePanelWidth', '5000')

    renderPanel()

    expect(screen.getByTestId('panel-test')).toHaveStyle({ width: '640px' })
  })
})
