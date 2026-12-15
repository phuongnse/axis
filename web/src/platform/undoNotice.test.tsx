import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { message } from 'antd'
import { describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { text } from '../test/texts'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { openUndoNotice } from './undoNotice'

/** A button that opens the notice, with the notice's holder beside it, as an editor draws them. */
function Harness({ onUndo }: { onUndo: () => void }) {
  const [api, holder] = message.useMessage()
  return (
    <>
      {holder}
      <button
        type="button"
        data-testid="open-notice"
        onClick={() =>
          openUndoNotice(api, {
            key: 'test-notice',
            message: text('shell.studio.discarded'),
            undoName: text('shell.studio.undoDiscard'),
            undoText: text('shell.studio.undo'),
            onUndo,
          })
        }
      >
        Show
      </button>
    </>
  )
}

function renderHarness(onUndo: () => void) {
  render(
    <ThemeModeProvider>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <Harness onUndo={onUndo} />
      </TextProvider>
    </ThemeModeProvider>,
  )
}

describe('openUndoNotice', () => {
  it('shows its message and a named Undo button', async () => {
    renderHarness(vi.fn())

    await userEvent.click(screen.getByTestId('open-notice'))

    expect(await screen.findByText(text('shell.studio.discarded'))).toBeInTheDocument()
    expect(screen.getByRole('button', { name: text('shell.studio.undoDiscard') })).toBeInTheDocument()
  })

  it('calls onUndo once when Undo is clicked, and closes the notice', async () => {
    const onUndo = vi.fn()
    renderHarness(onUndo)
    await userEvent.click(screen.getByTestId('open-notice'))

    await userEvent.click(await screen.findByRole('button', { name: text('shell.studio.undoDiscard') }))

    expect(onUndo).toHaveBeenCalledOnce()
    await waitFor(() => expect(screen.queryByText(text('shell.studio.discarded'))).not.toBeInTheDocument())
  })
})
