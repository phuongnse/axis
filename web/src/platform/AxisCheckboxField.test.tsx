import { ConfigProvider, Form } from 'antd'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AxisCheckboxField } from './AxisCheckboxField'
import { designTokensFor } from './designTokens'
import { requiredMark } from './requiredMark'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { choiceBox, hasFieldError, inputRoot } from '../test/antd'

const texts = {}
const catalogs = [{ texts, fallbackTexts: texts }]

function renderOwn(field: React.ReactNode) {
  return render(
    <ThemeModeProvider initialMode="light">
      <ConfigProvider theme={{ token: { motion: false } }}>
        <TextProvider catalogs={catalogs} development={false}>
          {field}
        </TextProvider>
      </ConfigProvider>
    </ThemeModeProvider>,
  )
}

/** The box comes first, its label is the box's own text after it, and its help sits under the label. */
function expectBoxLabelHelp() {
  const box = screen.getByRole('checkbox', { name: 'Enabled' })
  const label = screen.getByText('Enabled')
  const help = screen.getByText('An inactive item is hidden.')
  expect(box.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(label.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  // The label is the box's own, so a click on the label ticks the box.
  expect(label.closest('label')).toBe(box.closest('label'))
  expect(box).toHaveAccessibleDescription('An inactive item is hidden.')
}

function renderForm(field: React.ReactNode, finish = vi.fn()) {
  render(
    <ThemeModeProvider initialMode="light">
      <ConfigProvider theme={{ token: { motion: false } }}>
        <TextProvider catalogs={catalogs} development={false}>
          <Form layout="vertical" requiredMark={requiredMark} onFinish={finish}>
            {field}
            <button type="submit">Submit</button>
          </Form>
        </TextProvider>
      </ConfigProvider>
    </ThemeModeProvider>,
  )
  return finish
}

describe('AxisCheckboxField', () => {
  it('draws its box, then its label on the right of the box, then its help under the label, which describes the box', () => {
    renderForm(<AxisCheckboxField label="Enabled" help="An inactive item is hidden." name="active" />)

    expectBoxLabelHelp()
  })

  it('draws the box, its label and its help in the same order with no form, as a screen holds its value', () => {
    renderOwn(
      <AxisCheckboxField label="Enabled" help="An inactive item is hidden." checked={false} onChange={vi.fn()} />,
    )

    expectBoxLabelHelp()
  })

  it('draws a switch with its label above it and its help under the label, before the switch', () => {
    renderForm(<AxisCheckboxField label="Enabled" help="Turn it on." name="active" kind="switch" />)

    const label = screen.getByText('Enabled')
    const help = screen.getByText('Turn it on.')
    const toggle = screen.getByRole('switch', { name: 'Enabled' })
    expect(label.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(help.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('hides the label of a checkbox from the eye and keeps it naming the box', () => {
    renderOwn(<AxisCheckboxField label="Enabled" help="" checked={false} onChange={vi.fn()} hideLabel />)

    const box = screen.getByRole('checkbox', { name: 'Enabled' })
    expect(screen.getByText('Enabled')).toHaveStyle({ position: 'absolute', width: '1px' })
    expect(box.closest('label')).toContainElement(screen.getByText('Enabled'))
  })

  it('marks a required field with *, refuses an empty submit and drops the message once the box is ticked', async () => {
    const finish = renderForm(
      <AxisCheckboxField
        label="Enabled"
        help="An inactive item is hidden."
        name="active"
        requiredMessage="Tick Enabled."
      />,
    )
    const box = screen.getByRole('checkbox', { name: 'Enabled' })
    // The required mark sits in the box's own label, after its text, so the box names it as the mark.
    expect(screen.getByRole('checkbox', { name: /Enabled/ })).toBeInTheDocument()
    expect(box.closest('label')).toContainElement(screen.getByText('*'))

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    expect(await screen.findByText('Tick Enabled.')).toBeInTheDocument()
    expect(hasFieldError(box)).toBe(true)
    expect(finish).not.toHaveBeenCalled()

    await userEvent.click(box)

    await waitFor(() => expect(screen.queryByText('Tick Enabled.')).not.toBeInTheDocument())
  })

  it('starts at its initial value and sends the box state', async () => {
    const finish = renderForm(<AxisCheckboxField label="Enabled" help="" name="active" initialValue />)
    expect(screen.getByRole('checkbox', { name: 'Enabled' })).toBeChecked()

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await waitFor(() => expect(finish).toHaveBeenCalledWith({ active: true }))
  })

  it('draws a switch named by the label, which sends true once clicked', async () => {
    const finish = renderForm(<AxisCheckboxField label="Enabled" help="Turn it on." name="active" kind="switch" />)

    await userEvent.click(screen.getByRole('switch', { name: 'Enabled' }))
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await waitFor(() => expect(finish).toHaveBeenCalledWith({ active: true }))
  })

  it('draws a switch the caller holds, named by the label and described by the help, with no form', async () => {
    const onChange = vi.fn()
    render(
      <ThemeModeProvider initialMode="light">
        <TextProvider catalogs={catalogs} development={false}>
          <AxisCheckboxField kind="switch" label="Enabled" help="Turn it on." checked={false} onChange={onChange} />
        </TextProvider>
      </ThemeModeProvider>,
    )

    const toggle = screen.getByRole('switch', { name: 'Enabled' })
    expect(toggle).toHaveAccessibleDescription('Turn it on.')
    expect(toggle).not.toBeChecked()

    await userEvent.click(toggle)

    expect(onChange).toHaveBeenCalledWith(true)
  })

  it('shows a switch the caller holds as busy while it is loading, and not once it is done', () => {
    const renderSwitch = (loading: boolean) => (
      <ThemeModeProvider initialMode="light">
        <TextProvider catalogs={catalogs} development={false}>
          <AxisCheckboxField
            kind="switch"
            label="Enabled"
            help="Turn it on."
            checked
            onChange={vi.fn()}
            loading={loading}
          />
        </TextProvider>
      </ThemeModeProvider>
    )
    const { rerender } = render(renderSwitch(true))
    expect(screen.getByRole('switch', { name: 'Enabled' })).toHaveAttribute('aria-busy', 'true')

    rerender(renderSwitch(false))
    expect(screen.getByRole('switch', { name: 'Enabled' })).not.toHaveAttribute('aria-busy', 'true')
  })

  it('draws a checkbox the caller holds, with no form, and tells the screen the new state', async () => {
    const onChange = vi.fn()
    render(
      <ThemeModeProvider initialMode="light">
        <TextProvider catalogs={catalogs} development={false}>
          <AxisCheckboxField label="Enabled" help="Turn it on." checked={false} onChange={onChange} />
          <AxisCheckboxField label="Visible" help="Show it." checked onChange={vi.fn()} />
        </TextProvider>
      </ThemeModeProvider>,
    )

    expect(screen.getByRole('checkbox', { name: 'Visible' })).toBeChecked()
    const box = screen.getByRole('checkbox', { name: 'Enabled' })
    expect(box).not.toBeChecked()
    expect(box).toHaveAccessibleDescription('Turn it on.')

    await userEvent.click(box)

    expect(onChange).toHaveBeenCalledWith(true)
  })

  it('marks a required box the caller holds with * and aria-required, and an unmarked one with neither', () => {
    render(
      <ThemeModeProvider initialMode="light">
        <TextProvider catalogs={catalogs} development={false}>
          <AxisCheckboxField label="Enabled" help="Turn it on." checked={false} onChange={vi.fn()} required />
          <AxisCheckboxField label="Visible" help="Show it." checked={false} onChange={vi.fn()} />
        </TextProvider>
      </ThemeModeProvider>,
    )

    expect(screen.getByRole('checkbox', { name: 'Enabled' })).toHaveAttribute('aria-required', 'true')
    expect(screen.getByRole('checkbox', { name: 'Visible' })).not.toHaveAttribute('aria-required')
    expect(screen.getAllByText('*')).toHaveLength(1)
  })

  it('refuses a name together with checked or onChange, and required in a form', () => {
    expect([
      // @ts-expect-error A field with a `name` is in a form, which holds the value, so it takes no `checked`.
      <AxisCheckboxField key="checked" label="Enabled" help="" name="active" checked />,
      // @ts-expect-error A field with a `name` is in a form, which holds the value, so it takes no `onChange`.
      <AxisCheckboxField key="change" label="Enabled" help="" name="active" onChange={() => {}} />,
      // @ts-expect-error A field with a `name` is marked required by its `requiredMessage`, not by `required`.
      <AxisCheckboxField key="required" label="Enabled" help="" name="active" required />,
    ]).toHaveLength(3)
  })

  it('does not take a click when disabled', () => {
    renderForm(<AxisCheckboxField label="Enabled" help="" name="active" disabled />)

    expect(screen.getByRole('checkbox', { name: 'Enabled' })).toBeDisabled()
  })

  it('requires help', () => {
    expect(
      // @ts-expect-error Every platform field has help.
      <AxisCheckboxField label="Enabled" name="active" />,
    ).toBeDefined()
    expect(
      // @ts-expect-error Every platform field has help, also when the caller holds the value.
      <AxisCheckboxField label="Enabled" checked onChange={vi.fn()} />,
    ).toBeDefined()
  })

  it('names a switch by a label hidden from the eye', () => {
    render(
      <ThemeModeProvider initialMode="light">
        <TextProvider catalogs={catalogs} development={false}>
          <AxisCheckboxField
            kind="switch"
            label="Mentions: In the application"
            help=""
            hideLabel
            checked
            onChange={vi.fn()}
          />
        </TextProvider>
      </ThemeModeProvider>,
    )

    const toggle = screen.getByRole('switch', { name: 'Mentions: In the application' })
    expect(toggle).toBeChecked()
    expect(screen.getByText('Mentions: In the application')).toHaveStyle({ position: 'absolute', width: '1px' })
  })

  it('draws an unticked box in a field with an error in dangerText, level with the first line, until it is ticked', async () => {
    renderForm(
      <AxisCheckboxField
        label="Enabled"
        help="An inactive item is hidden."
        name="active"
        requiredMessage="Tick Enabled."
      />,
    )
    const box = screen.getByRole('checkbox', { name: 'Enabled' })
    const icon = choiceBox(box)
    expect(icon?.style.borderColor).toBe('')

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await waitFor(() => expect(icon).toHaveStyle({ borderColor: designTokensFor('light').colour.dangerText }))
    expect(icon).toHaveStyle({ alignSelf: 'flex-start' })

    await userEvent.click(box)

    await waitFor(() => expect(icon?.style.borderColor).toBe(''))
  })

  it.each([
    { kind: 'checkbox', props: {}, role: 'checkbox', root: inputRoot },
    { kind: 'switch', props: { kind: 'switch' as const }, role: 'switch', root: inputRoot },
  ])('keeps the width of a $kind in a form, so a click beside its label does not tick it', ({ props, role, root }) => {
    renderForm(<AxisCheckboxField label="Enabled" help="An inactive item is hidden." name="active" {...props} />)

    expect(root(screen.getByRole(role, { name: 'Enabled' }))).not.toHaveStyle({ width: '100%' })
  })

  it('keeps the own look of a ticked box in a field the server refused', () => {
    renderForm(
      <AxisCheckboxField
        label="Enabled"
        help=""
        name="active"
        initialValue
        status={{ state: 'refused', message: 'Refused.' }}
      />,
    )

    expect(choiceBox(screen.getByRole('checkbox', { name: 'Enabled' })).style.borderColor).toBe('')
  })
})
