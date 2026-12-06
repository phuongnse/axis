import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { platformCatalog, text } from '../test/texts'
import { CopyableValue } from './CopyableValue'
import { TextProvider } from './TextProvider'

const value = 'axis-runner-0af7651916cd43dd8448eb211c80319c'
const name = text('shell.users.packageRunners.clientId')

function renderValue() {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  render(
    <TextProvider catalogs={[platformCatalog]} development={false}>
      <CopyableValue value={value} name={name} />
    </TextProvider>,
  )
  return writeText
}

function copyButton() {
  return screen.getByRole('button', { name: `${text('shell.copy.copy')} ${name}` })
}

describe('CopyableValue', () => {
  it('shows the whole value as selectable text', () => {
    renderValue()

    expect(screen.getByText(value)).toBeInTheDocument()
  })

  it('copies the whole value', () => {
    const writeText = renderValue()

    fireEvent.click(copyButton())

    expect(writeText).toHaveBeenCalledExactlyOnceWith(value)
  })

  it('adds the name to the accessible name only', async () => {
    renderValue()

    await userEvent.hover(copyButton())

    expect(await screen.findByRole('tooltip')).toHaveTextContent(text('shell.copy.copy'))
    expect(screen.getByRole('tooltip')).not.toHaveTextContent(name)
  })

  it('says Copied after the click', async () => {
    renderValue()

    await userEvent.click(copyButton())

    expect(await screen.findByText(text('shell.copy.copied'))).toBeInTheDocument()
    expect(screen.getByRole('tooltip')).toHaveTextContent(text('shell.copy.copied'))
  })
})
