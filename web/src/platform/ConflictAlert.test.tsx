import type { RefObject } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { text } from '../test/texts'
import { ConflictAlert } from './ConflictAlert'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'

function renderAlert(subject: 'record' | 'file', onReload = vi.fn(), focusRef?: RefObject<HTMLElement | null>) {
  render(
    <ThemeModeProvider>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <ConflictAlert subject={subject} data-testid="conflict" focusRef={focusRef} onReload={onReload} />
      </TextProvider>
    </ThemeModeProvider>,
  )
  return onReload
}

describe('ConflictAlert', () => {
  it('says that a record changed, with Reload, for a record', async () => {
    const onReload = renderAlert('record')

    expect(screen.getByTestId('conflict')).toHaveTextContent(text('shell.form.conflict'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.form.reload') }))

    expect(onReload).toHaveBeenCalledTimes(1)
  })

  it('says that a file changed, with Reload, for a file', async () => {
    const onReload = renderAlert('file')

    expect(screen.getByTestId('conflict')).toHaveTextContent(text('shell.studio.conflict'))
    expect(screen.getByTestId('conflict')).not.toHaveTextContent(text('shell.form.conflict'))
    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.reload') }))

    expect(onReload).toHaveBeenCalledTimes(1)
  })

  it('holds its alert element in focusRef, so a caller can focus it', () => {
    const focusRef = { current: null as HTMLElement | null }
    renderAlert('file', vi.fn(), focusRef)

    expect(focusRef.current).toBe(screen.getByTestId('conflict'))
  })
})
