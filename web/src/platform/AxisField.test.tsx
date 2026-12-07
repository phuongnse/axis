import {
  Checkbox,
  ConfigProvider,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Switch,
  Upload,
} from 'antd'
import type { FormItemProps } from 'antd'
import { render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AxisButton } from './AxisButton'
import { AxisField, FieldHelp, type AxisFieldStatus } from './AxisField'
import { designTokensFor } from './designTokens'
import { requiredMark } from './requiredMark'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { withAntdStyles } from '../test/antdStyles'
import {
  chooseOption,
  compactGroupOf,
  formItem,
  formMessages,
  hasErrorStatus,
  hasFormItemExtra,
  hasFieldError,
  hasFieldWarning,
  inputRoot,
  isFieldValidating,
  isRequiredLabel,
  validatingIcon,
} from '../test/antd'

const texts = {}
const catalogs = [{ texts, fallbackTexts: texts }]

function formTree(field: React.ReactNode) {
  return (
    <ThemeModeProvider initialMode="light">
      <ConfigProvider theme={{ token: { motion: false } }}>
        <TextProvider catalogs={catalogs} development={false}>
          <Form layout="vertical" requiredMark={requiredMark}>
            {field}
            <button type="submit">Submit</button>
          </Form>
        </TextProvider>
      </ConfigProvider>
    </ThemeModeProvider>
  )
}

function renderForm(field: React.ReactNode) {
  return render(formTree(field))
}

describe('AxisField', () => {
  it('draws its label, its required mark and its help as the description of the input', () => {
    renderForm(
      <AxisField label="Headline" help="Letters and digits." name="name" requiredMessage="Type a headline.">
        <Input />
      </AxisField>,
    )

    const input = screen.getByRole('textbox', { name: 'Headline' })
    expect(isRequiredLabel(screen.getByText('Headline'))).toBe(true)
    expect(screen.getByText('*')).toBeInTheDocument()
    expect(input).toHaveAccessibleDescription('Letters and digits.')
    expect(screen.getByText('Letters and digits.')).toBeInTheDocument()
  })

  it('shows its message under the input once the empty field is checked, and drops it when the field is filled', async () => {
    renderForm(
      <AxisField label="Headline" help="Letters and digits." name="name" requiredMessage="Type a headline.">
        <Input />
      </AxisField>,
    )
    const input = screen.getByRole('textbox', { name: 'Headline' })
    expect(hasFieldError(input)).toBe(false)

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    expect(await screen.findByText('Type a headline.')).toBeInTheDocument()
    expect(hasFieldError(input)).toBe(true)

    await userEvent.type(input, 'Orders')

    await waitFor(() => expect(screen.queryByText('Type a headline.')).not.toBeInTheDocument())
    expect(hasFieldError(input)).toBe(false)
  })

  it('refuses a value of only spaces as empty', async () => {
    renderForm(
      <AxisField label="Headline" help="Letters and digits." name="name" requiredMessage="Type a headline.">
        <Input />
      </AxisField>,
    )

    await userEvent.type(screen.getByRole('textbox', { name: 'Headline' }), '   ')
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    expect(await screen.findByText('Type a headline.')).toBeInTheDocument()
  })

  it('checks its other rules too', async () => {
    renderForm(
      <AxisField
        label="Headline"
        help="Letters and digits."
        name="name"
        requiredMessage="Type a headline."
        rules={[{ pattern: /^[A-Za-z]+$/, message: 'Use letters only.' }]}
      >
        <Input />
      </AxisField>,
    )

    await userEvent.type(screen.getByRole('textbox', { name: 'Headline' }), 'a1')
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    expect(await screen.findByText('Use letters only.')).toBeInTheDocument()
  })

  it('has no mark and no check without a requiredMessage', async () => {
    renderForm(
      <AxisField label="Memo" help="Anything to add." name="note">
        <Input />
      </AxisField>,
    )
    const input = screen.getByRole('textbox', { name: 'Memo' })

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    expect(isRequiredLabel(screen.getByText('Memo'))).toBe(false)
    expect(screen.queryByText('*')).not.toBeInTheDocument()
    expect(hasFieldError(input)).toBe(false)
    expect(input).toHaveAccessibleDescription('Anything to add.')
  })

  it('keeps the help in the description while the error shows', async () => {
    renderForm(
      <AxisField label="Headline" help="Letters and digits." name="name" requiredMessage="Type a headline.">
        <Input />
      </AxisField>,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await screen.findByText('Type a headline.')

    expect(screen.getByRole('textbox', { name: 'Headline' })).toHaveAccessibleDescription(
      expect.stringContaining('Letters and digits.'),
    )
  })

  it('passes a filled number and refuses an empty one', async () => {
    renderForm(
      <AxisField label="Count" help="A whole number." name="count" requiredMessage="Enter a count.">
        <InputNumber />
      </AxisField>,
    )
    const input = screen.getByRole('spinbutton', { name: 'Count' })

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(await screen.findByText('Enter a count.')).toBeInTheDocument()

    await userEvent.type(input, '25')

    await waitFor(() => expect(screen.queryByText('Enter a count.')).not.toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(screen.queryByText('Enter a count.')).not.toBeInTheDocument()
  })

  it('refuses an empty file list and passes a picked file', async () => {
    renderForm(
      <AxisField
        label="Attachment"
        help="A CSV file."
        name="file"
        requiredMessage="Pick a document."
        valuePropName="fileList"
        getValueFromEvent={(event: { fileList: unknown[] }) => event.fileList}
      >
        <Upload beforeUpload={() => false}>
          <button type="button">Choose</button>
        </Upload>
      </AxisField>,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(await screen.findByText('Pick a document.')).toBeInTheDocument()

    const input = document.querySelector('input[type=file]') as HTMLInputElement
    await userEvent.upload(input, new File(['x'], 'notes.csv', { type: 'text/csv' }))

    await waitFor(() => expect(screen.queryByText('Pick a document.')).not.toBeInTheDocument())
  })

  it('checks a multiple select: empty it asks for a choice, and with a choice it is right', async () => {
    renderForm(
      <AxisField label="Conditions" help="The states." name="states" requiredMessage="Pick a condition.">
        <Select mode="multiple" aria-label="Conditions" virtual={false} options={[{ value: 'open', label: 'open' }]} />
      </AxisField>,
    )

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(await screen.findByText('Pick a condition.')).toBeInTheDocument()

    await chooseOption('open', formItem(screen.getByRole('combobox', { name: 'Conditions' })))
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))

    await waitFor(() => expect(screen.queryByText('Pick a condition.')).not.toBeInTheDocument())
  })

  it('counts an unticked box as empty, also after it was ticked', async () => {
    renderForm(
      <AxisField
        label="Agree"
        help="Tick to agree."
        name="agree"
        requiredMessage="Tick the box."
        valuePropName="checked"
      >
        <Checkbox />
      </AxisField>,
    )
    const box = screen.getByRole('checkbox', { name: 'Agree' })

    await userEvent.click(box)
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(screen.queryByText('Tick the box.')).not.toBeInTheDocument()

    await userEvent.click(box)

    expect(await screen.findByText('Tick the box.')).toBeInTheDocument()
  })

  it('requires a name for a requiredMessage', () => {
    expect(
      // @ts-expect-error A `requiredMessage` belongs to a field with a `name`, which is in an Ant Design form.
      <AxisField label="Headline" help="Letters and digits." requiredMessage="Type a headline.">
        <Input />
      </AxisField>,
    ).toBeDefined()
  })

  it('requires help', () => {
    expect(
      // @ts-expect-error `help` is required on a platform field, see docs/reference/frontend.md#platform-field-help.
      <AxisField label="Headline" name="name">
        <Input />
      </AxisField>,
    ).toBeDefined()
  })
})

describe('AxisField message look', () => {
  withAntdStyles()

  async function renderEmptyRequired() {
    renderForm(
      <AxisField label="Headline" help="Letters and digits." name="name" requiredMessage="Type a headline.">
        <Input />
      </AxisField>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    return {
      input: screen.getByRole('textbox', { name: 'Headline' }),
      message: await screen.findByText('Type a headline.'),
    }
  }

  it('draws a rule error after its input, 4px under it, in a 14px font on a 20px line', async () => {
    const { input, message } = await renderEmptyRequired()

    expect(formMessages(input)).toHaveStyle({ marginTop: '4px', fontSize: '14px', lineHeight: '20px' })
    expect(formMessages(input).contains(message)).toBe(true)
    expect(input.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('grows an item with an error: it keeps no bottom margin and nothing cancels the message height', async () => {
    const { input } = await renderEmptyRequired()

    const item = formItem(input)
    expect(getComputedStyle(item).getPropertyValue('--ant-form-item-margin-bottom')).toBe('0px')
    for (const element of [item, ...item.querySelectorAll<HTMLElement>('*')]) {
      expect(Number.parseFloat(getComputedStyle(element).marginBottom || '0')).not.toBeLessThan(0)
    }
  })
})

describe('AxisField status', () => {
  const nameField = (status?: AxisFieldStatus) => (
    <AxisField
      label="Headline"
      help="Letters and digits."
      name="name"
      requiredMessage="Type a headline."
      status={status}
    >
      <Input />
    </AxisField>
  )

  it('shows a running status as a busy input in a validating form item', () => {
    renderForm(nameField({ state: 'running' }))

    const input = screen.getByRole('textbox', { name: 'Headline' })
    expect(input).toHaveAttribute('aria-busy', 'true')
    expect(isFieldValidating(input)).toBe(true)
    expect(validatingIcon(input)).not.toBeNull()
  })

  it('keeps the same input as its status changes, so typing into it is not interrupted', () => {
    const { rerender } = renderForm(nameField({ state: 'idle' }))
    const input = screen.getByRole('textbox', { name: 'Headline' })

    rerender(formTree(nameField({ state: 'running' })))
    rerender(formTree(nameField({ state: 'passed', message: 'Name is free.' })))
    rerender(formTree(nameField({ state: 'refused', message: 'That name is taken.' })))

    expect(screen.getByRole('textbox', { name: 'Headline' })).toBe(input)
  })

  it('announces a passed status and shows its text nowhere else, with no error on the field', () => {
    renderForm(nameField({ state: 'passed', message: 'Name is free.' }))

    expect(within(screen.getByRole('status')).getByText('Name is free.')).toBeInTheDocument()
    expect(screen.getAllByText('Name is free.')).toHaveLength(1)
    expect(hasFieldError(screen.getByRole('textbox', { name: 'Headline' }))).toBe(false)
  })

  it('keeps its live region inside the form item and draws no extra slot below the input', () => {
    renderForm(nameField({ state: 'passed', message: 'Name is free.' }))

    const input = screen.getByRole('textbox', { name: 'Headline' })
    expect(formItem(input).contains(screen.getByRole('status'))).toBe(true)
    expect(hasFormItemExtra(input)).toBe(false)
  })

  it('draws no extra slot while the status is idle', () => {
    renderForm(nameField({ state: 'idle' }))

    expect(hasFormItemExtra(screen.getByRole('textbox', { name: 'Headline' }))).toBe(false)
  })

  it('shows a refused status as the error of the field', () => {
    renderForm(nameField({ state: 'refused', message: 'That name is taken.' }))

    expect(screen.getByText('That name is taken.')).toBeInTheDocument()
    expect(hasFieldError(screen.getByRole('textbox', { name: 'Headline' }))).toBe(true)
  })

  it('shows a failed status as the warning of the field', () => {
    renderForm(nameField({ state: 'failed', message: 'Names could not be checked.' }))

    expect(screen.getByText('Names could not be checked.')).toBeInTheDocument()
    const input = screen.getByRole('textbox', { name: 'Headline' })
    expect(hasFieldWarning(input)).toBe(true)
    expect(hasFieldError(input)).toBe(false)
  })

  it('replaces a rule error with a refused status, and brings the rule error back when the status goes', async () => {
    const { rerender } = renderForm(nameField())
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(await screen.findByText('Type a headline.')).toBeInTheDocument()

    rerender(formTree(nameField({ state: 'refused', message: 'That name is taken.' })))
    expect(screen.getByText('That name is taken.')).toBeInTheDocument()
    expect(screen.queryByText('Type a headline.')).not.toBeInTheDocument()

    rerender(formTree(nameField()))
    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(await screen.findByText('Type a headline.')).toBeInTheDocument()
  })

  it('starts at its initial value and returns to it on reset', async () => {
    const finish = vi.fn()
    render(
      <ThemeModeProvider initialMode="light">
        <ConfigProvider theme={{ token: { motion: false } }}>
          <TextProvider catalogs={catalogs} development={false}>
            <Form layout="vertical" onFinish={finish}>
              <AxisField label="Headline" help="Letters and digits." name="name" initialValue="Contoso">
                <Input />
              </AxisField>
              <button type="submit">Submit</button>
              <Form.Item shouldUpdate noStyle>
                {(form) => (
                  <button type="button" onClick={() => form.resetFields()}>
                    Revert
                  </button>
                )}
              </Form.Item>
            </Form>
          </TextProvider>
        </ConfigProvider>
      </ThemeModeProvider>,
    )
    const input = screen.getByRole('textbox', { name: 'Headline' })
    expect(input).toHaveValue('Contoso')

    await userEvent.clear(input)
    await userEvent.type(input, 'Fabrikam')
    await userEvent.click(screen.getByRole('button', { name: 'Revert' }))
    expect(screen.getByRole('textbox', { name: 'Headline' })).toHaveValue('Contoso')

    await userEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(finish).toHaveBeenCalledTimes(1))
    expect(finish.mock.calls[0][0]).toEqual({ name: 'Contoso' })
  })

  it('takes no status outside a form', () => {
    expect(
      // @ts-expect-error A field outside a form takes no `status`: its form item does not draw one.
      <AxisField label="Headline" help="Letters and digits." status={{ state: 'running' }}>
        <Input value="" onChange={() => {}} />
      </AxisField>,
    ).toBeDefined()
  })
})

function outsideTree(field: React.ReactNode) {
  return (
    <ThemeModeProvider initialMode="light">
      <ConfigProvider theme={{ token: { motion: false } }}>
        <TextProvider catalogs={catalogs} development={false}>
          {field}
        </TextProvider>
      </ConfigProvider>
    </ThemeModeProvider>
  )
}

function renderOutside(field: React.ReactNode) {
  return render(outsideTree(field))
}

describe('AxisField outside a form', () => {
  it('names the input by its label and describes it by its help', () => {
    renderOutside(
      <AxisField label="Headline" help="Letters and digits.">
        <Input value="Orders" onChange={() => {}} />
      </AxisField>,
    )

    const input = screen.getByRole('textbox', { name: 'Headline' })
    expect(input).toHaveAccessibleDescription('Letters and digits.')
    expect(screen.getByText('Letters and digits.')).toBeVisible()
  })

  it('lets the caller hold the value: typing reaches its change handler', async () => {
    const changed = vi.fn()
    function Held() {
      const [value, setValue] = useState('')
      return (
        <AxisField label="Headline" help="Letters and digits.">
          <Input
            value={value}
            onChange={(event) => {
              changed(event.target.value)
              setValue(event.target.value)
            }}
          />
        </AxisField>
      )
    }
    renderOutside(<Held />)

    await userEvent.type(screen.getByRole('textbox', { name: 'Headline' }), 'ab')

    expect(changed).toHaveBeenLastCalledWith('ab')
    expect(screen.getByRole('textbox', { name: 'Headline' })).toHaveValue('ab')
  })

  it('keeps the id the input has', () => {
    renderOutside(
      <AxisField label="Headline" help="Letters and digits.">
        <Input id="own-id" value="" onChange={() => {}} />
      </AxisField>,
    )

    expect(screen.getByRole('textbox', { name: 'Headline' })).toHaveAttribute('id', 'own-id')
  })

  it('draws no help and gives no description when the help is empty', () => {
    renderOutside(
      <AxisField label="Headline" help="">
        <Input value="" onChange={() => {}} />
      </AxisField>,
    )

    expect(screen.getByRole('textbox', { name: 'Headline' })).toHaveAccessibleDescription('')
  })

  it('keeps the description the input has beside its help', () => {
    renderOutside(
      <>
        <span id="own-note">Shown in the list.</span>
        <AxisField label="Headline" help="Letters and digits.">
          <Input aria-describedby="own-note" value="" onChange={() => {}} />
        </AxisField>
      </>,
    )

    expect(screen.getByRole('textbox', { name: 'Headline' })).toHaveAccessibleDescription(
      'Letters and digits. Shown in the list.',
    )
  })

  it('marks a required field with * after its label and aria-required on its input, and the label still names it', () => {
    renderOutside(
      <AxisField label="Headline" help="Letters and digits." required>
        <Input value="" onChange={() => {}} />
      </AxisField>,
    )

    const input = screen.getByRole('textbox', { name: 'Headline' })
    expect(input).toHaveAttribute('aria-required', 'true')
    expect(screen.getByText('*')).toBeInTheDocument()
    expect(screen.getByText('*')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText('*').closest('label')).toHaveTextContent(/^Headline\*$/)
  })

  it('marks no field required unless it says so', () => {
    renderOutside(
      <AxisField label="Headline" help="Letters and digits.">
        <Input value="" onChange={() => {}} />
      </AxisField>,
    )

    expect(screen.getByRole('textbox', { name: 'Headline' })).not.toHaveAttribute('aria-required')
    expect(screen.queryByText('*')).not.toBeInTheDocument()
  })

  it('leaves the marking of a field in a form to its requiredMessage', () => {
    expect(
      // @ts-expect-error A field with a `name` is marked required by its `requiredMessage`, not by `required`.
      <AxisField label="Headline" help="Letters and digits." name="name" required>
        <Input />
      </AxisField>,
    ).toBeDefined()
  })
})

describe('AxisField error outside a form', () => {
  it('draws the error under the input, marks the input in error and puts the error first in its description', () => {
    renderOutside(
      <AxisField label="Headline" help="Letters and digits." error="Type a headline.">
        <Input value="" onChange={() => {}} />
      </AxisField>,
    )

    const input = screen.getByRole('textbox', { name: 'Headline' })
    expect(screen.getByText('Type a headline.')).toBeVisible()
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(hasErrorStatus(input)).toBe(true)
    expect(input).toHaveAccessibleDescription('Type a headline. Letters and digits.')
  })

  it('marks no input and draws no error while the field has none', () => {
    renderOutside(
      <AxisField label="Headline" help="Letters and digits.">
        <Input value="" onChange={() => {}} />
      </AxisField>,
    )

    const input = screen.getByRole('textbox', { name: 'Headline' })
    expect(input).not.toHaveAttribute('aria-invalid')
    expect(hasErrorStatus(input)).toBe(false)
    expect(input).toHaveAccessibleDescription('Letters and digits.')
  })

  it('takes the error and its mark away once the caller drops the error', () => {
    const field = (error?: string) => (
      <AxisField label="Headline" help="Letters and digits." error={error}>
        <Input value="Orders" onChange={() => {}} />
      </AxisField>
    )
    const { rerender } = renderOutside(field('Use a shorter name.'))
    expect(screen.getByText('Use a shorter name.')).toBeVisible()

    rerender(outsideTree(field()))

    expect(screen.queryByText('Use a shorter name.')).toBeNull()
    expect(screen.getByRole('textbox', { name: 'Headline' })).not.toHaveAttribute('aria-invalid')
  })
})

describe('AxisField input width', () => {
  // Each input, the role and name that find it and the root that fills the field.
  const inputs = [
    {
      kind: 'a select',
      input: <Select options={[{ value: 'open', label: 'Unlocked' }]} onChange={() => {}} />,
      role: 'combobox',
      name: 'Priority',
      root: inputRoot,
    },
    {
      kind: 'a number box',
      input: <InputNumber onChange={() => {}} />,
      role: 'spinbutton',
      name: 'Priority',
      root: inputRoot,
    },
    {
      kind: 'a text box',
      input: <Input onChange={() => {}} />,
      role: 'textbox',
      name: 'Priority',
      root: (control: HTMLElement) => control,
    },
    {
      kind: 'a date picker',
      input: <DatePicker onChange={() => {}} />,
      role: 'textbox',
      name: 'Priority',
      root: inputRoot,
    },
    {
      kind: 'a select joined with its action',
      input: (
        <Space.Compact>
          <Select
            options={[{ value: 'open', label: 'Unlocked' }]}
            aria-label="Priority"
            style={{ flex: 1 }}
            onChange={() => {}}
          />
          <AxisButton role="secondary">Unlocked</AxisButton>
        </Space.Compact>
      ),
      role: 'combobox',
      name: 'Priority',
      root: compactGroupOf,
    },
  ]

  it.each(inputs)('makes $kind as wide as the field inside a form', ({ input, role, name, root }) => {
    renderForm(
      <AxisField label="Priority" help="Pick one." name="status">
        {input}
      </AxisField>,
    )

    expect(root(screen.getByRole(role, { name }))).toHaveStyle({ width: '100%' })
  })

  it.each(inputs)('makes $kind as wide as the field outside a form', ({ input, role, name, root }) => {
    renderOutside(
      <AxisField label="Priority" help="Pick one.">
        {input}
      </AxisField>,
    )

    expect(root(screen.getByRole(role, { name }))).toHaveStyle({ width: '100%' })
  })
})

describe('AxisField input that keeps its own width', () => {
  // Each box, the role and name that find it, the root that would fill the field and the form props it needs. A radio
  // group is drawn inline, so it keeps its own width too.
  const boxes: {
    kind: string
    input: React.JSX.Element
    role: string
    name: string
    root: (control: HTMLElement) => HTMLElement
    formProps: Pick<FormItemProps, 'valuePropName' | 'getValueFromEvent'>
  }[] = [
    {
      kind: 'a checkbox',
      input: <Checkbox />,
      role: 'checkbox',
      name: 'Priority',
      root: inputRoot,
      formProps: { valuePropName: 'checked' },
    },
    {
      kind: 'a radio group',
      input: (
        <Radio.Group aria-label="Priority">
          <Radio value="open">Unlocked</Radio>
        </Radio.Group>
      ),
      role: 'radiogroup',
      name: 'Priority',
      root: inputRoot,
      formProps: {},
    },
    {
      kind: 'a switch',
      input: <Switch />,
      role: 'switch',
      name: 'Priority',
      root: inputRoot,
      formProps: { valuePropName: 'checked' },
    },
    {
      kind: 'an upload',
      input: (
        <Upload beforeUpload={() => false}>
          <button type="button">Choose</button>
        </Upload>
      ),
      role: 'button',
      name: 'Choose',
      root: inputRoot,
      formProps: { valuePropName: 'fileList', getValueFromEvent: (event: { fileList?: unknown }) => event.fileList },
    },
  ]

  it.each(boxes)('keeps $kind its own width inside a form', ({ input, role, name, root, formProps }) => {
    renderForm(
      <AxisField label="Priority" help="Pick one." name="status" {...formProps}>
        {input}
      </AxisField>,
    )

    expect(root(screen.getByRole(role, { name }))).not.toHaveStyle({ width: '100%' })
  })

  it.each(boxes)('keeps $kind its own width outside a form', ({ input, role, name, root }) => {
    renderOutside(
      <AxisField label="Priority" help="Pick one.">
        {input}
      </AxisField>,
    )

    expect(root(screen.getByRole(role, { name }))).not.toHaveStyle({ width: '100%' })
  })
})

describe('FieldHelp', () => {
  it('draws the help of a field at 12px in the muted text colour, on a 20px line', () => {
    render(
      <ThemeModeProvider initialMode="light">
        <FieldHelp id="shape-help">Letters and digits.</FieldHelp>
      </ThemeModeProvider>,
    )

    expect(screen.getByText('Letters and digits.')).toHaveStyle({
      fontSize: '12px',
      lineHeight: '20px',
      color: designTokensFor('light').colour.textMuted,
    })
    expect(screen.getByText('Letters and digits.')).toHaveAttribute('id', 'shape-help')
  })
})
