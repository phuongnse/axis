import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ItemPanel } from './ItemPanel'
import { ShellAsideContext } from './shellAsideContext'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { platformCatalog, text } from '../test/texts'

let aside: HTMLDivElement | undefined

afterEach(() => {
  aside?.remove()
  aside = undefined
})

/** An item panel in the shell's right column, with two boxes and the first marked in error when `invalid` is set. */
function Panel({
  onDone,
  onCancel = () => {},
  mainText,
  invalid = false,
  readOnlyFirst = false,
  readOnly = false,
}: {
  onDone: () => boolean
  onCancel?: () => void
  mainText?: string
  invalid?: boolean
  readOnlyFirst?: boolean
  readOnly?: boolean
}) {
  const [shown, setShown] = useState(true)
  return shown ? (
    <ItemPanel
      id="item"
      title="Amount"
      testId="item-panel"
      mainText={mainText}
      readOnly={readOnly}
      onCancel={() => {
        onCancel()
        setShown(false)
      }}
      onDone={onDone}
    >
      <input aria-label="Caption" readOnly={readOnlyFirst} />
      <input aria-label="Handle" aria-invalid={invalid} />
    </ItemPanel>
  ) : null
}

function renderPanel(props: Parameters<typeof Panel>[0]) {
  aside = document.createElement('div')
  document.body.append(aside)
  return render(
    <ThemeModeProvider>
      <TextProvider catalogs={[platformCatalog]} development={false}>
        <ShellAsideContext.Provider value={{ target: aside, claim: () => () => {} }}>
          <Panel {...props} />
        </ShellAsideContext.Provider>
      </TextProvider>
    </ThemeModeProvider>,
  )
}

describe('ItemPanel', () => {
  it('puts the focus on its first box when it opens', () => {
    renderPanel({ onDone: () => true })

    expect(screen.getByRole('textbox', { name: 'Caption' })).toHaveFocus()
  })

  it('skips a read-only box when it takes the focus', () => {
    renderPanel({ onDone: () => true, readOnlyFirst: true })

    expect(screen.getByRole('textbox', { name: 'Handle' })).toHaveFocus()
  })

  it('shows Cancel before Done in its bar', () => {
    renderPanel({ onDone: () => true })

    const bar = screen.getByTestId('item-panel-actions')
    const cancel = screen.getByRole('button', { name: text('shell.sidePanel.cancel') })
    const done = screen.getByRole('button', { name: text('shell.sidePanel.done') })
    expect(bar).toContainElement(cancel)
    expect(cancel.compareDocumentPosition(done) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('draws no bar when it is read-only, and its close button still closes it', async () => {
    const onCancel = vi.fn()
    renderPanel({ onDone: () => true, onCancel, readOnly: true })

    expect(screen.queryByTestId('item-panel-actions')).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.sidePanel.done') })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: text('shell.sidePanel.close') }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('shows the words of a new item in place of Done', () => {
    renderPanel({ onDone: () => true, mainText: 'Save item' })

    expect(screen.getByRole('button', { name: 'Save item' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: text('shell.sidePanel.done') })).toBeNull()
  })

  it('puts the focus on the first box in error when Done is refused, and stays open', async () => {
    const onDone = vi.fn(() => false)
    renderPanel({ onDone, invalid: true })
    expect(screen.getByRole('textbox', { name: 'Caption' })).toHaveFocus()

    await userEvent.click(screen.getByRole('button', { name: text('shell.sidePanel.done') }))

    expect(onDone).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('textbox', { name: 'Handle' })).toHaveFocus()
    expect(screen.getByTestId('item-panel')).toBeInTheDocument()
  })

  it('leaves the focus where it is when Done is accepted', async () => {
    const onDone = vi.fn(() => true)
    renderPanel({ onDone, invalid: true })

    await userEvent.click(screen.getByRole('button', { name: text('shell.sidePanel.done') }))

    expect(onDone).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('textbox', { name: 'Handle' })).not.toHaveFocus()
  })

  it('calls onCancel from Cancel and from the close button', async () => {
    const onCancel = vi.fn()
    const view = renderPanel({ onDone: () => true, onCancel })

    await userEvent.click(screen.getByRole('button', { name: text('shell.sidePanel.cancel') }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    view.unmount()
    aside?.remove()

    renderPanel({ onDone: () => true, onCancel })
    await userEvent.click(screen.getByRole('button', { name: text('shell.sidePanel.close') }))

    expect(onCancel).toHaveBeenCalledTimes(2)
  })
})
