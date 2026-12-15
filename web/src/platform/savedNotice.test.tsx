import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfigProvider } from 'antd'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { text, type TextKey } from '../test/texts'
import { NoticeProvider } from './NoticeProvider'
import { useNotice } from './noticeContext'
import { openSavedNotice } from './savedNotice'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'

function Save() {
  const notice = useNotice()
  return (
    <button type="button" onClick={() => openSavedNotice(notice, (key) => text(key as TextKey))}>
      {text('shell.studio.save')}
    </button>
  )
}

function renderSave(provided = true) {
  const save = <Save />
  render(
    <ThemeModeProvider>
      {/* Without motion a closed notice leaves the document at once, as jsdom runs no animations. */}
      <ConfigProvider theme={{ token: { motion: false } }}>
        <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
          {provided ? <NoticeProvider>{save}</NoticeProvider> : save}
        </TextProvider>
      </ConfigProvider>
    </ThemeModeProvider>,
  )
}

describe('openSavedNotice', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows "Saved." and removes it after three seconds', async () => {
    renderSave()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))
    expect(await screen.findByText(text('shell.studio.saved'))).toBeInTheDocument()
    expect(screen.getByTestId('studio-saved')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(screen.getByText(text('shell.studio.saved'))).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(1500)
    })
    await waitFor(() => expect(screen.queryByText(text('shell.studio.saved'))).not.toBeInTheDocument())
  })

  it('replaces the notice on screen when a second save comes', async () => {
    renderSave()
    const save = screen.getByRole('button', { name: text('shell.studio.save') })

    await userEvent.click(save)
    await screen.findByText(text('shell.studio.saved'))
    await userEvent.click(save)

    expect(await screen.findAllByText(text('shell.studio.saved'))).toHaveLength(1)
  })

  it('gives a save that comes within three seconds of an earlier one its own three seconds', async () => {
    renderSave()
    const save = screen.getByRole('button', { name: text('shell.studio.save') })

    await userEvent.click(save)
    await screen.findByText(text('shell.studio.saved'))
    act(() => {
      vi.advanceTimersByTime(2500)
    })
    await userEvent.click(save)

    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(screen.getByText(text('shell.studio.saved'))).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(1500)
    })
    await waitFor(() => expect(screen.queryByText(text('shell.studio.saved'))).not.toBeInTheDocument())
  })

  it('draws nothing without a holder', async () => {
    renderSave(false)

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.save') }))

    expect(screen.queryByText(text('shell.studio.saved'))).not.toBeInTheDocument()
    expect(() => openSavedNotice(null, (key) => key)).not.toThrow()
  })
})
