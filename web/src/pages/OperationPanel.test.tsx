import { EditorView } from '@codemirror/view'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { ConfigProvider } from 'antd'
import { useState, type ReactNode } from 'react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import raw from '../../../src/Axis.Configuration/Schemas/process.schema.json'
import { languageName, type StudioNames } from '../platform/studio'
import { StudioNamesContext } from '../platform/studioNames'
import { TextProvider } from '../platform/TextProvider'
import { setAt } from '../platform/jsonPatch'
import { loadKindSchema, type JsonSchema } from '../platform/studioSchemas'
import { ThemeModeProvider } from '../platform/theme'
import { useThemeMode } from '../platform/themeMode'
import {
  chooseOption,
  chooseRowAction,
  emptyDescription,
  flexOf,
  isVerticalFlex,
  optionTexts,
  selectRoot,
} from '../test/antd'
import { escapeRegExp } from '../test/textPattern'
import { platformCatalog, text, type TextKey } from '../test/texts'
import { ExpressionCheckContext } from './expressionCheckContext'
import { forbiddenOperationKeys, operationJsonOnlyKeys, withOperation } from './operationKeys'
import { LabelTextsContext } from './labelTextsContext'
import { ProcessEditor } from './ProcessEditor'

const names: StudioNames = {
  locales: ['en'],
  entities: [
    {
      id: '1',
      name: 'PurchaseRequest',
      module: null,
      fields: [
        ...['status', 'totalAmount', 'purchaseOrderNumber'].map((name) => ({
          name,
          type: 'text',
          target: null,
          values: null,
          unique: false,
        })),
        { name: 'lines', type: 'child-collection', target: 'LineItem', values: null, unique: false },
      ],
    },
    {
      id: '6',
      name: 'LineItem',
      module: null,
      fields: ['sku', 'quantity'].map((name) => ({
        name,
        type: 'text',
        target: null,
        values: null,
        unique: false,
      })),
    },
    {
      id: '5',
      name: 'ApprovalNote',
      module: null,
      fields: ['text', 'author'].map((name) => ({
        name,
        type: 'text',
        target: null,
        values: null,
        unique: false,
      })),
    },
  ],
  dataSources: [],
  processes: [],
  rules: [],
  connectors: [
    {
      id: '2',
      name: 'PurchasingSystem',
      operations: [{ name: 'createPurchaseOrder' }, { name: 'cancelPurchaseOrder' }],
    },
  ],
  events: [
    {
      id: '3',
      name: 'PurchaseRequestApproved',
      module: null,
      entity: 'PurchaseRequest',
      fields: [
        { name: 'reason', type: 'text' },
        { name: 'amount', type: 'decimal' },
      ],
    },
  ],
  roles: [],
  sequences: [],
  forms: [],
  pages: [],
  policies: [],
  contracts: [],
  texts: [],
  seeds: [],
  triggers: [],
  scenarios: [],
  textResources: [],
}

const process = {
  id: '4b60c03e-02d0-4329-80c6-75f972190399',
  kind: 'process',
  name: 'PurchaseRequestApproval',
  formatVersion: 1,
  entity: 'PurchaseRequest',
  start: 'update',
  steps: [
    {
      name: 'update',
      type: 'operation',
      operation: 'updateRecord',
      set: { status: "'submitted'", totalAmount: '1' },
      next: 'done',
      x: 1,
    },
    {
      name: 'call',
      type: 'operation',
      operation: 'callConnector',
      connector: { name: 'PurchasingSystem', operation: 'createPurchaseOrder' },
      input: { amount: 'totalAmount' },
      output: { orderNumber: 'purchaseOrderNumber' },
      retry: { attempts: 3, backoff: 'PT30S' },
      next: 'done',
      x: 1,
    },
    {
      name: 'raise',
      type: 'operation',
      operation: 'raiseEvent',
      event: 'PurchaseRequestApproved',
      fields: { reason: 'status' },
      next: 'done',
      x: 1,
    },
    {
      name: 'pay',
      type: 'operation',
      operation: 'payment-references/creditorReference',
      input: { reference: 'number' },
      output: { creditorReference: 'purchaseOrderNumber' },
      retry: { attempts: 2 },
      next: 'done',
      x: 1,
    },
    { name: 'done', type: 'end' },
    {
      name: 'note',
      type: 'operation',
      operation: 'createRecord',
      entity: 'ApprovalNote',
      set: { text: 'status' },
      next: 'done',
      x: 1,
    },
  ],
}

/** The theme root of the shell: an element that carries the mode the provider chose. */
function ThemeRoot({ children }: { children: ReactNode }) {
  return <div data-theme-mode={useThemeMode().mode}>{children}</div>
}

let schema: JsonSchema

/**
 * Renders the editor. With `known` false it has no check context, so the names are unknown and every picker is a name
 * box. With `readOnly` it is under Ant Design's `componentDisabled`, as the Studio editor sets it while the JSON has an error.
 */
function renderEditor(known = true, value: Record<string, unknown> = process, onChange = vi.fn(), readOnly = false) {
  const editor = <ProcessEditor schema={schema} value={value} onChange={onChange} />
  render(
    <MemoryRouter>
      <ConfigProvider componentDisabled={readOnly}>
        <ThemeModeProvider>
          <ThemeRoot>
            <TextProvider catalogs={[platformCatalog]} development={false}>
              {known ? (
                <ExpressionCheckContext.Provider
                  value={{ application: 'Shop', resourceId: '4b60c03e', kind: 'process', draft: () => value, names }}
                >
                  {editor}
                </ExpressionCheckContext.Provider>
              ) : (
                editor
              )}
            </TextProvider>
          </ThemeRoot>
        </ThemeModeProvider>
      </ConfigProvider>
    </MemoryRouter>,
  )
  return onChange
}

/** Renders the editor in a resource's label context, so each label draws its own box, see docs/reference/studio.md#label-texts. */
function renderWithLabelTexts(value: Record<string, unknown>) {
  const labelContext = {
    application: 'Shop',
    file: 'processes/approve.json',
    name: 'Approve',
    saved: {},
    texts: {},
    onTextsChange: vi.fn(),
  }
  render(
    <MemoryRouter>
      <ThemeModeProvider>
        <ThemeRoot>
          <TextProvider catalogs={[platformCatalog]} development={false}>
            <StudioNamesContext.Provider value={names}>
              <LabelTextsContext.Provider value={labelContext}>
                <ExpressionCheckContext.Provider
                  value={{ application: 'Shop', resourceId: '4b60c03e', kind: 'process', draft: () => value, names }}
                >
                  <ProcessEditor schema={schema} value={value} onChange={vi.fn()} />
                </ExpressionCheckContext.Provider>
              </LabelTextsContext.Provider>
            </StudioNamesContext.Provider>
          </TextProvider>
        </ThemeRoot>
      </ThemeModeProvider>
    </MemoryRouter>,
  )
}

/** Renders the editor over a draft that the edits change, and shows the draft as JSON in `draft`. */
function renderStateful(initial: Record<string, unknown> = process) {
  function Harness() {
    const [draft, setDraft] = useState<Record<string, unknown>>(initial)
    return (
      <>
        <ExpressionCheckContext.Provider
          value={{ application: 'Shop', resourceId: '4b60c03e', kind: 'process', draft: () => draft, names }}
        >
          <ProcessEditor
            schema={schema}
            value={draft}
            onChange={(pointer, next) =>
              setDraft((current) => setAt(current, pointer, next) as Record<string, unknown>)
            }
          />
        </ExpressionCheckContext.Provider>
        <pre data-testid="draft">{JSON.stringify(draft)}</pre>
      </>
    )
  }
  render(
    <MemoryRouter>
      <ThemeModeProvider>
        <ThemeRoot>
          <TextProvider catalogs={[platformCatalog]} development={false}>
            <Harness />
          </TextProvider>
        </ThemeRoot>
      </ThemeModeProvider>
    </MemoryRouter>,
  )
}

/** The text of a field or group of the process resource, by its path under `shell.studio.field.process`. */
function processText(path: string): string {
  return text(`shell.studio.field.process.${path}` as TextKey)
}

/**
 * A pattern for the start of a text. A radio's name also holds its help, so a radio is matched by the start of its label.
 */
function startsWith(value: string): RegExp {
  return new RegExp(`^${escapeRegExp(value)}`)
}

/** Replaces the text of the expression editor in the field with the test id. */
async function editExpression(
  fieldTestId: string,
  value: string,
  name: string = text('shell.studio.field.process.steps.input.value'),
) {
  // The editor loads lazily, and a plain box stands in until it has.
  const view = await waitFor(() => {
    const found = EditorView.findFromDOM(within(screen.getByTestId(fieldTestId)).getByRole('textbox', { name }))
    expect(found).not.toBeNull()
    return found!
  })
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } })
  // The editor reports an edit after a short pause. A cleared one removes a key, so the caller checks the draft.
  if (value !== '') {
    await waitFor(() => expect(screen.getByTestId('draft')).toHaveTextContent(`"${value}"`))
  }
}

/** Whether the label of the field in `scope` that starts with `label` draws the required mark, the `*` that is hidden from a screen reader. */
function isMarked(scope: HTMLElement, label: string): boolean {
  const found = Array.from(scope.querySelectorAll('label')).find((item) => item.textContent?.startsWith(label))
  expect(found, label).toBeDefined()
  return found!.querySelector('[aria-hidden="true"]') !== null
}

function step(index: number) {
  return within(screen.getByTestId(`studio-step-${index}`))
}

type Conditional = {
  if: { properties?: { type?: { const?: string }; operation?: { const?: string; pattern?: string } } }
  then: { properties?: Record<string, unknown> }
}

const stepSchema = raw.$defs.step as unknown as { properties: Record<string, unknown>; allOf: Conditional[] }

const falseKeys = (conditional: Conditional) =>
  Object.entries(conditional.then.properties ?? {})
    .filter(([, value]) => value === false)
    .map(([key]) => key)

/** The operations of the process schema, a built-in one by its name and the package ones by a name with a slash. */
const schemaOperations = stepSchema.allOf.flatMap((conditional) => {
  const operation = conditional.if.properties?.operation
  if (operation === undefined) {
    return []
  }
  const name = operation.const ?? (operation.pattern === '/' ? 'package/operation' : undefined)
  return name === undefined
    ? []
    : [{ operation: name, builtIn: operation.const !== undefined, forbids: falseKeys(conditional).sort() }]
})

/** The keys a step of the operation type forbids, whatever its operation. */
const forbiddenForType = falseKeys(
  stepSchema.allOf.find((conditional) => conditional.if.properties?.type?.const === 'operation')!,
)

/** The keys the panel does not draw yet: it marks each for the JSON view. `onError` waits for the Error paths list, see docs/reference/process-designer.md#error-paths. */
const markedForJson = ['onError']

const sampleValues: Record<string, unknown> = {
  onError: [{ error: 'any', next: 'done' }],
  set: { status: "'x'" },
  connector: { name: 'C', operation: 'o' },
  input: { a: 'b' },
  output: { a: 'b' },
  retry: { attempts: 1 },
  event: 'E',
  entity: 'N',
  fields: { a: 'b' },
  to: [{ user: 'requester' }],
  channels: ['inApp'],
  message: { subject: { textKey: 's' }, body: { textKey: 'b' }, values: { n: 'number' } },
  open: { page: 'P' },
}

beforeAll(async () => {
  const full = (await loadKindSchema('process'))!
  const { start: _start, steps: _steps, ...properties } = full.properties ?? {}
  schema = { ...full, properties, required: full.required?.filter((name) => name !== 'start' && name !== 'steps') }
})

beforeEach(() =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/expressions/scope')
        ? new Response(null, { status: 404 })
        : new Response(JSON.stringify({ type: 'text', diagnostics: [] }), { status: 200 }),
    ),
  ),
)

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe.each(['light', 'dark'])('The operation panel in %s mode', (mode) => {
  beforeEach(() => localStorage.setItem('axis.themeMode', mode))

  it('renders inside the theme root with its controls visible', async () => {
    renderEditor()
    // The first expression loads its editor lazily, which can take longer than the default wait while other files run.
    await screen.findAllByTestId('studio-expression-type')

    const root = screen.getByTestId('studio-field-/steps/0/operation')
    expect(root.closest(`[data-theme-mode=${mode}]`)).not.toBeNull()
    expect(root).toBeVisible()
    expect(
      selectRoot(step(0).getByRole('combobox', { name: text('shell.studio.field.process.steps.operation') })),
    ).toBeVisible()
    expect(
      within(screen.getByTestId('studio-field-/steps/0/set/status')).getByRole('textbox', {
        name: text('shell.studio.process.expression'),
      }),
    ).toBeVisible()
    expect(
      selectRoot(step(1).getByRole('combobox', { name: text('shell.studio.field.process.steps.connector.name') })),
    ).toBeVisible()
    expect(
      step(1).getByRole('spinbutton', { name: text('shell.studio.field.process.steps.retry.attempts') }),
    ).toBeVisible()
    expect(step(1).getByRole('textbox', { name: text('shell.studio.field.process.steps.retry.backoff') })).toBeVisible()
    expect(
      selectRoot(step(2).getByRole('combobox', { name: text('shell.studio.field.process.steps.event') })),
    ).toBeVisible()
    expect(
      step(3).getByRole('textbox', { name: text('shell.studio.field.process.steps.packageOperation') }),
    ).toBeVisible()
  })
})

describe('The operations of the process schema', () => {
  const builtIn = schemaOperations.filter((item) => item.builtIn)

  it('reads the operations and the operation keys from the schema', () => {
    expect(builtIn.map((item) => item.operation)).toEqual(expect.arrayContaining(['notify', 'updateRecord']))
    expect(schemaOperations.length).toBe(builtIn.length + 1)
  })

  it.each(schemaOperations)('offers $operation and shows every key it allows', async ({ operation, forbids }) => {
    const allowed = Object.keys(stepSchema.properties).filter(
      (key) =>
        !['name', 'type', 'operation', 'next'].includes(key) &&
        !forbiddenForType.includes(key) &&
        !forbids.includes(key),
    )
    expect(allowed.length).toBeGreaterThan(0)
    renderEditor(false, {
      ...process,
      steps: [
        {
          name: 'tell',
          type: 'operation',
          operation,
          ...Object.fromEntries(allowed.map((key) => [key, sampleValues[key]])),
          next: 'done',
        },
      ],
    })

    if (builtIn.some((item) => item.operation === operation)) {
      await userEvent.click(step(0).getByRole('combobox', { name: text('shell.studio.field.process.steps.operation') }))
      expect(optionTexts()).toContain(operation)
    }
    for (const key of allowed) {
      const fields = document.querySelectorAll(`[data-testid^="studio-field-/steps/0/${key}"]`)
      expect(fields.length, key).toBeGreaterThan(0)
      for (const field of fields) {
        const marker = within(field as HTMLElement).queryByTestId('studio-json-only')
        if (markedForJson.includes(key)) {
          expect(marker, key).not.toBeNull()
        } else {
          expect(marker, key).toBeNull()
        }
      }
    }
  })
})

describe('A notify step', () => {
  const notify = {
    name: 'tell',
    type: 'operation',
    operation: 'notify',
    to: [{ user: 'requester' }],
    channels: ['inApp'],
    message: { subject: { textKey: 's' }, body: { textKey: 'b' }, values: { n: 'number' } },
    open: { page: 'P' },
    next: 'done',
  }
  const render = (value: Record<string, unknown> = notify) =>
    renderEditor(false, { ...process, steps: [value, { name: 'done', type: 'end' }] })
  const field = (pointer: string) => within(screen.getByTestId(`studio-field-${pointer}`))

  it('draws the body as a growing text area and the subject as one line, in the label context', () => {
    renderWithLabelTexts({ ...process, steps: [notify, { name: 'done', type: 'end' }] })

    const box = (pointer: string) =>
      within(screen.getByTestId(`studio-field-${pointer}`)).getByRole('textbox', { name: languageName('en', 'en') })
    expect(box('/steps/0/message/body').tagName).toBe('TEXTAREA')
    expect(box('/steps/0/message/subject').tagName).toBe('INPUT')
  })

  it('writes a recipient to its pointer and switches its kind', async () => {
    const onChange = render()

    await userEvent.type(
      field('/steps/0/to/0/user').getByRole('textbox', { name: text('shell.studio.field.process.steps.to.user') }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/to/0/user', 'requesterX')

    // The radio input is hidden, so the click goes to its label. A radio's name holds its help, so it is matched by its start.
    const switchTo = (name: RegExp) =>
      userEvent.click(field('/steps/0/to/0').getByRole('radio', { name }).closest('label')!)
    await switchTo(startsWith(text('shell.studio.field.process.steps.to.kind.role')))
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/to/0', { role: '' })
    await switchTo(startsWith(text('shell.studio.field.process.steps.to.kind.email')))
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/to/0', { email: '' })
  })

  it('types a role while the names are unknown, and shows an email recipient', async () => {
    const onChange = render({ ...notify, to: [{ role: 'manager' }, { email: 'a@b.c' }] })

    await userEvent.type(
      field('/steps/0/to/0/role').getByRole('textbox', { name: text('shell.studio.field.process.steps.to.role') }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/to/0/role', 'managerX')
    expect(
      field('/steps/0/to/1/email').getByRole('textbox', { name: text('shell.studio.field.process.steps.to.email') }),
    ).toHaveValue('a@b.c')
  })

  it('adds a recipient to the array and removes one', async () => {
    const onChange = render()

    await userEvent.click(field('/steps/0/to').getByRole('button', { name: text('shell.studio.process.addRecipient') }))
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/to', [{ user: 'requester' }, { user: '' }])
    expect(
      field('/steps/0/to/0').getByRole('button', { name: text('shell.studio.process.removeRecipient') }),
    ).toBeVisible()
    expect(field('/steps/0/to/0').queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
    await chooseRowAction(
      screen.getByTestId('studio-field-/steps/0/to/0'),
      text('shell.studio.process.removeRecipient'),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/to/0', undefined)
  })

  it('adds the first recipient to a step that has none', async () => {
    const onChange = render({ ...notify, to: [] })

    await userEvent.click(field('/steps/0/to').getByRole('button', { name: text('shell.studio.process.addRecipient') }))
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/to', [{ user: '' }])
  })

  it('draws the kind as a radio group of Information, Warning and Needs action, each option with its help', () => {
    render()

    const group = field('/steps/0/kind').getByRole('radiogroup', { name: processText('steps.kind') })
    expect(group).toHaveAccessibleDescription(processText('steps.kind.help'))
    expect(
      within(group).getByRole('radio', { name: startsWith(text('shell.studio.field.process.steps.kind.info')) }),
    ).toBeChecked()
    for (const option of ['info', 'warning', 'action']) {
      const radio = within(group).getByRole('radio', { name: startsWith(processText(`steps.kind.${option}`)) })
      expect(radio).toHaveAccessibleDescription(processText(`steps.kind.${option}.help`))
    }
  })

  it('writes the kind, and removes it for Information', async () => {
    const onChange = render()

    const pick = (name: RegExp) =>
      userEvent.click(field('/steps/0/kind').getByRole('radio', { name }).closest('label')!)
    await pick(startsWith(text('shell.studio.field.process.steps.kind.action')))
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/kind', 'action')
    await pick(startsWith(text('shell.studio.field.process.steps.kind.warning')))
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/kind', 'warning')
  })

  it('removes the kind when Information is picked on a step that has one', async () => {
    const onChange = render({ ...notify, kind: 'action' })

    expect(
      field('/steps/0/kind').getByRole('radio', {
        name: startsWith(text('shell.studio.field.process.steps.kind.action')),
      }),
    ).toBeChecked()
    await userEvent.click(
      field('/steps/0/kind')
        .getByRole('radio', { name: startsWith(text('shell.studio.field.process.steps.kind.info')) })
        .closest('label')!,
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/kind', undefined)
  })

  it('writes the channels in a fixed order and keeps an empty list', async () => {
    const onChange = render()

    await userEvent.click(
      field('/steps/0/channels').getByRole('checkbox', { name: text('shell.studio.process.channelEmail') }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/channels', ['inApp', 'email'])
    await userEvent.click(
      field('/steps/0/channels').getByRole('checkbox', { name: text('shell.studio.process.channelInApp') }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/channels', [])
  })

  it('writes the subject and body keys, and the placeholder values', async () => {
    const onChange = render()

    await userEvent.type(
      field('/steps/0/message/subject').getByRole('textbox', { name: text('shell.studio.labelKey') }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/message/subject/textKey', 'sX')
    await userEvent.type(
      field('/steps/0/message/body').getByRole('textbox', { name: text('shell.studio.labelKey') }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/message/body/textKey', 'bX')

    await userEvent.type(
      field('/steps/0/message/values/n').getByRole('textbox', { name: text('shell.studio.process.expression') }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/message/values/n', 'numberX')
    await userEvent.type(
      field('/steps/0/message/values/n').getByRole('textbox', { name: text('shell.studio.process.placeholder') }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/message/values', { nX: 'number' })
    await userEvent.click(
      field('/steps/0/message/values').getByRole('button', { name: text('shell.studio.process.addMapping') }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/message/values/', '')
  })

  it('opens a page and writes its name and parameters', async () => {
    const onChange = render()

    await userEvent.type(
      field('/steps/0/open/page').getByRole('textbox', { name: text('shell.studio.field.process.steps.open.page') }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/open/page', 'PX')
    await userEvent.click(
      field('/steps/0/open/parameters').getByRole('button', { name: text('shell.studio.process.addMapping') }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/open/parameters/', '')
    await userEvent.click(
      field('/steps/0/open').getByRole('checkbox', { name: text('shell.studio.field.process.steps.open') }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/open', undefined)
  })

  it('adds an open page with an empty name', async () => {
    const onChange = render({ ...notify, open: undefined })

    expect(screen.queryByTestId('studio-field-/steps/0/open/page')).toBeNull()
    await userEvent.click(
      field('/steps/0/open').getByRole('checkbox', { name: text('shell.studio.field.process.steps.open') }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/open', { page: '' })
  })

  it('points to the JSON view for a value of the wrong shape', () => {
    render({ ...notify, to: 'x', channels: 'x', kind: 1, message: 'x', open: 'x' })

    for (const key of ['to', 'channels', 'kind', 'message', 'open']) {
      expect(field(`/steps/0/${key}`).getByTestId('studio-json-only')).toBeVisible()
    }
  })

  it('shows no next control among its fields', () => {
    render()

    expect(screen.getByTestId('studio-field-/steps/0/next')).toBeVisible()
    for (const key of ['to', 'channels', 'message', 'open']) {
      expect(screen.getByTestId(`studio-field-/steps/0/${key}`).querySelector('[data-testid$="/next"]')).toBeNull()
    }
  })

  describe('its fields and groups', () => {
    beforeEach(() => {
      render({ ...notify, to: [{ user: 'u' }, { role: 'r' }, { email: 'e' }] })
    })

    it.each([
      ['to/0/user', 'textbox', 'to.user'],
      ['to/1/role', 'textbox', 'to.role'],
      ['to/2/email', 'textbox', 'to.email'],
      ['open', 'checkbox', 'open'],
      ['open/page', 'textbox', 'open.page'],
    ])('describes its %s field by its label and help', (pointer, role, path) => {
      expect(
        field(`/steps/0/${pointer}`).getByRole(role, { name: processText(`steps.${path}`) }),
      ).toHaveAccessibleDescription(processText(`steps.${path}.help`))
    })

    it.each([
      ['to', 'to'],
      ['channels', 'channels'],
      ['message/subject', 'message.subject'],
      ['message/body', 'message.body'],
      ['message/values', 'message.values'],
      ['open/parameters', 'open.parameters'],
    ])('describes its %s group by its title and help', (pointer, path) => {
      expect(
        field(`/steps/0/${pointer}`).getByRole('group', { name: processText(`steps.${path}`) }),
      ).toHaveAccessibleDescription(processText(`steps.${path}.help`))
    })

    it('draws the recipient type of each row as a radio group, each option with its help', () => {
      for (const row of ['0', '1', '2']) {
        const group = field(`/steps/0/to/${row}`).getByRole('radiogroup', {
          name: text('shell.studio.field.process.steps.to.kind'),
        })
        expect(group).toHaveAccessibleDescription(text('shell.studio.field.process.steps.to.kind.help'))
        for (const option of ['user', 'role', 'email']) {
          const radio = within(group).getByRole('radio', { name: startsWith(processText(`steps.to.kind.${option}`)) })
          expect(radio).toHaveAccessibleDescription(processText(`steps.to.kind.${option}.help`))
        }
      }
    })

    it('marks the recipient type, its value and the page required, and leaves Open a page unmarked', () => {
      const element = (pointer: string) => screen.getByTestId(`studio-field-${pointer}`)

      expect(isMarked(element('/steps/0/to/0'), text('shell.studio.field.process.steps.to.kind'))).toBe(true)
      expect(isMarked(element('/steps/0/to/0/user'), text('shell.studio.field.process.steps.to.user'))).toBe(true)
      expect(isMarked(element('/steps/0/to/1/role'), text('shell.studio.field.process.steps.to.role'))).toBe(true)
      expect(isMarked(element('/steps/0/to/2/email'), text('shell.studio.field.process.steps.to.email'))).toBe(true)
      expect(isMarked(element('/steps/0/open/page'), text('shell.studio.field.process.steps.open.page'))).toBe(true)
      expect(isMarked(element('/steps/0/open'), text('shell.studio.field.process.steps.open'))).toBe(false)
    })
  })

  it('removes the notify keys and keeps next when the operation is changed to updateRecord', async () => {
    const onChange = render({ ...notify, kind: 'action' })

    await userEvent.click(step(0).getByRole('combobox', { name: text('shell.studio.field.process.steps.operation') }))
    await chooseOption('updateRecord')

    const [pointer, next] = onChange.mock.lastCall as [string, Record<string, unknown>]
    expect(pointer).toBe('/steps/0')
    for (const key of ['to', 'channels', 'kind', 'message', 'open']) {
      expect(next).not.toHaveProperty(key)
    }
    expect(next).toEqual({ name: 'tell', type: 'operation', operation: 'updateRecord', next: 'done' })
  })
})

describe('A read-only operation panel', () => {
  const notify = {
    name: 'tell',
    type: 'operation',
    operation: 'notify',
    to: [{ user: 'requester' }],
    channels: ['inApp'],
    message: { subject: { textKey: 's' }, body: { textKey: 'b' }, values: { n: 'number' } },
    open: { page: 'P', parameters: { id: 'number' } },
    next: 'call',
  }
  const call = {
    name: 'call',
    type: 'operation',
    operation: 'callConnector',
    connector: { name: 'PurchasingSystem', operation: 'createPurchaseOrder' },
    input: { amount: 'totalAmount', address: { fields: { city: 'status' } } },
    output: { orderNumber: 'purchaseOrderNumber' },
    next: 'done',
  }
  const readOnly = { ...process, steps: [notify, call, { name: 'done', type: 'end' }] }

  it('shows the recipients, the connector input and output and the notification values with no Add and no row menu', () => {
    renderEditor(false, readOnly, vi.fn(), true)

    for (const pointer of [
      '/steps/0/to/0',
      '/steps/0/message/values/n',
      '/steps/1/input/amount',
      '/steps/1/input/address/fields/city',
      '/steps/1/output/orderNumber',
    ]) {
      const row = within(screen.getByTestId(`studio-field-${pointer}`))
      expect(row.queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
      expect(row.queryByRole('button', { name: startsWith(text('shell.studio.process.removeMapping')) })).toBeNull()
    }
    expect(screen.getByTestId('studio-field-/steps/1/input/address/fields')).toBeVisible()
    expect(screen.queryByRole('button', { name: text('shell.studio.process.addRecipient') })).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.studio.process.addMapping') })).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
  })

  it('shows them again when the editor is editable', () => {
    renderEditor(false, readOnly)

    expect(screen.getByRole('button', { name: text('shell.studio.process.addRecipient') })).toBeVisible()
    expect(
      within(screen.getByTestId('studio-field-/steps/1/input')).getAllByRole('button', {
        name: text('shell.studio.process.addMapping'),
      }),
    ).toHaveLength(2)
    expect(
      within(screen.getByTestId('studio-field-/steps/0/to/0')).getByRole('button', {
        name: text('shell.studio.process.removeRecipient'),
      }),
    ).toBeVisible()
  })
})

describe('An updateRecord step', () => {
  it('shows its set rows', async () => {
    renderEditor()
    await screen.findAllByTestId('studio-expression-type')

    expect(
      selectRoot(step(0).getByRole('combobox', { name: text('shell.studio.field.process.steps.operation') })),
    ).toBeVisible()
    for (const key of ['status', 'totalAmount']) {
      const row = within(screen.getByTestId(`studio-field-/steps/0/set/${key}`))
      expect(row.getByRole('combobox', { name: text('shell.studio.process.field') })).toBeVisible()
      expect(row.getByRole('textbox', { name: text('shell.studio.process.expression') })).toBeVisible()
      expect(row.getByRole('button', { name: text('shell.studio.process.removeMapping') })).toBeVisible()
      expect(row.queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
    }
    expect(step(0).queryByTestId('studio-json-only')).toBeNull()
  })

  it('adds a row for an unmapped field of the entity', async () => {
    const onChange = renderEditor()

    await userEvent.click(
      step(0).getByRole('combobox', {
        name: text('shell.studio.list.addTitle', { name: text('shell.studio.field.process.steps.set') }),
      }),
    )
    const options = optionTexts()
    expect(options).toEqual(['purchaseOrderNumber', 'lines'])
    await chooseOption('purchaseOrderNumber')

    expect(onChange).toHaveBeenLastCalledWith('/steps/0/set/purchaseOrderNumber', '')
  })

  it('renames a row in place and removes a row', async () => {
    const onChange = renderEditor()

    const row = within(screen.getByTestId('studio-field-/steps/0/set/status'))
    await userEvent.click(row.getByRole('combobox', { name: text('shell.studio.process.field') }))
    await chooseOption('purchaseOrderNumber')
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/set', {
      purchaseOrderNumber: "'submitted'",
      totalAmount: '1',
    })
    expect(Object.keys(onChange.mock.calls[0][1] as object)).toEqual(['purchaseOrderNumber', 'totalAmount'])

    await chooseRowAction(
      screen.getByTestId('studio-field-/steps/0/set/status'),
      text('shell.studio.process.removeMapping'),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/set/status', undefined)
  })

  it('edits an expression, a field name and adds a row while the names are unknown', async () => {
    const onChange = renderEditor(false)

    const row = within(screen.getByTestId('studio-field-/steps/0/set/totalAmount'))
    await userEvent.type(row.getByRole('textbox', { name: text('shell.studio.process.expression') }), '2')
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/set/totalAmount', '12')
    await userEvent.type(row.getByRole('textbox', { name: text('shell.studio.process.field') }), 'X')
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/set', { status: "'submitted'", totalAmountX: '1' })
    await userEvent.click(step(0).getByRole('button', { name: text('shell.studio.process.addMapping') }))
    expect(onChange).toHaveBeenLastCalledWith('/steps/0/set/', '')
  })

  it('never writes the unknown key or the other steps', async () => {
    const onChange = renderEditor(false)

    const row = within(screen.getByTestId('studio-field-/steps/0/set/status'))
    await userEvent.type(row.getByRole('textbox', { name: text('shell.studio.process.expression') }), 'a')
    await chooseRowAction(
      screen.getByTestId('studio-field-/steps/0/set/status'),
      text('shell.studio.process.removeMapping'),
    )

    const pointers = onChange.mock.calls.map(([pointer]) => pointer as string)
    expect(pointers.length).toBeGreaterThan(0)
    expect(pointers.filter((pointer) => !pointer.startsWith('/steps/0/set'))).toEqual([])
  })

  it('changes the operation and keeps what the new one allows', async () => {
    const onChange = renderEditor()

    await userEvent.click(step(0).getByRole('combobox', { name: text('shell.studio.field.process.steps.operation') }))
    await chooseOption('raiseEvent')

    const [pointer, next] = onChange.mock.lastCall as [string, Record<string, unknown>]
    expect(pointer).toBe('/steps/0')
    expect(next).toEqual({ name: 'update', type: 'operation', operation: 'raiseEvent', next: 'done', x: 1 })
  })

  it('switches to a package operation without keeping its forbidden keys and adds no empty key', async () => {
    const onChange = renderEditor()

    await userEvent.click(step(0).getByRole('combobox', { name: text('shell.studio.field.process.steps.operation') }))
    await chooseOption(text('shell.studio.process.packageOperation'))

    expect(onChange).toHaveBeenLastCalledWith('/steps/0', {
      name: 'update',
      type: 'operation',
      operation: '',
      next: 'done',
      x: 1,
    })
  })
})

describe('A callConnector step', () => {
  it('shows the connector and operation pickers, its mappings and its retry', async () => {
    renderEditor()
    await screen.findAllByTestId('studio-expression-type')

    expect(
      within(screen.getByTestId('studio-field-/steps/1/connector/name')).getByText('PurchasingSystem'),
    ).toBeVisible()
    expect(
      within(screen.getByTestId('studio-field-/steps/1/connector/operation')).getByText('createPurchaseOrder'),
    ).toBeVisible()
    const input = within(screen.getByTestId('studio-field-/steps/1/input/amount'))
    expect(input.getByRole('textbox', { name: text('shell.studio.field.process.steps.input.name') })).toHaveValue(
      'amount',
    )
    expect(input.getByRole('textbox', { name: text('shell.studio.field.process.steps.input.value') })).toBeVisible()
    const output = within(screen.getByTestId('studio-field-/steps/1/output/orderNumber'))
    expect(output.getByRole('textbox', { name: text('shell.studio.process.connectorOutput') })).toHaveValue(
      'orderNumber',
    )
    expect(output.getByRole('combobox', { name: text('shell.studio.process.entityField') })).toBeVisible()
    expect(
      step(1).getByRole('spinbutton', { name: text('shell.studio.field.process.steps.retry.attempts') }),
    ).toHaveValue('3')
    expect(step(1).getByRole('textbox', { name: text('shell.studio.field.process.steps.retry.backoff') })).toHaveValue(
      'PT30S',
    )
  })

  it('draws an input row as a name, a kind and an expression, one to a line, each with its label and help', () => {
    renderEditor(false)
    const row = screen.getByTestId('studio-field-/steps/1/input/amount')
    // The fields sit in a column that fills the row, and the row's Remove is beside it.
    const fields = row.children[0] as HTMLElement
    const [name, kind, expression] = Array.from(fields.children) as HTMLElement[]

    expect(
      within(name).getByRole('textbox', { name: text('shell.studio.field.process.steps.input.name') }),
    ).toHaveAccessibleDescription(text('shell.studio.field.process.steps.input.name.help'))
    expect(
      within(kind).getByRole('radiogroup', { name: text('shell.studio.field.process.steps.input.kind') }),
    ).toHaveAccessibleDescription(text('shell.studio.field.process.steps.input.kind.help'))
    for (const option of ['value', 'object', 'list']) {
      expect(
        within(kind).getByRole('radio', { name: startsWith(processText(`steps.input.kind.${option}`)) }),
      ).toHaveAccessibleDescription(processText(`steps.input.kind.${option}.help`))
    }
    expect(
      within(expression).getByRole('textbox', { name: text('shell.studio.field.process.steps.input.value') }),
    ).toHaveAccessibleDescription(text('shell.studio.field.process.steps.input.value.help'))
    expect(fields.children).toHaveLength(3)
    expect(row.children).toHaveLength(2)
    expect(row.children[1]).toContainElement(
      within(row).getByRole('button', { name: text('shell.studio.process.removeMapping') }),
    )
  })

  it('marks the name, the kind and the expression of an input row required, and says so to a screen reader', () => {
    renderEditor(false)
    const row = screen.getByTestId('studio-field-/steps/1/input/amount')

    expect(isMarked(row, text('shell.studio.field.process.steps.input.name'))).toBe(true)
    expect(isMarked(row, text('shell.studio.field.process.steps.input.kind'))).toBe(true)
    expect(isMarked(row, text('shell.studio.field.process.steps.input.value'))).toBe(true)
    expect(
      within(row).getByRole('textbox', { name: text('shell.studio.field.process.steps.input.name') }),
    ).toHaveAttribute('aria-required', 'true')
    expect(
      within(row).getByRole('textbox', { name: text('shell.studio.field.process.steps.input.value') }),
    ).toHaveAttribute('aria-required', 'true')
  })

  it('shows a list input as its From picker and nested rows, and no json-only text', async () => {
    const steps = (process.steps as Record<string, unknown>[]).map((candidate) =>
      candidate.name === 'call'
        ? { ...candidate, input: { amount: 'totalAmount', lines: { from: 'lines', fields: { sku: 'sku' } } } }
        : candidate,
    )
    renderEditor(true, { ...process, steps })
    await screen.findAllByTestId('studio-expression-type')

    const row = within(screen.getByTestId('studio-field-/steps/1/input/lines'))
    expect(row.queryByTestId('studio-json-only')).toBeNull()
    expect(row.getByRole('combobox', { name: text('shell.studio.field.process.steps.input.from') })).toBeVisible()
    expect(row.getByText('lines')).toBeVisible()
    expect(
      row.getAllByRole('radio', { name: startsWith(text('shell.studio.field.process.steps.input.kind.list')) })[0],
    ).toBeChecked()
    const nested = within(screen.getByTestId('studio-field-/steps/1/input/lines/fields/sku'))
    expect(nested.getByRole('textbox', { name: text('shell.studio.field.process.steps.input.name') })).toHaveValue(
      'sku',
    )
    expect(nested.getByRole('radiogroup', { name: text('shell.studio.field.process.steps.input.kind') })).toBeVisible()
    expect(nested.getByRole('textbox', { name: text('shell.studio.field.process.steps.input.value') })).toBeVisible()
    const amount = within(screen.getByTestId('studio-field-/steps/1/input/amount'))
    expect(
      amount.getByRole('radio', { name: startsWith(text('shell.studio.field.process.steps.input.kind.value')) }),
    ).toBeChecked()
    expect(amount.getByRole('textbox', { name: text('shell.studio.field.process.steps.input.value') })).toBeVisible()
  })

  it('shows the json-only text for an input row that is neither text nor an object', async () => {
    const steps = (process.steps as Record<string, unknown>[]).map((candidate) =>
      candidate.name === 'call' ? { ...candidate, input: { amount: 'totalAmount', lines: [1] } } : candidate,
    )
    renderEditor(true, { ...process, steps })
    await screen.findAllByTestId('studio-expression-type')

    const row = within(screen.getByTestId('studio-field-/steps/1/input/lines'))
    expect(row.getByTestId('studio-json-only')).toHaveTextContent(text('shell.studio.editInJson'))
  })

  it('maps a list input from a child collection and an object input, and saves the matching step', async () => {
    renderStateful()
    await screen.findAllByTestId('studio-expression-type')
    const input = () => within(screen.getByTestId('studio-field-/steps/1/input'))
    // The radio input is hidden, so the click goes to its label.
    const pick = (row: string, name: RegExp) =>
      userEvent.click(within(screen.getByTestId(row)).getAllByRole('radio', { name })[0].closest('label')!)

    await userEvent.click(input().getByRole('button', { name: text('shell.studio.process.addMapping') }))
    await userEvent.type(screen.getByTestId('studio-field-/steps/1/input/').querySelector('input')!, 'lines')
    await pick(
      'studio-field-/steps/1/input/lines',
      startsWith(text('shell.studio.field.process.steps.input.kind.list')),
    )
    await chooseOption('lines', screen.getByTestId('studio-field-/steps/1/input/lines/from'))

    const rows = () => within(screen.getByTestId('studio-field-/steps/1/input/lines/fields'))
    for (const name of ['sku', 'quantity']) {
      await userEvent.click(rows().getByRole('button', { name: text('shell.studio.process.addMapping') }))
      await userEvent.type(
        screen.getByTestId('studio-field-/steps/1/input/lines/fields/').querySelector('input')!,
        name,
      )
      await editExpression(`studio-field-/steps/1/input/lines/fields/${name}`, name)
    }

    await userEvent.click(input().getAllByRole('button', { name: text('shell.studio.process.addMapping') })[0])
    await userEvent.type(screen.getByTestId('studio-field-/steps/1/input/').querySelector('input')!, 'address')
    await pick(
      'studio-field-/steps/1/input/address',
      startsWith(text('shell.studio.field.process.steps.input.kind.object')),
    )
    const address = () => within(screen.getByTestId('studio-field-/steps/1/input/address/fields'))
    await userEvent.click(address().getByRole('button', { name: text('shell.studio.process.addMapping') }))
    await userEvent.type(
      screen.getByTestId('studio-field-/steps/1/input/address/fields/').querySelector('input')!,
      'city',
    )
    await editExpression('studio-field-/steps/1/input/address/fields/city', 'status')

    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId('draft').textContent!).steps[1].input).toEqual({
        amount: 'totalAmount',
        lines: { from: 'lines', fields: { sku: 'sku', quantity: 'quantity' } },
        address: { fields: { city: 'status' } },
      }),
    )
  })

  it('switches an input row between a value, an object and a list', async () => {
    const onChange = renderEditor(false)
    const row = () => within(screen.getByTestId('studio-field-/steps/1/input/amount'))
    const pick = (name: RegExp) => userEvent.click(row().getByRole('radio', { name }).closest('label')!)

    await pick(startsWith(text('shell.studio.field.process.steps.input.kind.value')))
    expect(onChange).not.toHaveBeenCalled()
    await pick(startsWith(text('shell.studio.field.process.steps.input.kind.object')))
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/input/amount', { fields: {} })
    await pick(startsWith(text('shell.studio.field.process.steps.input.kind.list')))
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/input/amount', { from: '', fields: {} })
  })

  it('shows the type error of the check route under a list item expression', async () => {
    const steps = (process.steps as Record<string, unknown>[]).map((candidate) =>
      candidate.name === 'call'
        ? { ...candidate, input: { lines: { from: 'lines', fields: { quantity: 'sku' } } } }
        : candidate,
    )
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) =>
      String(input).endsWith('/expressions/scope')
        ? new Response(null, { status: 404 })
        : new Response(
            JSON.stringify({
              type: null,
              diagnostics: [
                { code: 'AXC0048', message: 'The value is text, but quantity is integer.', start: 0, end: 4 },
              ],
            }),
            { status: 200 },
          ),
    )
    vi.stubGlobal('fetch', fetchMock)
    renderEditor(true, { ...process, steps })

    const row = within(screen.getByTestId('studio-field-/steps/1/input/lines/fields/quantity'))
    const box = await row.findByRole('textbox', { name: text('shell.studio.field.process.steps.input.value') })
    const view = EditorView.findFromDOM(box)!
    view.dispatch({ changes: { from: view.state.doc.length, insert: 'x' } })

    expect(await row.findByTestId('studio-expression-error')).toHaveTextContent(
      'The value is text, but quantity is integer.',
    )
    const paths = fetchMock.mock.calls
      .filter(([input]) => String(input).endsWith('/expressions/check'))
      .map(([, init]) => (JSON.parse(init!.body as string) as { path: string }).path)
    expect(paths).toContain('/steps/1/input/lines/fields/quantity')
  })

  it('picks the connector operation from the operations of the connector', async () => {
    const onChange = renderEditor()

    await userEvent.click(
      step(1).getByRole('combobox', { name: text('shell.studio.field.process.steps.connector.operation') }),
    )
    await chooseOption('cancelPurchaseOrder')

    expect(onChange).toHaveBeenLastCalledWith('/steps/1/connector/operation', 'cancelPurchaseOrder')
  })

  it('picks the entity field of an output', async () => {
    const onChange = renderEditor()

    const row = within(screen.getByTestId('studio-field-/steps/1/output/orderNumber'))
    await userEvent.click(row.getByRole('combobox', { name: text('shell.studio.process.entityField') }))
    await chooseOption('status')

    expect(onChange).toHaveBeenLastCalledWith('/steps/1/output/orderNumber', 'status')
  })

  it('types the connector, its operation and the names of the input and the output while the names are unknown', async () => {
    const onChange = renderEditor(false)

    await userEvent.type(
      step(1).getByRole('textbox', { name: text('shell.studio.field.process.steps.connector.name') }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/connector/name', 'PurchasingSystemX')
    await userEvent.type(
      step(1).getByRole('textbox', { name: text('shell.studio.field.process.steps.connector.operation') }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/connector/operation', 'createPurchaseOrderX')
    const input = within(screen.getByTestId('studio-field-/steps/1/input/amount'))
    await userEvent.type(input.getByRole('textbox', { name: text('shell.studio.field.process.steps.input.name') }), 'X')
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/input', { amountX: 'totalAmount' })
    await userEvent.type(
      input.getByRole('textbox', { name: text('shell.studio.field.process.steps.input.value') }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/input/amount', 'totalAmountX')
    const output = within(screen.getByTestId('studio-field-/steps/1/output/orderNumber'))
    await userEvent.type(output.getByRole('textbox', { name: text('shell.studio.process.connectorOutput') }), 'X')
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/output', { orderNumberX: 'purchaseOrderNumber' })
    await userEvent.type(output.getByRole('textbox', { name: text('shell.studio.process.entityField') }), 'X')
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/output/orderNumber', 'purchaseOrderNumberX')
  })

  it('adds and removes input rows', async () => {
    const onChange = renderEditor(false)

    await userEvent.click(
      within(screen.getByTestId('studio-field-/steps/1/input')).getByRole('button', {
        name: text('shell.studio.process.addMapping'),
      }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/input/', '')
    await chooseRowAction(
      screen.getByTestId('studio-field-/steps/1/input/amount'),
      text('shell.studio.process.removeMapping'),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/input/amount', undefined)
  })

  it('saves the attempts and the backoff of the retry, and removes a cleared one', async () => {
    const onChange = renderEditor(false)

    await userEvent.type(
      step(1).getByRole('textbox', { name: text('shell.studio.field.process.steps.retry.backoff') }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/retry/backoff', 'PT30SX')
    await userEvent.clear(
      step(1).getByRole('textbox', { name: text('shell.studio.field.process.steps.retry.backoff') }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/retry/backoff', undefined)
    await userEvent.clear(
      step(1).getByRole('spinbutton', { name: text('shell.studio.field.process.steps.retry.attempts') }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/1/retry/attempts', undefined)
  })

  it('removes retry when its last value is cleared', async () => {
    const onChange = renderEditor(false)

    await userEvent.clear(
      step(3).getByRole('spinbutton', { name: text('shell.studio.field.process.steps.retry.attempts') }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/3/retry', undefined)
  })
})

describe('A raiseEvent step', () => {
  it('shows the event and offers its payload fields as row keys', async () => {
    const onChange = renderEditor()
    await screen.findAllByTestId('studio-expression-type')

    expect(within(screen.getByTestId('studio-field-/steps/2/event')).getByText('PurchaseRequestApproved')).toBeVisible()
    const row = within(screen.getByTestId('studio-field-/steps/2/fields/reason'))
    expect(row.getByRole('combobox', { name: text('shell.studio.process.eventField') })).toBeVisible()
    expect(row.getByRole('textbox', { name: text('shell.studio.process.expression') })).toBeVisible()

    await userEvent.click(
      step(2).getByRole('combobox', {
        name: text('shell.studio.list.addTitle', { name: text('shell.studio.field.process.steps.fields') }),
      }),
    )
    const options = optionTexts()
    expect(options).toEqual(['amount'])
    await chooseOption('amount')
    expect(onChange).toHaveBeenLastCalledWith('/steps/2/fields/amount', '')
  })

  it('types the event and its field names while the names are unknown', async () => {
    const onChange = renderEditor(false)

    await userEvent.type(step(2).getByRole('textbox', { name: text('shell.studio.field.process.steps.event') }), 'X')
    expect(onChange).toHaveBeenLastCalledWith('/steps/2/event', 'PurchaseRequestApprovedX')
    const row = within(screen.getByTestId('studio-field-/steps/2/fields/reason'))
    await userEvent.type(row.getByRole('textbox', { name: text('shell.studio.process.eventField') }), 'X')
    expect(onChange).toHaveBeenLastCalledWith('/steps/2/fields', { reasonX: 'status' })
  })

  it('points to the JSON view for a key its operation forbids', () => {
    renderEditor(true, {
      ...process,
      steps: [{ name: 'raise', type: 'operation', operation: 'raiseEvent', event: 'E', fields: {}, set: { a: 'b' } }],
    })

    expect(within(screen.getByTestId('studio-field-/steps/0/set')).getByTestId('studio-json-only')).toBeVisible()
  })
})

describe('A setVariables step', () => {
  const variables = [
    { name: 'approved', type: 'boolean' },
    { name: 'total', type: 'decimal' },
    { name: 'lines', type: 'integer', list: true },
  ]
  const withSet = (set: Record<string, unknown>) => ({
    ...process,
    variables,
    start: 'assign',
    steps: [
      { name: 'assign', type: 'operation', operation: 'setVariables', set, next: 'done' },
      { name: 'done', type: 'end' },
    ],
  })
  const expressionName = () => text('shell.studio.process.expression')

  it('has one row for each variable that is not a list, with its name and type', () => {
    renderStateful(withSet({}))

    const group = within(screen.getByTestId('studio-field-/steps/0/set'))
    const notes = within(screen.getByTestId('studio-field-/steps/0/set/approved'))
    expect(notes.getByText('approved')).toBeVisible()
    expect(notes.getByText('boolean')).toBeVisible()
    const total = within(screen.getByTestId('studio-field-/steps/0/set/total'))
    expect(total.getByText('total')).toBeVisible()
    expect(total.getByText('decimal')).toBeVisible()
    expect(screen.queryByTestId('studio-field-/steps/0/set/lines')).toBeNull()
    expect(group.queryByRole('button', { name: text('shell.studio.process.addMapping') })).toBeNull()
    expect(group.queryByRole('button', { name: text('shell.studio.process.removeMapping') })).toBeNull()
    expect(
      within(screen.getByTestId('studio-step-0')).getByRole('group', { name: processText('steps.variables') }),
    ).toBeVisible()
    expect(screen.getByTestId('studio-field-/steps/0/next')).toBeVisible()
  })

  it('writes the typed expression into set and removes the key when it is cleared', async () => {
    renderStateful(withSet({}))
    await screen.findAllByRole('textbox', { name: expressionName() })

    await editExpression('studio-field-/steps/0/set/total', '1', expressionName())
    expect(JSON.parse(screen.getByTestId('draft').textContent!).steps[0].set).toEqual({ total: '1' })

    await editExpression('studio-field-/steps/0/set/total', '', expressionName())
    await waitFor(() => expect(JSON.parse(screen.getByTestId('draft').textContent!).steps[0].set).toEqual({}))
  })

  it('shows a key that names no variable, or a list variable, as a row with no type that can be cleared', async () => {
    renderStateful(withSet({ lines: "'a'", ghost: "'b'" }))
    await screen.findAllByRole('textbox', { name: expressionName() })

    for (const key of ['lines', 'ghost']) {
      const row = within(screen.getByTestId(`studio-field-/steps/0/set/${key}`))
      expect(row.getByText(key)).toBeVisible()
      expect(row.queryByText('integer')).toBeNull()
    }
    await editExpression('studio-field-/steps/0/set/ghost', '', expressionName())
    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId('draft').textContent!).steps[0].set).toEqual({ lines: "'a'" }),
    )
  })

  it('shows the diagnostic of the check route under the row whose value does not fit', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/expressions/scope')) {
        return new Response(null, { status: 404 })
      }
      const path = (JSON.parse(init!.body as string) as { path: string }).path
      return new Response(
        JSON.stringify(
          path === '/steps/0/set/total'
            ? {
                type: null,
                diagnostics: [{ code: 'AXC0048', message: 'The value does not fit.', start: 0, end: 4 }],
              }
            : { type: 'text', diagnostics: [] },
        ),
        { status: 200 },
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    renderStateful(withSet({ approved: "'a'", total: "'x'" }))

    const row = within(screen.getByTestId('studio-field-/steps/0/set/total'))
    expect(await row.findByTestId('studio-expression-error')).toHaveTextContent('AXC0048')
    expect(
      within(screen.getByTestId('studio-field-/steps/0/set/approved')).queryByTestId('studio-expression-error'),
    ).toBeNull()
  })

  it('shows an empty line when the process declares no variable', () => {
    renderStateful({ ...withSet({}), variables: [] })

    expect(
      emptyDescription(text('shell.studio.process.noVariables'), screen.getByTestId('studio-field-/steps/0/set')),
    ).toBeInTheDocument()
  })
})

describe('A createRecord step', () => {
  it('shows the entity picker and the set rows of the picked entity', async () => {
    const onChange = renderEditor()
    await screen.findAllByTestId('studio-expression-type')

    expect(within(screen.getByTestId('studio-field-/steps/5/entity')).getByText('ApprovalNote')).toBeVisible()
    const row = within(screen.getByTestId('studio-field-/steps/5/set/text'))
    expect(row.getByRole('combobox', { name: text('shell.studio.process.field') })).toBeVisible()
    expect(row.getByRole('textbox', { name: text('shell.studio.process.expression') })).toBeVisible()

    // The rows are keyed by the fields of the step's entity, not of the process's entity.
    await userEvent.click(
      step(5).getByRole('combobox', {
        name: text('shell.studio.list.addTitle', { name: text('shell.studio.field.process.steps.set') }),
      }),
    )
    expect(optionTexts()).toEqual(['author'])
    await chooseOption('author')
    expect(onChange).toHaveBeenLastCalledWith('/steps/5/set/author', '')
  })

  it('writes the picked entity to the draft', async () => {
    const onChange = renderEditor()

    await userEvent.click(step(5).getByRole('combobox', { name: text('shell.studio.field.process.steps.entity') }))
    await chooseOption('PurchaseRequest')
    expect(onChange).toHaveBeenLastCalledWith('/steps/5/entity', 'PurchaseRequest')
  })

  it('types the entity and its field names while the names are unknown', async () => {
    const onChange = renderEditor(false)

    await userEvent.type(step(5).getByRole('textbox', { name: text('shell.studio.field.process.steps.entity') }), 'X')
    expect(onChange).toHaveBeenLastCalledWith('/steps/5/entity', 'ApprovalNoteX')
    const row = within(screen.getByTestId('studio-field-/steps/5/set/text'))
    await userEvent.type(row.getByRole('textbox', { name: text('shell.studio.process.expression') }), 'X')
    expect(onChange).toHaveBeenLastCalledWith('/steps/5/set/text', 'statusX')
    await userEvent.type(row.getByRole('textbox', { name: text('shell.studio.process.field') }), 'X')
    expect(onChange).toHaveBeenLastCalledWith('/steps/5/set', { textX: 'status' })
  })

  it('is picked from the operation list and keeps the keys it allows', async () => {
    const onChange = renderEditor()

    await userEvent.click(step(0).getByRole('combobox', { name: text('shell.studio.field.process.steps.operation') }))
    await chooseOption('createRecord')

    const [pointer, next] = onChange.mock.lastCall as [string, Record<string, unknown>]
    expect(pointer).toBe('/steps/0')
    expect(next).toEqual({
      name: 'update',
      type: 'operation',
      operation: 'createRecord',
      set: { status: "'submitted'", totalAmount: '1' },
      next: 'done',
      x: 1,
    })
  })

  it('points to the JSON view for a key its operation forbids', () => {
    renderEditor(true, {
      ...process,
      steps: [{ name: 'note', type: 'operation', operation: 'createRecord', entity: 'E', set: {}, event: 'E' }],
    })

    expect(within(screen.getByTestId('studio-field-/steps/0/event')).getByTestId('studio-json-only')).toBeVisible()
  })
})

describe('A package operation step', () => {
  it('shows its name box, input, output and retry, and no connector', async () => {
    renderEditor()
    await screen.findAllByTestId('studio-expression-type')

    expect(
      step(3).getByRole('textbox', { name: text('shell.studio.field.process.steps.packageOperation') }),
    ).toHaveValue('payment-references/creditorReference')
    expect(
      selectRoot(step(3).getByRole('combobox', { name: text('shell.studio.field.process.steps.operation') })),
    ).toBeVisible()
    expect(screen.getByTestId('studio-field-/steps/3/input/reference')).toBeVisible()
    expect(screen.getByTestId('studio-field-/steps/3/output/creditorReference')).toBeVisible()
    expect(
      step(3).getByRole('spinbutton', { name: text('shell.studio.field.process.steps.retry.attempts') }),
    ).toHaveValue('2')
    expect(
      step(3).queryByRole('combobox', { name: text('shell.studio.field.process.steps.connector.name') }),
    ).toBeNull()
    expect(step(3).queryByRole('combobox', { name: text('shell.studio.field.process.steps.event') })).toBeNull()
  })

  it('saves its name and each mapping at its pointer', async () => {
    const onChange = renderEditor(false)

    await userEvent.type(
      step(3).getByRole('textbox', { name: text('shell.studio.field.process.steps.packageOperation') }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/3/operation', 'payment-references/creditorReferenceX')
    await userEvent.type(
      within(screen.getByTestId('studio-field-/steps/3/input/reference')).getByRole('textbox', {
        name: text('shell.studio.process.expression'),
      }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/3/input/reference', 'numberX')
    await userEvent.type(
      within(screen.getByTestId('studio-field-/steps/3/output/creditorReference')).getByRole('textbox', {
        name: text('shell.studio.process.entityField'),
      }),
      'X',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/3/output/creditorReference', 'purchaseOrderNumberX')
    await userEvent.type(
      step(3).getByRole('textbox', { name: text('shell.studio.field.process.steps.retry.backoff') }),
      'P',
    )
    expect(onChange).toHaveBeenLastCalledWith('/steps/3/retry/backoff', 'P')
  })
})

describe('The operation panel field texts', () => {
  const renderStep = (value: Record<string, unknown>) =>
    renderEditor(false, {
      ...process,
      steps: [
        { name: 'act', type: 'operation', ...value, next: 'done' },
        { name: 'done', type: 'end' },
      ],
    })
  const connector = { name: 'Bill', operation: 'charge' }

  it.each([
    ['steps.operation', 'combobox', { operation: 'updateRecord' }],
    ['steps.packageOperation', 'textbox', { operation: 'billing/charge' }],
    ['steps.entity', 'textbox', { operation: 'createRecord', entity: 'Order' }],
    ['steps.event', 'textbox', { operation: 'raiseEvent', event: 'Paid' }],
    ['steps.connector.name', 'textbox', { operation: 'callConnector', connector }],
    ['steps.connector.operation', 'textbox', { operation: 'callConnector', connector }],
    [
      'steps.input.from',
      'textbox',
      { operation: 'callConnector', connector, input: { lines: { from: 'lines', fields: {} } } },
    ],
    ['steps.retry.attempts', 'spinbutton', { operation: 'callConnector', connector, retry: { attempts: 3 } }],
    ['steps.retry.backoff', 'textbox', { operation: 'callConnector', connector, retry: { backoff: 'PT5S' } }],
  ])('describes the %s field by its help', (path, role, value) => {
    renderStep(value)

    expect(screen.getByRole(role, { name: processText(path) })).toHaveAccessibleDescription(processText(`${path}.help`))
  })

  it.each([
    ['steps.set', { operation: 'updateRecord', set: {} }],
    ['steps.variables', { operation: 'setVariables', set: {} }],
    ['steps.fields', { operation: 'raiseEvent', event: 'Paid', fields: {} }],
    ['steps.input', { operation: 'callConnector', connector, input: {} }],
    ['steps.output', { operation: 'callConnector', connector, output: {} }],
    ['steps.retry', { operation: 'callConnector', connector, retry: { attempts: 3 } }],
    ['steps.connector', { operation: 'callConnector', connector: 'Bill' }],
    ['steps.message.values', { operation: 'notify', message: { values: {} } }],
    ['steps.open.parameters', { operation: 'notify', open: { page: 'P', parameters: {} } }],
  ])('titles the %s group and describes it by its help', (path, value) => {
    renderStep(value)

    expect(screen.getAllByRole('group', { name: processText(path) })[0]).toHaveAccessibleDescription(
      processText(`${path}.help`),
    )
  })

  it('shows the empty line of an input with no rows inside the input group', () => {
    renderStep({ operation: 'callConnector', connector, input: {} })

    expect(
      emptyDescription(text('shell.studio.process.noMappings'), screen.getByTestId('studio-field-/steps/0/input')),
    ).toBeInTheDocument()
  })

  it('describes the nested fields of an object input and of a list input', () => {
    renderStep({
      operation: 'callConnector',
      connector,
      input: { address: { fields: { city: 'c' } }, lines: { from: 'lines', fields: { sku: 'sku' } } },
    })

    const groups = screen.getAllByRole('group', { name: processText('steps.input.fields') })
    expect(groups).toHaveLength(2)
    for (const group of groups) {
      expect(group).toHaveAccessibleDescription(processText('steps.input.fields.help'))
    }
  })
})

describe('withOperation', () => {
  const full = {
    name: 's',
    type: 'operation',
    operation: 'updateRecord',
    set: { a: 'b' },
    connector: { name: 'C', operation: 'o' },
    input: { a: 'b' },
    output: { a: 'b' },
    retry: { attempts: 2 },
    event: 'E',
    entity: 'N',
    fields: { a: 'b' },
    to: [{ user: 'requester' }],
    channels: ['inApp'],
    message: { subject: { textKey: 's' }, body: { textKey: 'b' } },
    open: { page: 'P' },
    next: 'done',
    x: 1,
  }
  const operations = [
    'updateRecord',
    'setVariables',
    'callConnector',
    'raiseEvent',
    'createRecord',
    'notify',
    'package/operation',
  ]

  it.each(operations)('removes exactly the keys that %s forbids', (operation) => {
    const next = withOperation(full, operation)

    const forbidden = forbiddenOperationKeys(operation)
    expect(forbidden.length).toBeGreaterThan(0)
    const expected = Object.fromEntries(Object.entries(full).filter(([key]) => !forbidden.includes(key)))
    expect(next).toEqual({ ...expected, operation })
    expect(next.next).toBe('done')
    expect(next.x).toBe(1)
    expect(Object.keys(next)).toEqual(Object.keys(expected))
  })

  it('removes the keys the schema forbids for each operation', () => {
    const forbidden = schemaOperations.map(({ operation, forbids }) => [operation, forbids])

    expect(forbidden.length).toBeGreaterThan(0)
    for (const [operation, forbids] of forbidden) {
      expect([...forbiddenOperationKeys(operation as string)].sort()).toEqual(forbids)
    }
    expect(forbiddenOperationKeys('updateRecord')).toEqual(
      expect.arrayContaining(['to', 'channels', 'message', 'open']),
    )
    expect(forbiddenOperationKeys('package/operation')).toEqual(
      expect.arrayContaining(['to', 'channels', 'message', 'open']),
    )
    expect(forbiddenOperationKeys('notify')).not.toEqual(expect.arrayContaining(['to']))
  })

  it('removes the notify keys when a notify step switches to another operation and keeps next', () => {
    for (const operation of ['updateRecord', 'callConnector', 'raiseEvent', 'createRecord', 'package/operation']) {
      const next = withOperation({ ...full, operation: 'notify' }, operation)

      for (const key of ['to', 'channels', 'message', 'open']) {
        expect(next).not.toHaveProperty(key)
      }
      expect(next.next).toBe('done')
    }
  })

  it('removes nothing for an operation the schema has no rule for and adds no key', () => {
    expect(withOperation(full, '')).toEqual({ ...full, operation: '' })
    expect(withOperation({ name: 's', type: 'operation' }, 'raiseEvent')).toEqual({
      name: 's',
      type: 'operation',
      operation: 'raiseEvent',
    })
  })

  it('lists the keys an operation forbids that the step has, and all of them for an unknown operation', () => {
    expect(operationJsonOnlyKeys({ operation: 'raiseEvent', set: {}, event: 'E' })).toEqual(['set'])
    expect(operationJsonOnlyKeys({ operation: 'callConnector', set: {}, input: {} })).toEqual(['set'])
    expect(operationJsonOnlyKeys({ operation: 'nope', set: {}, event: 'E' })).toEqual(['set', 'event'])
    expect(operationJsonOnlyKeys({ operation: 'updateRecord', set: {} })).toEqual([])
    expect(operationJsonOnlyKeys({ operation: 'updateRecord', set: {}, to: [] })).toEqual(['to'])
    expect(operationJsonOnlyKeys({ operation: 'notify', to: [], open: {} })).toEqual([])
  })
})

describe('The fields of a step, one to a row', () => {
  it('stacks an operation and its package operation', () => {
    renderEditor()

    const operation = step(3).getByRole('combobox', { name: text('shell.studio.field.process.steps.operation') })
    const row = flexOf(operation)
    expect(isVerticalFlex(row)).toBe(true)
    expect(row.children[0]).toContainElement(operation)
    expect(row.children[1]).toContainElement(
      step(3).getByRole('textbox', { name: text('shell.studio.field.process.steps.packageOperation') }),
    )
  })

  it('stacks the attempts and the backoff of a retry', () => {
    renderEditor()

    const attempts = step(1).getByRole('spinbutton', { name: text('shell.studio.field.process.steps.retry.attempts') })
    const row = flexOf(attempts)
    expect(isVerticalFlex(row)).toBe(true)
    expect(row.children[0]).toContainElement(attempts)
    expect(row.children[1]).toContainElement(
      step(1).getByRole('textbox', { name: text('shell.studio.field.process.steps.retry.backoff') }),
    )
  })
})
