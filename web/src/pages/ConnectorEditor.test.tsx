import { type BoundFunctions, type ByRoleMatcher, type queries, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfigProvider } from 'antd'
import { type ReactNode, useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import oauth2Fixture from '../../../tests/e2e/fixtures/studio-connector-oauth2.json'
import { designTokensFor } from '../platform/designTokens'
import { setAt } from '../platform/jsonPatch'
import { languageName, type StudioBindings, type StudioNames } from '../platform/studio'
import { StudioNamesContext } from '../platform/studioNames'
import { StudioBindingsContext } from '../platform/studioCatalog'
import { TextProvider } from '../platform/TextProvider'
import { LabelTextsContext } from './labelTextsContext'
import { ThemeModeProvider } from '../platform/theme'
import { useThemeMode } from '../platform/themeMode'
import {
  buttonVariant,
  cards,
  chooseOption,
  clearSelect,
  emptyDescription,
  openDropdown,
  optionTexts,
  selectRoot,
  shownDropdown,
} from '../test/antd'
import { platformCatalog, text, type TextKey } from '../test/texts'
import { ConnectorEditor } from './ConnectorEditor'

const connector = {
  id: '409bc638-0aec-4084-ada2-e3baed50057d',
  kind: 'connector',
  name: 'PurchasingSystem',
  formatVersion: 1,
  baseUrl: { binding: 'PurchasingSystemUrl' },
  auth: { type: 'bearer', token: { binding: 'PurchasingSystemToken' } },
  timeout: 'PT30S',
  idempotency: 'Idempotency-Key',
  operations: [
    {
      name: 'createPurchaseOrder',
      method: 'POST',
      path: '/purchase-orders',
      input: [
        { name: 'requestNumber', type: 'text', required: true },
        { name: 'supplierCode', type: 'text' },
      ],
      output: [{ name: 'orderNumber', type: 'text', required: true }],
      lookup: 'findPurchaseOrder',
    },
    {
      name: 'findPurchaseOrder',
      method: 'GET',
      path: '/purchase-orders/by-key/{idempotencyKey}',
      input: [],
      output: [{ name: 'orderNumber', type: 'text', required: true }],
    },
  ],
}

/** The theme root of the shell: an element that carries the mode the provider chose. */
function ThemeRoot({ children }: { children: ReactNode }) {
  return <div data-theme-mode={useThemeMode().mode}>{children}</div>
}

function renderEditor(
  value: Record<string, unknown> = connector,
  onChange = vi.fn(),
  bindings?: StudioBindings,
  readOnly = false,
) {
  render(
    <ThemeModeProvider>
      <ThemeRoot>
        <TextProvider catalogs={[platformCatalog]} development={false}>
          <StudioBindingsContext.Provider value={bindings}>
            <ConfigProvider componentDisabled={readOnly}>
              <ConnectorEditor value={value} onChange={onChange} />
            </ConfigProvider>
          </StudioBindingsContext.Provider>
        </TextProvider>
      </ThemeRoot>
    </ThemeModeProvider>,
  )
  return onChange
}

/** The starter of a connector with the identity of the fixture, as Studio creates it. */
const starter = {
  id: oauth2Fixture.id,
  kind: 'connector',
  name: oauth2Fixture.name,
  formatVersion: 1,
  baseUrl: { binding: '' },
  operations: [{ name: 'checkStock', method: 'GET', path: '/' }],
}

/** Holds the draft as Studio does: each change is applied to it, and `onDraft` gets every new draft. */
function renderStateful(onDraft: (draft: Record<string, unknown>) => void) {
  function Harness() {
    const [draft, setDraft] = useState<Record<string, unknown>>(starter)
    useEffect(() => onDraft(draft), [draft])
    return (
      <ConnectorEditor
        value={draft}
        onChange={(pointer, next) => setDraft((current) => setAt(current, pointer, next) as Record<string, unknown>)}
      />
    )
  }
  render(
    <ThemeModeProvider>
      <TextProvider catalogs={[platformCatalog]} development={false}>
        <Harness />
      </TextProvider>
    </ThemeModeProvider>,
  )
}

/** The label and the help of a connector field's text, in English. */
function texts(path: string) {
  const key = `shell.studio.field.connector.${path}`
  const catalogue: Record<string, string> = platformEnglish
  return { label: catalogue[key], help: catalogue[`${key}.help`] }
}

/** The input with the label of a connector field, which has the field's help as its description. */
function field(path: string, role: ByRoleMatcher = 'textbox', scope: BoundFunctions<typeof queries> = screen) {
  const { label, help } = texts(path)
  const input = scope.getByRole(role, { name: label })
  expect(input).toHaveAccessibleDescription(help)
  return input
}

afterEach(() => localStorage.clear())

describe.each(['light', 'dark'])('ConnectorEditor in %s mode', (mode) => {
  beforeEach(() => localStorage.setItem('axis.themeMode', mode))

  it('renders inside the theme root with the bindings as names and the operations as blocks', () => {
    renderEditor()

    const editor = screen.getByTestId('studio-connector-editor')
    expect(editor.closest(`[data-theme-mode=${mode}]`)).not.toBeNull()
    expect(editor).toBeVisible()
    expect(field('baseUrl')).toBeVisible()
    expect(field('baseUrl')).toHaveValue('PurchasingSystemUrl')
    expect(field('auth.token')).toHaveValue('PurchasingSystemToken')
    expect(field('timeout')).toHaveValue('PT30S')
    expect(field('idempotency')).toHaveValue('Idempotency-Key')
    const first = screen.getByTestId('studio-operation-0')
    expect(first).toBeVisible()
    expect(field('operations.name', 'textbox', within(first))).toHaveValue('createPurchaseOrder')
    expect(field('operations.path', 'textbox', within(first))).toBeVisible()
    const inputs = within(screen.getByTestId('studio-field-/operations/0/input'))
    expect(inputs.getAllByRole('textbox', { name: texts('operations.input.name').label })).toHaveLength(2)
    expect(screen.getByRole('button', { name: text('shell.studio.connector.addOperation') })).toBeVisible()
  })
})

describe('ConnectorEditor', () => {
  it('shows the description after the name, and writes its key', async () => {
    const onChange = renderEditor({ ...connector, description: { textKey: 'connectors.purchasing.description' } })

    const description = screen.getByTestId('studio-field-/description')
    const box = within(description).getByRole('textbox', { name: text('shell.studio.labelKey') })
    expect(box).toHaveValue('connectors.purchasing.description')
    expect(
      screen.getByTestId('studio-field-/name').compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
    expect(
      description.compareDocumentPosition(screen.getByTestId('studio-field-/baseUrl/binding')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)

    await userEvent.type(box, 'x')
    expect(onChange).toHaveBeenLastCalledWith('/description/textKey', 'connectors.purchasing.descriptionx')
  })

  it('shows only a binding name, never a value, whatever else the file holds', () => {
    renderEditor({ ...connector, baseUrl: { binding: 'PurchasingSystemUrl', value: 'https://secret.example' } })

    expect(screen.queryByDisplayValue('https://secret.example')).not.toBeInTheDocument()
    expect(field('baseUrl')).toHaveValue('PurchasingSystemUrl')
  })

  it('edits a binding by its name at the binding pointer', async () => {
    const onChange = renderEditor()

    await userEvent.type(field('baseUrl'), 'X')
    expect(onChange).toHaveBeenLastCalledWith('/baseUrl/binding', 'PurchasingSystemUrlX')
  })

  it('removes the timeout key when it is cleared and the auth when its type is cleared', async () => {
    const onChange = renderEditor()

    await userEvent.clear(field('timeout'))
    expect(onChange).toHaveBeenLastCalledWith('/timeout', undefined)

    await clearSelect(selectRoot(field('auth.type', 'combobox')))
    expect(onChange).toHaveBeenLastCalledWith('/auth', undefined)
  })

  it('drops the keys the new auth type forbids and sets the keys it requires', async () => {
    const onChange = renderEditor()

    await userEvent.click(field('auth.type', 'combobox'))
    await userEvent.click(await screen.findByTitle('header'))

    expect(onChange.mock.calls).toEqual([
      ['/auth/type', 'header'],
      ['/auth/token', undefined],
      ['/auth/tokenUrl', undefined],
      ['/auth/clientId', undefined],
      ['/auth/clientSecret', undefined],
      ['/auth/scope', undefined],
      ['/auth/audience', undefined],
      ['/auth/name', ''],
      ['/auth/value', { binding: '' }],
    ])
  })

  it('sets a whole auth object when the connector has none', async () => {
    const { auth: _auth, ...withoutAuth } = connector
    const onChange = renderEditor(withoutAuth)

    await userEvent.click(field('auth.type', 'combobox'))
    await userEvent.click(await screen.findByTitle('bearer'))

    expect(onChange).toHaveBeenLastCalledWith('/auth', { type: 'bearer', token: { binding: '' } })
  })

  it('adds an operation after the others and removes one by its index', async () => {
    const onChange = renderEditor()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.connector.addOperation') }))
    expect(onChange).toHaveBeenLastCalledWith('/operations', [
      ...connector.operations,
      { name: '', method: 'POST', path: '/' },
    ])

    const operation = within(screen.getByTestId('studio-operation-1'))
    expect(operation.queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
    await userEvent.click(operation.getByRole('button', { name: text('shell.studio.connector.removeOperation') }))
    expect(onChange).toHaveBeenLastCalledWith('/operations/1', undefined)
  })

  it('adds and removes an input row and an output row', async () => {
    const onChange = renderEditor()
    const first = within(screen.getByTestId('studio-operation-0'))

    await userEvent.click(first.getByRole('button', { name: text('shell.studio.connector.addInput') }))
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/input', [
      ...connector.operations[0].input,
      { name: '', type: 'text' },
    ])
    await userEvent.click(first.getByRole('button', { name: text('shell.studio.connector.addOutput') }))
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/output', [
      ...connector.operations[0].output,
      { name: '', type: 'text' },
    ])

    const row = within(screen.getByTestId('studio-field-/operations/0/input/1'))
    await userEvent.click(row.getByRole('button', { name: text('shell.studio.connector.removeField') }))
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/input/1', undefined)
  })

  it('puts Add input on its title row and each input row with its Delete as the trash icon', () => {
    renderEditor()
    const input = within(screen.getByTestId('studio-field-/operations/0/input'))
    const add = input.getByRole('button', { name: text('shell.studio.connector.addInput') })

    expect(add.closest('legend')).not.toBeNull()
    expect(buttonVariant(add)).toBe('outlined')
    const row = within(screen.getByTestId('studio-field-/operations/0/input/0'))
    const remove = row.getByRole('button', { name: text('shell.studio.connector.removeField') })
    expect(remove).toBeVisible()
    expect(remove.querySelector('.anticon-delete')).not.toBeNull()
    expect(row.queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
  })

  it('shows no Add, no operation menu and no row menu while the editor is read-only', () => {
    renderEditor(connector, vi.fn(), undefined, true)

    expect(screen.queryByRole('button', { name: text('shell.studio.connector.addOperation') })).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.studio.connector.addInput') })).toBeNull()
    expect(screen.queryByRole('button', { name: text('shell.studio.connector.addOutput') })).toBeNull()
    expect(screen.queryAllByRole('button', { name: text('shell.table.rowActions') })).toHaveLength(0)
    expect(screen.queryAllByRole('button', { name: text('shell.studio.connector.removeOperation') })).toHaveLength(0)
    expect(screen.queryAllByRole('button', { name: text('shell.studio.connector.removeField') })).toHaveLength(0)
  })

  it('edits a field row by name, type and required', async () => {
    const onChange = renderEditor()
    const row = within(screen.getByTestId('studio-field-/operations/0/input/1'))

    await userEvent.type(field('operations.input.name', 'textbox', row), 'X')
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/input/1/name', 'supplierCodeX')
    await userEvent.click(field('operations.input.required', 'checkbox', row))
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/input/1/required', true)
  })

  it('draws the Required box of a field by the shared checkbox field and ticks it through its path', async () => {
    const onChange = renderEditor()
    const input = within(screen.getByTestId('studio-field-/operations/0/input/0'))

    const box = field('operations.input.required', 'checkbox', input)

    expect(box).toBeChecked()
    expect(box).toHaveAccessibleName(texts('operations.input.required').label)
    await userEvent.click(box)
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/input/0/required', false)
    await userEvent.click(
      field('operations.input.required', 'checkbox', within(screen.getByTestId('studio-field-/operations/0/input/1'))),
    )
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/input/1/required', true)
  })

  it('writes the first input Required box as true when it starts unticked', async () => {
    const onChange = renderEditor({
      ...connector,
      operations: [{ name: 'a', method: 'POST', path: '/', input: [{ name: 'x', type: 'text' }] }],
    })

    await userEvent.click(
      field('operations.input.required', 'checkbox', within(screen.getByTestId('studio-field-/operations/0/input/0'))),
    )

    expect(onChange).toHaveBeenLastCalledWith('/operations/0/input/0/required', true)
  })

  it('marks the keys the schema requires with * and aria-required', () => {
    renderEditor()
    const operation = within(screen.getByTestId('studio-operation-0'))
    const row = within(screen.getByTestId('studio-field-/operations/0/input/0'))

    for (const input of [
      field('name', 'textbox', within(screen.getByTestId('studio-field-/name'))),
      field('baseUrl'),
      field('auth.token'),
      field('operations.name', 'textbox', operation),
      field('operations.method', 'combobox', operation),
      field('operations.path', 'textbox', operation),
      field('operations.input.name', 'textbox', row),
      field('operations.input.type', 'combobox', row),
    ]) {
      expect(input).toHaveAttribute('aria-required', 'true')
    }
    expect(within(screen.getByTestId('studio-field-/name')).getByText('*')).toBeInTheDocument()
    expect(within(screen.getByTestId('studio-field-/operations/0/name')).getByText('*')).toBeInTheDocument()
  })

  it('marks no optional key required, nor the Required box, nor the auth type', () => {
    renderEditor()
    const row = within(screen.getByTestId('studio-field-/operations/0/input/0'))

    for (const input of [
      field('timeout'),
      field('idempotency'),
      field('auth.type', 'combobox'),
      field('operations.lookup', 'combobox', within(screen.getByTestId('studio-operation-0'))),
      field('operations.input.required', 'checkbox', row),
      field('operations.input.in', 'combobox', row),
    ]) {
      expect(input).not.toHaveAttribute('aria-required')
    }
    expect(within(screen.getByTestId('studio-field-/timeout')).queryByText('*')).not.toBeInTheDocument()
    expect(within(screen.getByTestId('studio-field-/auth/type')).queryByText('*')).not.toBeInTheDocument()
    expect(within(screen.getByTestId('studio-field-/operations/0/input/0/required')).queryByText('*')).toBeNull()
  })

  it('offers only the other operations as a lookup', async () => {
    renderEditor()

    await userEvent.click(within(screen.getByTestId('studio-field-/operations/0/lookup')).getByRole('combobox'))
    const options = optionTexts()
    expect(options).toEqual(['findPurchaseOrder'])
  })

  it('keeps the rows of a GET with input and says that a GET sends no body', () => {
    const operations = [{ name: 'find', method: 'GET', path: '/x', input: [{ name: 'a', type: 'text' }] }]
    renderEditor({ ...connector, operations })

    const inputs = within(screen.getByTestId('studio-field-/operations/0/input'))
    expect(field('operations.input.name', 'textbox', inputs)).toHaveValue('a')
    expect(screen.getByTestId('studio-connector-get-no-input')).toBeVisible()
  })

  it('shows the GET warning as a block line in warningText after the input rows', () => {
    const operations = [{ name: 'find', method: 'GET', path: '/x', input: [{ name: 'a', type: 'text' }] }]
    renderEditor({ ...connector, operations })

    const rows = screen.getByTestId('studio-field-/operations/0/input')
    const warning = screen.getByTestId('studio-connector-get-no-input')
    expect(warning.tagName).toBe('DIV')
    expect(warning).toHaveTextContent(text('shell.studio.connector.getNoInput'))
    expect(warning).toHaveStyle({ color: designTokensFor('light').colour.warningText })
    expect(rows.compareDocumentPosition(warning) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('does not say that a GET sends no body when its rows all go in the path, the query or a header', () => {
    const operations = [
      {
        name: 'find',
        method: 'GET',
        path: '/x/{a}',
        input: [
          { name: 'a', type: 'text', required: true, in: 'path' },
          { name: 'b', type: 'text', in: 'query' },
        ],
      },
    ]
    renderEditor({ ...connector, operations })

    const inputs = within(screen.getByTestId('studio-field-/operations/0/input'))
    expect(inputs.getAllByRole('textbox', { name: texts('operations.input.name').label })).toHaveLength(2)
    expect(screen.queryByTestId('studio-connector-get-no-input')).toBeNull()
  })

  it('shows the secret binding and the header name of a header auth', () => {
    renderEditor({ ...connector, auth: { type: 'header', name: 'X-Api-Key', value: { binding: 'ApiKey' } } })

    expect(field('auth.name')).toHaveValue('X-Api-Key')
    expect(field('auth.value')).toHaveValue('ApiKey')
  })

  it('builds an oauth2 connector with path, query, nested list and source in the form controls', async () => {
    let latest: Record<string, unknown> = starter
    renderStateful((draft) => {
      latest = draft
    })
    const user = userEvent.setup()

    await user.type(field('baseUrl'), 'PurchasingSystemUrl')
    await chooseOption('oauth2', screen.getByTestId('studio-field-/auth/type'))
    await user.type(field('auth.tokenUrl'), 'PurchasingSystemTokenUrl')
    await user.type(field('auth.clientId'), 'PurchasingSystemClientId')
    await user.type(field('auth.clientSecret'), 'PurchasingSystemClientSecret')
    await user.type(field('auth.scope'), 'shipments.write')
    expect(field('auth.audience')).toHaveValue('')

    const operation = within(screen.getByTestId('studio-operation-0'))
    await user.clear(field('operations.name', 'textbox', operation))
    await user.type(field('operations.name', 'textbox', operation), 'createShipment')
    await chooseOption('POST', screen.getByTestId('studio-field-/operations/0/method'))
    await user.clear(field('operations.path', 'textbox', operation))
    await user.type(field('operations.path', 'textbox', operation), '/warehouses/{{warehouse}/shipments')

    for (let index = 0; index < 3; index++) {
      await user.click(operation.getByRole('button', { name: text('shell.studio.connector.addInput') }))
    }
    const row = (index: number) => `studio-field-/operations/0/input/${index}`
    const warehouse = within(screen.getByTestId(row(0)))
    await user.type(field('operations.input.name', 'textbox', warehouse), 'warehouse')
    await chooseOption('path', screen.getByTestId(`${row(0)}/in`))
    await user.click(field('operations.input.required', 'checkbox', warehouse))

    const dryRun = within(screen.getByTestId(row(1)))
    await user.type(field('operations.input.name', 'textbox', dryRun), 'dryRun')
    await chooseOption('boolean', screen.getByTestId(`${row(1)}/type`))
    await chooseOption('query', screen.getByTestId(`${row(1)}/in`))

    await user.type(field('operations.input.name', 'textbox', within(screen.getByTestId(`${row(2)}/name`))), 'lines')
    await chooseOption('list', screen.getByTestId(`${row(2)}/type`))
    expect(screen.queryByTestId(`${row(2)}/in`)).toBeNull()
    const sku = within(screen.getByTestId(`${row(2)}/fields/0`))
    await user.type(field('operations.input.fields.name', 'textbox', sku), 'sku')
    await user.click(field('operations.input.fields.required', 'checkbox', sku))
    await user.click(
      within(screen.getByTestId(row(2))).getByRole('button', { name: text('shell.studio.connector.addNestedField') }),
    )
    const quantity = within(screen.getByTestId(`${row(2)}/fields/1`))
    await user.type(field('operations.input.fields.name', 'textbox', quantity), 'quantity')
    await chooseOption('integer', screen.getByTestId(`${row(2)}/fields/1/type`))
    await user.click(field('operations.input.fields.required', 'checkbox', quantity))

    await user.click(operation.getByRole('button', { name: text('shell.studio.connector.addOutput') }))
    const output = within(screen.getByTestId('studio-field-/operations/0/output/0'))
    await user.type(field('operations.output.name', 'textbox', output), 'trackingNumber')
    await user.type(field('operations.output.source', 'textbox', output), '/shipment/tracking/number')

    expect(latest).toEqual(oauth2Fixture)
  }, 30000)

  it('swaps the keys of oauth2 and bearer both ways', async () => {
    const onChange = renderEditor({ ...connector, auth: oauth2Fixture.auth })

    await userEvent.click(field('auth.type', 'combobox'))
    await userEvent.click(await screen.findByTitle('bearer'))
    expect(onChange.mock.calls).toEqual([
      ['/auth/type', 'bearer'],
      ['/auth/name', undefined],
      ['/auth/value', undefined],
      ['/auth/tokenUrl', undefined],
      ['/auth/clientId', undefined],
      ['/auth/clientSecret', undefined],
      ['/auth/scope', undefined],
      ['/auth/audience', undefined],
      ['/auth/token', { binding: '' }],
    ])
  })

  it('adds the oauth2 bindings and removes the bearer token when the type becomes oauth2', async () => {
    const onChange = renderEditor()

    await userEvent.click(field('auth.type', 'combobox'))
    await userEvent.click(await screen.findByTitle('oauth2'))
    expect(onChange.mock.calls).toEqual([
      ['/auth/type', 'oauth2'],
      ['/auth/token', undefined],
      ['/auth/name', undefined],
      ['/auth/value', undefined],
      ['/auth/tokenUrl', { binding: '' }],
      ['/auth/clientId', { binding: '' }],
      ['/auth/clientSecret', { binding: '' }],
    ])
  })

  it("lists only the tenant's URL bindings for the base URL, and its secret bindings for the token", async () => {
    const bindings = { url: ['ShopUrl', 'ShopTokenUrl'], secret: ['ShopToken'], storage: ['ShopFiles'] }
    const onChange = renderEditor(
      { ...connector, baseUrl: { binding: 'ShopUrl' }, auth: { type: 'bearer', token: { binding: 'ShopToken' } } },
      vi.fn(),
      bindings,
    )

    expect(screen.queryByRole('textbox', { name: texts('baseUrl').label })).toBeNull()
    await userEvent.click(field('baseUrl', 'combobox'))
    expect(optionTexts(await openDropdown())).toEqual(['ShopUrl', 'ShopTokenUrl'])
    await chooseOption('ShopTokenUrl')
    expect(onChange).toHaveBeenLastCalledWith('/baseUrl/binding', 'ShopTokenUrl')
    expect(screen.queryByTestId('studio-tenant-binding-missing')).toBeNull()

    await userEvent.click(field('auth.token', 'combobox'))
    expect(optionTexts(await openDropdown('ShopToken'))).toEqual(['ShopToken'])
  })

  it('removes the scope key when the box is cleared', async () => {
    const onChange = renderEditor({ ...connector, auth: oauth2Fixture.auth })

    expect(field('auth.tokenUrl')).toHaveValue('PurchasingSystemTokenUrl')
    expect(field('auth.clientId')).toHaveValue('PurchasingSystemClientId')
    expect(screen.queryByRole('textbox', { name: texts('auth.token').label })).toBeNull()
    await userEvent.clear(field('auth.scope'))
    expect(onChange).toHaveBeenLastCalledWith('/auth/scope', undefined)
  })

  it('shows body for an input without in, and removes the key when body is chosen', async () => {
    const operations = [
      {
        name: 'find',
        method: 'POST',
        path: '/x',
        input: [
          { name: 'a', type: 'text' },
          { name: 'b', type: 'text', in: 'query' },
        ],
      },
    ]
    const onChange = renderEditor({ ...connector, operations })

    const placements = screen.getAllByRole('combobox', { name: texts('operations.input.in').label })
    expect(placements).toHaveLength(2)
    expect(within(screen.getByTestId('studio-field-/operations/0/input/0/in')).getByTitle('body')).toBeVisible()
    expect(within(screen.getByTestId('studio-field-/operations/0/input/1/in')).getByTitle('query')).toBeVisible()

    await chooseOption('body', screen.getByTestId('studio-field-/operations/0/input/1/in'))
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/input/1/in', undefined)
    await chooseOption('header', screen.getByTestId('studio-field-/operations/0/input/0/in'))
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/input/0/in', 'header')
  })

  it('adds fields and removes in when an input becomes a list, and removes fields when it becomes text again', async () => {
    const operations = [{ name: 'find', method: 'POST', path: '/x', input: [{ name: 'a', type: 'text', in: 'query' }] }]
    const onChange = renderEditor({ ...connector, operations })

    await chooseOption('list', screen.getByTestId('studio-field-/operations/0/input/0/type'))
    expect(onChange.mock.calls).toEqual([
      ['/operations/0/input/0/type', 'list'],
      ['/operations/0/input/0/in', undefined],
      ['/operations/0/input/0/fields', [{ name: '', type: 'text' }]],
    ])
  })

  it('removes fields when a list input becomes a scalar type', async () => {
    const operations = [
      {
        name: 'find',
        method: 'POST',
        path: '/x',
        input: [{ name: 'lines', type: 'list', fields: [{ name: 'sku', type: 'text' }] }],
      },
    ]
    const onChange = renderEditor({ ...connector, operations })

    expect(screen.queryByRole('combobox', { name: texts('operations.input.in').label })).toBeNull()
    const nested = within(screen.getByTestId('studio-field-/operations/0/input/0/fields'))
    expect(field('operations.input.fields.name', 'textbox', nested)).toHaveValue('sku')
    await chooseOption('text', screen.getByTestId('studio-field-/operations/0/input/0/type'))
    expect(onChange.mock.calls).toEqual([
      ['/operations/0/input/0/type', 'text'],
      ['/operations/0/input/0/fields', undefined],
    ])
  })

  it('adds, edits and removes a nested field', async () => {
    const operations = [
      {
        name: 'find',
        method: 'POST',
        path: '/x',
        input: [{ name: 'lines', type: 'list', fields: [{ name: 'sku', type: 'text' }] }],
      },
    ]
    const onChange = renderEditor({ ...connector, operations })

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.connector.addNestedField') }))
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/input/0/fields', [
      { name: 'sku', type: 'text' },
      { name: '', type: 'text' },
    ])
    const nested = within(screen.getByTestId('studio-field-/operations/0/input/0/fields/0'))
    await userEvent.click(field('operations.input.fields.required', 'checkbox', nested))
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/input/0/fields/0/required', true)
    await userEvent.click(nested.getByRole('button', { name: text('shell.studio.connector.removeField') }))
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/input/0/fields/0', undefined)
  })

  it('offers object and list in a nested row only down to the fourth level', async () => {
    const level5 = { name: 'leaf', type: 'text' }
    const level4 = { name: 'deep', type: 'object', fields: [level5] }
    const level3 = { name: 'inner', type: 'list', fields: [level4] }
    const level2 = { name: 'mid', type: 'object', fields: [level3] }
    const operations = [
      { name: 'find', method: 'POST', path: '/x', input: [{ name: 'top', type: 'list', fields: [level2] }] },
    ]
    renderEditor({ ...connector, operations })
    const level4Row = 'studio-field-/operations/0/input/0/fields/0/fields/0/fields/0'

    await userEvent.click(within(screen.getByTestId(`${level4Row}/type`)).getByRole('combobox'))
    expect(optionTexts(shownDropdown()!)).toContain('object')
    expect(optionTexts(shownDropdown()!)).toContain('list')
    await userEvent.keyboard('{Escape}')

    await userEvent.click(within(screen.getByTestId(`${level4Row}/fields/0/type`)).getByRole('combobox'))
    expect(optionTexts(shownDropdown()!)).toEqual(['text', 'integer', 'decimal', 'boolean', 'date', 'date-time'])
  })

  it('offers object and list in a nested row at the third level', async () => {
    const level3 = { name: 'inner', type: 'text' }
    const level2 = { name: 'mid', type: 'object', fields: [level3] }
    const operations = [
      { name: 'find', method: 'POST', path: '/x', input: [{ name: 'top', type: 'list', fields: [level2] }] },
    ]
    renderEditor({ ...connector, operations })

    await userEvent.click(
      within(screen.getByTestId('studio-field-/operations/0/input/0/fields/0/fields/0/type')).getByRole('combobox'),
    )
    expect(optionTexts(shownDropdown()!)).toContain('list')
  })

  it('sets an output source from its box', async () => {
    const onChange = renderEditor()
    const output = within(screen.getByTestId('studio-field-/operations/0/output/0'))

    await userEvent.type(field('operations.output.source', 'textbox', output), 'x')
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/output/0/source', 'x')
  })

  it('removes the source key of an output when its box is cleared', async () => {
    const operations = [
      { name: 'find', method: 'GET', path: '/x', output: [{ name: 'n', type: 'text', source: '/a/b' }] },
    ]
    const onChange = renderEditor({ ...connector, operations })

    expect(field('operations.output.source')).toHaveValue('/a/b')
    expect(screen.queryByRole('combobox', { name: texts('operations.input.in').label })).toBeNull()
    await userEvent.clear(field('operations.output.source'))
    expect(onChange).toHaveBeenLastCalledWith('/operations/0/output/0/source', undefined)
  })

  it('says in one line that there are no operations yet', () => {
    renderEditor({ ...connector, operations: [] })

    expect(
      emptyDescription(text('shell.studio.connector.noOperations'), screen.getByTestId('studio-field-/operations')),
    ).toBeVisible()
  })

  it('says in one line that an operation has no input or output yet', () => {
    renderEditor({ ...connector, operations: [{ name: 'a', method: 'POST', path: '/' }] })

    expect(
      emptyDescription(text('shell.studio.connector.noInput'), screen.getByTestId('studio-field-/operations/0/input')),
    ).toBeVisible()
    expect(
      emptyDescription(
        text('shell.studio.connector.noOutput'),
        screen.getByTestId('studio-field-/operations/0/output'),
      ),
    ).toBeVisible()
  })

  it('says in one line that a nested field list has no fields yet', () => {
    renderEditor({
      ...connector,
      operations: [{ name: 'a', method: 'POST', path: '/', input: [{ name: 'x', type: 'object', fields: [] }] }],
    })

    expect(
      emptyDescription(
        text('shell.studio.connector.noNestedFields'),
        screen.getByTestId('studio-field-/operations/0/input/0/fields'),
      ),
    ).toBeVisible()
  })

  describe('draws every field through AxisField with its label and help', () => {
    const operations = [
      {
        name: 'find',
        method: 'POST',
        path: '/x',
        input: [
          { name: 'a', type: 'text' },
          { name: 'lines', type: 'list', fields: [{ name: 'sku', type: 'text' }] },
        ],
        output: [{ name: 'n', type: 'text' }],
      },
      { name: 'other', method: 'GET', path: '/y' },
    ]
    const common: [string, string, ByRoleMatcher][] = [
      ['name', '/name', 'textbox'],
      ['baseUrl', '/baseUrl/binding', 'textbox'],
      ['timeout', '/timeout', 'textbox'],
      ['idempotency', '/idempotency', 'textbox'],
      ['auth.type', '/auth/type', 'combobox'],
      ['operations.name', '/operations/0/name', 'textbox'],
      ['operations.method', '/operations/0/method', 'combobox'],
      ['operations.path', '/operations/0/path', 'textbox'],
      ['operations.lookup', '/operations/0/lookup', 'combobox'],
      ['operations.input.name', '/operations/0/input/0/name', 'textbox'],
      ['operations.input.type', '/operations/0/input/0/type', 'combobox'],
      ['operations.input.in', '/operations/0/input/0/in', 'combobox'],
      ['operations.input.required', '/operations/0/input/0/required', 'checkbox'],
      ['operations.input.fields.name', '/operations/0/input/1/fields/0/name', 'textbox'],
      ['operations.input.fields.type', '/operations/0/input/1/fields/0/type', 'combobox'],
      ['operations.input.fields.required', '/operations/0/input/1/fields/0/required', 'checkbox'],
      ['operations.output.name', '/operations/0/output/0/name', 'textbox'],
      ['operations.output.type', '/operations/0/output/0/type', 'combobox'],
      ['operations.output.required', '/operations/0/output/0/required', 'checkbox'],
      ['operations.output.source', '/operations/0/output/0/source', 'textbox'],
    ]
    const groups: [string, string][] = [
      ['description', '/description'],
      ['operations.input', '/operations/0/input'],
      ['operations.input.fields', '/operations/0/input/1/fields'],
      ['operations.output', '/operations/0/output'],
    ]
    const variants: { auth: Record<string, unknown>; fields: [string, string, ByRoleMatcher][] }[] = [
      { auth: { type: 'bearer', token: { binding: 'T' } }, fields: [['auth.token', '/auth/token/binding', 'textbox']] },
      {
        auth: { type: 'header', name: 'X-Api-Key', value: { binding: 'K' } },
        fields: [
          ['auth.name', '/auth/name', 'textbox'],
          ['auth.value', '/auth/value/binding', 'textbox'],
        ],
      },
      {
        auth: oauth2Fixture.auth,
        fields: [
          ['auth.tokenUrl', '/auth/tokenUrl/binding', 'textbox'],
          ['auth.clientId', '/auth/clientId/binding', 'textbox'],
          ['auth.clientSecret', '/auth/clientSecret/binding', 'textbox'],
          ['auth.scope', '/auth/scope', 'textbox'],
          ['auth.audience', '/auth/audience', 'textbox'],
        ],
      },
    ]

    it.each(variants)('finds each field of the $auth.type auth and of the rest', ({ auth, fields }) => {
      renderEditor({ ...connector, description: { textKey: 'k' }, auth, operations })

      for (const [path, pointer, role] of [...common, ...fields]) {
        field(path, role, within(screen.getByTestId(`studio-field-${pointer}`)))
      }
      for (const [path, pointer] of groups) {
        const { label, help } = texts(path)
        const group = within(screen.getByTestId(`studio-field-${pointer}`)).getAllByRole('group', { name: label })[0]
        expect(group).toHaveAccessibleDescription(help)
      }
    })
  })

  it('lays the editor out in the General, Service, Authentication and Operations sections', () => {
    renderEditor()

    const sections = [
      ...screen.getByTestId('studio-connector-editor').querySelectorAll('[data-testid^="studio-section-"]'),
    ]
    expect(sections.map((section) => section.getAttribute('data-testid'))).toEqual([
      'studio-section-general',
      'studio-section-service',
      'studio-section-auth',
      'studio-section-operations',
    ])
    for (const name of ['general', 'service', 'auth', 'operations']) {
      const prefix = `shell.studio.section.connector.${name}`
      const section = within(screen.getByTestId(`studio-section-${name}`))
      expect(section.getByRole('heading', { name: text(prefix as TextKey) })).toBeVisible()
      expect(section.getByText(text(`${prefix}.line` as TextKey))).toBeVisible()
    }
    expect(
      within(screen.getByTestId('studio-section-operations')).getByRole('button', {
        name: text('shell.studio.connector.addOperation'),
      }),
    ).toBeVisible()
    expect(
      within(screen.getByTestId('studio-section-general')).queryByRole('button', {
        name: text('shell.studio.connector.addOperation'),
      }),
    ).toBeNull()
  })

  it('has no separate line under a binding, because its help says it all', () => {
    renderEditor()

    expect(screen.queryByText(/Only the name is stored/)).toBeNull()
    expect(field('baseUrl')).toHaveAccessibleDescription(texts('baseUrl').help)
  })
})

describe('ConnectorEditor blocks', () => {
  const rule = `1px solid ${designTokensFor('light').colour.borderSubtle}`
  /** The title row of a block: the first child of its section, which the rule sits under. */
  const titleRowOf = (block: HTMLElement) =>
    within(block).getByRole('heading', { level: 3 }).closest('section')!.firstElementChild as HTMLElement

  it('draws each operation as a block whose title row holds its name or Operation N and Delete operation', () => {
    renderEditor({
      ...connector,
      operations: [connector.operations[0], { name: '', method: 'GET', path: '/items' }],
    })

    expect(cards()).toEqual([])
    const first = screen.getByTestId('studio-operation-0')
    const second = screen.getByTestId('studio-operation-1')
    expect(within(first).getByRole('heading', { level: 3, name: 'createPurchaseOrder' })).toBeInTheDocument()
    expect(
      within(second).getByRole('heading', { level: 3, name: text('shell.studio.connector.operation', { number: 2 }) }),
    ).toBeInTheDocument()
    expect(titleRowOf(first)).toHaveStyle({ borderBottom: rule })
    expect(titleRowOf(second)).toHaveStyle({ borderBottom: rule })
    expect(first.previousElementSibling).toBeNull()
    expect(second.previousElementSibling).toHaveAttribute('role', 'separator')
    expect(
      within(titleRowOf(second)).getByRole('button', { name: text('shell.studio.connector.removeOperation') }),
    ).toBeInTheDocument()
  })

  it('leaves the method and auth type selects as wide as their fields, with no minimum width of their own', () => {
    renderEditor()

    const selects = [
      within(screen.getByTestId('studio-field-/operations/0/method')).getByRole('combobox'),
      within(screen.getByTestId('studio-field-/auth/type')).getByRole('combobox'),
    ]
    for (const select of selects) {
      const root = selectRoot(select)
      expect(root).toHaveStyle({ width: '100%' })
      expect(root.style.minWidth).toBe('')
    }
  })
})

describe('ConnectorEditor long texts', () => {
  it('draws the description as a growing text area in the label context', () => {
    const labelContext = {
      application: 'Shop',
      file: 'connectors/purchasing.json',
      name: 'Purchasing',
      saved: {},
      texts: {},
      onTextsChange: vi.fn(),
    }
    render(
      <ThemeModeProvider>
        <ThemeRoot>
          <TextProvider catalogs={[platformCatalog]} development={false}>
            <StudioNamesContext.Provider value={{ locales: ['en'], texts: [] } as unknown as StudioNames}>
              <LabelTextsContext.Provider value={labelContext}>
                <ConnectorEditor
                  value={{ ...connector, description: { textKey: 'connectors.purchasing.description' } }}
                  onChange={vi.fn()}
                />
              </LabelTextsContext.Provider>
            </StudioNamesContext.Provider>
          </TextProvider>
        </ThemeRoot>
      </ThemeModeProvider>,
    )

    const box = within(screen.getByTestId('studio-field-/description')).getByRole('textbox', {
      name: languageName('en', 'en'),
    })
    expect(box.tagName).toBe('TEXTAREA')
  })
})
