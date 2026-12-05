import { Button, Form } from 'antd'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { hasFieldWarning } from '../test/antd'
import { StartFromField } from './StartFromField'
import { ThemeModeProvider } from './theme'

const choices = [
  { id: 'crm', title: 'CRM', description: 'Track customers and deals.', mark: 'Ready-made' },
  { id: 'helpdesk', title: 'Help desk', description: 'Answer tickets.' },
]

function renderField(given: Parameters<typeof StartFromField>[0]['choices'], finish = vi.fn()) {
  const { container } = render(
    <Form onFinish={finish}>
      <StartFromField
        name="template"
        label="Begin with"
        help="Pick a template or start empty."
        blank="Empty start"
        choices={given}
        failedMessage="The list could not be loaded. Start empty instead."
      />
      <Button htmlType="submit">Submit</Button>
    </Form>,
    { wrapper: ThemeModeProvider },
  )
  return { container, finish }
}

describe('StartFromField', () => {
  it('lists Empty start first and chosen, then each choice with its title and description', () => {
    renderField(choices)

    const radios = screen.getAllByRole('radio')
    expect(radios).toHaveLength(3)
    expect(radios[0]).toBeChecked()
    expect(radios[1]).not.toBeChecked()
    expect(radios[2]).not.toBeChecked()
    expect(radios[0].closest('label')).toHaveTextContent(/^Empty start$/)
    expect(radios[1].closest('label')).toHaveTextContent('CRMReady-madeTrack customers and deals.')
    expect(radios[2].closest('label')).toHaveTextContent(/^Help deskAnswer tickets\.$/)
  })

  it('shows a choice mark in its accessible name after its title, and none for a choice without one', () => {
    renderField(choices)

    expect(screen.getByRole('radio', { name: 'CRMReady-made Track customers and deals.' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Help desk Answer tickets.' })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /Help desk\s*Ready-made/ })).not.toBeInTheDocument()
  })

  it('offers only Empty start, chosen, while the list loads', () => {
    renderField(undefined)

    expect(screen.getAllByRole('radio')).toHaveLength(1)
    expect(screen.getByRole('radio', { name: 'Empty start' })).toBeChecked()
  })

  it('warns under the choices when the list did not load, and keeps Empty start as the only choice, chosen', () => {
    renderField('failed')

    expect(screen.getByText('The list could not be loaded. Start empty instead.')).toBeInTheDocument()
    expect(hasFieldWarning(screen.getByRole('radio', { name: 'Empty start' }))).toBe(true)
    expect(screen.getAllByRole('radio')).toHaveLength(1)
    expect(screen.getByRole('radio', { name: 'Empty start' })).toBeChecked()
  })

  it('finishes the form with an empty value for Empty start, and with the id of a chosen choice', async () => {
    const { finish } = renderField(choices)

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(finish).toHaveBeenCalledTimes(1))
    expect(finish.mock.calls[0][0]).toEqual({ template: '' })

    await userEvent.click(screen.getByRole('radio', { name: /^Help desk/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(finish).toHaveBeenCalledTimes(2))
    expect(finish.mock.calls[1][0]).toEqual({ template: 'helpdesk' })
  })
})
