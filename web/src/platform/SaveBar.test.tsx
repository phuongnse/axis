import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { designTokensFor } from './designTokens'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { followLink, renderGuarded } from '../test/leaveGuard'
import { SaveBar } from './SaveBar'
import { text } from '../test/texts'

type BarOptions = Partial<ComponentProps<typeof SaveBar>> & { undoable?: boolean; redoable?: boolean }

/** The bar's props: with Undo and Redo, which `undoable` and `redoable` set, unless `history` is given. */
function barProps({ undoable = true, redoable = false, ...props }: BarOptions, handlers: Record<string, () => void>) {
  return {
    unsaved: true,
    history: { undoable, redoable, onUndo: handlers.onUndo, onRedo: handlers.onRedo },
    saveable: true,
    busy: false,
    onDiscard: handlers.onDiscard,
    onSave: handlers.onSave,
    'data-testid': 'studio-save-bar',
    saveTestId: 'studio-save',
    ...props,
  }
}

/** Draws the bar with its handlers, and returns them with `rerender`, which draws the bar again with other props. */
function renderBar(options: BarOptions = {}) {
  const handlers = { onUndo: vi.fn(), onRedo: vi.fn(), onDiscard: vi.fn(), onSave: vi.fn() }
  const view = (props: BarOptions) => (
    <ThemeModeProvider>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <main>
          <SaveBar {...barProps(props, handlers)} />
        </main>
      </TextProvider>
    </ThemeModeProvider>
  )
  const result = render(view(options))
  return { ...handlers, rerender: (next: BarOptions) => result.rerender(view(next)) }
}

describe('SaveBar', () => {
  describe('leaving unsaved changes', () => {
    function renderGuardedBar(options: BarOptions) {
      const handlers = { onUndo: vi.fn(), onRedo: vi.fn(), onDiscard: vi.fn(), onSave: vi.fn() }
      return renderGuarded(
        <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
          <main>
            <SaveBar {...barProps(options, handlers)} />
          </main>
        </TextProvider>,
      )
    }

    it('makes the guard ask while there are unsaved changes', async () => {
      const router = renderGuardedBar({})

      await followLink()

      expect(await screen.findByText(text('shell.studio.leave.title'))).toBeInTheDocument()
      expect(router.state.location.pathname).toBe('/studio')
    })

    it('does not make the guard ask with only a step to redo', async () => {
      const router = renderGuardedBar({ unsaved: false, undoable: false, redoable: true, saveable: false })

      await followLink()

      expect(router.state.location.pathname).toBe('/elsewhere')
      expect(screen.queryByText(text('shell.studio.leave.title'))).not.toBeInTheDocument()
    })
  })

  it('is not drawn when nothing is unsaved and nothing can be redone', () => {
    renderBar({ unsaved: false, undoable: true, saveable: false })

    expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()
  })

  it('shows Discard and Save with no status text while there is a change to save', () => {
    renderBar()

    const bar = screen.getByTestId('studio-save-bar')
    expect(bar).not.toHaveTextContent(text('shell.studio.saveBar.unsaved'))
    expect(within(bar).getByRole('button', { name: text('shell.studio.discard') })).toBeEnabled()
    expect(within(bar).getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
  })

  it('names the keys of Save to assistive technology', () => {
    renderBar()

    expect(screen.getByRole('button', { name: text('shell.studio.save') })).toHaveAttribute(
      'aria-keyshortcuts',
      'Control+S Meta+S',
    )
  })

  it('shows Redo with no status text and no Discard, with Save off while a step can be redone', () => {
    renderBar({ unsaved: false, undoable: false, redoable: true, saveable: false })

    const bar = screen.getByTestId('studio-save-bar')
    expect(bar).not.toHaveTextContent(text('shell.studio.saveBar.unsaved'))
    expect(within(bar).getByRole('button', { name: text('shell.studio.redo') })).toBeEnabled()
    expect(within(bar).getByRole('button', { name: text('shell.studio.undo') })).toBeDisabled()
    expect(within(bar).queryByRole('button', { name: text('shell.studio.discard') })).not.toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: text('shell.studio.save') })).toBeDisabled()
  })

  it('draws no Undo and no Redo when the editor gives none, and still shows Discard and Save', () => {
    renderBar({ history: undefined })

    const bar = screen.getByTestId('studio-save-bar')
    expect(within(bar).queryByRole('button', { name: text('shell.studio.undo') })).not.toBeInTheDocument()
    expect(within(bar).queryByRole('button', { name: text('shell.studio.redo') })).not.toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: text('shell.studio.discard') })).toBeEnabled()
    expect(within(bar).getByRole('button', { name: text('shell.studio.save') })).toBeEnabled()
  })

  it('is not drawn without a change when the editor gives no history', () => {
    renderBar({ history: undefined, unsaved: false, saveable: false })

    expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()
  })

  it('draws in place outside a shell', () => {
    renderBar()

    expect(screen.getByRole('main')).toContainElement(screen.getByTestId('studio-save-bar'))
  })

  it('names its Save button by the given test id', () => {
    renderBar({ saveTestId: 'site-save' })

    expect(screen.getByTestId('site-save')).toHaveTextContent(text('shell.studio.save'))
  })

  it('draws Discard in the destructive tone', () => {
    renderBar()

    expect(
      within(screen.getByTestId('studio-save-bar')).getByRole('button', { name: text('shell.studio.discard') }),
    ).toHaveStyle({
      color: designTokensFor('light').colour.dangerText,
    })
  })

  it('turns Undo, Redo and Discard off while a save runs', () => {
    renderBar({ redoable: true, busy: true })

    expect(screen.getByRole('button', { name: text('shell.studio.undo') })).toBeDisabled()
    expect(screen.getByRole('button', { name: text('shell.studio.redo') })).toBeDisabled()
    expect(screen.getByRole('button', { name: text('shell.studio.discard') })).toBeDisabled()
  })

  it('calls Undo, Redo and Save', async () => {
    const handlers = renderBar({ redoable: true })

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.undo') }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.redo') }))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    expect(handlers.onUndo).toHaveBeenCalledOnce()
    expect(handlers.onRedo).toHaveBeenCalledOnce()
    expect(handlers.onSave).toHaveBeenCalledOnce()
  })

  it('asks before Discard, and Cancel leaves the changes', async () => {
    const { onDiscard } = renderBar({ history: undefined })

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.discard') }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent(text('shell.studio.discardConfirm'))
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.cancel') }))

    expect(onDiscard).not.toHaveBeenCalled()
  })

  it('finishes the Discard dialog in a solid red Discard', async () => {
    renderBar({ history: undefined })

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.discard') }))
    const dialog = await screen.findByRole('dialog')

    expect(within(dialog).getByRole('button', { name: text('shell.studio.discard') })).toHaveStyle({
      background: designTokensFor('light').colour.danger,
    })
  })

  it('discards once the dialog is confirmed with Discard', async () => {
    const { onDiscard } = renderBar({ history: undefined })

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.discard') }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.discard') }))

    expect(onDiscard).toHaveBeenCalledOnce()
  })
})

describe('Discard with history', () => {
  it('discards at once with no dialog, and shows a notice with Undo', async () => {
    const { onDiscard } = renderBar()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.discard') }))

    expect(onDiscard).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByText(text('shell.studio.discarded'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: text('shell.studio.undoDiscard') })).toBeInTheDocument()
  })

  it('calls onUndo once from the notice, and closes the notice', async () => {
    const { onUndo } = renderBar()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.discard') }))

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.undoDiscard') }))

    expect(onUndo).toHaveBeenCalledOnce()
    await waitFor(() => expect(screen.queryByText(text('shell.studio.discarded'))).not.toBeInTheDocument())
  })

  it('keeps the bar after a Discard, with Undo on, no Discard and Save off', async () => {
    const bar = renderBar()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.discard') }))

    bar.rerender({ unsaved: false, saveable: false })

    const drawn = screen.getByTestId('studio-save-bar')
    expect(within(drawn).getByRole('button', { name: text('shell.studio.undo') })).toBeEnabled()
    expect(within(drawn).queryByRole('button', { name: text('shell.studio.discard') })).not.toBeInTheDocument()
    expect(within(drawn).getByRole('button', { name: text('shell.studio.save') })).toBeDisabled()
  })

  it('closes the notice and brings Discard back once something is unsaved again', async () => {
    const bar = renderBar()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.discard') }))
    bar.rerender({ unsaved: false, saveable: false })

    bar.rerender({ unsaved: true, saveable: true })

    await waitFor(() => expect(screen.queryByText(text('shell.studio.discarded'))).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: text('shell.studio.discard') })).toBeInTheDocument()
  })

  it('is not drawn after a Discard once the history has nothing to undo', async () => {
    const bar = renderBar()
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.discard') }))

    bar.rerender({ unsaved: false, saveable: false, undoable: false })

    expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()
  })
})

describe('Ctrl+S and Cmd+S while the bar shows', () => {
  it('saves once on Ctrl+S and stops the browser save dialog', () => {
    const { onSave } = renderBar()

    const proceeds = fireEvent.keyDown(document.body, { key: 's', ctrlKey: true })

    expect(proceeds).toBe(false)
    expect(onSave).toHaveBeenCalledOnce()
  })

  it('saves once on Cmd+S and stops the browser save dialog', () => {
    const { onSave } = renderBar()

    const proceeds = fireEvent.keyDown(document.body, { key: 's', metaKey: true })

    expect(proceeds).toBe(false)
    expect(onSave).toHaveBeenCalledOnce()
  })

  it('leaves S without Ctrl or Cmd to the page', () => {
    const { onSave } = renderBar()

    expect(fireEvent.keyDown(document.body, { key: 's' })).toBe(true)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('stops the browser dialog on a held key but does not save again', () => {
    const { onSave } = renderBar()

    const proceeds = fireEvent.keyDown(document.body, { key: 's', ctrlKey: true, repeat: true })

    expect(proceeds).toBe(false)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('stops the browser dialog inside an open dialog but does not save', async () => {
    const { onSave } = renderBar({ history: undefined })
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.discard') }))
    const dialog = await screen.findByRole('dialog')

    const proceeds = fireEvent.keyDown(dialog, { key: 's', ctrlKey: true })

    expect(proceeds).toBe(false)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('saves again once the Discard dialog is cancelled, as a closed dialog stays in the page', async () => {
    const { onSave } = renderBar({ history: undefined })
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.discard') }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.studio.cancel') }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    fireEvent.keyDown(document.body, { key: 's', ctrlKey: true })

    expect(onSave).toHaveBeenCalledOnce()
  })

  it('stops the browser dialog with Save off but does not save', () => {
    const { onSave } = renderBar({ saveable: false })

    expect(fireEvent.keyDown(document.body, { key: 's', ctrlKey: true })).toBe(false)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('stops the browser dialog while a save runs but does not save', () => {
    const { onSave } = renderBar({ busy: true })

    expect(fireEvent.keyDown(document.body, { key: 's', ctrlKey: true })).toBe(false)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('leaves the browser keys alone when the bar is not drawn', () => {
    const { onSave } = renderBar({ unsaved: false, history: undefined, saveable: true })

    expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()
    expect(fireEvent.keyDown(document.body, { key: 's', ctrlKey: true })).toBe(true)
    expect(onSave).not.toHaveBeenCalled()
  })
})

describe('problems on the bar', () => {
  const problemButton = (name: string) => within(screen.getByTestId('studio-save-bar')).getByRole('button', { name })

  it('shows "1 problem" and "3 problems" after Undo and Redo, before Discard and Save', () => {
    const onShow = vi.fn()
    const { rerender } = renderBar({ problems: { count: 1, onShow } })

    const oneProblem = problemButton(text('shell.studio.jsonView.problem'))
    const undo = within(screen.getByTestId('studio-save-bar')).getByRole('button', { name: text('shell.studio.undo') })
    expect(undo.compareDocumentPosition(oneProblem) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(
      oneProblem.compareDocumentPosition(problemButton(text('shell.studio.discard'))) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    rerender({ problems: { count: 3, onShow } })
    expect(problemButton(text('shell.studio.jsonView.problems', { count: 3 }))).toBeInTheDocument()
  })

  it('stays shown with nothing unsaved while a count is above zero, with no Discard', () => {
    renderBar({ unsaved: false, saveable: false, problems: { count: 3, onShow: vi.fn() } })

    expect(screen.getByTestId('studio-save-bar')).toBeInTheDocument()
    expect(problemButton(text('shell.studio.jsonView.problems', { count: 3 }))).toBeInTheDocument()
    expect(
      within(screen.getByTestId('studio-save-bar')).queryByRole('button', { name: text('shell.studio.discard') }),
    ).not.toBeInTheDocument()
    expect(
      within(screen.getByTestId('studio-save-bar')).getByRole('button', { name: text('shell.studio.save') }),
    ).toBeDisabled()
  })

  it('is not shown with nothing unsaved and a count of zero', () => {
    renderBar({ unsaved: false, history: undefined, problems: { count: 0, onShow: vi.fn() } })

    expect(screen.queryByTestId('studio-save-bar')).not.toBeInTheDocument()
  })

  it('draws the count without history', () => {
    renderBar({ history: undefined, problems: { count: 1, onShow: vi.fn() } })

    expect(problemButton(text('shell.studio.jsonView.problem'))).toBeInTheDocument()
    expect(
      within(screen.getByTestId('studio-save-bar')).queryByRole('button', { name: text('shell.studio.undo') }),
    ).not.toBeInTheDocument()
  })

  it('calls onShow on a click on the count', async () => {
    const onShow = vi.fn()
    renderBar({ problems: { count: 1, onShow } })

    await userEvent.click(screen.getByTestId('save-bar-problems'))

    expect(onShow).toHaveBeenCalledTimes(1)
  })
})
