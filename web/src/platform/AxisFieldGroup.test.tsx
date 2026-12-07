import { ConfigProvider, Input } from 'antd'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { buttonVariant } from '../test/antd'
import { AxisButton } from './AxisButton'
import { AxisFieldGroup } from './AxisFieldGroup'
import { HeadingAction } from './HeadingAction'
import { platformCatalog } from '../test/texts'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'

const texts = {}
const catalogs = [{ texts, fallbackTexts: texts }, platformCatalog]

function renderGroup(group: React.ReactNode) {
  return render(
    <ThemeModeProvider initialMode="light">
      <ConfigProvider theme={{ token: { motion: false } }}>
        <TextProvider catalogs={catalogs} development={false}>
          {group}
        </TextProvider>
      </ConfigProvider>
    </ThemeModeProvider>,
  )
}

describe('AxisFieldGroup', () => {
  it('names its group by its title, describes it by its help and shows the help', () => {
    renderGroup(
      <AxisFieldGroup title="Address" help="Where to send it.">
        <Input aria-label="Street" />
      </AxisFieldGroup>,
    )

    const group = screen.getByRole('group', { name: 'Address' })
    expect(group).toHaveAccessibleDescription('Where to send it.')
    expect(screen.getByText('Where to send it.')).toBeVisible()
    expect(within(group).getByRole('textbox', { name: 'Street' })).toBeInTheDocument()
  })

  it('draws no help and gives no description when the help is empty', () => {
    renderGroup(
      <AxisFieldGroup title="Rows" help="">
        <Input aria-label="Row" />
      </AxisFieldGroup>,
    )

    expect(screen.getByRole('group', { name: 'Rows' })).toHaveAccessibleDescription('')
  })

  it('draws its error under the fields and starts its description with the error', () => {
    renderGroup(
      <AxisFieldGroup title="Address" help="Where to send it." error="Enter a street.">
        <Input aria-label="Street" aria-invalid />
      </AxisFieldGroup>,
    )

    const group = screen.getByRole('group', { name: 'Address' })
    const message = within(group).getByText('Enter a street.')
    expect(message).toBeVisible()
    expect(within(group).getByRole('textbox', { name: 'Street' }).compareDocumentPosition(message)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(group).toHaveAccessibleDescription('Enter a street. Where to send it.')
  })

  it('draws no error and leaves the error out of its description while it has none', () => {
    renderGroup(
      <AxisFieldGroup title="Address" help="Where to send it.">
        <Input aria-label="Street" />
      </AxisFieldGroup>,
    )

    expect(screen.getByRole('group', { name: 'Address' })).toHaveAccessibleDescription('Where to send it.')
    expect(screen.queryByText('Enter a street.')).toBeNull()
  })

  it('draws its secondary action on the title row with its border, and names the group by its title alone', () => {
    renderGroup(
      <AxisFieldGroup title="Rows" help="" action={<AxisButton role="secondary">Add line</AxisButton>}>
        <Input aria-label="Row" />
      </AxisFieldGroup>,
    )

    const group = screen.getByRole('group', { name: 'Rows' })
    const add = within(group).getByRole('button', { name: 'Add line' })
    expect(buttonVariant(add)).toBe('outlined')
    expect(buttonVariant(add)).not.toBe('text')
    expect(within(group).getByRole('textbox', { name: 'Row' })).toBeInTheDocument()
  })

  it("draws a nested widget's HeadingAction in its title row, in the widget's own role", async () => {
    renderGroup(
      <AxisFieldGroup title="Rows" help="Lines.">
        <Input aria-label="Row" />
        <HeadingAction>
          <AxisButton role="secondary">Add line</AxisButton>
        </HeadingAction>
      </AxisFieldGroup>,
    )

    const group = screen.getByRole('group', { name: 'Rows' })
    const add = await within(group).findByRole('button', { name: 'Add line' })
    expect(group.querySelector('legend')).toContainElement(add)
    expect(buttonVariant(add)).toBe('outlined')
  })

  it('keeps its own action and draws nothing for a nested HeadingAction', async () => {
    renderGroup(
      <AxisFieldGroup title="Rows" help="" action={<AxisButton role="secondary">Own action</AxisButton>}>
        <HeadingAction>
          <AxisButton role="secondary">Add line</AxisButton>
        </HeadingAction>
      </AxisFieldGroup>,
    )

    const group = screen.getByRole('group', { name: 'Rows' })
    expect(await within(group).findByRole('button', { name: 'Own action' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Add line' })).toBeNull()
  })

  it('folds a group whose caller holds it: its fields are not drawn until it opens, and its fold button shows the text', async () => {
    renderGroup(<FoldedGroup />)

    const group = screen.getByRole('group', { name: 'Address' })
    const fold = within(group).getByRole('button', { name: 'Show section Address' })
    expect(fold).toHaveAttribute('aria-expanded', 'false')
    expect(within(group).queryByRole('textbox', { name: 'Street' })).toBeNull()

    await userEvent.click(fold)

    expect(within(group).getByRole('button', { name: 'Hide section Address' })).toHaveAttribute('aria-expanded', 'true')
    expect(within(group).getByRole('textbox', { name: 'Street' })).toBeVisible()
    expect(group).toHaveAccessibleName('Address')
  })

  it('puts the fold button before the title, on the title row', () => {
    renderGroup(
      <AxisFieldGroup title="Address" help="" fold={{ open: true, onToggle: vi.fn() }}>
        <Input aria-label="Street" />
      </AxisFieldGroup>,
    )

    const fold = screen.getByRole('button', { name: 'Hide section Address' })
    expect(fold.compareDocumentPosition(screen.getByText('Address')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('marks a required group with one * after its title, and keeps its name the title', () => {
    renderGroup(
      <AxisFieldGroup title="Address" help="" required>
        <Input aria-label="Street" />
      </AxisFieldGroup>,
    )

    const mark = screen.getByText('*')
    expect(screen.getAllByText('*')).toHaveLength(1)
    expect(screen.getByText('Address').compareDocumentPosition(mark) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Address' })).toBeInTheDocument()
  })

  it('draws its heading in the title row while the group is still named by its title alone', () => {
    renderGroup(
      <AxisFieldGroup title="Filing details" help="" heading="Sensitive, off" fold={{ open: false, onToggle: vi.fn() }}>
        <Input aria-label="Sensitive" />
      </AxisFieldGroup>,
    )

    expect(screen.getByText('Sensitive, off')).toBeVisible()
    // The title keeps the group's name, hidden from the eye while the heading takes its place.
    expect(screen.getByText('Filing details')).toHaveStyle({ position: 'absolute', width: '1px' })
    expect(screen.getByRole('group', { name: 'Filing details' })).toHaveAccessibleDescription('')
  })

  it('draws its help before its action in the title row', () => {
    renderGroup(
      <AxisFieldGroup title="Rows" help="One line per row." action={<AxisButton role="secondary">Add line</AxisButton>}>
        <Input aria-label="Row" />
      </AxisFieldGroup>,
    )

    const help = screen.getByText('One line per row.')
    const add = screen.getByRole('button', { name: 'Add line' })
    expect(help.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

function FoldedGroup() {
  const [open, setOpen] = useState(false)
  return (
    <AxisFieldGroup
      title="Address"
      help="Where to send it."
      fold={{ open, onToggle: () => setOpen((current) => !current) }}
    >
      <Input aria-label="Street" />
    </AxisFieldGroup>
  )
}
