import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useState, type ComponentProps } from 'react'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import { designTokensFor } from '../platform/designTokens'
import { setAt } from '../platform/jsonPatch'
import { policyKeyedLists } from '../platform/layerMarks'
import {
  languageName,
  type StudioBindings,
  type StudioCatalog,
  type StudioFolderRelaxedPoint,
  type StudioNames,
} from '../platform/studio'
import { StudioBindingsContext, StudioCatalogContext, StudioRelaxedContext } from '../platform/studioCatalog'
import { StudioNamesContext } from '../platform/studioNames'
import { loadKindSchema, resolveSchema, type JsonSchema } from '../platform/studioSchemas'
import { ShellAsideHost } from '../test/shellAsideHost'
import { TextProvider } from '../platform/TextProvider'
import { ThemeModeProvider } from '../platform/theme'
import {
  buttonColor,
  buttonVariant,
  chooseOption,
  clearSelect,
  emptyDescription,
  openDropdown,
  optionTexts,
  selectRoot,
} from '../test/antd'
import { LabelTextsContext } from './labelTextsContext'
import { SchemaForm, type ChangeHandler } from './SchemaForm'
import { platformCatalog, text } from '../test/texts'

const english: Record<string, string> = platformEnglish
const vietnamese: Record<string, string> = platformVietnamese

const names = {
  locales: ['en', 'vi'],
  entities: [],
  dataSources: [],
  processes: [],
  rules: [],
  connectors: [],
  events: [],
  roles: [],
  sequences: [],
  forms: [],
  pages: [],
  texts: [],
} as unknown as StudioNames

const labelContext = {
  application: 'Shop',
  file: 'roles/approver.json',
  name: 'Approver',
  saved: {},
  texts: {},
  onTextsChange: vi.fn(),
}

/**
 * The kinds that SchemaForm draws, with the root properties that the field-text tests leave out because a dedicated
 * editor draws them with texts of its own, such as StudioEditor's processSchema, siteSchema, endpointSchema and
 * formSchema memos and ProcessEditor's withoutSubject. The list does not name every property a dedicated editor draws.
 */
const formKinds: Record<string, string[]> = {
  application: [],
  role: [],
  policy: [],
  rule: [],
  sequence: [],
  event: [],
  trigger: [],
  dataSource: [],
  webhook: [],
  migration: [],
  seed: [],
  site: ['signIn'],
  endpoint: ['event'],
  form: ['steps'],
  process: ['entity', 'parameters', 'variables', 'start', 'steps'],
}
const hiddenRootProperties = ['id', 'kind', 'formatVersion']

/** The main action of an item's side panel: Done, or Add <item> for a new item, as the panel's title says. */
function doneOf(panel: HTMLElement): HTMLElement {
  const title = panel.getAttribute('aria-label') ?? ''
  return within(panel).getByRole('button', { name: title.startsWith('Add ') ? title : text('shell.sidePanel.done') })
}

function renderForm(
  schema: JsonSchema,
  value: Record<string, unknown>,
  onChange: ChangeHandler = vi.fn(),
  extra: Partial<ComponentProps<typeof SchemaForm>> & {
    names?: StudioNames
    catalog?: StudioCatalog
    bindings?: StudioBindings
    relaxed?: StudioFolderRelaxedPoint[]
    /** The history of the data router that holds the form, so a test starts at an address with an open item. */
    entries?: string[]
  } = {},
) {
  const { names: shownNames = names, catalog, bindings, relaxed, entries = ['/studio?app=Shop'], ...formProps } = extra
  const element = (
    <ThemeModeProvider>
      <TextProvider catalogs={[platformCatalog]} development={false}>
        <StudioNamesContext.Provider value={shownNames}>
          <StudioCatalogContext.Provider value={catalog}>
            <StudioBindingsContext.Provider value={bindings}>
              <StudioRelaxedContext.Provider value={relaxed && { application: 'Shop', points: relaxed }}>
                <LabelTextsContext.Provider value={labelContext}>
                  <SchemaForm schema={schema} value={value} onChange={onChange} {...formProps} />
                </LabelTextsContext.Provider>
              </StudioRelaxedContext.Provider>
            </StudioBindingsContext.Provider>
          </StudioCatalogContext.Provider>
        </StudioNamesContext.Provider>
      </TextProvider>
    </ThemeModeProvider>
  )
  const router = createMemoryRouter([{ path: '*', element }], {
    initialEntries: entries,
    initialIndex: entries.length - 1,
  })
  render(
    <ShellAsideHost>
      <RouterProvider router={router} />
    </ShellAsideHost>,
  )
  return router
}

/** The missing `.help` of each field text in a catalogue. */
function missingHelp(catalogue: Record<string, string>): string[] {
  return Object.keys(catalogue).filter(
    (key) => key.startsWith('shell.studio.field.') && !key.endsWith('.help') && catalogue[`${key}.help`] === undefined,
  )
}

/** The paths of a schema's fields, through nested objects and list items, stopping at labels and maps. */
function fieldPaths(node: JsonSchema, root: JsonSchema, prefix: string[]): string[] {
  return Object.entries(resolveSchema(node, root).properties ?? {}).flatMap(([name, child]) => {
    if (prefix.length === 0 && hiddenRootProperties.includes(name)) {
      return []
    }
    const path = [...prefix, name]
    const schema = resolveSchema(child, root)
    if (Object.keys(schema.properties ?? {}).join() === 'textKey') {
      return [path.join('.')]
    }
    const item = schema.type === 'array' && schema.items !== undefined ? resolveSchema(schema.items, root) : schema
    const nested = item.type === 'object' && item.properties !== undefined ? fieldPaths(item, root, path) : []
    return [path.join('.'), ...nested]
  })
}

/** The paths of the lists of objects that SchemaForm draws as tables: not inside a list item, and not lists of labels. */
function objectListPaths(node: JsonSchema, root: JsonSchema, prefix: string[]): string[] {
  return Object.entries(resolveSchema(node, root).properties ?? {}).flatMap(([name, child]) => {
    if (prefix.length === 0 && hiddenRootProperties.includes(name)) {
      return []
    }
    const path = [...prefix, name]
    const schema = resolveSchema(child, root)
    const item = schema.type === 'array' && schema.items !== undefined ? resolveSchema(schema.items, root) : undefined
    if (item !== undefined) {
      const isLabel = Object.keys(item.properties ?? {}).join() === 'textKey'
      return item.type === 'object' && item.properties !== undefined && !isLabel ? [path.join('.')] : []
    }
    return schema.type === 'object' && schema.properties !== undefined ? objectListPaths(schema, root, path) : []
  })
}

afterEach(() => localStorage.clear())

describe('SchemaForm field texts', () => {
  beforeEach(() => localStorage.setItem('axis.themeMode', 'light'))

  it('names a role in words, with its help, and shows no raw property name', async () => {
    renderForm((await loadKindSchema('role'))!, { name: 'Approver', label: { textKey: 'roles.approver' } })

    const name = 'shell.studio.field.role.name'
    expect(screen.getByRole('textbox', { name: english[name] })).toHaveAccessibleDescription(english[`${name}.help`])
    const label = 'shell.studio.field.role.label'
    expect(screen.getByRole('group', { name: english[label] })).toHaveAccessibleDescription(english[`${label}.help`])
    for (const raw of ['name', 'label', 'textKey']) {
      expect(screen.queryByText(raw)).toBeNull()
    }
  })

  it('hides the file identity and shows name with its label and help', async () => {
    renderForm((await loadKindSchema('role'))!, {
      id: 'role-approver',
      kind: 'role',
      name: 'Approver',
      formatVersion: 1,
      label: { textKey: '' },
    })

    for (const hidden of hiddenRootProperties) {
      expect(screen.queryByTestId(`studio-field-/${hidden}`)).toBeNull()
    }
    const name = screen.getByRole('textbox', { name: english['shell.studio.field.role.name'] })
    expect(name).toHaveAccessibleDescription(english['shell.studio.field.role.name.help'])
    expect(screen.getByText(english['shell.studio.field.role.name.help'])).toBeVisible()
  })

  it('keeps a property name as the label of a kind with no field texts', () => {
    renderForm(
      { type: 'object', properties: { kind: { const: 'example' }, note: { type: 'string' } } },
      { kind: 'example', note: 'Draft' },
    )

    expect(screen.getByRole('textbox', { name: 'note' })).toBeVisible()
  })

  it('names a data source in words, with its help, and shows no raw property name', async () => {
    renderForm((await loadKindSchema('dataSource'))!, {
      kind: 'dataSource',
      name: 'Orders',
      formatVersion: 1,
      entity: 'Order',
      fields: [{ name: 'Title', path: 'title' }],
      parameters: [{ name: 'Status', type: 'text' }],
      filter: 'x',
      aggregate: { groupBy: [], measures: [{ name: 'Total', function: 'count' }] },
      sort: 'Title',
      pageSize: 10,
      search: true,
    })

    const scalars = {
      name: 'textbox',
      entity: 'combobox',
      filter: 'textbox',
      sort: 'textbox',
      pageSize: 'spinbutton',
      search: 'checkbox',
    }
    for (const [field, role] of Object.entries(scalars)) {
      const key = `shell.studio.field.dataSource.${field}`
      const input = screen.getByRole(role, { name: english[key] })
      expect(input).toHaveAccessibleDescription(english[`${key}.help`])
      expect(screen.getByText(english[`${key}.help`])).toBeVisible()
    }
    for (const field of ['fields', 'parameters', 'aggregate']) {
      const key = `shell.studio.field.dataSource.${field}`
      expect(screen.getByRole('group', { name: english[key] })).toHaveAccessibleDescription(english[`${key}.help`])
      expect(screen.getByText(english[`${key}.help`])).toBeVisible()
    }
    for (const raw of [
      'entity',
      'fields',
      'parameters',
      'filter',
      'aggregate',
      'groupBy',
      'measures',
      'sort',
      'pageSize',
      'search',
      'path',
      'function',
    ]) {
      expect(screen.queryByText(raw)).toBeNull()
    }
  })

  it('writes true at the pointer of a boolean when its checkbox is clicked', async () => {
    const onChange = vi.fn()
    renderForm((await loadKindSchema('dataSource'))!, { kind: 'dataSource', name: 'Orders', search: false }, onChange)

    const key = 'shell.studio.field.dataSource.search'
    const box = screen.getByRole('checkbox', { name: english[key] })
    expect(box).toHaveAccessibleDescription(english[`${key}.help`])
    await userEvent.click(box)

    expect(onChange).toHaveBeenCalledWith('/search', true)
  })

  it('sits the fields of an object behind a subtle rule on its start side', async () => {
    renderForm((await loadKindSchema('dataSource'))!, {
      name: 'Orders',
      aggregate: { groupBy: [], measures: [] },
    })

    const { colour } = designTokensFor('light')
    expect(screen.getByTestId('studio-group-/aggregate')).toHaveStyle({
      borderInlineStart: `1px solid ${colour.borderSubtle}`,
    })
  })
})

describe('SchemaForm sections', () => {
  beforeEach(() => localStorage.setItem('axis.themeMode', 'light'))

  const applicationValue = { name: 'Shop', modules: [{ id: 'Sales', version: '^1.0.0' }] }

  function expectHeading(section: HTMLElement, key: string) {
    expect(within(section).getByRole('heading', { name: english[key] })).toBeVisible()
    expect(within(section).getByText(english[`${key}.line`])).toBeVisible()
  }

  it('shows a role in a General section with its heading, line, name and label', async () => {
    renderForm((await loadKindSchema('role'))!, { name: 'Approver', label: { textKey: 'roles.approver' } })

    const section = screen.getByTestId('studio-section-general')
    expectHeading(section, 'shell.studio.section.role.general')
    expect(within(section).getByTestId('studio-field-/name')).toBeVisible()
    expect(within(section).getByTestId('studio-field-/label')).toBeVisible()
    expect(screen.queryByTestId('studio-section-rest')).toBeNull()
  })

  it('shows the description of a role after its name and label, and writes its texts', async () => {
    renderForm((await loadKindSchema('role'))!, {
      name: 'Approver',
      label: { textKey: 'roles.approver' },
      description: { textKey: 'roles.approver.description' },
    })

    const section = screen.getByTestId('studio-section-general')
    const description = within(section).getByTestId('studio-field-/description')
    expect(within(description).getByText(english['shell.studio.field.role.description'])).toBeVisible()
    expect(within(description).getByText(english['shell.studio.field.role.description.help'])).toBeVisible()
    for (const before of ['/name', '/label']) {
      expect(
        within(section).getByTestId(`studio-field-${before}`).compareDocumentPosition(description) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).not.toBe(0)
    }

    await userEvent.type(within(description).getByRole('textbox', { name: languageName('en', 'en') }), 'x')
    expect(labelContext.onTextsChange).toHaveBeenCalledWith(
      '/description',
      'roles.approver.description',
      expect.objectContaining({ en: 'x' }),
    )
  })

  it.each(Object.keys(formKinds))('shows the description of %s after its name', async (kind) => {
    renderForm((await loadKindSchema(kind))!, { name: 'Example', description: { textKey: `${kind}.description` } })

    const description = screen.getByTestId('studio-field-/description')
    expect(within(description).getByText(english[`shell.studio.field.${kind}.description`])).toBeVisible()
    expect(
      screen.getByTestId('studio-field-/name').compareDocumentPosition(description) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0)
  })

  it('shows the application in General, Modules, Packages and File storage, in that order', async () => {
    renderForm((await loadKindSchema('application'))!, applicationValue)

    const sections = screen.getAllByTestId(/^studio-section-/)
    expect(sections.map((section) => section.dataset.testid)).toEqual([
      'studio-section-general',
      'studio-section-modules',
      'studio-section-packages',
      'studio-section-fileStorage',
    ])
    const keys = ['general', 'modules', 'packages', 'fileStorage']
    sections.forEach((section, index) => expectHeading(section, `shell.studio.section.application.${keys[index]}`))
  })

  it('puts a property that no section names in a last section with no heading', async () => {
    const schema = (await loadKindSchema('role'))!
    renderForm(
      { ...schema, properties: { ...schema.properties, extra: { type: 'string' } } },
      { name: 'Approver', extra: 'x' },
    )

    const rest = screen.getByTestId('studio-section-rest')
    expect(within(rest).getByTestId('studio-field-/extra')).toBeVisible()
    expect(within(rest).queryByRole('heading')).toBeNull()
    const sections = screen.getAllByTestId(/^studio-section-/)
    expect(sections[sections.length - 1]).toBe(rest)
  })

  it('shows one panel with no heading for a kind that has no sections', async () => {
    renderForm((await loadKindSchema('trigger'))!, { kind: 'trigger', name: 'Daily', formatVersion: 1, parameters: {} })

    expect(screen.getAllByTestId(/^studio-section-/).map((section) => section.dataset.testid)).toEqual([
      'studio-section-rest',
    ])
    expect(screen.queryByRole('heading')).toBeNull()
  })

  it('puts the Add module… of the Modules list on the section heading row in the main role, and the table draws no toolbar', async () => {
    renderForm((await loadKindSchema('application'))!, applicationValue)

    const section = screen.getByTestId('studio-section-modules')
    const row = section.firstElementChild as HTMLElement
    const add = await within(row).findByRole('button', { name: 'Add module…' })
    expect(buttonColor(add)).toBe('primary')
    expect(buttonVariant(add)).toBe('outlined')
    expect(within(section).getAllByRole('button', { name: 'Add module…' })).toHaveLength(1)
    expect(within(section).queryByTestId('axis-table-actions')).toBeNull()
  })

  it('adds a module only on the Add module of its panel', async () => {
    const onChange = vi.fn()
    renderForm((await loadKindSchema('application'))!, applicationValue, onChange)

    await userEvent.click(
      within(screen.getByTestId('studio-section-modules')).getByRole('button', { name: 'Add module…' }),
    )
    const dialog = await screen.findByRole('complementary', { name: 'Add module' })
    await userEvent.type(within(within(dialog).getByTestId('studio-field-/modules/1/id')).getByRole('textbox'), 'hr')
    await userEvent.type(
      within(within(dialog).getByTestId('studio-field-/modules/1/version')).getByRole('textbox'),
      '^1.0.0',
    )
    expect(onChange).not.toHaveBeenCalled()
    await userEvent.click(doneOf(dialog))

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('/modules', [
      { id: 'Sales', version: '^1.0.0' },
      { id: 'hr', version: '^1.0.0' },
    ])
  })

  it('draws a module as a row that opens Edit module, a side panel with no relaxed points to edit', async () => {
    const onChange = vi.fn()
    renderForm(
      (await loadKindSchema('application'))!,
      { name: 'Shop', modules: [{ id: 'Sales', version: '^1.0.0', relax: [{ point: 'a.b', reason: 'Small team' }] }] },
      onChange,
    )

    await userEvent.click(screen.getByRole('link', { name: 'Sales' }))
    const dialog = await screen.findByRole('complementary', { name: 'Edit module' })

    expect(within(dialog).queryByTestId('studio-field-/modules/0/relax')).toBeNull()
    expect(within(dialog).queryByTestId('studio-field-/modules/0/relax/0/point')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: text('shell.studio.list.addRow') })).toBeNull()
    expect(onChange).not.toHaveBeenCalled()

    await userEvent.click(doneOf(dialog))
    expect(onChange).toHaveBeenCalledWith('/modules/0', {
      id: 'Sales',
      version: '^1.0.0',
      relax: [{ point: 'a.b', reason: 'Small team' }],
    })
  })

  it('shows the fields of the File storage object without a label or group of its own', async () => {
    renderForm((await loadKindSchema('application'))!, { name: 'Shop', fileStorage: {} })

    const section = screen.getByTestId('studio-section-fileStorage')
    expect(within(section).getByTestId('studio-field-/fileStorage/binding')).toBeVisible()
    expect(screen.queryByTestId('studio-group-/fileStorage')).toBeNull()
    expect(within(section).queryByText(english['shell.studio.field.application.fileStorage.help'])).toBeNull()
  })

  it('keeps a webhook URL binding that the tenant lacks selected, with the line that activation will refuse it', async () => {
    renderForm((await loadKindSchema('webhook'))!, { kind: 'webhook', url: { binding: 'Gone' } }, vi.fn(), {
      bindings: { url: ['ShopUrl'], secret: [], storage: [] },
    })

    const field = screen.getByTestId('studio-field-/url/binding')
    expect(within(field).getByRole('combobox')).toBeVisible()
    expect(within(field).getByText('Gone')).toBeVisible()
    expect(within(field).getByTestId('studio-tenant-binding-missing')).toHaveTextContent(
      english['shell.studio.binding.notInTenant'],
    )
    await userEvent.click(within(field).getByRole('combobox'))
    expect(optionTexts(await openDropdown())).toEqual(['Gone', 'ShopUrl'])
  })

  it('removes the whole fileStorage entry when no binding is chosen', async () => {
    let latest: Record<string, unknown> = {}
    const schema = (await loadKindSchema('application'))!
    function Harness() {
      const [draft, setDraft] = useState<Record<string, unknown>>({
        kind: 'application',
        name: 'Shop',
        fileStorage: { binding: 'Vault' },
      })
      useEffect(() => {
        latest = draft
      }, [draft])
      return (
        <SchemaForm
          schema={schema}
          value={draft}
          onChange={(pointer, next) => setDraft((current) => setAt(current, pointer, next) as Record<string, unknown>)}
        />
      )
    }
    render(
      <MemoryRouter>
        <ThemeModeProvider>
          <TextProvider catalogs={[platformCatalog]} development={false}>
            <StudioNamesContext.Provider value={names}>
              <StudioBindingsContext.Provider value={{ url: [], secret: [], storage: ['Vault', 'Archive'] }}>
                <LabelTextsContext.Provider value={labelContext}>
                  <Harness />
                </LabelTextsContext.Provider>
              </StudioBindingsContext.Provider>
            </StudioNamesContext.Provider>
          </TextProvider>
        </ThemeModeProvider>
      </MemoryRouter>,
    )
    const field = screen.getByTestId('studio-field-/fileStorage/binding')
    expect(within(field).getByText('Vault')).toBeVisible()
    await userEvent.click(within(field).getByRole('combobox'))
    expect(optionTexts(await openDropdown())).toEqual([english['shell.studio.binding.noBinding'], 'Vault', 'Archive'])

    await chooseOption(english['shell.studio.binding.noBinding'])

    expect(latest).not.toHaveProperty('fileStorage')
    expect(
      within(screen.getByTestId('studio-field-/fileStorage/binding')).getByTitle(
        english['shell.studio.binding.noBinding'],
      ),
    ).toBeVisible()

    await chooseOption('Archive', screen.getByTestId('studio-field-/fileStorage/binding'))
    expect(latest.fileStorage).toEqual({ binding: 'Archive' })
  })
})

describe('SchemaForm lists of objects', () => {
  beforeEach(() => localStorage.setItem('axis.themeMode', 'light'))

  const listSchema: JsonSchema = {
    type: 'object',
    properties: {
      kind: { const: 'example' },
      rows: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            active: { type: 'boolean' },
            label: { $ref: '#/$defs/textReference' },
            tags: { type: 'array', items: { type: 'string' } },
            limits: { type: 'object', additionalProperties: { type: 'integer' } },
          },
        },
      },
      plain: { type: 'array', items: { type: 'string' } },
    },
    $defs: {
      textReference: { type: 'object', required: ['textKey'], properties: { textKey: { type: 'string' } } },
    },
  }
  const namesWithTexts = {
    ...names,
    texts: [{ key: 'k.budget', texts: { en: 'Budget', vi: 'Ngân sách' }, usedBy: 1 }],
  } as unknown as StudioNames
  const rowOf = (index: number) => screen.getAllByRole('row')[index + 1]

  it('shows a value, Yes or No, a label text, the items of a list and the entries of a map in the cells', () => {
    renderForm(
      listSchema,
      {
        kind: 'example',
        rows: [
          {
            name: 'budget',
            active: true,
            label: { textKey: 'k.budget' },
            tags: ['a', 'b'],
            limits: { max: 5, min: 1 },
          },
          { name: 'leave', active: false },
        ],
        plain: ['x', 'y'],
      },
      vi.fn(),
      { names: namesWithTexts },
    )

    const first = within(rowOf(0))
    expect(first.getByRole('link', { name: 'budget' })).toBeVisible()
    expect(first.getByText(text('shell.table.yes'))).toBeVisible()
    expect(first.getByText('Budget')).toBeVisible()
    expect(first.getByText('a')).toBeVisible()
    expect(first.getByText('b')).toBeVisible()
    expect(first.getByText('max: 5')).toBeVisible()
    expect(first.getByText('min: 1')).toBeVisible()
    expect(within(rowOf(1)).getByText(text('shell.table.no'))).toBeVisible()
  })

  it("shows a label in a list cell in the author's language, else English, not the application's first language", () => {
    const viFirst = {
      ...namesWithTexts,
      locales: ['vi', 'en'],
      texts: [
        { key: 'k.budget', texts: { en: 'Budget', vi: 'Ngân sách' }, usedBy: 1 },
        { key: 'k.leave', texts: { vi: 'Nghỉ phép' }, usedBy: 1 },
      ],
    } as unknown as StudioNames
    renderForm(
      listSchema,
      {
        kind: 'example',
        rows: [
          { name: 'budget', label: { textKey: 'k.budget' } },
          { name: 'leave', label: { textKey: 'k.leave' } },
        ],
      },
      vi.fn(),
      { names: viFirst },
    )

    expect(within(rowOf(0)).getByText('Budget')).toBeVisible()
    expect(within(rowOf(0)).queryByText('Ngân sách')).toBeNull()
    expect(within(rowOf(1)).queryByText('Nghỉ phép')).toBeNull()
  })

  it('keeps a list of plain values as inline rows of inputs, with Add as a secondary button on its title row', () => {
    renderForm(listSchema, { kind: 'example', rows: [], plain: ['x', 'y'] })

    const plain = screen.getByTestId('studio-field-/plain')
    expect(within(plain).getAllByRole('textbox')).toHaveLength(2)
    expect(within(plain).queryByRole('table')).toBeNull()
    const add = within(screen.getByRole('group', { name: 'plain' })).getByRole('button', {
      name: text('shell.studio.addItem'),
    })
    expect(add.closest('legend')).not.toBeNull()
    expect(buttonVariant(add)).toBe('outlined')
    // Each row has a single Remove, drawn as the trash icon button rather than a "…" menu.
    const removes = within(plain).getAllByRole('button', { name: text('shell.studio.removeItem') })
    expect(removes).toHaveLength(2)
    for (const remove of removes) {
      expect(remove.querySelector('.anticon-delete')).not.toBeNull()
    }
    expect(within(plain).queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
  })

  it('says "Nothing added yet." under a list of plain values that has no items', () => {
    renderForm(listSchema, { kind: 'example', rows: [], plain: [] })

    expect(emptyDescription('Nothing added yet.', screen.getByTestId('studio-field-/plain'))).toBeVisible()
  })

  it('removes a row of a list of plain values with its Remove button, and Add appends an item', async () => {
    const onChange = vi.fn()
    renderForm(listSchema, { kind: 'example', rows: [], plain: ['x', 'y'] }, onChange)

    const plain = screen.getByTestId('studio-field-/plain')
    await userEvent.click(within(plain).getAllByRole('button', { name: text('shell.studio.removeItem') })[0])
    expect(onChange).toHaveBeenLastCalledWith('/plain/0', undefined)

    await userEvent.click(
      within(screen.getByRole('group', { name: 'plain' })).getByRole('button', { name: text('shell.studio.addItem') }),
    )
    expect(onChange).toHaveBeenLastCalledWith('/plain', ['x', 'y', ''])
  })

  it('shows a list of plain values named read-only as text, with no Add, Remove or Actions button', () => {
    renderForm(listSchema, { kind: 'example', rows: [], plain: ['x', 'y'] }, vi.fn(), {
      readOnlyNames: new Set(['plain']),
    })

    const plain = screen.getByTestId('studio-field-/plain')
    expect(within(plain).queryByRole('textbox')).toBeNull()
    expect(within(plain).queryByRole('button', { name: text('shell.studio.addItem') })).toBeNull()
    expect(within(plain).queryByRole('button', { name: text('shell.studio.removeItem') })).toBeNull()
    expect(within(plain).queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
  })

  it('shows the layer tag in the first cell and the removed rows below the table', async () => {
    renderForm(
      (await loadKindSchema('policy'))!,
      { name: 'Shop', roles: ['Approver'], grants: [{ name: 'Read orders', actions: ['read'] }] },
      vi.fn(),
      {
        keyedLists: policyKeyedLists,
        layer: {
          elements: [
            { list: '/grants', key: 'Read orders', mark: 'added' },
            { list: '/grants', key: 'Old grant', mark: 'removed' },
          ],
          disabled: false,
          onReset: vi.fn(),
        },
      },
    )

    const list = screen.getByTestId('studio-field-/grants')
    const firstCell = within(rowOf(0)).getAllByRole('cell')[0]
    expect(within(firstCell).getByRole('link', { name: 'Read orders' })).toBeVisible()
    expect(within(firstCell).getByTestId('studio-layer-mark-/grants/0')).toBeVisible()
    const removed = within(list).getByTestId('studio-layer-removed-/grants/Old grant')
    expect(removed).toBeVisible()
    expect(screen.getByRole('table').compareDocumentPosition(removed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('draws the actions, record filter and fields of a grant with the texts that the policy matrix draws', async () => {
    renderForm((await loadKindSchema('policy'))!, {
      name: 'Shop',
      roles: ['Approver'],
      grants: [{ name: 'Read orders', entity: 'Order', actions: ['read'] }],
    })

    await userEvent.click(screen.getByRole('link', { name: 'Read orders' }))
    const dialog = await screen.findByRole('complementary', { name: 'Edit grant' })

    expect(
      within(dialog).getByRole('textbox', {
        name: english['shell.studio.field.policy.grants.filter'],
        description: english['shell.studio.field.policy.grants.filter.help'],
      }),
    ).toBeVisible()
    expect(
      within(dialog).getByRole('group', {
        name: english['shell.studio.field.policy.grants.fields'],
        description: english['shell.studio.field.policy.grants.fields.help'],
      }),
    ).toBeVisible()
    expect(
      within(dialog).getByRole('group', {
        name: english['shell.studio.field.policy.grants.actions'],
        description: english['shell.studio.field.policy.grants.actions.help'],
      }),
    ).toBeVisible()
  })

  it('names the item of a list with no item text as item in Add… and the dialog titles', async () => {
    renderForm(listSchema, { kind: 'example', rows: [{ name: 'budget' }] })

    await userEvent.click(screen.getByRole('button', { name: 'Add item…' }))
    expect(await screen.findByRole('complementary', { name: 'Add item' })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: text('shell.sidePanel.cancel') }))

    await userEvent.click(within(rowOf(0)).getByRole('link', { name: 'budget' }))
    expect(await screen.findByRole('complementary', { name: 'Edit item' })).toBeVisible()
  })
})

describe('field text catalogues', () => {
  it('reports a field text that has no help', () => {
    expect(
      missingHelp({
        'shell.studio.field.role.name': text('shell.studio.field.role.name'),
        'shell.studio.field.role.label': text('shell.studio.field.role.label'),
        'shell.studio.field.role.label.help': text('shell.studio.field.role.label.help'),
      }),
    ).toEqual(['shell.studio.field.role.name'])
  })

  it('finds a help for every field text in English and Vietnamese', () => {
    expect(missingHelp(english)).toEqual([])
    expect(missingHelp(vietnamese)).toEqual([])
  })

  it.each(Object.entries(formKinds))(
    'gives every field of %s a text in English and Vietnamese',
    async (kind, dedicated) => {
      const schema = (await loadKindSchema(kind))!
      const paths = fieldPaths(schema, schema, []).filter((path) => !dedicated.includes(path.split('.')[0]))

      expect(paths.length).toBeGreaterThan(0)
      const missing = paths.flatMap((path) =>
        [english, vietnamese]
          .filter((catalogue) => catalogue[`shell.studio.field.${kind}.${path}`] === undefined)
          .map(() => `${kind}.${path}`),
      )
      expect(missing).toEqual([])
    },
  )
})

describe('item name catalogues', () => {
  it.each(Object.entries(formKinds))(
    'gives every list of objects of %s an item name in English and Vietnamese',
    async (kind, dedicated) => {
      const schema = (await loadKindSchema(kind))!
      const paths = objectListPaths(schema, schema, []).filter((path) => !dedicated.includes(path.split('.')[0]))

      const missing = paths.flatMap((path) =>
        [english, vietnamese]
          .filter((catalogue) => catalogue[`shell.studio.item.${kind}.${path}`] === undefined)
          .map(() => `${kind}.${path}`),
      )
      expect(missing).toEqual([])
    },
  )
})

describe('SchemaForm controls that know what they hold', () => {
  beforeEach(() => localStorage.setItem('axis.themeMode', 'light'))

  const catalog: StudioCatalog = {
    modules: [
      {
        id: 'sales',
        label: 'Sales',
        versions: ['1.2.0', '1.1.0'],
        roles: [{ name: 'approver', titles: { en: 'Budget approver', vi: 'Người duyệt ngân sách' } }],
        connectors: [{ name: 'mail', titles: { en: 'Mail server' } }],
      },
      { id: 'hr', label: 'Staff', versions: ['2.0.0'], roles: [], connectors: [] },
    ],
    packages: [{ id: 'finance', label: 'Finance', versions: ['3.1.0'] }],
    // The server sends the zones by offset, then id.
    timeZones: [
      { id: 'America/Sao_Paulo', offset: -180 },
      { id: 'Asia/Kolkata', offset: 330 },
      { id: 'Asia/Bangkok', offset: 420 },
      { id: 'Asia/Ho_Chi_Minh', offset: 420 },
    ],
  }
  const catalogNames = {
    ...names,
    roles: [{ name: 'DepartmentManager' }, { name: 'Clerk' }],
    connectors: [{ name: 'Smtp', operations: [] }],
  } as unknown as StudioNames

  // The item's side panel is found by its title.
  async function findDialog(title: string): Promise<HTMLElement> {
    return screen.findByRole('complementary', { name: title })
  }

  const relaxedPoint: StudioFolderRelaxedPoint = {
    module: 'sales',
    point: 'Budget/transitions/approve',
    reason: 'Small team',
    moduleTitle: 'Sales',
    part: 'transition',
    entityTitles: { en: 'Budget' },
    titles: { en: 'Approve a budget' },
    contractId: '7c1d2e3f-0000-4000-8000-000000000001',
  }

  async function openAddModule(value: Record<string, unknown>, onChange: ChangeHandler = vi.fn()) {
    renderForm((await loadKindSchema('application'))!, value, onChange, { catalog, names: catalogNames })
    await userEvent.click(
      within(screen.getByTestId('studio-section-modules')).getByRole('button', { name: 'Add module…' }),
    )
    return findDialog('Add module')
  }

  it('fills an empty version range with ^ and the newest version when a module is chosen', async () => {
    const onChange = vi.fn()
    const dialog = await openAddModule({ name: 'Shop' }, onChange)

    await userEvent.click(
      within(dialog).getByRole('combobox', { name: text('shell.studio.field.application.modules.id') }),
    )
    await userEvent.click(screen.getByRole('option', { name: 'Sales' }))

    expect(within(dialog).getByRole('combobox', { name: text('shell.studio.versionRange.version') })).toBeVisible()
    expect(within(dialog).getByText('1.2.0 (newest)')).toBeVisible()
    expect(within(dialog).getByText('Compatible updates (1.x)')).toBeVisible()
    await userEvent.click(doneOf(dialog))
    expect(onChange).toHaveBeenCalledWith('/modules', [{ id: 'sales', version: '^1.2.0' }])
  })

  it('shows the message under each empty required field of a new module on Done, and focuses the first', async () => {
    const onChange = vi.fn()
    const dialog = await openAddModule({ name: 'Shop' }, onChange)

    await userEvent.click(doneOf(dialog))

    expect(
      within(screen.getByTestId('studio-field-/modules/0/id')).getByText(text('shell.studio.list.required')),
    ).toBeVisible()
    expect(
      within(screen.getByTestId('studio-field-/modules/0/version')).getByText(text('shell.studio.list.required')),
    ).toBeVisible()
    expect(
      within(dialog).getByRole('combobox', { name: text('shell.studio.field.application.modules.id') }),
    ).toHaveAttribute('aria-invalid', 'true')
    expect(
      within(dialog).getByRole('combobox', { name: text('shell.studio.field.application.modules.id') }),
    ).toHaveFocus()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('takes the error and its mark off a required module once a module is chosen', async () => {
    const dialog = await openAddModule({ name: 'Shop' })
    await userEvent.click(doneOf(dialog))

    await userEvent.click(
      within(dialog).getByRole('combobox', { name: text('shell.studio.field.application.modules.id') }),
    )
    await userEvent.click(screen.getByRole('option', { name: 'Sales' }))

    expect(
      within(screen.getByTestId('studio-field-/modules/0/id')).queryByText(text('shell.studio.list.required')),
    ).toBeNull()
    expect(
      within(dialog).getByRole('combobox', { name: text('shell.studio.field.application.modules.id') }),
    ).not.toHaveAttribute('aria-invalid')
  })

  it('marks a required text in error on Done, focuses it, and takes the mark off once it is typed in', async () => {
    const onChange = vi.fn()
    const requiredName: JsonSchema = {
      type: 'object',
      properties: {
        kind: { const: 'example' },
        rows: {
          type: 'array',
          items: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } },
        },
      },
    }
    renderForm(requiredName, { kind: 'example', rows: [{ name: 'budget' }] }, onChange)

    await userEvent.click(screen.getByRole('button', { name: 'Add item…' }))
    const dialog = await screen.findByRole('complementary', { name: 'Add item' })
    await userEvent.click(doneOf(dialog))

    const field = within(screen.getByTestId('studio-field-/rows/1/name'))
    expect(field.getByText(text('shell.studio.list.required'))).toBeVisible()
    expect(field.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true')
    expect(field.getByRole('textbox')).toHaveFocus()

    await userEvent.type(field.getByRole('textbox'), 'ledger')

    expect(field.queryByText(text('shell.studio.list.required'))).toBeNull()
    expect(field.getByRole('textbox')).not.toHaveAttribute('aria-invalid')
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps the version range that a module already has when another module is chosen', async () => {
    const onChange = vi.fn()
    renderForm(
      (await loadKindSchema('application'))!,
      { name: 'Shop', modules: [{ id: 'sales', version: '~1.1.0' }] },
      onChange,
      { catalog, names: catalogNames },
    )
    await userEvent.click(screen.getByRole('link', { name: 'Sales' }))
    const dialog = await findDialog('Edit module')

    await userEvent.click(
      within(dialog).getByRole('combobox', { name: text('shell.studio.field.application.modules.id') }),
    )
    await userEvent.click(screen.getByRole('option', { name: 'Staff' }))
    await userEvent.click(doneOf(dialog))

    expect(onChange).toHaveBeenCalledWith('/modules/0', { id: 'hr', version: '~1.1.0' })
  })

  it('writes the range as the operator and the version that the two selects choose', async () => {
    const onChange = vi.fn()
    renderForm(
      (await loadKindSchema('application'))!,
      { name: 'Shop', modules: [{ id: 'sales', version: '^1.2.0' }] },
      onChange,
      { catalog, names: catalogNames },
    )
    await userEvent.click(screen.getByRole('link', { name: 'Sales' }))
    const dialog = await findDialog('Edit module')

    await userEvent.click(within(dialog).getByRole('combobox', { name: text('shell.studio.versionRange.updates') }))
    await userEvent.click(screen.getByRole('option', { name: 'Fixes only (1.2.x)' }))
    await userEvent.click(within(dialog).getByRole('combobox', { name: text('shell.studio.versionRange.version') }))
    await userEvent.click(screen.getByRole('option', { name: '1.1.0' }))
    await userEvent.click(doneOf(dialog))

    expect(onChange).toHaveBeenCalledWith('/modules/0', { id: 'sales', version: '~1.1.0' })
  })

  const salesValue = {
    name: 'Shop',
    modules: [{ id: 'sales', version: '^1.2.0' }],
    packages: [{ id: 'finance', version: '^3.1.0' }],
  }
  const searchOf = (router: Awaited<ReturnType<typeof renderForm>>) => new URLSearchParams(router.state.location.search)

  it('opens a module from its name link at item=/modules/0, and writes the edit with one change on Done', async () => {
    const onChange = vi.fn()
    const router = renderForm((await loadKindSchema('application'))!, salesValue, onChange, {
      catalog,
      names: catalogNames,
    })

    await userEvent.click(screen.getByRole('link', { name: 'Sales' }))
    const panel = await findDialog('Edit module')

    expect(searchOf(router).get('item')).toBe('/modules/0')
    expect(screen.queryByRole('dialog')).toBeNull()
    await userEvent.click(within(panel).getByRole('combobox', { name: text('shell.studio.versionRange.version') }))
    await userEvent.click(screen.getByRole('option', { name: '1.1.0' }))
    expect(onChange).not.toHaveBeenCalled()
    await userEvent.click(doneOf(panel))

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('/modules/0', { id: 'sales', version: '^1.1.0' })
    expect(searchOf(router).get('item')).toBeNull()
  })

  it('opens the package at item=/packages/0 from the address, closes it on Back, and drops its edits on Cancel', async () => {
    const onChange = vi.fn()
    const router = renderForm((await loadKindSchema('application'))!, salesValue, onChange, {
      catalog,
      names: catalogNames,
      entries: ['/studio?app=Shop', '/studio?app=Shop&item=/packages/0'],
    })

    expect(await findDialog('Edit package')).toBeVisible()
    await act(() => router.navigate(-1))
    expect(screen.queryByRole('complementary')).toBeNull()

    await act(() => router.navigate(1))
    const panel = await findDialog('Edit package')
    await userEvent.click(within(panel).getByRole('combobox', { name: text('shell.studio.versionRange.updates') }))
    await userEvent.click(screen.getByRole('option', { name: 'Fixes only (3.1.x)' }))
    await userEvent.click(within(panel).getByRole('button', { name: text('shell.sidePanel.cancel') }))
    await userEvent.click(await screen.findByRole('button', { name: text('shell.sidePanel.discard') }))

    expect(screen.queryByRole('complementary')).toBeNull()
    expect(searchOf(router).get('item')).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('adds no row for Add module… until the Add module of its panel, and keeps the panel open with a required module empty', async () => {
    const onChange = vi.fn()
    const router = renderForm((await loadKindSchema('application'))!, { name: 'Shop' }, onChange, {
      catalog,
      names: catalogNames,
    })

    await userEvent.click(
      within(screen.getByTestId('studio-section-modules')).getByRole('button', { name: 'Add module…' }),
    )
    const panel = await findDialog('Add module')

    expect(searchOf(router).get('item')).toBeNull()
    expect(within(screen.getByTestId('studio-field-/modules')).queryAllByRole('link')).toHaveLength(0)
    await userEvent.click(doneOf(panel))

    expect(
      within(panel).getByRole('combobox', { name: text('shell.studio.field.application.modules.id') }),
    ).toHaveFocus()
    expect(within(panel).getAllByText(text('shell.studio.list.required')).length).toBeGreaterThan(0)
    expect(screen.getByRole('complementary', { name: 'Add module' })).toBeVisible()
    expect(onChange).not.toHaveBeenCalled()
  })

  it('shows one select for each slot of the chosen module, labelled by the slot title', async () => {
    const onChange = vi.fn()
    renderForm(
      (await loadKindSchema('application'))!,
      { name: 'Shop', modules: [{ id: 'sales', version: '^1.2.0', roles: { approver: 'Clerk' } }] },
      onChange,
      { catalog, names: catalogNames },
    )
    await userEvent.click(screen.getByRole('link', { name: 'Sales' }))
    const dialog = await findDialog('Edit module')

    const approver = within(dialog).getByRole('combobox', { name: 'Budget approver' })
    expect(within(dialog).getByLabelText('Budget approver')).toHaveAccessibleDescription(
      english['shell.studio.module.roleSlot.help'],
    )
    expect(within(dialog).getByLabelText('Mail server')).toHaveAccessibleDescription(
      english['shell.studio.module.connectorSlot.help'],
    )
    expect(within(dialog).getByTestId('studio-slot-approver')).toHaveTextContent('Budget approver')
    expect(within(dialog).getByText('Clerk')).toBeVisible()
    await userEvent.click(approver)
    expect(screen.getByRole('option', { name: 'DepartmentManager' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('option', { name: 'DepartmentManager' }))
    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Mail server' }))
    await userEvent.click(screen.getByRole('option', { name: 'Smtp' }))
    await userEvent.click(doneOf(dialog))

    expect(onChange).toHaveBeenCalledWith('/modules/0', {
      id: 'sales',
      version: '^1.2.0',
      roles: { approver: 'DepartmentManager' },
      connectors: { mail: 'Smtp' },
    })
  })

  it('lists the roles of a module role slot by their labels, and writes the name', async () => {
    const onChange = vi.fn()
    const labelled = {
      ...catalogNames,
      roles: [
        { name: 'DepartmentManager', labelKey: 'roles.departmentManager.label' },
        { name: 'Clerk', labelKey: 'roles.clerk.label' },
      ],
      texts: [
        { key: 'roles.departmentManager.label', texts: { en: 'Department manager' }, usedBy: 1 },
        { key: 'roles.clerk.label', texts: { en: 'Clerk on duty' }, usedBy: 1 },
      ],
    } as unknown as StudioNames
    renderForm(
      (await loadKindSchema('application'))!,
      { name: 'Shop', modules: [{ id: 'sales', version: '^1.2.0' }] },
      onChange,
      { catalog, names: labelled },
    )
    await userEvent.click(screen.getByRole('link', { name: 'Sales' }))
    const dialog = await findDialog('Edit module')

    await userEvent.click(within(dialog).getByRole('combobox', { name: 'Budget approver' }))
    expect(screen.getByRole('option', { name: 'Clerk on duty' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Clerk' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('option', { name: 'Department manager' }))
    await userEvent.click(doneOf(dialog))

    expect(onChange).toHaveBeenCalledWith('/modules/0', {
      id: 'sales',
      version: '^1.2.0',
      roles: { approver: 'DepartmentManager' },
    })
  })

  it('says that a chosen module has no slots, once', async () => {
    renderForm(
      (await loadKindSchema('application'))!,
      { name: 'Shop', modules: [{ id: 'hr', version: '^2.0.0' }] },
      vi.fn(),
      { catalog, names: catalogNames },
    )
    await userEvent.click(screen.getByRole('link', { name: 'Staff' }))
    const dialog = await findDialog('Edit module')

    expect(within(dialog).getAllByText(english['shell.studio.module.noSlots'])).toHaveLength(1)
    expect(within(dialog).queryByTestId(/^studio-slot-/)).toBeNull()
  })

  it('keeps a version that is no longer installed selected, with a warning line', async () => {
    renderForm(
      (await loadKindSchema('application'))!,
      { name: 'Shop', modules: [{ id: 'sales', version: '^1.0.0' }] },
      vi.fn(),
      { catalog, names: catalogNames },
    )
    await userEvent.click(screen.getByRole('link', { name: 'Sales' }))
    const dialog = await findDialog('Edit module')

    const version = within(dialog).getByTestId('studio-field-/modules/0/version')
    expect(within(version).getByText('1.0.0')).toBeVisible()
    const warning = within(version).getByTestId('studio-version-not-installed')
    expect(warning).toHaveTextContent(english['shell.studio.versionRange.notInstalled'])
    expect(warning).toHaveStyle({ color: designTokensFor('light').colour.warningText })
  })

  it('keeps the text input for a range in no valid form and for a module that is not installed', async () => {
    renderForm(
      (await loadKindSchema('application'))!,
      {
        name: 'Shop',
        modules: [
          { id: 'sales', version: 'latest' },
          { id: 'gone', version: '^1.0.0' },
        ],
      },
      vi.fn(),
      { catalog, names: catalogNames },
    )
    await userEvent.click(screen.getByRole('link', { name: 'Sales' }))
    let dialog = await findDialog('Edit module')
    expect(within(within(dialog).getByTestId('studio-field-/modules/0/version')).getByRole('textbox')).toHaveValue(
      'latest',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: text('shell.sidePanel.cancel') }))

    await userEvent.click(screen.getByRole('link', { name: 'gone' }))
    dialog = await findDialog('Edit module')
    expect(within(within(dialog).getByTestId('studio-field-/modules/1/version')).getByRole('textbox')).toHaveValue(
      '^1.0.0',
    )
  })

  it('shows the module and the package in the table by the label of their manifest', async () => {
    renderForm(
      (await loadKindSchema('application'))!,
      {
        name: 'Shop',
        modules: [{ id: 'sales', version: '^1.2.0' }],
        packages: [{ id: 'finance', version: '^3.1.0' }],
      },
      vi.fn(),
      { catalog, names: catalogNames },
    )

    const modules = screen.getByTestId('studio-field-/modules')
    expect(within(modules).getByRole('link', { name: 'Sales' })).toBeVisible()
    expect(within(modules).queryByText('sales')).toBeNull()
    expect(within(screen.getByTestId('studio-field-/packages')).getByRole('link', { name: 'Finance' })).toBeVisible()
  })

  it('shows each role slot of the installed module as a line, and "Not mapped" as an attention tag for one no role plays', async () => {
    renderForm(
      (await loadKindSchema('application'))!,
      { name: 'Shop', modules: [{ id: 'sales', version: '^1.2.0' }] },
      vi.fn(),
      { catalog, names: catalogNames },
    )

    const modules = screen.getByTestId('studio-field-/modules')
    const line = within(modules).getByText(/^Budget approver:/)
    expect(line).toHaveTextContent('Budget approver: Not mapped')
    expect(within(line).getByText(text('shell.studio.module.notMapped'))).toHaveAttribute('data-tone', 'attention')
  })

  it('shows the role that plays a slot by its name, without the warning', async () => {
    renderForm(
      (await loadKindSchema('application'))!,
      { name: 'Shop', modules: [{ id: 'sales', version: '^1.2.0', roles: { approver: 'department-manager' } }] },
      vi.fn(),
      { catalog, names: catalogNames },
    )

    const line = within(screen.getByTestId('studio-field-/modules')).getByText(/^Budget approver:/)
    expect(line).toHaveTextContent('Budget approver: department-manager')
    expect(within(line).queryByText(text('shell.studio.module.notMapped'))).toBeNull()
  })

  it('shows a relaxed point as a link to its contract page, then its reason, with no input in the cell', async () => {
    renderForm(
      (await loadKindSchema('application'))!,
      { name: 'Shop', modules: [{ id: 'sales', version: '^1.2.0', relax: [{ point: relaxedPoint.point }] }] },
      vi.fn(),
      {
        catalog,
        names: catalogNames,
        relaxed: [relaxedPoint, { ...relaxedPoint, module: 'hr', point: 'Other/point' }],
      },
    )

    const cells = screen.getAllByTestId('studio-relaxed-point')
    expect(cells).toHaveLength(1)
    const link = within(cells[0]).getByRole('link', { name: 'Approve a budget' })
    expect(link).toHaveAttribute('href', `/studio?app=Shop&resource=${relaxedPoint.contractId}`)
    expect(cells[0]).toHaveTextContent('Approve a budgetSmall team')
    expect(within(cells[0]).queryByRole('textbox')).toBeNull()
    expect(within(cells[0]).queryByRole('combobox')).toBeNull()
  })

  it('shows a relaxed point whose contract is not found as plain text', async () => {
    renderForm(
      (await loadKindSchema('application'))!,
      { name: 'Shop', modules: [{ id: 'sales', version: '^1.2.0' }] },
      vi.fn(),
      { catalog, names: catalogNames, relaxed: [{ ...relaxedPoint, contractId: null }] },
    )

    const cell = screen.getByTestId('studio-relaxed-point')
    expect(within(cell).queryByRole('link')).toBeNull()
    expect(cell).toHaveTextContent('Approve a budgetSmall team')
  })

  it('leaves the Relaxed points column out when no module has a relaxed point', async () => {
    renderForm(
      (await loadKindSchema('application'))!,
      { name: 'Shop', modules: [{ id: 'sales', version: '^1.2.0' }] },
      vi.fn(),
      { catalog, names: catalogNames, relaxed: [] },
    )

    expect(
      within(screen.getByTestId('studio-field-/modules')).queryByRole('columnheader', {
        name: text('shell.studio.field.application.modules.relax'),
      }),
    ).toBeNull()
  })

  it('keeps the text inputs until the catalog loads', async () => {
    renderForm((await loadKindSchema('application'))!, { name: 'Shop', timeZone: 'Asia/Ho_Chi_Minh' })

    expect(within(screen.getByTestId('studio-field-/timeZone')).getByRole('textbox')).toHaveValue('Asia/Ho_Chi_Minh')
  })

  it('lists the time zones as the UTC offset and the id, by offset then id', async () => {
    renderForm((await loadKindSchema('application'))!, { name: 'Shop' }, vi.fn(), { catalog, names: catalogNames })

    await userEvent.click(screen.getByRole('combobox', { name: text('shell.studio.field.application.timeZone') }))

    expect(optionTexts()).toEqual([
      '(UTC-03:00) America/Sao Paulo',
      '(UTC+05:30) Asia/Kolkata',
      '(UTC+07:00) Asia/Bangkok',
      '(UTC+07:00) Asia/Ho Chi Minh',
    ])
  })

  it('chooses a time zone by its id, and clears it to UTC', async () => {
    const onChange = vi.fn()
    renderForm((await loadKindSchema('application'))!, { name: 'Shop', timeZone: 'Asia/Kolkata' }, onChange, {
      catalog,
      names: catalogNames,
    })

    expect(screen.getByText('(UTC+05:30) Asia/Kolkata')).toBeVisible()
    await userEvent.click(screen.getByRole('combobox', { name: text('shell.studio.field.application.timeZone') }))
    await userEvent.click(screen.getByRole('option', { name: '(UTC+07:00) Asia/Ho Chi Minh' }))
    expect(onChange).toHaveBeenLastCalledWith('/timeZone', 'Asia/Ho_Chi_Minh')

    await clearSelect(screen.getByTestId('studio-field-/timeZone'))
    expect(onChange).toHaveBeenLastCalledWith('/timeZone', undefined)
  })

  it('gives a schedule trigger the same time zone select', async () => {
    renderForm(
      (await loadKindSchema('trigger'))!,
      { kind: 'trigger', name: 'Daily', formatVersion: 1, type: 'schedule', schedule: '0 6 * * *' },
      vi.fn(),
      { catalog, names: catalogNames },
    )

    await userEvent.click(screen.getByRole('combobox', { name: text('shell.studio.field.trigger.timeZone') }))

    expect(screen.getByRole('option', { name: '(UTC+07:00) Asia/Bangkok' })).toBeInTheDocument()
  })

  it('chooses a package by label and fills its empty version', async () => {
    const onChange = vi.fn()
    renderForm((await loadKindSchema('application'))!, { name: 'Shop' }, onChange, { catalog, names: catalogNames })
    await userEvent.click(
      within(screen.getByTestId('studio-section-packages')).getByRole('button', { name: 'Add package…' }),
    )
    const dialog = await findDialog('Add package')

    await userEvent.click(
      within(dialog).getByRole('combobox', { name: text('shell.studio.field.application.packages.id') }),
    )
    await userEvent.click(screen.getByRole('option', { name: 'Finance' }))
    await userEvent.click(doneOf(dialog))

    expect(onChange).toHaveBeenCalledWith('/packages', [{ id: 'finance', version: '^3.1.0' }])
  })

  it('shows a version range in words in the Modules and Packages tables', async () => {
    renderForm((await loadKindSchema('application'))!, {
      name: 'Shop',
      modules: [
        { id: 'sales', version: '^1.2.0' },
        { id: 'hr', version: '1.2.0' },
        { id: 'ops', version: '~1.2.3' },
      ],
      packages: [{ id: 'finance', version: '^3.1.0' }],
    })

    const modules = within(screen.getByTestId('studio-field-/modules'))
    expect(modules.getByText('1.2.0 and later 1.x')).toBeVisible()
    expect(modules.getByText('1.2.0 only')).toBeVisible()
    expect(modules.getByText('1.2.3 and later 1.2.x')).toBeVisible()
    expect(within(screen.getByTestId('studio-field-/packages')).getByText('3.1.0 and later 3.x')).toBeVisible()
  })
})

describe('SchemaForm field widths', () => {
  beforeEach(() => localStorage.setItem('axis.themeMode', 'light'))

  it('makes a select and a text box of one section as wide as each other', () => {
    renderForm(
      {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['open', 'closed'] },
          title: { type: 'string' },
        },
      },
      {},
    )

    const status = within(screen.getByTestId('studio-field-/status')).getByRole('combobox')
    const title = within(screen.getByTestId('studio-field-/title')).getByRole('textbox')
    expect(selectRoot(status)).toHaveStyle({ width: '100%' })
    expect(title).toHaveStyle({ width: '100%' })
  })
})

describe('SchemaForm long texts', () => {
  beforeEach(() => localStorage.setItem('axis.themeMode', 'light'))

  const label: JsonSchema = { type: 'object', properties: { textKey: { type: 'string' } } }
  const schema: JsonSchema = {
    type: 'object',
    properties: {
      title: label,
      description: label,
      message: label,
      startCondition: { type: 'object', properties: { message: label } },
      nested: { type: 'object', properties: { description: label } },
    },
  }
  const value = {
    title: { textKey: 'shop.title' },
    description: { textKey: 'shop.description' },
    message: { textKey: 'shop.message' },
    startCondition: { message: { textKey: 'shop.start' } },
    nested: { description: { textKey: 'shop.nested' } },
  }

  it.each([
    ['/description', 'TEXTAREA'],
    ['/message', 'TEXTAREA'],
    ['/startCondition/message', 'TEXTAREA'],
    ['/nested/description', 'TEXTAREA'],
    ['/title', 'INPUT'],
  ])('draws the label at %s as a %s, by its dotted path', (pointer, tag) => {
    renderForm(schema, value)

    expect(within(screen.getByTestId(`studio-group-${pointer}`)).getByRole('textbox').tagName).toBe(tag)
  })
})
