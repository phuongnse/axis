import { ConfigProvider, Typography } from 'antd'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ReasonDialog } from './ReasonDialog'
import { AxisChoiceField } from './AxisChoiceField'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { designTokensFor } from './designTokens'
import { dialogBox } from '../test/antd'

const catalogs = [{ texts: {}, fallbackTexts: {} }]

function renderDialog(onSend = vi.fn(), children?: ReactNode) {
  render(
    <ThemeModeProvider initialMode="light">
      <ConfigProvider theme={{ token: { motion: false } }}>
        <TextProvider catalogs={catalogs} development={false}>
          <ReasonDialog
            title="Relabel"
            label="Full name"
            finishText="Relabel"
            cancelText="Dismiss"
            requiredMessage="Enter a name"
            onSend={onSend}
            onClose={vi.fn()}
            onChanged={vi.fn()}
          >
            {children}
          </ReasonDialog>
        </TextProvider>
      </ConfigProvider>
    </ThemeModeProvider>,
  )
  return { onSend }
}

describe('ReasonDialog', () => {
  it('draws its finish button with no danger fill', () => {
    renderDialog()

    expect(screen.getByRole('button', { name: 'Relabel' }).style.background).toBe('')
  })

  it('opens at the medium dialog width, since it always asks for a field', () => {
    renderDialog()

    expect(dialogBox(screen.getByRole('dialog'))).toHaveStyle({
      width: `${designTokensFor('light').size.dialog.medium}px`,
    })
  })

  it('draws a refused send above the field', async () => {
    renderDialog(vi.fn().mockResolvedValue({ ok: false, problem: { title: 'The name is taken.' } }))

    fireEvent.change(screen.getByRole('textbox', { name: 'Full name' }), { target: { value: 'Ada' } })
    await userEvent.click(screen.getByRole('button', { name: 'Relabel' }))

    const alert = await screen.findByTestId('inspector-command-error')
    expect(alert).toHaveTextContent('The name is taken.')
    expect(
      alert.compareDocumentPosition(screen.getByRole('textbox', { name: 'Full name' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it("draws a refused send inside the form, before the dialog's text", async () => {
    renderDialog(
      vi.fn().mockResolvedValue({ ok: false, problem: { title: 'Refused.' } }),
      <Typography.Paragraph>Retrying runs the step again.</Typography.Paragraph>,
    )

    fireEvent.change(screen.getByRole('textbox', { name: 'Full name' }), { target: { value: 'Ada' } })
    await userEvent.click(screen.getByRole('button', { name: 'Relabel' }))

    const alert = await screen.findByTestId('inspector-command-error')
    const text = screen.getByText('Retrying runs the step again.')
    expect(alert.closest('form')).not.toBeNull()
    expect(alert.closest('form')).toBe(text.closest('form'))
    expect(alert.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('takes the focus to the field and sends nothing when the field is empty', async () => {
    const { onSend } = renderDialog()

    await userEvent.click(screen.getByRole('button', { name: 'Relabel' }))

    expect(await screen.findByText('Enter a name')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveFocus()
    expect(onSend).not.toHaveBeenCalled()
  })

  it('sends an optional text as an empty text, with the values of its other fields', async () => {
    const onSend = vi.fn().mockResolvedValue({ ok: true })
    render(
      <ThemeModeProvider initialMode="light">
        <ConfigProvider theme={{ token: { motion: false } }}>
          <TextProvider catalogs={catalogs} development={false}>
            <ReasonDialog
              title="Answer"
              optional
              label="Note"
              finishText="Relabel"
              cancelText="Dismiss"
              onSend={onSend}
              onClose={vi.fn()}
              onChanged={vi.fn()}
            >
              <AxisChoiceField
                name={['answers', 0]}
                label="Which list?"
                help=""
                options={[
                  { value: '1', label: 'Short', help: '' },
                  { value: '2', label: 'Long', help: '' },
                ]}
                initialValue="2"
                requiredMessage="Pick one"
              />
            </ReasonDialog>
          </TextProvider>
        </ConfigProvider>
      </ThemeModeProvider>,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Relabel' }))

    await waitFor(() => expect(onSend).toHaveBeenCalledWith('', { answers: ['2'] }))
  })
})
