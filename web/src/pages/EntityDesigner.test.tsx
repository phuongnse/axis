import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import userEvent from '@testing-library/user-event'
import dayjs from 'dayjs'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { createMemoryRouter, RouterProvider, type DataRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import platformVietnamese from '../../../src/Axis.Presentation/Texts/vi.json'
import {
  drawnSettings,
  fieldSettingNames,
  fieldSettings,
  fieldTypeChoices,
  fieldTypes,
  type FieldSetting,
} from '../platform/entityFields'
import { ContentInsetContext } from '../platform/contentInsetContext'
import { setAt } from '../platform/jsonPatch'
import type { LayerElement } from '../platform/layerMarks'
import { studioResourceAddress } from '../platform/studioAddress'
import { loadKindSchema, type JsonSchema } from '../platform/studioSchemas'
import { TextProvider } from '../platform/TextProvider'
import { languageName, type StudioNames } from '../platform/studio'
import { StudioNamesContext } from '../platform/studioNames'
import { ThemeModeProvider } from '../platform/theme'
import { designTokensFor } from '../platform/designTokens'
import { useThemeMode } from '../platform/themeMode'
import { PlatformContext, type Platform } from './context'
import {
  buttonVariant,
  chooseOption,
  clearPicker,
  clearSelect,
  openDropdown,
  optionTexts,
  removeTag,
  selectOptions,
} from '../test/antd'
import {
  addEntityField,
  cancelEntityField,
  doneEntityField,
  entityFieldAction,
  entityFieldButton,
  entityFieldLink,
  entityFieldNames,
  fieldPanelPart,
  openEntityField,
  openSearchPrivacy,
} from '../test/entityFields'
import { clickInDialog, dialog, pick } from '../test/tableFilter'
import { expectSmallTable } from '../test/smallTable'
import { text, type TextKey } from '../test/texts'
import { EntityDesigner } from './EntityDesigner'
import { ExpressionCheckContext } from './expressionCheckContext'
import { LabelTextsContext, type LabelTextsValue } from './labelTextsContext'
import { stackRows } from '../test/tableRows'
import { ShellAsideHost } from '../test/shellAsideHost'

// The pointer of each expression editor that draws, in order. The tests that count draws read it.
const draws = vi.hoisted(() => [] as string[])

vi.mock('./ProcessFields', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ProcessFields')>()
  const { Profiler } = await import('react')
  // A plain function, not a memo, so a draw of its parent always draws it and a skipped parent never does.
  return {
    ...actual,
    Expression: (props: ComponentProps<typeof actual.Expression>) => (
      <Profiler id={props.pointer} onRender={(id) => draws.push(id)}>
        <actual.Expression {...props} />
      </Profiler>
    ),
  }
})

// A group draws a hidden reader of the content inset it is given, so a test reads the inset of a group on the page and of one in a drawer.
vi.mock('../platform/AxisFieldGroup', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../platform/AxisFieldGroup')>()
  const { useContext } = await import('react')
  const { ContentInsetContext } = await import('../platform/contentInsetContext')
  return {
    ...actual,
    AxisFieldGroup: (props: ComponentProps<typeof actual.AxisFieldGroup>) => {
      const inset = useContext(ContentInsetContext)
      return (
        <>
          <span hidden data-testid="content-inset">
            {inset}
          </span>
          <actual.AxisFieldGroup {...props} />
        </>
      )
    },
  }
})

const english: Record<string, string> = platformEnglish

const labelOf = (path: string) => english[`shell.studio.field.entity.${path}`]
const helpOf = (path: string) => english[`shell.studio.field.entity.${path}.help`]
/** The title of a section, or its line when the path ends in `.line`, from `shell.studio.section.entity.`. */
const sectionOf = (path: string) => english[`shell.studio.section.entity.${path}`]

/** The paths under `shell.studio.field.entity.` that the designer draws, each with a label and a help. */
const drawnPaths = [
  'name',
  'label',
  'description',
  'displayField',
  'fields.name',
  'fields.label',
  'fields.type',
  'fields.required',
  'fields.unique',
  'fields.helpText',
  'fields.maxLength',
  'fields.minLength',
  'fields.min',
  'fields.max',
  'fields.precision',
  'fields.scale',
  'fields.maxSize',
  'fields.accept',
  'fields.target',
  'fields.currencySource',
  'fields.currencySource.code',
  'fields.currencySource.field',
  'fields.currency',
  'fields.currencyField',
  'fields.values',
  'fields.valueLabels',
  'fields.expression',
  'fields.default',
  'fields.sequence',
  'fields.valueSource',
  'fields.valueSource.entered',
  'fields.valueSource.computed',
  'fields.valueSource.sequence',
  'fields.valueSource.creator',
  'fields.valueSource.matched',
  'fields.match.field',
  'fields.match.from',
  'fields.searchable',
  'fields.sensitive',
  'fields.exactLookup',
  'indexes.fields',
  'indexes.unique',
  'validations.expression',
  'validations.name',
  'validations.field',
  'validations.messageText',
  'fields.group.general',
  'fields.group.value',
  'fields.group.validation',
  'fields.group.searchPrivacy',
  'fields.precisionScale',
  'fields.limits',
  'fields.length',
]

/** The types whose settings include one that the type's group holds, which is titled by the type. */
const typesWithOwnGroup = fieldTypes.filter((type) =>
  fieldSettings(type).some((setting) =>
    [
      'target',
      'values',
      'valueLabels',
      'currency',
      'precision',
      'scale',
      'maxLength',
      'minLength',
      'min',
      'max',
      'maxSize',
      'accept',
    ].includes(setting),
  ),
)

const names = {
  locales: ['en', 'vi'],
  entities: [
    { id: 'e1', name: 'Invoice', module: null, fields: [] },
    { id: 'e2', name: 'Supplier', module: null, fields: [] },
  ],
  dataSources: [],
  processes: [],
  rules: [],
  connectors: [],
  events: [],
  roles: [],
  sequences: [{ id: 's1', name: 'InvoiceNumbers' }],
  forms: [],
  pages: [],
  texts: [
    { key: 'entity.invoice', texts: { en: 'Invoice', vi: 'Hóa đơn' }, usedBy: 1 },
    {
      key: 'entity.invoice.description',
      texts: { en: 'What an invoice is for', vi: 'Hóa đơn dùng để làm gì' },
      usedBy: 1,
    },
    { key: 'field.total', texts: { en: 'Total', vi: 'Tổng' }, usedBy: 1 },
    { key: 'validation.total', texts: { en: 'Total must be positive', vi: 'Tổng phải dương' }, usedBy: 1 },
  ],
} as unknown as StudioNames

/**
 * The names for the targets of a reference: an entity labelled Department, a module's entity labelled Department, a
 * module's entity with no label, and the texts of two field labels.
 */
const withTargets = {
  ...names,
  entities: [
    ...names.entities,
    { id: 'e3', name: 'OrgUnit', labelKey: 'entity.department', module: null, fields: [] },
    { id: 'e4', name: 'organization/Department', labelKey: 'entity.department', module: 'organization', fields: [] },
    { id: 'e5', name: 'organization/Employee', labelKey: null, module: 'organization', fields: [] },
  ],
  texts: [
    ...names.texts,
    { key: 'entity.department', texts: { en: 'Department', vi: 'Phòng ban' }, usedBy: 1 },
    { key: 'field.size', texts: { en: 'Quantity', vi: 'Số lượng' }, usedBy: 1 },
  ],
} as unknown as StudioNames

/** The platform context of a shell that shows `locale`, which the designer reads the author's language from. */
function platformIn(locale: string): Platform {
  return {
    site: {
      name: 'platform',
      titleKey: 'shell.title',
      locales: { default: 'en', fallback: 'en', available: ['en', 'vi'] },
      navigation: [],
    },
    fallbackTexts: platformEnglish,
    current: { locale, texts: platformEnglish },
    setCurrent: vi.fn(),
    development: false,
  }
}

const labelContext = {
  application: 'Shop',
  file: 'entities/invoice.json',
  name: 'Invoice',
  saved: {},
  texts: {},
  onTextsChange: vi.fn(),
}

/** One field of each type, with every setting its type takes. */
const everySetting = {
  required: true,
  unique: true,
  maxLength: 20,
  minLength: 2,
  min: 0,
  max: 10,
  searchable: true,
  default: '1',
  precision: 18,
  scale: 2,
  target: 'Supplier',
  values: ['open', 'closed'],
  expression: 'total * 2',
  sequence: 'InvoiceNumbers',
  creator: true,
  userId: true,
  match: { field: 'code', from: 'code' },
  sensitive: true,
  exactLookup: true,
  maxSize: 1048576,
  accept: ['application/pdf'],
  currency: 'VND',
  currencyField: 'code',
  valueLabels: { open: { textKey: 'field.total' }, closed: { textKey: 'entity.invoice' } },
}

/** The limit of a date or date-time field is a string, and the one of a number field is a number. */
function valueOf(type: string, setting: keyof typeof everySetting) {
  if (setting === 'min' || setting === 'max') {
    return type === 'date' ? '2026-01-05' : type === 'date-time' ? '2026-01-05T10:30:00Z' : everySetting[setting]
  }
  return everySetting[setting]
}

function fixture(skipped: FieldSetting[]) {
  return fieldTypes.map((type) => ({
    name: `${type.replace('-', '')}Field`,
    type,
    ...Object.fromEntries(
      fieldSettings(type)
        // A text field with userId is a Person, which has its own tests, so no fixture holds it.
        .filter((setting) => setting !== 'userId' && !skipped.includes(setting))
        .map((setting) => [setting, valueOf(type, setting)]),
    ),
  }))
}

/** One field of each type, with every setting its type takes. A field with a way other than entered hides the entered value's settings. */
// `creator` too would make the text field a Person, which offers no computed way, so it is left out.
const typed = fixture(['creator'])

/** One field of each type without `expression`, `sequence`, `creator` or `match`, so each type shows all its other settings. */
const plain = fixture(['expression', 'sequence', 'creator', 'match'])

/**
 * A label with words in English and Vietnamese, for a field that a test finishes with Done. Done refuses a field with no
 * label words, so such a test's field needs one. `field.total` is in `names`, so the label has words in both languages.
 */
const aLabel = { textKey: 'field.total' }

/**
 * The default entity with a label on its field `index`, for a test that finishes that field with Done. `entity()` keeps
 * `code` and `note` unlabelled, as the tests that check an unlabelled field need.
 */
function entityLabelled(index: number) {
  const base = entity()
  return entity({
    fields: base.fields.map((field, position) => (position === index ? { ...field, label: aLabel } : field)),
  })
}

function entity(extra: Record<string, unknown> = {}) {
  return {
    id: 'b5a5f1cb-4f0f-4f3d-9a54-9d6e3a1b7f10',
    kind: 'entity',
    name: 'Invoice',
    formatVersion: 1,
    label: { textKey: 'entity.invoice' },
    fields: [
      { name: 'total', type: 'decimal', label: { textKey: 'field.total' }, unique: true, precision: 18, scale: 2 },
      { name: 'code', type: 'text', maxLength: 20 },
      { name: 'note', type: 'text', help: { textKey: 'field.total' } },
    ],
    displayField: 'code',
    ...extra,
  }
}

/** The theme root of the shell: an element that carries the mode the provider chose. */
function ThemeRoot({ children }: { children: ReactNode }) {
  return <div data-theme-mode={useThemeMode().mode}>{children}</div>
}

function renderDesigner(
  value: Record<string, unknown>,
  onChange = vi.fn(),
  loaded: StudioNames | null = names,
  readOnly = false,
  texts: typeof platformEnglish = platformEnglish,
) {
  render(
    <Providers loaded={loaded} texts={texts}>
      <EntityDesigner value={value} onChange={onChange} application="Shop" readOnly={readOnly} />
    </Providers>,
  )
  return onChange
}

/** The text of each column header of the Fields table, in column order, without the headers of the handles and the row menu. */
function columnHeaders(): string[] {
  return within(screen.getByTestId('studio-field-/fields'))
    .getAllByRole('columnheader')
    .map((header) => header.textContent ?? '')
    .filter((name) => name !== '' && name !== 'Actions' && name !== text('shell.table.dragToReorder'))
}

/**
 * The text of each cell of field `index`'s row in the Fields table, in column order, without the handle's cell and the
 * row menu's cell. The handle's cell is the first, unless the designer is read-only.
 */
function fieldCells(index: number, handle = true): string[] {
  return within(screen.getByTestId(`studio-field-/fields/${index}`))
    .getAllByRole('cell')
    .slice(handle ? 1 : 0, handle ? 7 : 6)
    .map((cell) => cell.textContent ?? '')
}

/**
 * The providers of the designer's tests. The designer sits in a data router, so a test moves through the address with
 * `router`. Without one, the providers make a router at `/` that draws `children`.
 */
function Providers({
  loaded,
  router,
  texts = platformEnglish,
  labels = labelContext,
  children,
}: {
  loaded: StudioNames | null
  router?: DataRouter
  texts?: typeof platformEnglish
  labels?: LabelTextsValue
  children?: ReactNode
}) {
  const [fallback] = useState(() =>
    router === undefined ? createMemoryRouter([{ path: '*', element: children }]) : undefined,
  )
  return (
    <ThemeModeProvider>
      <ThemeRoot>
        <TextProvider catalogs={[{ texts, fallbackTexts: platformEnglish }]} development={false}>
          <StudioNamesContext.Provider value={loaded ?? undefined}>
            <LabelTextsContext.Provider value={labels}>
              <ShellAsideHost>
                <RouterProvider router={(router ?? fallback)!} />
              </ShellAsideHost>
            </LabelTextsContext.Provider>
          </StudioNamesContext.Provider>
        </TextProvider>
      </ThemeRoot>
    </ThemeModeProvider>
  )
}

/** Renders `element` in a data router at `initialEntries`, and returns the router, so a test moves through its history. */
function renderRouted(element: ReactNode, initialEntries: string[] = ['/']) {
  const router = createMemoryRouter([{ path: '*', element }], { initialEntries })
  render(<Providers loaded={names} router={router} />)
  return router
}

/**
 * The designer over an entity that it edits, as the editor does: each change is applied with `setAt`, and the test
 * moves through the address at `initialEntries`. It returns the whole content of the entity, and the router.
 */
function renderAddressed(
  initial: Record<string, unknown>,
  initialEntries: string[] = ['/'],
  props: Partial<ComponentProps<typeof EntityDesigner>> = {},
) {
  function Harness() {
    const [value, setValue] = useState(initial)
    return (
      <>
        <EntityDesigner
          {...props}
          value={value}
          application="Shop"
          onChange={(pointer, next) => setValue((current) => setAt(current, pointer, next) as Record<string, unknown>)}
        />
        <output data-testid="entity-content">{JSON.stringify(value)}</output>
      </>
    )
  }
  const router = renderRouted(<Harness />, initialEntries)
  const content = () => JSON.parse(screen.getByTestId('entity-content').textContent ?? '') as Record<string, unknown>
  return { content, router }
}

/** The designer over an entity that it edits, as `renderAddressed` does, at the address `/`. */
function renderContent(initial: Record<string, unknown>) {
  return renderAddressed(initial).content
}

/** The fields of the entity that the designer edits. */
function renderEditing(initial: Record<string, unknown>) {
  const content = renderContent(initial)
  return () => content().fields as Record<string, unknown>[]
}

/** The box of the label in the New field panel, in the author's language, for the row `index` the field will take. */
function newFieldLabelBox(panel: HTMLElement, index: number): HTMLElement {
  return within(within(panel).getByTestId(`studio-field-/fields/${index}/label`)).getByRole('textbox')
}

/**
 * Clicks Done, which puts the held field into the draft and closes its panel, and opens field `index` again. It returns
 * the queries of the new panel, which shows what the draft now holds.
 */
async function reopened(index: number) {
  await doneEntityField()
  return within(await openEntityField(index))
}

/** Like `reopened`, and returns the panel element. */
async function reopenedPanel(index: number) {
  await doneEntityField()
  return openEntityField(index)
}

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe.each(['light', 'dark'])('EntityDesigner in %s mode', (mode) => {
  beforeEach(() => localStorage.setItem('axis.themeMode', mode))

  // One test for each field, so each opens one field's panel. Opening a panel is the slow step, and a test that opened
  // every panel in turn came near its time limit on a loaded run.
  it.each([
    ...typed.map((field, index) => ({ label: 'with a computed field of each type', fields: typed, field, index })),
    ...plain.map((field, index) => ({ label: 'with no computed field', fields: plain, field, index })),
  ])(
    'shows, for a $field.type field, inputs only for the settings the type takes, $label',
    async ({ fields, field, index }) => {
      renderDesigner(entity({ fields, displayField: undefined }))

      const designer = screen.getByTestId('studio-entity-designer')
      expect(designer.closest(`[data-theme-mode=${mode}]`)).not.toBeNull()
      expect(designer).toBeVisible()
      const row = await openSearchPrivacy(await openEntityField(index))
      expect(row).toBeVisible()
      for (const setting of fieldSettingNames) {
        const present = screen.queryByTestId(`studio-field-/fields/${index}/${setting}`) !== null
        // A money field shows exactly one of its two currency keys, the one the field holds.
        const expected =
          field.type === 'money' && (setting === 'currency' || setting === 'currencyField')
            ? setting === (Object.hasOwn(field, 'currencyField') ? 'currencyField' : 'currency')
            : drawnSettings(field).includes(setting)
        expect(present, `${field.type} ${setting}`).toBe(expected)
        if (present) {
          expect(row.contains(screen.getByTestId(`studio-field-/fields/${index}/${setting}`))).toBe(true)
        }
      }
    },
  )

  it('shows default, min, max and minLength on every type that takes them when the field computes nothing', async () => {
    renderDesigner(entity({ fields: plain, displayField: undefined }))

    // Each field opens once, because opening a drawer is the slow step of this test.
    const settings = ['default', 'min', 'max', 'minLength'] as const
    const typesBySetting = new Map<string, string[]>(settings.map((setting) => [setting, []]))
    for (const [index, field] of plain.entries()) {
      await openSearchPrivacy(await openEntityField(index))
      for (const setting of settings) {
        if (screen.queryByTestId(`studio-field-/fields/${index}/${setting}`) !== null) {
          typesBySetting.get(setting)?.push(field.type)
        }
      }
    }
    for (const setting of settings) {
      const types = typesBySetting.get(setting) ?? []
      expect(types, setting).toEqual(
        plain.filter((field) => fieldSettings(field.type).includes(setting)).map((f) => f.type),
      )
      expect(types.length, setting).toBeGreaterThan(0)
    }
  })

  it('offers no sensitive setting on reference, references and file fields, and still offers it on text', async () => {
    renderDesigner(entity({ fields: plain, displayField: undefined }))

    // Each field opens once, because opening a drawer is the slow step of this test.
    const offeredOn = new Map<string, number[]>()
    for (const [index, field] of plain.entries()) {
      await openSearchPrivacy(await openEntityField(index))
      if (screen.queryByTestId(`studio-field-/fields/${index}/sensitive`) !== null) {
        offeredOn.set(field.type, [...(offeredOn.get(field.type) ?? []), index])
      }
    }
    for (const type of ['reference', 'references', 'file']) {
      expect(
        plain.map((field) => field.type),
        type,
      ).toContain(type)
      expect(offeredOn.get(type) ?? [], type).toEqual([])
    }
    expect((offeredOn.get('text') ?? []).length).toBeGreaterThan(0)
  })
})

const follows = (first: HTMLElement, second: HTMLElement) =>
  (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0

/** The icon button `action` of the index or validation at `pointer` in `scope`, named by its tooltip. */
function itemButton(pointer: string, action: string, scope: HTMLElement = document.body): HTMLElement {
  return within(within(scope).getByTestId(`studio-field-${pointer}`)).getByRole('button', { name: action })
}

/** Clicks `action`, an icon button of the index or validation at `pointer` in `scope`. */
async function itemAction(pointer: string, action: string, scope: HTMLElement = document.body): Promise<void> {
  await userEvent.click(itemButton(pointer, action, scope))
}

/** The cell of the Validations table's row `index` that holds the name: the first one after the drag handle. */
function validationNameCell(index: number): HTMLElement {
  const row = within(screen.getByTestId('studio-field-/validations')).getByTestId(`studio-field-/validations/${index}`)
  return within(row)
    .getAllByRole('cell')
    .find((cell) => cell.querySelector('a, button:not([aria-label="Drag to reorder"])') !== null)!
}

/** The link or button of the name of the Validations table's row `index`, which opens the validation's panel. */
function validationLink(index: number): HTMLElement {
  return validationNameCell(index).querySelector<HTMLElement>('a, button')!
}

/** The name of field `index` in the Fields table, which opens the field's drawer. */
function entityFieldLinkOf(index: number): HTMLElement {
  return entityFieldLink(
    within(screen.getByTestId('studio-field-/fields')).getByTestId(`studio-field-/fields/${index}`),
  )
}

/** The side panel of the open validation. */
const validationPanel = () => screen.getByTestId('studio-validation-panel')

/** Clicks the name of validation `index` and returns its side panel. */
async function openValidation(index: number): Promise<HTMLElement> {
  await userEvent.click(validationLink(index))
  return await screen.findByTestId('studio-validation-panel')
}

/** Clicks Add validation, on the toolbar of the Validations table, and returns the new validation's side panel. */
async function addValidation(): Promise<HTMLElement> {
  await userEvent.click(screen.getByRole('button', { name: text('shell.studio.entity.addValidation') }))
  return await screen.findByTestId('studio-validation-panel')
}

/** Clicks the name of index `index` in the Indexes table and returns its side panel. */
async function openIndex(index: number): Promise<HTMLElement> {
  const row = within(screen.getByTestId('studio-field-/indexes')).getByTestId(`studio-field-/indexes/${index}`)
  await userEvent.click(row.querySelector<HTMLElement>('[data-field-name] a, [data-field-name] button')!)
  return await screen.findByTestId('studio-index-panel')
}

/** The text of Name, Message and Field of validation `index`'s row in the Validations table. */
function validationCells(index: number): string[] {
  const cell = validationNameCell(index)
  return [cell, cell.nextElementSibling!, cell.nextElementSibling!.nextElementSibling!].map(
    (each) => each.textContent ?? '',
  )
}

/** The validations of the table, by the name in each row's first link or button. */
function validationNames(): string[] {
  return within(screen.getByTestId('studio-field-/validations'))
    .queryAllByTestId(/^studio-field-\/validations\/\d+$/)
    .map((row) => {
      const index = Number(row.getAttribute('data-testid')!.split('/').pop())
      return validationNameCell(index).textContent ?? ''
    })
}

/** Clicks Done, or Add validation for a new validation, in the validation's panel. */
async function finishValidation(main: string = text('shell.sidePanel.done')): Promise<void> {
  await userEvent.click(within(validationPanel()).getByRole('button', { name: main }))
}

describe('EntityDesigner', () => {
  it('shows the header and the fields of the entity', async () => {
    renderDesigner(entity())

    expect(screen.getByRole('textbox', { name: text('shell.studio.field.entity.name') })).toHaveValue('Invoice')
    expect(
      within(screen.getByTestId('studio-field-/label')).getByRole('textbox', { name: languageName('en', 'en') }),
    ).toHaveValue('Invoice')
    expect(within(screen.getByTestId('studio-field-/displayField')).getByText('code')).toBeInTheDocument()
    expect(
      within(within(await openEntityField(1)).getByTestId('studio-field-/fields/1/maxLength')).getByRole('spinbutton'),
    ).toHaveValue('20')
    expect(
      within(within(await openEntityField(0)).getByTestId('studio-field-/fields/0/name')).getByRole('textbox'),
    ).toHaveValue('total')
  })

  it('shows the columns Name, Label, Type, Required, Unique and Source, with Yes, No or the dash for Required and Unique', () => {
    renderDesigner(
      entity({
        fields: [
          { name: 'total', type: 'decimal', required: true, unique: true },
          { name: 'code', type: 'text', maxLength: 20 },
          { name: 'lines', type: 'child-collection', target: 'Supplier' },
          { name: 'scan', type: 'file' },
        ],
      }),
    )

    expect(columnHeaders()).toEqual(['Field name', 'Field label', 'Field type', 'Required', 'Unique', 'Source'])
    expect(fieldCells(0)).toEqual(['total', '—', 'Decimal', 'Yes', 'Yes', 'Input'])
    expect(fieldCells(1)).toEqual(['code', '—', 'Text', 'No', 'No', 'Input'])
    expect(fieldCells(2)).toEqual(['lines', '—', 'Child collection of Supplier', '—', '—', 'Input'])
    expect(fieldCells(3)).toEqual(['scan', '—', 'File', 'No', '—', 'Input'])
  })

  it('offers the Columns button on the Fields table, which lists each column in its dialog', async () => {
    renderDesigner(
      entity({
        fields: [
          { name: 'total', type: 'decimal' },
          { name: 'code', type: 'text' },
        ],
      }),
    )

    const fields = within(screen.getByTestId('studio-field-/fields'))
    await userEvent.click(fields.getByRole('button', { name: text('shell.table.columns') }))

    for (const title of ['Field name', 'Field label', 'Field type', 'Required', 'Unique', 'Source']) {
      expect(within(dialog()).getByRole('checkbox', { name: title })).toBeChecked()
    }
  })

  it('reads a reference as Reference to its target label, its name where the entity has no label, and a text as Text', () => {
    const withLabel = {
      ...names,
      entities: [
        ...names.entities,
        { id: 'e3', name: 'OrgUnit', labelKey: 'entity.department', module: null, fields: [] },
      ],
      texts: [...names.texts, { key: 'entity.department', texts: { en: 'Department', vi: 'Phòng ban' }, usedBy: 1 }],
    } as unknown as StudioNames
    renderDesigner(
      entity({
        fields: [
          { name: 'unit', type: 'reference', target: 'OrgUnit' },
          { name: 'vendor', type: 'reference', target: 'Supplier' },
          { name: 'lower', type: 'reference', target: 'orgunit' },
          { name: 'empty', type: 'reference' },
          { name: 'note', type: 'text' },
        ],
      }),
      vi.fn(),
      withLabel,
    )

    expect(fieldCells(0)[2]).toBe('Reference to Department')
    expect(fieldCells(1)[2]).toBe('Reference to Supplier')
    expect(fieldCells(2)[2]).toBe('Reference to Department')
    expect(fieldCells(3)[2]).toBe('Reference to —')
    expect(fieldCells(4)[2]).toBe('Text')
  })

  it('links the target of a reference to its entity, and links the name of the field to its drawer', () => {
    renderDesigner(entity({ fields: [{ name: 'unit', type: 'reference', target: 'OrgUnit' }] }), vi.fn(), withTargets)

    const row = screen.getByTestId('studio-field-/fields/0')
    expect(within(row).getByRole('link', { name: 'Department' })).toHaveAttribute(
      'href',
      studioResourceAddress('Shop', 'e3'),
    )
    expect(within(row).getByRole('link', { name: 'unit' })).toHaveAttribute('href', '/?field=unit')
  })

  it('links a target with no label by its name, and a module entity by its own id at its module view', () => {
    renderDesigner(
      entity({
        fields: [
          { name: 'vendor', type: 'reference', target: 'Supplier' },
          { name: 'unit', type: 'reference', target: 'organization/Department' },
          { name: 'staff', type: 'child-collection', target: 'organization/Employee' },
        ],
      }),
      vi.fn(),
      withTargets,
    )

    expect(
      within(screen.getByTestId('studio-field-/fields/0')).getByRole('link', { name: 'Supplier' }),
    ).toHaveAttribute('href', studioResourceAddress('Shop', 'e2'))
    expect(
      within(screen.getByTestId('studio-field-/fields/1')).getByRole('link', { name: 'Department' }),
    ).toHaveAttribute('href', studioResourceAddress('Shop', 'e4'))
    expect(
      within(screen.getByTestId('studio-field-/fields/2')).getByRole('link', { name: 'Employee' }),
    ).toHaveAttribute('href', studioResourceAddress('Shop', 'e5'))
  })

  it('shows a target the application does not have, and a reference with none, with no link', () => {
    renderDesigner(
      entity({
        fields: [
          { name: 'ghost', type: 'reference', target: 'Missing' },
          { name: 'empty', type: 'reference' },
        ],
      }),
      vi.fn(),
      withTargets,
    )

    expect(fieldCells(0)[2]).toBe('Reference to Missing')
    expect(fieldCells(1)[2]).toBe('Reference to —')
    // Only the names of the fields are links, and no target is.
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(['ghost', 'empty'])
  })

  it('shows a target as text, with no link, until the names have loaded', () => {
    renderDesigner(entity({ fields: [{ name: 'vendor', type: 'reference', target: 'Supplier' }] }), vi.fn(), null)

    expect(fieldCells(0)[2]).toBe('Reference to Supplier')
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual(['vendor'])
  })

  describe('the search of the Fields table', () => {
    const searchedFields = [
      { name: 'total', type: 'decimal', label: { textKey: 'field.total' } },
      { name: 'code', type: 'text' },
      { name: 'count', type: 'integer', label: { textKey: 'field.size' } },
    ]

    function renderSearched(locale: string) {
      render(
        <PlatformContext.Provider value={platformIn(locale)}>
          <Providers loaded={withTargets}>
            <EntityDesigner value={entity({ fields: searchedFields })} onChange={vi.fn()} application="Shop" />
          </Providers>
        </PlatformContext.Provider>,
      )
    }

    it('narrows the rows by a field name, as the search box is typed in and entered', async () => {
      renderSearched('en')

      await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'cod{Enter}')

      expect(entityFieldNames()).toEqual(['code'])
    })

    it('narrows the rows by the label as the Label cell shows it, and not by its text key', async () => {
      renderSearched('en')

      await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'quantity{Enter}')
      expect(entityFieldNames()).toEqual(['count'])

      await userEvent.clear(screen.getByRole('searchbox', { name: text('shell.table.search') }))
      await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'field.size{Enter}')
      expect(screen.queryAllByTestId(/^studio-field-\/fields\/\d+$/)).toHaveLength(0)
    })

    it("narrows the rows by the label in the author's language", async () => {
      renderSearched('vi')

      await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'số lượng{Enter}')

      expect(entityFieldNames()).toEqual(['count'])
    })
  })

  it('shows Source as Input, Computed, Sequence, Creator or Matched, and a text field with userId or creator as Person', () => {
    renderDesigner(
      entity({
        fields: [
          { name: 'stamp', type: 'text', default: "'draft'", searchable: true, sensitive: true },
          { name: 'total', type: 'decimal', expression: 'total * 2', default: '1' },
          { name: 'number', type: 'text', sequence: 'InvoiceNumbers', creator: true },
          { name: 'author', type: 'text', creator: true },
          { name: 'owner', type: 'text', userId: true, default: "'x'" },
          { name: 'supplier', type: 'reference', target: 'Supplier', match: { field: 'code', from: 'code' } },
        ],
      }),
    )

    expect(fieldCells(0).slice(2, 3).concat(fieldCells(0)[5])).toEqual(['Text', 'Input'])
    expect(fieldCells(1)[5]).toBe('Computed')
    expect(fieldCells(2)[5]).toBe('Sequence')
    expect(fieldCells(3)[5]).toBe('Creator')
    expect(fieldCells(3)[2]).toBe('Person')
    expect(fieldCells(4)[2]).toBe('Person')
    expect(fieldCells(4)[5]).toBe('Input')
    expect(fieldCells(5)[5]).toBe('Matched')
  })

  it('names each entity input by its label and describes it by its help', async () => {
    renderDesigner(entity({ description: { textKey: 'entity.invoice.description' } }))

    expect(screen.getByRole('textbox', { name: labelOf('name') })).toHaveAccessibleDescription(helpOf('name'))
    expect(screen.getByRole('group', { name: labelOf('label') })).toHaveAccessibleDescription(helpOf('label'))
    expect(screen.getByRole('group', { name: labelOf('description') })).toHaveAccessibleDescription(
      helpOf('description'),
    )
    expect(
      within(screen.getByTestId('studio-field-/displayField')).getByRole('combobox', {
        name: labelOf('displayField'),
      }),
    ).toHaveAccessibleDescription(helpOf('displayField'))
    expect(
      within(within(await openEntityField(1)).getByTestId('studio-field-/fields/1/maxLength')).getByRole('spinbutton', {
        name: labelOf('fields.maxLength'),
      }),
    ).toHaveAccessibleDescription(helpOf('fields.maxLength'))
  })

  it('names the currency inputs by their labels and describes them by their help', async () => {
    renderDesigner(
      entity({
        fields: [
          { name: 'code', type: 'text' },
          { name: 'fixed', type: 'money', currency: 'USD' },
          { name: 'variable', type: 'money', currencyField: 'code' },
        ],
      }),
    )

    const fixed = within(await openEntityField(1))
    expect(fixed.getByRole('radiogroup', { name: labelOf('fields.currencySource') })).toHaveAccessibleDescription(
      helpOf('fields.currencySource'),
    )
    expect(fixed.getByRole('textbox', { name: labelOf('fields.currency') })).toHaveAccessibleDescription(
      helpOf('fields.currency'),
    )
    expect(
      within(await openEntityField(2)).getByRole('combobox', {
        name: labelOf('fields.currencyField'),
      }),
    ).toHaveAccessibleDescription(helpOf('fields.currencyField'))
  })

  it('describes each option of the currency source by its help', async () => {
    const fields = renderEditing(
      entity({ fields: [{ name: 'amount', type: 'money', label: aLabel, currency: 'USD' }] }),
    )
    const amount = within(await openEntityField(0))

    for (const [option, label] of [
      ['code', /^Fixed code/],
      ['field', /^From a field/],
    ] as const) {
      const radio = amount.getByRole('radio', { name: label })
      const description = radio.getAttribute('aria-describedby')
      expect(description).not.toBeNull()
      expect(document.getElementById(description!)).toHaveTextContent(helpOf(`fields.currencySource.${option}`))
      expect(radio).toHaveAccessibleDescription(helpOf(`fields.currencySource.${option}`))
    }
    expect(amount.getByRole('radio', { name: /^Fixed code/ })).toBeChecked()
    expect(amount.getByText(labelOf('fields.currencySource.field'))).toBeVisible()

    await userEvent.click(amount.getByRole('radio', { name: /^From a field/ }))
    expect(amount.getByRole('radio', { name: /^From a field/ })).toBeChecked()
    await doneEntityField()
    expect(fields()[0]).toEqual({ name: 'amount', type: 'money', label: aLabel, currencyField: '' })
  })

  it.each([
    ['searchable', 'Searchable', undefined],
    ['sensitive', 'Sensitive', false],
  ] as const)(
    'draws %s as a checkbox with its help and writes its pointer when it is toggled',
    async (setting, label, off) => {
      const fields = renderEditing(entity({ fields: [{ name: 'code', type: 'text', label: aLabel }] }))
      const code = within(await openSearchPrivacy(await openEntityField(0)))

      const input = code.getByRole('checkbox', { name: label })
      expect(label).toBe(labelOf(`fields.${setting}`))
      expect(input).toHaveAccessibleDescription(helpOf(`fields.${setting}`))
      expect(input).not.toBeChecked()

      await userEvent.click(input)
      expect(code.getByRole('checkbox', { name: label })).toBeChecked()
      const ticked = within(await openSearchPrivacy(await reopenedPanel(0)))
      expect(fields()[0]).toEqual({ name: 'code', type: 'text', label: aLabel, [setting]: true })

      await userEvent.click(ticked.getByRole('checkbox', { name: label }))
      await doneEntityField()
      expect(fields()[0]).toEqual({
        name: 'code',
        type: 'text',
        label: aLabel,
        ...(off === undefined ? {} : { [setting]: off }),
      })
    },
  )

  it('shows Exact lookup only on a sensitive field, and unticking Sensitive removes it in one change', async () => {
    const onChange = renderDesigner(
      entity({
        fields: [{ name: 'code', type: 'text', label: aLabel, sensitive: true, exactLookup: true, searchable: true }],
      }),
    )
    const code = within(await openSearchPrivacy(await openEntityField(0)))

    const lookup = code.getByRole('checkbox', { name: labelOf('fields.exactLookup') })
    expect(lookup).toHaveAccessibleDescription(helpOf('fields.exactLookup'))
    expect(lookup).toBeChecked()

    await userEvent.click(code.getByRole('checkbox', { name: labelOf('fields.sensitive') }))
    expect(onChange).not.toHaveBeenCalled()
    await doneEntityField()
    expect(onChange).toHaveBeenCalledTimes(1)
    const [pointer, next] = onChange.mock.calls[0]
    expect(pointer).toBe('/fields/0')
    expect(next).toEqual({ name: 'code', type: 'text', label: aLabel, sensitive: false, searchable: true })
    expect(Object.keys(next)).toEqual(['name', 'type', 'label', 'sensitive', 'searchable'])
  })

  it('offers Exact lookup once Sensitive is ticked, and writes it as a toggle', async () => {
    const fields = renderEditing(entity({ fields: [{ name: 'code', type: 'text', label: aLabel }] }))
    const code = within(await openSearchPrivacy(await openEntityField(0)))

    expect(code.queryByRole('checkbox', { name: labelOf('fields.exactLookup') })).toBeNull()
    expect(code.queryByTestId('studio-field-/fields/0/exactLookup')).toBeNull()
    await userEvent.click(code.getByRole('checkbox', { name: labelOf('fields.sensitive') }))
    await userEvent.click(code.getByRole('checkbox', { name: labelOf('fields.exactLookup') }))
    const ticked = within(await openSearchPrivacy(await reopenedPanel(0)))
    expect(fields()[0]).toEqual({ name: 'code', type: 'text', label: aLabel, sensitive: true, exactLookup: true })

    await userEvent.click(ticked.getByRole('checkbox', { name: labelOf('fields.exactLookup') }))
    await doneEntityField()
    expect(fields()[0]).toEqual({ name: 'code', type: 'text', label: aLabel, sensitive: true })
  })

  it('shows General, Fields, Validations and Indexes as sections in that order, each with its line and a rule before all but the first', () => {
    renderDesigner(entity())

    const names = ['general', 'fields', 'validations', 'indexes'] as const
    const regions = screen.getAllByRole('region')
    expect(regions.map((region) => region.dataset.testid)).toEqual(names.map((name) => `studio-section-${name}`))
    names.forEach((name, position) => {
      const region = screen.getByRole('region', { name: sectionOf(name) })
      expect(region).toBe(regions[position])
      expect(within(region).getByText(sectionOf(`${name}.line`))).toBeVisible()
      const previous = region.previousElementSibling
      if (position === 0) {
        expect(previous).toBeNull()
      } else {
        expect(previous).toHaveAttribute('role', 'separator')
      }
    })
  })

  it('shows the name, label, description and display field in General, and no id, kind or formatVersion', () => {
    renderDesigner(entity({ description: { textKey: 'entity.invoice.description' } }))

    const general = within(screen.getByTestId('studio-section-general'))
    expect(general.getByRole('textbox', { name: labelOf('name') })).toHaveAccessibleDescription(helpOf('name'))
    expect(general.getByRole('group', { name: labelOf('label') })).toHaveAccessibleDescription(helpOf('label'))
    expect(general.getByRole('group', { name: labelOf('description') })).toHaveAccessibleDescription(
      helpOf('description'),
    )
    expect(general.getByRole('combobox', { name: labelOf('displayField') })).toHaveAccessibleDescription(
      helpOf('displayField'),
    )
    for (const key of ['id', 'kind', 'formatVersion']) {
      expect(screen.queryByTestId(`studio-field-/${key}`), key).toBeNull()
    }
  })

  it("puts Add field in the Fields table's toolbar, not in the section's heading, and a click opens New field and adds no row", async () => {
    const fields = renderEditing(entity({ fields: [{ name: 'a', type: 'text' }] }))
    const section = screen.getByTestId('studio-section-fields')
    const heading = within(section).getByRole('heading', { name: sectionOf('fields') })
    const add = within(within(section).getByTestId('axis-table-actions')).getByRole('button', {
      name: text('shell.studio.entity.addField'),
    })

    // The button is inside the table's own toolbar, below the heading, and the main action of the table, outlined.
    expect(follows(heading, add)).toBe(true)
    expect(screen.getByTestId('studio-field-/fields').contains(add)).toBe(true)
    expect(buttonVariant(add)).toBe('outlined')
    expect(screen.getAllByRole('button', { name: text('shell.studio.entity.addField') })).toHaveLength(1)
    await userEvent.click(add)
    expect(await screen.findByRole('complementary', { name: text('shell.studio.entity.newField') })).toBeVisible()
    expect(fields()).toEqual([{ name: 'a', type: 'text' }])
    expect(entityFieldNames()).toEqual(['a'])
  })

  describe('label from the draft', () => {
    const labelled = [
      { name: 'total', type: 'decimal', label: { textKey: 'field.total' } },
      { name: 'code', type: 'text', label: { textKey: 'field.code' } },
      { name: 'note', type: 'text' },
    ]

    function renderLabelled(locale: string, texts: LabelTextsValue['texts']) {
      render(
        <PlatformContext.Provider value={platformIn(locale)}>
          <Providers loaded={names} labels={{ ...labelContext, texts }}>
            <EntityDesigner value={entity({ fields: labelled })} onChange={vi.fn()} application="Shop" />
          </Providers>
        </PlatformContext.Provider>,
      )
    }

    it("reads each label from the draft's texts in the author's language, and the dash where a field has none", () => {
      renderLabelled('vi', { 'field.total': { en: 'Grand total', vi: 'Tổng cộng' } })

      expect(fieldCells(0)[1]).toBe('Tổng cộng')
      // `field.code` has no text, so the cell shows the dash and not the text key.
      expect(fieldCells(1)[1]).toBe('—')
      expect(fieldCells(2)[1]).toBe('—')
    })

    it("reads the English text where the draft has none in the author's language", () => {
      renderLabelled('vi', { 'field.total': { en: 'Grand total' } })

      expect(fieldCells(0)[1]).toBe('Grand total')
    })

    it('searches and filters by the label as the cell shows it', async () => {
      renderLabelled('en', { 'field.total': { en: 'Grand total', vi: 'Tổng cộng' } })

      await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'grand{Enter}')

      expect(entityFieldNames()).toEqual(['total'])
    })
  })

  describe('reordering', () => {
    afterEach(() => vi.restoreAllMocks())

    /** The first drag handle, once the drag code has loaded: until then the handles are off. */
    async function firstHandle() {
      const name = text('shell.table.dragToReorder')
      await waitFor(() => expect(screen.getAllByRole('button', { name })[0]).toBeEnabled())
      return screen.getAllByRole('button', { name })[0]
    }

    async function dropOneDown(handle: HTMLElement) {
      handle.focus()
      await userEvent.keyboard(' ')
      await userEvent.keyboard('{ArrowDown}')
      await userEvent.keyboard(' ')
    }

    const three = [
      { name: 'a', type: 'text' },
      { name: 'b', type: 'text' },
      { name: 'c', type: 'text' },
    ]

    it("moves a field with the keyboard and puts the new order into the draft's fields", async () => {
      stackRows()
      const fields = renderEditing(entity({ fields: three }))

      await dropOneDown(await firstHandle())

      await waitFor(() => expect(fields().map((field) => field.name)).toEqual(['b', 'a', 'c']))
      expect(entityFieldNames()).toEqual(['b', 'a', 'c'])
    })

    it('reports the origins in the new order', async () => {
      stackRows()
      const onOriginsChange = vi.fn()
      render(
        <Providers loaded={names}>
          <EntityDesigner
            value={entity({ fields: three })}
            onChange={vi.fn()}
            application="Shop"
            origins={['a', 'b', null]}
            onOriginsChange={onOriginsChange}
          />
        </Providers>,
      )

      await dropOneDown(await firstHandle())

      await waitFor(() => expect(onOriginsChange).toHaveBeenCalledWith(['b', 'a', null]))
    })

    it('keeps the open drawer on its field after the field is moved', async () => {
      stackRows()
      renderEditing(entity({ fields: three }))
      await openEntityField(0)
      expect(screen.getByRole('complementary', { name: 'a' })).toBeInTheDocument()

      await dropOneDown(await firstHandle())

      await waitFor(() => expect(entityFieldNames()).toEqual(['b', 'a', 'c']))
      expect(screen.getByRole('complementary', { name: 'a' })).toBeInTheDocument()
      expect(
        within(screen.getByRole('complementary', { name: 'a' })).getByRole('textbox', {
          name: text('shell.studio.field.entity.fields.name'),
        }),
      ).toHaveValue('a')
    })

    it('turns the handles off while a search is applied', async () => {
      renderEditing(entity({ fields: three }))
      await userEvent.type(screen.getByRole('searchbox', { name: text('shell.table.search') }), 'a{Enter}')

      const off = await screen.findAllByRole('button', { name: text('shell.table.reorderOff') })
      off.forEach((handle) => expect(handle).toBeDisabled())
    })
  })

  it('shows a read-only author no Add field, no drag handle and no Move up, Move down or Delete', async () => {
    renderDesigner(entity(), vi.fn(), names, true)
    await screen.findByTestId('studio-field-/fields/0')

    expect(screen.queryByRole('button', { name: text('shell.studio.entity.addField') })).toBeNull()
    for (const name of [text('shell.table.dragToReorder'), text('shell.table.reorderOff')]) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    for (const index of [0, 1, 2]) {
      const row = within(screen.getByTestId(`studio-field-/fields/${index}`))
      for (const name of [
        'shell.studio.entity.moveUp',
        'shell.studio.entity.moveDown',
        'shell.studio.entity.removeField',
      ]) {
        expect(row.queryByRole('button', { name: text(name as TextKey) })).toBeNull()
      }
    }
    expect(fieldCells(0, false)).toEqual(['total', 'Total', 'Decimal', 'No', 'Yes', 'Input'])
  })

  it('opens a field in a drawer named by its name, with its inputs at their ids, and keeps every row', async () => {
    renderDesigner(entity())
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(screen.queryByTestId('studio-field-/fields/1/maxLength')).toBeNull()

    const drawer = await openEntityField(1)

    expect(drawer).toBe(screen.getByRole('complementary', { name: 'code' }))
    for (const id of ['name', 'label', 'type', 'help', 'required', 'unique', 'maxLength']) {
      expect(within(drawer).getByTestId(`studio-field-/fields/1/${id}`), id).toBeInTheDocument()
    }
    for (const [id, role, label] of [
      ['name', 'textbox', 'Name'],
      ['type', 'combobox', 'Type'],
    ]) {
      const area = within(within(drawer).getByTestId(`studio-field-/fields/1/${id}`))
      expect(area.getByText('*'), id).toBeInTheDocument()
      expect(area.getByRole(role, { name: label }), id).toHaveAttribute('aria-required', 'true')
    }
    expect(within(drawer).getByRole('textbox', { name: text('shell.studio.field.entity.fields.name') })).toHaveValue(
      'code',
    )
    // The table keeps every row, and only the row has a `studio-field-` id in it.
    expect(screen.getAllByTestId(/^studio-field-\/fields\/\d+$/)).toHaveLength(3)
    expect(entityFieldNames()).toEqual(['total', 'code', 'note'])
  })

  describe('the address of the field drawer', () => {
    it('opens a field by its name as &field=<name>, with focus in its name, and Back closes it', async () => {
      const { router } = renderAddressed(entity(), ['/studio?app=Shop'])

      const drawer = await openEntityField(1)

      expect(drawer).toBe(screen.getByRole('complementary', { name: 'code' }))
      expect(router.state.location.search).toBe('?app=Shop&field=code')
      expect(router.state.historyAction).toBe('PUSH')
      // The panel opens on Label, the first box of General.
      expect(within(within(drawer).getByTestId('studio-field-/fields/1/label')).getByRole('textbox')).toHaveFocus()

      await act(() => router.navigate(-1))
      await waitFor(() => expect(screen.queryByTestId('studio-field-drawer')).toBeNull())
      expect(router.state.location.search).toBe('?app=Shop')
    })

    it('links the name of a field to &field=<name>, and a plain click opens the drawer in place', async () => {
      const { router } = renderAddressed(entity(), ['/studio?app=Shop'])

      const link = await screen.findByRole('link', { name: 'code' })
      expect(link).toHaveAttribute('href', '/studio?app=Shop&field=code')
      await userEvent.click(link)

      expect(await screen.findByTestId('studio-field-drawer')).toBeVisible()
      expect(router.state.location.search).toBe('?app=Shop&field=code')
      expect(router.state.historyAction).toBe('PUSH')
    })

    it('leaves a Ctrl+click on a field name to the browser, which opens a new tab, and opens no drawer', async () => {
      const { router } = renderAddressed(entity(), ['/studio?app=Shop'])

      fireEvent.click(await screen.findByRole('link', { name: 'code' }), { ctrlKey: true })

      expect(screen.queryByTestId('studio-field-drawer')).toBeNull()
      expect(router.state.location.search).toBe('?app=Shop')
    })

    it('shows a field with no name as a button named Unnamed field, with no link', async () => {
      renderDesigner(entity({ fields: [{ name: '', type: 'text' }] }))

      const cell = (await screen.findByTestId('studio-field-/fields/0')).querySelector<HTMLElement>(
        '[data-field-name]',
      )!
      expect(within(cell).getByRole('button', { name: text('shell.studio.entity.unnamedField') })).toBeInTheDocument()
      expect(within(cell).queryByRole('link')).not.toBeInTheDocument()
    })

    it('opens the drawer of the field at an address that names it, and of no other', async () => {
      renderAddressed(entity(), ['/studio?app=Shop&field=code'])

      expect(await screen.findByRole('complementary', { name: 'code' })).toBeVisible()
    })

    it('opens nothing for a name that no field has, and drops it from the address with a replace', async () => {
      const { router } = renderAddressed(entity(), ['/studio?app=Shop&field=nope'])

      await waitFor(() => expect(router.state.location.search).toBe('?app=Shop'))
      expect(router.state.historyAction).toBe('REPLACE')
      expect(screen.queryByRole('complementary')).toBeNull()
    })

    it('removes field from the address when Close is pressed, and returns focus to the name of the field', async () => {
      const { router } = renderAddressed(entity(), ['/studio?app=Shop'])
      const drawer = await openEntityField(1)

      await userEvent.click(within(drawer).getByRole('button', { name: text('shell.sidePanel.close') }))

      await waitFor(() => expect(screen.queryByTestId('studio-field-drawer')).toBeNull())
      expect(router.state.location.search).toBe('?app=Shop')
      expect(within(screen.getByTestId('studio-field-/fields/1')).getAllByRole('link')[0]).toHaveFocus()
    })

    it('names the panel Close button by the platform text shell.sidePanel.close', async () => {
      // The test overrides this platform text on purpose, so it proves the panel button reads this exact key.
      const closeKey: TextKey = 'shell.sidePanel.close'
      renderDesigner(entity(), vi.fn(), names, false, { ...platformEnglish, [closeKey]: 'Close the field' })

      const drawer = await openEntityField(1)

      expect(within(drawer).getByRole('button', { name: 'Close the field' })).toBeInTheDocument()
      expect(within(drawer).queryByRole('button', { name: text('shell.sidePanel.close') })).toBeNull()
    })

    it('holds a rename in the panel, and Done puts it, closes the panel and lets Back reopen the renamed field', async () => {
      const { content, router } = renderAddressed(entityLabelled(1), ['/studio?app=Shop'])
      const drawer = await openEntityField(1)
      const name = within(drawer).getByRole('textbox', { name: text('shell.studio.field.entity.fields.name') })

      await userEvent.clear(name)
      await userEvent.type(name, 'sku')

      // Nothing reaches the table, the draft, the panel's head or the address while the name is typed.
      expect(entityFieldNames()).toEqual(['total', 'code', 'note'])
      expect((content().fields as { name: string }[])[1].name).toBe('code')
      expect(screen.getByRole('complementary', { name: 'code' })).toBe(drawer)
      expect(router.state.location.search).toBe('?app=Shop&field=code')

      await doneEntityField()

      expect((content().fields as { name: string }[])[1].name).toBe('sku')
      expect(entityFieldNames()).toEqual(['total', 'sku', 'note'])
      expect(screen.queryByTestId('studio-field-drawer')).toBeNull()
      expect(router.state.location.search).toBe('?app=Shop')
      expect(within(screen.getByTestId('studio-field-/fields/1')).getAllByRole('link')[0]).toHaveFocus()

      // The entry the panel opened with now names the renamed field, so Back reopens it.
      await act(() => router.navigate(-1))
      await waitFor(() => expect(router.state.location.search).toBe('?app=Shop&field=sku'))
      expect(await screen.findByRole('complementary', { name: 'sku' })).toBeVisible()
    })

    it('drops a held change on Cancel, closes the panel and returns the focus to the name of the field', async () => {
      const { content, router } = renderAddressed(entity(), ['/studio?app=Shop'])
      const before = content()
      const drawer = await openEntityField(1)

      await userEvent.type(
        within(within(drawer).getByTestId('studio-field-/fields/1/maxLength')).getByRole('spinbutton'),
        '5',
      )
      await cancelEntityField()

      expect(content()).toEqual(before)
      expect(screen.queryByRole('complementary')).toBeNull()
      expect(router.state.location.search).toBe('?app=Shop')
      expect(document.activeElement).toBe(
        screen.getByTestId('studio-field-/fields/1').querySelector('[data-field-name] a'),
      )
    })

    it('asks before Cancel drops a held change, and Discard drops it and returns the focus to the name of the field', async () => {
      const { content, router } = renderAddressed(entity(), ['/studio?app=Shop'])
      const before = content()
      const drawer = await openEntityField(1)
      const maxLength = within(within(drawer).getByTestId('studio-field-/fields/1/maxLength')).getByRole('spinbutton')
      await userEvent.clear(maxLength)
      await userEvent.type(maxLength, '5')

      await userEvent.click(within(drawer).getByRole('button', { name: text('shell.sidePanel.cancel') }))

      const dialog = await screen.findByRole('dialog')
      expect(dialog).toHaveTextContent(text('shell.sidePanel.discardTitle'))
      expect(screen.getByTestId('studio-field-drawer')).toBeInTheDocument()
      await userEvent.click(within(dialog).getByRole('button', { name: text('shell.sidePanel.discard') }))

      await waitFor(() => expect(screen.queryByTestId('studio-field-drawer')).toBeNull())
      expect(content()).toEqual(before)
      expect(router.state.location.search).toBe('?app=Shop')
      expect(document.activeElement).toBe(
        screen.getByTestId('studio-field-/fields/1').querySelector('[data-field-name] a'),
      )
    })

    it('keeps the panel and the held change when Keep editing is pressed, and reaches nothing in the draft', async () => {
      const { content } = renderAddressed(entity(), ['/studio?app=Shop'])
      const before = content()
      const drawer = await openEntityField(1)
      const maxLength = within(within(drawer).getByTestId('studio-field-/fields/1/maxLength')).getByRole('spinbutton')
      await userEvent.clear(maxLength)
      await userEvent.type(maxLength, '5')

      await userEvent.click(within(drawer).getByRole('button', { name: text('shell.sidePanel.cancel') }))
      await userEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: text('shell.sidePanel.keepEditing') }),
      )

      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.getByTestId('studio-field-drawer')).toBeInTheDocument()
      expect(maxLength).toHaveValue('5')
      expect(content()).toEqual(before)
    })

    it('closes the panel with no dialog on Cancel when the field has no edit', async () => {
      const { content } = renderAddressed(entity(), ['/studio?app=Shop'])
      const before = content()
      const drawer = await openEntityField(1)

      await userEvent.click(within(drawer).getByRole('button', { name: text('shell.sidePanel.cancel') }))

      expect(screen.queryByRole('dialog')).toBeNull()
      await waitFor(() => expect(screen.queryByTestId('studio-field-drawer')).toBeNull())
      expect(content()).toEqual(before)
    })

    it('drops a held change when another field opens, and the new panel shows that field as the draft has it', async () => {
      const { content } = renderAddressed(entity(), ['/studio?app=Shop'])
      const before = content()
      await userEvent.type(
        within(within(await openEntityField(1)).getByTestId('studio-field-/fields/1/maxLength')).getByRole(
          'spinbutton',
        ),
        '5',
      )

      await openEntityField(2)
      const back = within(await openEntityField(1))

      expect(back.getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.maxLength') })).toHaveValue(
        '20',
      )
      expect(content()).toEqual(before)
    })

    it('opens New field, which has no name, with no field in the address', async () => {
      const { router } = renderAddressed(entity(), ['/studio?app=Shop'])

      await addEntityField()

      expect(await screen.findByRole('complementary', { name: text('shell.studio.entity.newField') })).toBeVisible()
      expect(router.state.location.search).toBe('?app=Shop')
    })

    it('drops a new field when another field opens, and adds nothing', async () => {
      const { content, router } = renderAddressed(entity(), ['/studio?app=Shop'])

      await userEvent.type(newFieldLabelBox(await addEntityField(), 3), 'Extra')
      await userEvent.click(entityFieldLinkOf(2))

      expect(await screen.findByRole('complementary', { name: 'note' })).toBeVisible()
      expect(screen.queryByRole('complementary', { name: text('shell.studio.entity.newField') })).toBeNull()
      expect(router.state.location.search).toBe('?app=Shop&field=note')
      expect((content().fields as unknown[]).length).toBe(3)
    })

    it('opens the drawer of a diagnostic inside a field, with focus at that setting', async () => {
      const fields = entity().fields
      const value = entity({ fields: [...fields.slice(0, 2), { name: 'note', type: 'text', maxLength: 30 }] })
      const router = renderRouted(
        <EntityDesigner value={value} onChange={vi.fn()} application="Shop" path="/fields/2/maxLength" />,
        ['/studio?app=Shop'],
      )

      const drawer = await screen.findByRole('complementary', { name: 'note' })

      expect(router.state.location.search).toBe('?app=Shop&field=note')
      await waitFor(() =>
        expect(
          within(drawer).getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.maxLength') }),
        ).toHaveFocus(),
      )
    })

    it('focuses the drawer when the drawer shows no element for the path of a diagnostic', async () => {
      const value = entity({ fields: [...entity().fields.slice(0, 2), { name: 'note', type: 'text' }] })
      renderRouted(<EntityDesigner value={value} onChange={vi.fn()} application="Shop" path="/fields/2/bogus" />, [
        '/studio?app=Shop',
      ])

      expect(await screen.findByTestId('studio-field-drawer')).toHaveFocus()
    })

    it("gives the groups of the field drawer the panel's inset, not the page's, and the groups of the General section the inset of the page", async () => {
      const value = entity({ fields: [...entity().fields.slice(0, 2), { name: 'note', type: 'text' }] })
      renderRouted(
        <ContentInsetContext.Provider value={24}>
          <EntityDesigner value={value} onChange={vi.fn()} application="Shop" />
        </ContentInsetContext.Provider>,
        ['/studio?app=Shop&field=note'],
      )

      const drawer = await screen.findByTestId('studio-field-drawer')
      const drawerInsets = within(drawer).getAllByTestId('content-inset')
      const generalInsets = within(screen.getByTestId('studio-section-general')).getAllByTestId('content-inset')

      expect(drawerInsets.length).toBeGreaterThan(0)
      // The side panel's inset, 12, which the parts' rules reach past, so none of the page's 24 reaches the drawer.
      drawerInsets.forEach((inset) => expect(inset).toHaveTextContent(/^12$/))
      expect(generalInsets.length).toBeGreaterThan(0)
      generalInsets.forEach((inset) => expect(inset).toHaveTextContent(/^24$/))
    })
  })

  it('reads an empty name as Unnamed field in the table and in the drawer title', async () => {
    renderDesigner(entity({ fields: [{ name: '', type: 'text' }] }))

    expect(entityFieldNames()).toEqual(['Unnamed field'])
    const drawer = await openEntityField(0)

    expect(drawer).toBe(screen.getByRole('complementary', { name: text('shell.studio.entity.unnamedField') }))
  })

  it('marks the keys that the entity schema requires and no others, and announces them as required', async () => {
    renderDesigner(
      entity({
        indexes: [{ name: 'index1', fields: ['code'], unique: true }],
        validations: [
          { name: 'totalPositive', expression: 'total > 0', message: { textKey: 'validation.total' }, field: 'total' },
        ],
      }),
    )

    const marked = (testId: string, role: string, label: string) => {
      const area = within(screen.getByTestId(testId))
      expect(area.getByText('*'), label).toBeInTheDocument()
      expect(area.getByRole(role, { name: label }), label).toHaveAttribute('aria-required', 'true')
    }
    const unmarked = (testId: string, role: string, label: string) => {
      const area = within(screen.getByTestId(testId))
      expect(area.queryByText('*'), label).toBeNull()
      expect(area.getByRole(role, { name: label }), label).not.toHaveAttribute('aria-required')
    }
    marked('studio-field-/name', 'textbox', labelOf('name'))
    unmarked('studio-field-/displayField', 'combobox', labelOf('displayField'))
    // A validation's name, expression and message are required, and its field is optional.
    await openValidation(0)
    marked('studio-field-/validations/0/name', 'textbox', labelOf('validations.name'))
    marked('studio-field-/validations/0/expression', 'textbox', labelOf('validations.expression'))
    expect(
      within(screen.getByTestId('studio-field-/validations/0/message')).getByRole('group', {
        name: labelOf('validations.messageText'),
      }),
    ).toBeInTheDocument()
    expect(within(screen.getByTestId('studio-field-/validations/0/message')).getByText('*')).toBeInTheDocument()
    unmarked('studio-field-/validations/0/field', 'combobox', labelOf('validations.field'))
    // An index's name and fields are required, and its Unique choice is not.
    await openIndex(0)
    marked('studio-field-/indexes/0/name', 'textbox', labelOf('indexes.name'))
    marked('studio-field-/indexes/0/fields', 'combobox', labelOf('indexes.fields'))
    unmarked('studio-field-/indexes/0/unique', 'checkbox', labelOf('indexes.unique'))
  })

  it('marks the target of a reference field and the currency field of a money field as required', async () => {
    renderDesigner(
      entity({
        fields: [
          { name: 'code', type: 'text' },
          { name: 'supplier', type: 'reference', target: 'Supplier' },
          { name: 'amount', type: 'money', currencyField: 'code' },
        ],
      }),
    )

    const target = within(within(await openEntityField(1)).getByTestId('studio-field-/fields/1/target'))
    expect(target.getByText('*')).toBeInTheDocument()
    expect(target.getByRole('combobox', { name: labelOf('fields.target') })).toHaveAttribute('aria-required', 'true')
    const currency = within(within(await openEntityField(2)).getByTestId('studio-field-/fields/2/currencyField'))
    expect(currency.getByText('*')).toBeInTheDocument()
    expect(currency.getByRole('combobox', { name: labelOf('fields.currencyField') })).toHaveAttribute(
      'aria-required',
      'true',
    )
  })

  it('lays an index panel and a validation panel out as a column of one field to a line', async () => {
    renderDesigner(
      entity({
        indexes: [{ name: 'index1', fields: ['code'], unique: true }],
        validations: [
          { name: 'totalPositive', expression: 'total > 0', message: { textKey: 'validation.total' }, field: 'total' },
        ],
      }),
    )

    const order = (panel: HTMLElement, ids: string[]) => {
      const parts = ids.map((id) => within(panel).getByTestId(id))
      parts.slice(1).forEach((part, position) => expect(follows(parts[position], part)).toBe(true))
    }
    order(await openIndex(0), [
      'studio-field-/indexes/0/name',
      'studio-field-/indexes/0/fields',
      'studio-field-/indexes/0/unique',
    ])
    order(await openValidation(0), [
      'studio-field-/validations/0/name',
      'studio-field-/validations/0/expression',
      'studio-field-/validations/0/message',
      'studio-field-/validations/0/field',
    ])
  })

  it('puts Add validation on the right of the Validations heading row in the main role, and the table has no view controls', () => {
    renderDesigner(
      entity({
        validations: [
          { name: 'totalPositive', expression: 'total > 0', message: { textKey: 'validation.total' }, field: 'total' },
        ],
      }),
    )

    const section = screen.getByTestId('studio-section-validations')
    const heading = within(section).getByRole('heading', {
      name: text('shell.studio.section.entity.validations'),
      level: 2,
    })
    const addValidation = within(section).getByRole('button', { name: text('shell.studio.entity.addValidation') })
    // The heading's block and the button sit side by side in the heading row, above the table.
    expect(heading.parentElement!.parentElement!).toContainElement(addValidation)
    const table = screen.getByTestId('studio-field-/validations')
    expect(table).not.toContainElement(addValidation)
    expect(follows(screen.getByTestId('studio-field-/validations/0'), addValidation)).toBe(false)
    expect(buttonVariant(addValidation)).toBe('outlined')
    expect(within(table).queryByTestId('axis-table-actions')).toBeNull()
    expectSmallTable(table)
  })

  it('gives each section validation Move up, Move down and a trash Remove as icon buttons, with no Actions menu', () => {
    const validation = (name: string, field: string) => ({
      name,
      expression: 'total > 0',
      message: { textKey: 'validation.total' },
      field,
    })
    renderDesigner(entity({ validations: [validation('first', 'total'), validation('second', 'code')] }))

    for (const pointer of ['/validations/0', '/validations/1']) {
      const remove = text('shell.studio.entity.removeValidation')
      const item = within(screen.getByTestId(`studio-field-${pointer}`))
      expect(
        item
          .getAllByRole('button', { name: /^(Move up|Move down|Delete)$/ })
          .map((button) => button.getAttribute('aria-label')),
      ).toEqual(['Move up', 'Move down', remove])
      expect(item.getByRole('button', { name: remove }).querySelector('.anticon-delete')).not.toBeNull()
      expect(item.getByRole('button', { name: remove })).toHaveStyle({
        color: designTokensFor('light').colour.dangerText,
      })
      expect(item.queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
    }
  })

  it('moves a validation from its buttons', async () => {
    const first = { name: 'first', expression: 'total > 0', message: { textKey: 'validation.total' }, field: 'total' }
    const second = { name: 'second', expression: 'code <> ""', message: { textKey: 'validation.code' }, field: 'code' }
    const onChange = renderDesigner(entity({ validations: [first, second] }))

    expect(itemButton('/validations/0', 'Move up')).toBeDisabled()
    await itemAction('/validations/0', 'Move down')
    expect(onChange).toHaveBeenLastCalledWith('/validations', [second, first])
  })

  it('names the index inputs by their labels and describes them by their help', async () => {
    renderDesigner(entity({ indexes: [{ name: 'index1', fields: ['code'], unique: true }] }))

    const index = within(await openIndex(0))
    expect(index.getByRole('combobox', { name: labelOf('indexes.fields') })).toHaveAccessibleDescription(
      helpOf('indexes.fields'),
    )
    expect(index.getByRole('checkbox', { name: labelOf('indexes.unique') })).toHaveAccessibleDescription(
      helpOf('indexes.unique'),
    )
  })

  it('names the validation inputs by their labels and shows the help of the expression and of the field', async () => {
    renderDesigner(
      entity({
        validations: [
          { name: 'totalPositive', expression: 'total > 0', message: { textKey: 'validation.total' }, field: 'total' },
        ],
      }),
    )

    const panel = within(await openValidation(0))
    expect(panel.getByRole('textbox', { name: labelOf('validations.name') })).toHaveAccessibleDescription(
      helpOf('validations.name'),
    )
    expect(
      within(screen.getByTestId('studio-field-/validations/0/field')).getByRole('combobox', {
        name: labelOf('validations.field'),
      }),
    ).toHaveAccessibleDescription(helpOf('validations.field'))
    expect(panel.getByRole('textbox', { name: labelOf('validations.expression') })).toHaveAccessibleDescription(
      helpOf('validations.expression'),
    )
    expect(panel.getByText(helpOf('validations.expression'))).toBeVisible()
  })

  it('shows the help of a computed field expression', async () => {
    renderDesigner(
      entity({
        fields: [
          { name: 'total', type: 'integer' },
          { name: 'double', type: 'integer', expression: 'total * 2' },
        ],
      }),
    )

    expect(within(await openEntityField(1)).getByText(helpOf('fields.expression'))).toBeVisible()
  })

  it('shows the description after the name and the label and writes its texts', async () => {
    renderDesigner(entity({ description: { textKey: 'entity.invoice.description' } }))

    const description = screen.getByTestId('studio-field-/description')
    const box = within(description).getByRole('textbox', { name: languageName('en', 'en') })
    expect(box).toHaveValue('What an invoice is for')
    // A description of a sentence or more is a growing text area, see docs/reference/studio.md#label-texts.
    expect(box.tagName).toBe('TEXTAREA')
    expect(follows(screen.getByTestId('studio-field-/name'), description)).toBe(true)
    expect(follows(screen.getByTestId('studio-field-/label'), description)).toBe(true)
    expect(follows(description, screen.getByTestId('studio-field-/displayField'))).toBe(true)

    await userEvent.type(box, '!')
    expect(labelContext.onTextsChange).toHaveBeenCalledWith('/description', 'entity.invoice.description', {
      en: 'What an invoice is for!',
      vi: 'Hóa đơn dùng để làm gì',
    })
  })

  it('lists the field names of the draft in the display field picker and clears it with undefined', async () => {
    const onChange = renderDesigner(entity())
    const field = screen.getByTestId('studio-field-/displayField')

    await userEvent.click(within(field).getByRole('combobox'))
    expect(optionTexts(await openDropdown())).toEqual(['total', 'code', 'note'])
    await userEvent.keyboard('{Escape}')
    await clearSelect(field)

    expect(onChange).toHaveBeenCalledWith('/displayField', undefined)
  })

  it('changes the type of a field without precision and scale and keeps unique', async () => {
    const onChange = renderDesigner(entity())

    await chooseOption(
      text('shell.studio.entity.type.enum'),
      within(await openEntityField(0)).getByTestId('studio-field-/fields/0/type'),
    )
    await doneEntityField()

    expect(onChange).toHaveBeenCalledWith('/fields/0', {
      name: 'total',
      type: 'enum',
      label: { textKey: 'field.total' },
      unique: true,
    })
  })

  it('types a field label in words and writes its key under textKey on Done', async () => {
    vi.mocked(labelContext.onTextsChange).mockClear()
    const onChange = renderDesigner(entity())

    const label = within(await openEntityField(1)).getByTestId('studio-field-/fields/1/label')
    await userEvent.type(within(label).getByRole('textbox'), 'Code')
    await doneEntityField()

    expect(onChange).toHaveBeenLastCalledWith(
      '/fields/1',
      expect.objectContaining({ label: { textKey: 'entities.invoice.fields.1.label' } }),
    )
    expect(labelContext.onTextsChange).toHaveBeenCalledWith('/fields/1/label', 'entities.invoice.fields.1.label', {
      en: 'Code',
      vi: '',
    })
  })

  it('types a field help in words and writes its key under textKey on Done', async () => {
    vi.mocked(labelContext.onTextsChange).mockClear()
    const onChange = renderDesigner(entityLabelled(1))

    const help = within(await openEntityField(1)).getByTestId('studio-field-/fields/1/help')
    // A field's help is one line, also in the 320 px side panel, see docs/reference/studio-resource-form.md#labels.
    expect(within(help).getByRole('textbox').tagName).toBe('INPUT')
    await userEvent.type(within(help).getByRole('textbox'), 'The code')
    await doneEntityField()

    expect(onChange).toHaveBeenLastCalledWith(
      '/fields/1',
      expect.objectContaining({ help: { textKey: 'entities.invoice.fields.1.help' } }),
    )
    expect(labelContext.onTextsChange).toHaveBeenCalledWith('/fields/1/help', 'entities.invoice.fields.1.help', {
      en: 'The code',
      vi: '',
    })
  })

  describe('label texts typed in the field panel', () => {
    /** The designer over an entity whose label texts are kept in state, as the editor keeps them, and a spy on writes. */
    function renderHeld(initial: Record<string, unknown>, initialTexts: LabelTextsValue['texts'] = {}) {
      const onTextsChange = vi.fn()
      function Harness() {
        const [value, setValue] = useState(initial)
        const [texts, setTexts] = useState<LabelTextsValue['texts']>(initialTexts)
        return (
          <LabelTextsContext.Provider
            value={{
              ...labelContext,
              texts,
              onTextsChange: (pointer, key, next) => {
                onTextsChange(pointer, key, next)
                setTexts((current) => ({ ...current, [key]: next }))
              },
            }}
          >
            <EntityDesigner
              value={value}
              application="Shop"
              onChange={(pointer, next) =>
                setValue((current) => setAt(current, pointer, next) as Record<string, unknown>)
              }
            />
            <output data-testid="entity-content">{JSON.stringify(value)}</output>
          </LabelTextsContext.Provider>
        )
      }
      renderRouted(<Harness />)
      const content = () => JSON.parse(screen.getByTestId('entity-content').textContent ?? '') as Record<string, any>
      return { content, onTextsChange }
    }

    const labelBox = (panel: HTMLElement) =>
      within(within(panel).getByTestId('studio-field-/fields/1/label')).getByRole('textbox')

    const nameBox = (panel: HTMLElement, index: number) =>
      within(within(panel).getByTestId(`studio-field-/fields/${index}/name`)).getByRole('textbox')

    it('opens New field on Label with no row, makes the name from the label, and adds the field on Add field', async () => {
      const { content, onTextsChange } = renderHeld(entity())

      const panel = await addEntityField()

      expect(newFieldLabelBox(panel, 3)).toHaveFocus()
      expect(entityFieldNames()).toEqual(['total', 'code', 'note'])
      expect(within(panel).queryByRole('button', { name: text('shell.sidePanel.done') })).toBeNull()
      await userEvent.type(newFieldLabelBox(panel, 3), 'Ngày giao hàng')
      expect(nameBox(panel, 3)).toHaveValue('ngayGiaoHang')
      expect(onTextsChange).not.toHaveBeenCalled()
      expect(content().fields).toHaveLength(3)

      await doneEntityField()

      expect(content().fields[3]).toEqual({
        name: 'ngayGiaoHang',
        type: 'text',
        label: { textKey: 'entities.invoice.fields.3.label' },
      })
      expect(onTextsChange).toHaveBeenCalledWith('/fields/3/label', 'entities.invoice.fields.3.label', {
        en: 'Ngày giao hàng',
        vi: '',
      })
      await waitFor(() => expect(entityFieldLink(screen.getByTestId('studio-field-/fields/3'))).toHaveFocus())
      expect(entityFieldNames()).toEqual(['total', 'code', 'note', 'ngayGiaoHang'])
    })

    it('refuses Add field with no label, shows the errors under their boxes and focuses Label, then Cancel focuses Add field', async () => {
      const { content } = renderHeld(entity())
      const panel = await addEntityField()

      await userEvent.click(within(panel).getByRole('button', { name: text('shell.studio.entity.addField') }))

      expect(
        within(within(panel).getByTestId('studio-field-/fields/3/label')).getByText(
          text('shell.studio.entity.labelNeeded'),
        ),
      ).toBeVisible()
      expect(
        within(within(panel).getByTestId('studio-field-/fields/3/name')).getByText(
          text('shell.studio.entity.nameNeeded'),
        ),
      ).toBeVisible()
      await waitFor(() => expect(newFieldLabelBox(panel, 3)).toHaveFocus())
      expect(content().fields).toHaveLength(3)
      expect(entityFieldNames()).toEqual(['total', 'code', 'note'])

      await cancelEntityField()

      expect(entityFieldNames()).toEqual(['total', 'code', 'note'])
      const toolbar = screen.getByTestId('studio-field-/fields')
      await waitFor(() =>
        expect(within(toolbar).getByRole('button', { name: text('shell.studio.entity.addField') })).toHaveFocus(),
      )
    })

    it('stops following the label once the name is typed by hand', async () => {
      const { content } = renderHeld(entity())
      const panel = await addEntityField()

      await userEvent.type(newFieldLabelBox(panel, 3), 'Amount')
      expect(nameBox(panel, 3)).toHaveValue('amount')
      await userEvent.type(nameBox(panel, 3), 'X')
      await userEvent.type(newFieldLabelBox(panel, 3), ' due')

      expect(nameBox(panel, 3)).toHaveValue('amountX')
      await doneEntityField()
      expect(content().fields[3].name).toBe('amountX')
    })

    it('refuses a name that another field has, ignoring letter case', async () => {
      const { content } = renderHeld(entity())
      const panel = await addEntityField()

      await userEvent.type(newFieldLabelBox(panel, 3), 'Code')
      await userEvent.clear(nameBox(panel, 3))
      await userEvent.type(nameBox(panel, 3), 'TOTAL')
      await userEvent.click(within(panel).getByRole('button', { name: text('shell.studio.entity.addField') }))

      expect(
        within(within(panel).getByTestId('studio-field-/fields/3/name')).getByText(
          text('shell.studio.entity.fieldNameTaken'),
        ),
      ).toBeVisible()
      await waitFor(() => expect(nameBox(panel, 3)).toHaveFocus())
      expect(content().fields).toHaveLength(3)
      // The label has words, so only the name is in error.
      expect(within(panel).queryByText(text('shell.studio.entity.labelNeeded'))).toBeNull()
    })

    it('refuses a name that breaks the pattern of the entity schema', async () => {
      const { content } = renderAddressed(entity(), ['/'], { schema: await loadKindSchema('entity') })
      const panel = await addEntityField()

      // A label that starts with a digit gives a name the pattern refuses.
      await userEvent.type(newFieldLabelBox(panel, 3), '1st payment')
      await userEvent.click(within(panel).getByRole('button', { name: text('shell.studio.entity.addField') }))

      expect(
        within(within(panel).getByTestId('studio-field-/fields/3/name')).getByText(
          text('shell.studio.entity.namePattern'),
        ),
      ).toBeVisible()
      await waitFor(() => expect(nameBox(panel, 3)).toHaveFocus())
      expect(content().fields).toHaveLength(3)
    })

    it('refuses an open field whose name is empty, and keeps the draft', async () => {
      const content = renderContent(entityLabelled(1))
      const panel = await openEntityField(1)

      await userEvent.clear(nameBox(panel, 1))
      await userEvent.click(within(panel).getByRole('button', { name: text('shell.sidePanel.done') }))

      expect(
        within(within(panel).getByTestId('studio-field-/fields/1/name')).getByText(
          text('shell.studio.entity.nameNeeded'),
        ),
      ).toBeVisible()
      await waitFor(() => expect(nameBox(panel, 1)).toHaveFocus())
      expect(content()).toMatchObject({ fields: [{ name: 'total' }, { name: 'code' }, { name: 'note' }] })
    })

    it('refuses an open field renamed to a name another field has, ignoring letter case', async () => {
      const { content } = renderAddressed(entityLabelled(1))
      const panel = await openEntityField(1)

      await userEvent.clear(nameBox(panel, 1))
      await userEvent.type(nameBox(panel, 1), 'TOTAL')
      await userEvent.click(within(panel).getByRole('button', { name: text('shell.sidePanel.done') }))

      expect(
        within(within(panel).getByTestId('studio-field-/fields/1/name')).getByText(
          text('shell.studio.entity.fieldNameTaken'),
        ),
      ).toBeVisible()
      await waitFor(() => expect(nameBox(panel, 1)).toHaveFocus())
      expect(content()).toMatchObject({ fields: [{ name: 'total' }, { name: 'code' }, { name: 'note' }] })
    })

    it('refuses an open field renamed to a name that breaks the pattern of the entity schema, and keeps the draft', async () => {
      const { content } = renderAddressed(entityLabelled(1), ['/'], { schema: await loadKindSchema('entity') })
      const panel = await openEntityField(1)

      await userEvent.clear(nameBox(panel, 1))
      await userEvent.type(nameBox(panel, 1), '1code')
      await userEvent.click(within(panel).getByRole('button', { name: text('shell.sidePanel.done') }))

      expect(
        within(within(panel).getByTestId('studio-field-/fields/1/name')).getByText(
          text('shell.studio.entity.namePattern'),
        ),
      ).toBeVisible()
      await waitFor(() => expect(nameBox(panel, 1)).toHaveFocus())
      expect(content()).toMatchObject({ fields: [{ name: 'total' }, { name: 'code' }, { name: 'note' }] })
    })

    it('puts an open field renamed only by letter case into the draft, as its own name is not taken', async () => {
      const { content } = renderAddressed(entityLabelled(1))
      const panel = await openEntityField(1)

      await userEvent.clear(nameBox(panel, 1))
      await userEvent.type(nameBox(panel, 1), 'Code')
      await doneEntityField()

      expect(content()).toMatchObject({ fields: [{ name: 'total' }, { name: 'Code' }, { name: 'note' }] })
    })

    it('takes a label key alone where no label texts are kept, as in the module editor, and makes no name from it', async () => {
      function Harness() {
        const [value, setValue] = useState<Record<string, unknown>>(entity())
        return (
          <LabelTextsContext.Provider value={null}>
            <EntityDesigner
              value={value}
              application="Shop"
              onChange={(pointer, next) =>
                setValue((current) => setAt(current, pointer, next) as Record<string, unknown>)
              }
            />
            <output data-testid="entity-content">{JSON.stringify(value)}</output>
          </LabelTextsContext.Provider>
        )
      }
      renderRouted(<Harness />)
      const content = () => JSON.parse(screen.getByTestId('entity-content').textContent ?? '') as Record<string, any>
      const panel = await addEntityField()
      const key = newFieldLabelBox(panel, 3)

      await userEvent.click(within(panel).getByRole('button', { name: text('shell.studio.entity.addField') }))
      expect(within(panel).getByText(text('shell.studio.entity.labelNeeded'))).toBeVisible()

      await userEvent.type(key, 'organization.department.name')
      expect(nameBox(panel, 3)).toHaveValue('')
      await userEvent.type(nameBox(panel, 3), 'department')
      await doneEntityField()

      expect(content().fields[3]).toEqual({
        name: 'department',
        type: 'text',
        label: { textKey: 'organization.department.name' },
      })
    })

    it('keeps an existing field name when its label changes', async () => {
      renderHeld(entity())
      const panel = await openEntityField(1)

      await userEvent.type(labelBox(panel), 'Product code')

      expect(nameBox(panel, 1)).toHaveValue('code')
    })

    it('refuses Done on an open field whose label is emptied, shows the error under Label and keeps the draft', async () => {
      const initial = entity({
        fields: entity().fields.map((field, position) =>
          position === 1 ? { ...field, label: { textKey: 'field.code' } } : field,
        ),
      })
      const { content, onTextsChange } = renderHeld(initial, { 'field.code': { en: 'Code', vi: '' } })
      const panel = await openEntityField(1)

      await userEvent.clear(labelBox(panel))
      await userEvent.click(within(panel).getByRole('button', { name: text('shell.sidePanel.done') }))

      expect(
        within(within(panel).getByTestId('studio-field-/fields/1/label')).getByText(
          text('shell.studio.entity.labelNeeded'),
        ),
      ).toBeVisible()
      await waitFor(() => expect(labelBox(panel)).toHaveFocus())
      expect(content().fields[1]).toEqual(initial.fields[1])
      expect(onTextsChange).not.toHaveBeenCalled()
    })

    it('asks before Cancel drops a new field with typed text, and Discard leaves no row and no text', async () => {
      const { content, onTextsChange } = renderHeld(entity())

      await userEvent.type(newFieldLabelBox(await addEntityField(), 3), 'Discarded words')
      await cancelEntityField()

      expect(entityFieldNames()).toEqual(['total', 'code', 'note'])
      expect(content().fields).toHaveLength(3)
      expect(onTextsChange).not.toHaveBeenCalled()
      expect(newFieldLabelBox(await addEntityField(), 3)).toHaveValue('')
    })

    it('holds the texts until Done, then puts the field and its texts into the draft', async () => {
      const { content, onTextsChange } = renderHeld(entity())

      await userEvent.type(labelBox(await openEntityField(1)), 'Code')

      expect(onTextsChange).not.toHaveBeenCalled()
      expect(fieldCells(1)[1]).toBe('—')
      expect(content().fields[1].label).toBeUndefined()

      await doneEntityField()

      expect(content().fields[1].label).toEqual({ textKey: 'entities.invoice.fields.1.label' })
      expect(onTextsChange).toHaveBeenCalledTimes(1)
      expect(onTextsChange).toHaveBeenCalledWith('/fields/1/label', 'entities.invoice.fields.1.label', {
        en: 'Code',
        vi: '',
      })
      expect(fieldCells(1)[1]).toBe('Code')
    })

    it('drops the texts on Cancel, so the field opens again with an empty Label', async () => {
      const { content, onTextsChange } = renderHeld(entity())

      await userEvent.type(labelBox(await openEntityField(1)), 'Code')
      await cancelEntityField()

      expect(onTextsChange).not.toHaveBeenCalled()
      expect(content().fields[1].label).toBeUndefined()
      expect(labelBox(await openEntityField(1))).toHaveValue('')
      expect(fieldCells(1)[1]).toBe('—')
    })

    it('drops the texts when another field opens, so the next panel starts clean', async () => {
      const { onTextsChange } = renderHeld(entity())

      await userEvent.type(labelBox(await openEntityField(1)), 'Code')
      await userEvent.click(entityFieldLinkOf(2))
      await waitFor(() => expect(screen.getByRole('complementary', { name: 'note' })).toBeInTheDocument())
      await cancelEntityField()

      expect(onTextsChange).not.toHaveBeenCalled()
      expect(labelBox(await openEntityField(1))).toHaveValue('')
    })

    it('asks before Close drops a label typed in words, which counts as an edit', async () => {
      const { onTextsChange } = renderHeld(entity())
      const panel = await openEntityField(1)

      await userEvent.type(labelBox(panel), 'Code')
      await userEvent.click(within(panel).getByRole('button', { name: text('shell.sidePanel.close') }))

      expect(await screen.findByRole('dialog')).toHaveTextContent(text('shell.sidePanel.discardTitle'))
      expect(onTextsChange).not.toHaveBeenCalled()
      await userEvent.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: text('shell.sidePanel.discard') }),
      )

      await waitFor(() => expect(screen.queryByTestId('studio-field-drawer')).toBeNull())
      expect(onTextsChange).not.toHaveBeenCalled()
      expect(labelBox(await openEntityField(1))).toHaveValue('')
    })

    it('opens a field with the focus on its Label box', async () => {
      renderHeld(entity())

      const panel = await openEntityField(0)

      expect(within(within(panel).getByTestId('studio-field-/fields/0/label')).getByRole('textbox')).toHaveFocus()
    })

    it('draws General in the order Label, Name, Type and Help text', async () => {
      renderHeld(entity())

      const panel = await openEntityField(0)

      const ids = ['label', 'name', 'type', 'help'].map((setting) =>
        within(panel).getByTestId(`studio-field-/fields/0/${setting}`),
      )
      for (const [position, element] of ids.entries()) {
        if (position > 0) {
          expect(ids[position - 1].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        }
      }
    })
  })

  it('keeps the help of a field when its type changes', async () => {
    const onChange = renderDesigner(entityLabelled(2))

    await chooseOption(
      text('shell.studio.entity.type.integer'),
      within(await openEntityField(2)).getByTestId('studio-field-/fields/2/type'),
    )
    await doneEntityField()

    expect(onChange).toHaveBeenCalledWith('/fields/2', {
      name: 'note',
      type: 'integer',
      label: aLabel,
      help: { textKey: 'field.total' },
    })
  })

  it('sends undefined for a cleared maxLength and the number for a typed one', async () => {
    const onChange = renderDesigner(entityLabelled(1))
    const maxLength = async () =>
      within(within(await openEntityField(1)).getByTestId('studio-field-/fields/1/maxLength')).getByRole('spinbutton')

    await userEvent.clear(await maxLength())
    await doneEntityField()
    expect(onChange).toHaveBeenLastCalledWith('/fields/1', { name: 'code', type: 'text', label: aLabel })

    const typed = await maxLength()
    await userEvent.clear(typed)
    await userEvent.type(typed, '5')
    await doneEntityField()
    expect(onChange).toHaveBeenLastCalledWith('/fields/1', { name: 'code', type: 'text', label: aLabel, maxLength: 5 })
  })

  it('sends undefined when every enum value is cleared', async () => {
    const onChange = renderDesigner(
      entity({ fields: [{ name: 'state', type: 'enum', label: aLabel, values: ['open'] }] }),
    )
    const values = within(await openEntityField(0)).getByTestId('studio-field-/fields/0/values')

    await removeTag(values)
    await doneEntityField()

    expect(onChange).toHaveBeenCalledWith('/fields/0', { name: 'state', type: 'enum', label: aLabel })
  })

  it('switches a money field between a fixed code and a currency field', async () => {
    const fields = renderEditing(
      entity({
        fields: [
          { name: 'code', type: 'text' },
          { name: 'status', type: 'enum', values: ['open'] },
          { name: 'amount', type: 'money', label: aLabel, currency: 'USD' },
        ],
      }),
    )
    let amount = within(await openEntityField(2))

    await userEvent.click(amount.getByRole('radio', { name: /^From a field/ }))
    amount = await reopened(2)
    expect(fields()[2]).toEqual({ name: 'amount', type: 'money', label: aLabel, currencyField: '' })

    await userEvent.click(
      amount.getByRole('combobox', { name: text('shell.studio.field.entity.fields.currencyField') }),
    )
    expect(optionTexts(await openDropdown())).toEqual(['code', 'status'])
    await chooseOption('code')
    amount = await reopened(2)
    expect(fields()[2]).toEqual({ name: 'amount', type: 'money', label: aLabel, currencyField: 'code' })

    await userEvent.click(amount.getByRole('radio', { name: /^Fixed code/ }))
    amount = await reopened(2)
    expect(fields()[2]).toEqual({ name: 'amount', type: 'money', label: aLabel })
    await userEvent.type(
      amount.getByRole('textbox', { name: text('shell.studio.field.entity.fields.currency') }),
      'vnd',
    )
    amount = await reopened(2)
    expect(fields()[2]).toEqual({ name: 'amount', type: 'money', label: aLabel, currency: 'VND' })
    await userEvent.clear(amount.getByRole('textbox', { name: text('shell.studio.field.entity.fields.currency') }))
    await doneEntityField()
    expect(fields()[2]).toEqual({ name: 'amount', type: 'money', label: aLabel })
  })

  it('sets and clears the max size and the accepted media types of a file field', async () => {
    const fields = renderEditing(entity({ fields: [{ name: 'receipt', type: 'file', label: aLabel }] }))
    let receipt = within(await openEntityField(0))

    await userEvent.type(
      receipt.getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.maxSize') }),
      '1048576',
    )
    receipt = await reopened(0)
    expect(fields()[0]).toEqual({ name: 'receipt', type: 'file', label: aLabel, maxSize: 1048576 })

    const accept = receipt.getByRole('combobox', { name: text('shell.studio.field.entity.fields.accept') })
    await userEvent.type(accept, 'application/pdf')
    await chooseOption('application/pdf')
    await userEvent.type(accept, 'image/*')
    await chooseOption('image/*')
    receipt = await reopened(0)
    expect(fields()[0]).toEqual({
      name: 'receipt',
      type: 'file',
      label: aLabel,
      maxSize: 1048576,
      accept: ['application/pdf', 'image/*'],
    })

    await userEvent.clear(receipt.getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.maxSize') }))
    await doneEntityField()
    expect(fields()[0]).toEqual({
      name: 'receipt',
      type: 'file',
      label: aLabel,
      accept: ['application/pdf', 'image/*'],
    })
  })

  it('sets the label of each enum value and removes valueLabels with the last one', async () => {
    const fields = renderEditing(
      entity({ fields: [{ name: 'status', type: 'enum', label: aLabel, values: ['open', 'closed'] }] }),
    )
    let status = within(await openEntityField(0))
    const picker = (value: string) => status.getByTestId(`studio-field-/fields/0/valueLabels/${value}`)

    expect(status.getByRole('combobox', { name: 'Label of open' })).toBeInTheDocument()
    await chooseOption('entity.invoice', picker('closed'))
    status = await reopened(0)
    expect(fields()[0].valueLabels).toEqual({ closed: { textKey: 'entity.invoice' } })
    await chooseOption('field.total', picker('open'))
    status = await reopened(0)
    expect(fields()[0].valueLabels).toEqual({ open: { textKey: 'field.total' }, closed: { textKey: 'entity.invoice' } })
    expect(Object.keys(fields()[0].valueLabels as object)).toEqual(['open', 'closed'])

    await clearSelect(picker('open'))
    await clearSelect(picker('closed'))
    await doneEntityField()
    expect(fields()[0]).toEqual({ name: 'status', type: 'enum', label: aLabel, values: ['open', 'closed'] })
    expect(Object.hasOwn(fields()[0], 'valueLabels')).toBe(false)
  })

  it('sets and clears the default of a field, with no key left after it is cleared', async () => {
    const fields = renderEditing(entity({ fields: [{ name: 'state', type: 'enum', label: aLabel, values: ['open'] }] }))
    let state = within(await openEntityField(0))

    await userEvent.type(
      state.getByRole('textbox', { name: text('shell.studio.field.entity.fields.default') }),
      "'open'",
    )
    state = await reopened(0)
    expect(fields()[0]).toEqual({ name: 'state', type: 'enum', label: aLabel, values: ['open'], default: "'open'" })
    await userEvent.clear(state.getByRole('textbox', { name: text('shell.studio.field.entity.fields.default') }))
    await doneEntityField()
    expect(fields()[0]).toEqual({ name: 'state', type: 'enum', label: aLabel, values: ['open'] })
    expect(Object.hasOwn(fields()[0], 'default')).toBe(false)
  })

  it('sets and clears min and max of an integer, a decimal and a money field', async () => {
    const fields = renderEditing(
      entity({
        fields: [
          { name: 'count', type: 'integer', label: aLabel },
          { name: 'total', type: 'decimal', label: aLabel },
          { name: 'price', type: 'money', label: aLabel, currency: 'VND' },
        ],
      }),
    )
    let count = within(await openEntityField(0))
    await userEvent.type(count.getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.min') }), '0')
    await userEvent.type(count.getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.max') }), '10')
    count = await reopened(0)
    expect(fields()[0]).toEqual({ name: 'count', type: 'integer', label: aLabel, min: 0, max: 10 })
    await userEvent.clear(count.getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.min') }))
    count = await reopened(0)
    expect(fields()[0]).toEqual({ name: 'count', type: 'integer', label: aLabel, max: 10 })
    await userEvent.clear(count.getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.max') }))
    await doneEntityField()
    expect(fields()[0]).toEqual({ name: 'count', type: 'integer', label: aLabel })

    const total = within(await openEntityField(1))
    await userEvent.type(total.getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.min') }), '-1.5')
    await doneEntityField()
    expect(fields()[1]).toEqual({ name: 'total', type: 'decimal', label: aLabel, min: -1.5 })

    let price = within(await openEntityField(2))
    await userEvent.type(price.getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.max') }), '99.25')
    price = await reopened(2)
    expect(fields()[2]).toEqual({ name: 'price', type: 'money', label: aLabel, currency: 'VND', max: 99.25 })
    await userEvent.clear(price.getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.max') }))
    await doneEntityField()
    expect(fields()[2]).toEqual({ name: 'price', type: 'money', label: aLabel, currency: 'VND' })
  })

  it('sets and clears min of a date field as yyyy-MM-dd and of a date-time field as an RFC 3339 UTC string', async () => {
    const fields = renderEditing(
      entity({
        fields: [
          { name: 'day', type: 'date', label: aLabel },
          { name: 'at', type: 'date-time', label: aLabel },
        ],
      }),
    )
    const day = within(await openEntityField(0)).getByRole('textbox', {
      name: text('shell.studio.field.entity.fields.min'),
    })
    await userEvent.type(day, '2026-01-05{Enter}')
    await doneEntityField()
    expect(fields()[0]).toEqual({ name: 'day', type: 'date', label: aLabel, min: '2026-01-05' })
    await clearPicker(within(await openEntityField(0)).getByTestId('studio-field-/fields/0/min'))
    await doneEntityField()
    expect(fields()[0]).toEqual({ name: 'day', type: 'date', label: aLabel })

    const at = within(await openEntityField(1)).getByRole('textbox', {
      name: text('shell.studio.field.entity.fields.min'),
    })
    await userEvent.type(at, '2026-01-05 10:30:00{Enter}')
    await doneEntityField()
    const written = fields()[1].min as string
    expect(written).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/)
    expect(new Date(written).getTime()).toBe(new Date(2026, 0, 5, 10, 30, 0).getTime())
  })

  it('shows the date and date-time limits of the file in their pickers', async () => {
    renderDesigner(
      entity({
        fields: [
          { name: 'day', type: 'date', min: '2026-01-05', max: '2026-02-01' },
          { name: 'at', type: 'date-time', min: '2026-01-05T10:30:00Z' },
        ],
      }),
    )

    expect(
      within(within(await openEntityField(0)).getByTestId('studio-field-/fields/0/min')).getByRole('textbox', {
        name: text('shell.studio.field.entity.fields.min'),
      }),
    ).toHaveValue('2026-01-05')
    expect(
      within(within(await openEntityField(0)).getByTestId('studio-field-/fields/0/max')).getByRole('textbox', {
        name: text('shell.studio.field.entity.fields.max'),
      }),
    ).toHaveValue('2026-02-01')
    expect(
      within(within(await openEntityField(1)).getByTestId('studio-field-/fields/1/min')).getByRole('textbox', {
        name: text('shell.studio.field.entity.fields.min'),
      }),
    ).toHaveValue(dayjs('2026-01-05T10:30:00Z').format('YYYY-MM-DD HH:mm:ss'))
  })

  it('sets and clears minLength and searchable of a text field, and removes the key for a checkbox unticked', async () => {
    const fields = renderEditing(entity({ fields: [{ name: 'code', type: 'text', label: aLabel }] }))
    let code = within(await openEntityField(0))
    const searchable = (scope: ReturnType<typeof within>) =>
      scope.getByRole('checkbox', { name: text('shell.studio.field.entity.fields.searchable') })

    await userEvent.type(
      code.getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.minLength') }),
      '2',
    )
    const reopenedAt = await reopenedPanel(0)
    expect(fields()[0]).toEqual({ name: 'code', type: 'text', label: aLabel, minLength: 2 })
    code = within(await openSearchPrivacy(reopenedAt))
    await userEvent.click(searchable(code))
    expect(searchable(code)).toBeChecked()
    code = within(await openSearchPrivacy(await reopenedPanel(0)))
    expect(fields()[0]).toEqual({ name: 'code', type: 'text', label: aLabel, minLength: 2, searchable: true })

    await userEvent.clear(code.getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.minLength') }))
    code = within(await openSearchPrivacy(await reopenedPanel(0)))
    expect(fields()[0]).toEqual({ name: 'code', type: 'text', label: aLabel, searchable: true })
    await userEvent.click(searchable(code))
    await doneEntityField()
    expect(fields()[0]).toEqual({ name: 'code', type: 'text', label: aLabel })
    expect(Object.hasOwn(fields()[0], 'searchable')).toBe(false)
  })

  it('reaches the checkbox and the limit inputs with the keyboard', async () => {
    const fields = renderEditing(entity({ fields: [{ name: 'code', type: 'text', label: aLabel }] }))

    within(await openSearchPrivacy(await openEntityField(0)))
      .getByRole('checkbox', { name: text('shell.studio.field.entity.fields.searchable') })
      .focus()
    await userEvent.keyboard(' ')
    await doneEntityField()
    expect(fields()[0]).toEqual({ name: 'code', type: 'text', label: aLabel, searchable: true })
  })

  it('hides default, min, max and minLength next to an expression, and keeps a key that is already there', async () => {
    renderDesigner(
      entity({
        fields: [{ name: 'code', type: 'text', sequence: 'InvoiceNumbers', minLength: 2, default: "'x'" }],
      }),
    )
    const code = within(await openSearchPrivacy(await openEntityField(0)))

    for (const name of ['Default', 'Min length']) {
      expect(code.queryByRole('textbox', { name })).toBeNull()
      expect(code.queryByRole('spinbutton', { name })).toBeNull()
    }
    expect(
      code.getByRole('checkbox', { name: text('shell.studio.field.entity.fields.searchable') }),
    ).toBeInTheDocument()
  })

  describe('filter', () => {
    const fields = [
      { name: 'count', type: 'integer', required: true },
      { name: 'code', type: 'text', label: { textKey: 'field.total' } },
      { name: 'size', type: 'integer' },
      { name: 'total', type: 'decimal', unique: true },
    ]
    const rows = () => screen.getAllByTestId(/^studio-field-\/fields\/\d+$/)

    function renderFiltered(origins: (string | null)[]) {
      render(
        <Providers loaded={names}>
          <EntityDesigner value={entity({ fields })} onChange={vi.fn()} application="Shop" origins={origins} />
        </Providers>,
      )
    }

    it('offers the name, label, type, required, unique and source columns, and applying Type is integer leaves only the integer fields', async () => {
      renderFiltered(['count', 'code', 'size', 'total'])
      expect(rows()).toHaveLength(4)

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
      await userEvent.click(within(dialog()).getByRole('combobox', { name: text('shell.table.filterColumn') }))
      expect(optionTexts()).toEqual(['Field name', 'Field label', 'Field type', 'Required', 'Unique', 'Source'])
      await chooseOption('Field type')
      await pick('Value', 0, text('shell.studio.entity.type.integer'))
      await clickInDialog('Apply')

      expect(entityFieldNames()).toEqual(['count', 'size'])
      expect(screen.queryByRole('list')).not.toBeInTheDocument()
    })

    it('filters on Source as Computed and leaves only the computed field', async () => {
      render(
        <Providers loaded={names}>
          <EntityDesigner
            value={entity({
              fields: [
                { name: 'count', type: 'integer' },
                { name: 'double', type: 'integer', expression: 'count * 2' },
                { name: 'number', type: 'text', sequence: 'InvoiceNumbers' },
              ],
            })}
            onChange={vi.fn()}
            application="Shop"
            origins={['count', 'double', 'number']}
          />
        </Providers>,
      )

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
      await pick('Column', 0, 'Source')
      await pick('Value', 0, 'Computed')
      await clickInDialog('Apply')

      expect(entityFieldNames()).toEqual(['double'])
    })

    it('offers Person as a type of its own, and filters a text field with userId by it', async () => {
      render(
        <Providers loaded={names}>
          <EntityDesigner
            value={entity({
              fields: [
                { name: 'owner', type: 'text', userId: true },
                { name: 'code', type: 'text' },
              ],
            })}
            onChange={vi.fn()}
            application="Shop"
            origins={['owner', 'code']}
          />
        </Providers>,
      )

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
      await pick('Column', 0, 'Field type')
      await pick('Value', 0, 'Person')
      await clickInDialog('Apply')

      expect(entityFieldNames()).toEqual(['owner'])
    })

    it('filters on Required as Yes and leaves only the fields that are required', async () => {
      renderFiltered(['count', 'code', 'size', 'total'])

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
      await pick('Column', 0, 'Required')
      await pick('Value', 0, 'Yes')
      await clickInDialog('Apply')

      expect(entityFieldNames()).toEqual(['count'])
    })

    it('keeps a field added since the last save shown, and hides a saved field that does not match', async () => {
      renderFiltered(['count', 'code', 'size', null])

      await userEvent.click(screen.getByRole('button', { name: text('shell.table.filter') }))
      await pick('Column', 0, 'Field type')
      await pick('Value', 0, text('shell.studio.entity.type.integer'))
      await clickInDialog('Apply')

      // The decimal field `total` has no origin, so it is new and stays.
      expect(entityFieldNames()).toEqual(['count', 'size', 'total'])
    })
  })

  it('keeps the other keys of the entity when it sets a setting', async () => {
    const content = renderContent(entity({ fields: [{ name: 'count', type: 'integer', label: aLabel }] }))

    await userEvent.type(
      within(await openEntityField(0)).getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.min') }),
      '0',
    )
    await doneEntityField()

    expect(content()).toEqual(entity({ fields: [{ name: 'count', type: 'integer', label: aLabel, min: 0 }] }))
  })

  it('points to the JSON view for indexes that are not an array', () => {
    renderDesigner(entity({ indexes: 'x' }))
    expect(within(screen.getByTestId('studio-field-/indexes')).getByTestId('studio-json-only')).toBeInTheDocument()
  })

  it('checks a default at /fields/{i}/default, offers no field name and shows the unknown name error', async () => {
    // The scope of a default lists the functions but no aggregate.
    const scope = {
      type: null,
      fields: [],
      functions: [
        { name: 'length', parameters: ['text'], result: 'integer', group: 'Text', example: '', description: '' },
      ],
    }
    // True once the editor has read the scope's answer, which says that the scope reached it.
    let scopeRead = false
    const scopeAnswer = () => {
      const answer = new Response(JSON.stringify(scope), { status: 200 })
      const read = answer.json.bind(answer)
      answer.json = async () => {
        const body = await read()
        scopeRead = true
        return body
      }
      return answer
    }
    const fetcher = vi.fn(async (input: string, _init?: RequestInit) =>
      input.endsWith('/expressions/scope')
        ? scopeAnswer()
        : new Response(
            JSON.stringify({
              type: null,
              diagnostics: [{ code: 'AXC0046', message: "Unknown field 'total'", start: 0, end: 5 }],
            }),
            { status: 200 },
          ),
    )
    vi.stubGlobal('fetch', fetcher)
    const draft = entity({
      fields: [
        { name: 'total', type: 'decimal' },
        { name: 'tax', type: 'decimal' },
      ],
    })
    render(
      <Providers loaded={names}>
        <ExpressionCheckContext.Provider
          value={{ application: 'Shop', resourceId: 'b5a5f1cb', kind: 'entity', draft: () => draft, names }}
        >
          <EntityDesigner value={draft} onChange={vi.fn()} application="Shop" />
        </ExpressionCheckContext.Provider>
      </Providers>,
    )
    const row = within(within(await openEntityField(1)).getByTestId('studio-field-/fields/1/default'))

    // The editor loads lazily, and a plain read-only box stands in until it has.
    await waitFor(() =>
      expect(screen.getByTestId('studio-field-/fields/1/default').querySelector('.cm-editor')).not.toBeNull(),
    )
    const editor = row.getByRole('textbox', { name: text('shell.studio.field.entity.fields.default') })
    // The completions are the rules and the functions of the scope: no field of the entity and no aggregate.
    await waitFor(() => expect(scopeRead).toBe(true))
    await userEvent.click(editor)
    await userEvent.keyboard('{Control>}[Space]{/Control}')
    const completions = (await screen.findAllByRole('option')).map((option) => option.textContent ?? '')
    expect(completions).toContainEqual(expect.stringContaining('length()'))
    for (const name of ['total', 'tax', 'count()', 'sum()', 'now()']) {
      expect(
        completions.filter((text) => text.startsWith(name)),
        name,
      ).toEqual([])
    }
    // Escape would close the field drawer too, so the editor loses focus to close its list instead.
    act(() => editor.blur())

    await userEvent.type(editor, 'total')

    await waitFor(() => expect(screen.getByTestId('studio-expression-error')).toHaveTextContent('AXC0046'))
    const bodies = fetcher.mock.calls
      .filter(([input]) => input.endsWith('/expressions/check'))
      .map(([, init]) => JSON.parse(init!.body as string))
    expect(bodies.at(-1)).toMatchObject({ path: '/fields/1/default', expression: 'total' })
    expect(bodies.filter((body) => body.path !== '/fields/1/default')).toEqual([])
  })

  it('moves, removes and adds a field by replacing the whole array', async () => {
    const value = entity()
    const onChange = vi.fn()
    const onOriginsChange = vi.fn()
    render(
      <Providers loaded={names}>
        <EntityDesigner
          value={value}
          onChange={onChange}
          application="Shop"
          origins={['total', 'code', 'note']}
          onOriginsChange={onOriginsChange}
        />
      </Providers>,
    )
    const fields = value.fields

    expect(await entityFieldButton(0, 'Move up')).toBeDisabled()
    expect(await entityFieldButton(2, 'Move down')).toBeDisabled()
    expect(await entityFieldButton(1, 'Delete')).toHaveStyle({ color: designTokensFor('light').colour.dangerText })

    await entityFieldAction(1, 'Move up')
    expect(onChange).toHaveBeenLastCalledWith('/fields', [fields[1], fields[0], fields[2]])
    expect(onOriginsChange).toHaveBeenLastCalledWith(['code', 'total', 'note'])
    await entityFieldAction(1, 'Move down')
    expect(onChange).toHaveBeenLastCalledWith('/fields', [fields[0], fields[2], fields[1]])
    expect(onOriginsChange).toHaveBeenLastCalledWith(['total', 'note', 'code'])
    await entityFieldAction(0, 'Delete')
    expect(onChange).toHaveBeenLastCalledWith('/fields', [fields[1], fields[2]])
    expect(onOriginsChange).toHaveBeenLastCalledWith(['code', 'note'], 'total')
    // A new field is put at the end of the fields the draft has, and its origin is null.
    await userEvent.type(newFieldLabelBox(await addEntityField(), 3), 'Extra')
    await doneEntityField()
    expect(onChange).toHaveBeenLastCalledWith('/fields', [
      ...fields,
      { name: 'extra', type: 'text', label: { textKey: 'entities.invoice.fields.3.label' } },
    ])
    expect(onOriginsChange).toHaveBeenLastCalledWith(['total', 'code', 'note', null])
  })

  it('adds a field through the New field panel, and the drawer follows its field on a move and closes on its own removal', async () => {
    renderContent(entity())

    const added = await addEntityField()
    expect(within(within(added).getByTestId('studio-field-/fields/3/name')).getByRole('textbox')).toHaveValue('')
    await userEvent.type(newFieldLabelBox(added, 3), 'Extra')
    await doneEntityField()
    expect(entityFieldNames()).toEqual(['total', 'code', 'note', 'extra'])

    await openEntityField(1)
    await entityFieldAction(1, 'Move up')
    let drawer = screen.getByRole('complementary', { name: 'code' })
    expect(within(within(drawer).getByTestId('studio-field-/fields/0/name')).getByRole('textbox')).toHaveValue('code')

    await entityFieldAction(0, 'Move down')
    drawer = screen.getByRole('complementary', { name: 'code' })
    expect(within(within(drawer).getByTestId('studio-field-/fields/1/name')).getByRole('textbox')).toHaveValue('code')
    expect(entityFieldNames()).toEqual(['total', 'code', 'note', 'extra'])

    // Removing another field before the drawer's field moves the drawer up an index.
    await entityFieldAction(0, 'Delete')
    drawer = screen.getByRole('complementary', { name: 'code' })
    expect(within(within(drawer).getByTestId('studio-field-/fields/0/name')).getByRole('textbox')).toHaveValue('code')
    expect(entityFieldNames()).toEqual(['code', 'note', 'extra'])

    // Removing the drawer's own field closes the drawer.
    await entityFieldAction(0, 'Delete')
    await waitFor(() => expect(screen.queryByTestId('studio-field-drawer')).toBeNull())
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(entityFieldNames()).toEqual(['note', 'extra'])
  })

  it('shows a validation as a row of Name, Message and Field, and removes it from its row', async () => {
    const validation = {
      name: 'totalPositive',
      expression: 'total > 0',
      message: { textKey: 'validation.total' },
      field: 'total',
    }
    const onChange = renderDesigner(entity({ validations: [validation] }))

    expect(
      within(screen.getByTestId('studio-field-/validations'))
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(expect.arrayContaining(['Name', 'Message', 'Field']))
    expect(validationCells(0)).toEqual(['totalPositive', 'Total must be positive', 'Total'])

    await itemAction('/validations/0', 'Delete')
    expect(onChange).toHaveBeenLastCalledWith('/validations', [])
  })

  it('shows the dash for the field of a validation of the whole record, and "No validations yet." for none', () => {
    renderDesigner(
      entity({ validations: [{ name: 'whole', expression: 'total > 0', message: { textKey: 'validation.total' } }] }),
    )
    expect(validationCells(0)).toEqual(['whole', 'Total must be positive', '—'])
  })

  it('shows the empty state of a table with no validations', () => {
    renderDesigner(entity())

    expect(
      within(screen.getByTestId('studio-field-/validations')).getByText(text('shell.studio.entity.noValidations')),
    ).toBeInTheDocument()
  })

  it('opens a validation from its name, a real link to &validation=<name>, and holds its edits until Done', async () => {
    const validation = {
      name: 'totalPositive',
      expression: 'total > 0',
      message: { textKey: 'validation.total' },
      field: 'total',
    }
    const { content, router } = renderAddressed(entity({ validations: [validation] }))

    expect(validationLink(0)).toHaveAttribute('href', '/?validation=totalPositive')
    const panel = within(await openValidation(0))
    expect(router.state.location.search).toBe('?validation=totalPositive')
    expect(panel.getByRole('textbox', { name: labelOf('validations.name') })).toHaveValue('totalPositive')
    expect(panel.getByRole('textbox', { name: labelOf('validations.name') })).toHaveFocus()
    expect(
      within(screen.getByTestId('studio-field-/validations/0/message')).getByRole('textbox', {
        name: languageName('en', 'en'),
      }).tagName,
    ).toBe('TEXTAREA')

    await chooseOption('code', screen.getByTestId('studio-field-/validations/0/field'))
    await userEvent.clear(panel.getByRole('textbox', { name: labelOf('validations.name') }))
    await userEvent.type(panel.getByRole('textbox', { name: labelOf('validations.name') }), 'renamed')
    expect(content().validations).toEqual([validation])
    expect(validationNames()).toEqual(['totalPositive'])

    await finishValidation()
    expect(content().validations).toEqual([{ ...validation, name: 'renamed', field: 'code' }])
    expect(validationNames()).toEqual(['renamed'])
    expect(screen.queryByTestId('studio-validation-panel')).toBeNull()
    expect(router.state.location.search).toBe('')
  })

  it('drops the edits of a validation on Cancel and on Close', async () => {
    const validation = { name: 'totalPositive', expression: 'total > 0', message: { textKey: 'validation.total' } }
    const { content, router } = renderAddressed(entity({ validations: [validation] }))

    for (const close of [text('shell.sidePanel.cancel'), text('shell.sidePanel.close')]) {
      const panel = within(await openValidation(0))
      await userEvent.type(panel.getByRole('textbox', { name: labelOf('validations.name') }), 'X')
      await userEvent.click(panel.getByRole('button', { name: close }))

      expect(screen.queryByTestId('studio-validation-panel')).toBeNull()
      expect(content().validations).toEqual([validation])
      expect(router.state.location.search).toBe('')
    }
  })

  it('adds a validation with an empty Field with no field key, and shows the dash in its Field cell', async () => {
    const { content } = renderAddressed(entity())

    const panel = within(await addValidation())
    expect(panel.getByRole('heading', { name: text('shell.studio.entity.newValidation') })).toBeInTheDocument()
    await userEvent.type(panel.getByRole('textbox', { name: labelOf('validations.name') }), 'whole')
    await userEvent.type(panel.getByRole('textbox', { name: labelOf('validations.expression') }), 'code is not null')
    await userEvent.type(
      within(screen.getByTestId('studio-field-/validations/0/message')).getByRole('textbox', {
        name: languageName('en', 'en'),
      }),
      'Enter a code',
    )
    expect(content().validations).toBeUndefined()

    await finishValidation(text('shell.studio.entity.addValidation'))

    const added = (content().validations as Record<string, unknown>[])[0]
    expect(added.name).toBe('whole')
    expect(added.expression).toBe('code is not null')
    expect(Object.hasOwn(added, 'field')).toBe(false)
    expect(validationCells(0).slice(-1)).toEqual(['—'])
  })

  it('leaves no row and no held text when a new validation is cancelled', async () => {
    vi.mocked(labelContext.onTextsChange).mockClear()
    const { content } = renderAddressed(entity())

    const panel = within(await addValidation())
    await userEvent.type(panel.getByRole('textbox', { name: labelOf('validations.name') }), 'gone')
    await userEvent.type(
      within(screen.getByTestId('studio-field-/validations/0/message')).getByRole('textbox', {
        name: languageName('en', 'en'),
      }),
      'Held',
    )
    await userEvent.click(panel.getByRole('button', { name: text('shell.sidePanel.cancel') }))

    expect(content().validations).toBeUndefined()
    expect(validationNames()).toEqual([])
    expect(labelContext.onTextsChange).not.toHaveBeenCalled()
  })

  it('shows each check under Name and writes nothing: an empty name, a name such as 1x and a name another validation has in other letter case', async () => {
    const other = { name: 'Positive', expression: 'total > 0', message: { textKey: 'validation.total' } }
    const { content } = renderAddressed(entity({ validations: [other] }), ['/'], {
      schema: await loadKindSchema('entity'),
    })

    const panel = within(await addValidation())
    const name = panel.getByRole('textbox', { name: labelOf('validations.name') })
    const done = () => finishValidation(text('shell.studio.entity.addValidation'))
    const nameField = () => screen.getByTestId('studio-field-/validations/1/name')

    await done()
    expect(within(nameField()).getByText(text('shell.studio.entity.nameNeeded'))).toBeInTheDocument()
    expect(name).toHaveFocus()
    expect(content().validations).toEqual([other])

    await userEvent.type(name, '1x')
    await done()
    expect(within(nameField()).getByText(text('shell.studio.entity.namePattern'))).toBeInTheDocument()
    expect(name).toHaveAttribute('aria-invalid', 'true')

    await userEvent.clear(name)
    await userEvent.type(name, 'POSITIVE')
    await done()
    expect(within(nameField()).getByText(text('shell.studio.entity.validationNameTaken'))).toBeInTheDocument()
    expect(content().validations).toEqual([other])
    expect(screen.getByTestId('studio-validation-panel')).toBeInTheDocument()
  })

  it('shows "Enter a message." under Message when it has no words, and writes nothing', async () => {
    const { content } = renderAddressed(entity())

    const panel = within(await addValidation())
    await userEvent.type(panel.getByRole('textbox', { name: labelOf('validations.name') }), 'whole')
    await finishValidation(text('shell.studio.entity.addValidation'))

    expect(
      within(screen.getByTestId('studio-field-/validations/0/message')).getByText(
        text('shell.studio.entity.messageNeeded'),
      ),
    ).toBeInTheDocument()
    expect(content().validations).toBeUndefined()
  })

  it('lets a validation keep its own name when it is put, and refuses the name of another by its letters alone', async () => {
    const validations = [
      { name: 'first', expression: 'total > 0', message: { textKey: 'validation.total' } },
      { name: 'second', expression: 'total > 0', message: { textKey: 'validation.total' } },
    ]
    const { content } = renderAddressed(entity({ validations }))

    await openValidation(1)
    await finishValidation()
    expect(content().validations).toEqual(validations)
  })

  it('drops the texts that a validation held when another validation opens, so Done of the other writes none', async () => {
    vi.mocked(labelContext.onTextsChange).mockClear()
    const validations = [
      { name: 'first', expression: 'total > 0', message: { textKey: 'validation.total' } },
      { name: 'second', expression: 'total > 1', message: { textKey: 'validation.total' } },
    ]
    renderAddressed(entity({ validations }))

    await openValidation(0)
    await userEvent.type(
      within(screen.getByTestId('studio-field-/validations/0/message')).getByRole('textbox', {
        name: languageName('en', 'en'),
      }),
      'Held',
    )
    await userEvent.click(validationLink(1))
    await finishValidation()

    expect(labelContext.onTextsChange).not.toHaveBeenCalled()
  })

  describe('one panel at a time', () => {
    const validations = [
      { name: 'first', expression: 'total > 0', message: { textKey: 'validation.total' } },
      { name: 'second', expression: 'code is not null', message: { textKey: 'validation.total' }, field: 'code' },
    ]

    it("closes a field's drawer when a validation's panel opens, and leaves validation= but no field= in the address", async () => {
      const { router } = renderAddressed(entity({ validations }))

      await openEntityField(0)
      expect(router.state.location.search).toBe('?field=total')
      await userEvent.click(validationLink(1))

      expect(await screen.findByTestId('studio-validation-panel')).toBeInTheDocument()
      await waitFor(() => expect(screen.queryByTestId('studio-field-drawer')).toBeNull())
      expect(router.state.location.search).toBe('?validation=second')
    })

    it("closes the drawer of a field with no name when a validation's panel opens", async () => {
      const { router } = renderAddressed(entity({ fields: [{ name: '', type: 'text' }], validations }))

      await openEntityField(0)
      await userEvent.click(validationLink(0))

      await waitFor(() => expect(screen.queryByTestId('studio-field-drawer')).toBeNull())
      expect(router.state.location.search).toBe('?validation=first')
      expect(screen.getByTestId('studio-validation-panel')).toBeInTheDocument()
    })

    it("closes a validation's panel when a field's drawer opens", async () => {
      const { router } = renderAddressed(entity({ validations }))

      await openValidation(0)
      await userEvent.click(entityFieldLinkOf(0))

      expect(await screen.findByTestId('studio-field-drawer')).toBeInTheDocument()
      await waitFor(() => expect(screen.queryByTestId('studio-validation-panel')).toBeNull())
      expect(router.state.location.search).toBe('?field=total')
    })

    it("closes the panel of a new validation when a field's drawer opens, and keeps nothing of it", async () => {
      const { content } = renderAddressed(entity({ validations }))

      await addValidation()
      await userEvent.click(entityFieldLinkOf(0))

      await waitFor(() => expect(screen.queryByTestId('studio-validation-panel')).toBeNull())
      expect(content().validations).toEqual(validations)
    })

    it('opens and closes the panel with Back, Forward and a shared link, and drops a name no validation has', async () => {
      const { router } = renderAddressed(entity({ validations }), ['/?validation=second'])

      // A shared link opens the panel of its validation.
      expect(
        within(await screen.findByTestId('studio-validation-panel')).getByRole('textbox', {
          name: labelOf('validations.name'),
        }),
      ).toHaveValue('second')

      await userEvent.click(within(validationPanel()).getByRole('button', { name: text('shell.sidePanel.cancel') }))
      expect(screen.queryByTestId('studio-validation-panel')).toBeNull()
      await act(() => router.navigate(-1))
      expect(await screen.findByTestId('studio-validation-panel')).toBeInTheDocument()
      await act(() => router.navigate(1))
      await waitFor(() => expect(screen.queryByTestId('studio-validation-panel')).toBeNull())

      await act(() => router.navigate('/?validation=nothing'))
      await waitFor(() => expect(router.state.location.search).toBe(''))
      expect(screen.queryByTestId('studio-validation-panel')).toBeNull()
    })

    it('keeps the panel on its validation when a row above moves or is deleted, and closes it when its own row is deleted', async () => {
      const { content } = renderAddressed(
        entity({ validations: [...validations, { ...validations[0], name: 'third' }] }),
      )

      await openValidation(1)
      await itemAction('/validations/0', 'Delete')
      expect(content().validations).toHaveLength(2)
      expect(within(validationPanel()).getByRole('textbox', { name: labelOf('validations.name') })).toHaveValue(
        'second',
      )
      await itemAction('/validations/0', 'Delete')
      await waitFor(() => expect(screen.queryByTestId('studio-validation-panel')).toBeNull())
      expect(validationNames()).toEqual(['third'])
    })

    it("closes a field's drawer when an index's panel opens, and the index's panel when a field's drawer opens", async () => {
      const { router } = renderAddressed(entity({ indexes: [{ name: 'byTotal', fields: ['total'] }] }))

      await openEntityField(0)
      await openIndex(0)

      expect(await screen.findByTestId('studio-index-panel')).toHaveAccessibleName('byTotal')
      await waitFor(() => expect(screen.queryByTestId('studio-field-drawer')).toBeNull())
      expect(router.state.location.search).toBe('?index=byTotal')

      await userEvent.click(entityFieldLinkOf(0))

      expect(await screen.findByTestId('studio-field-drawer')).toBeInTheDocument()
      await waitFor(() => expect(screen.queryByTestId('studio-index-panel')).toBeNull())
      expect(router.state.location.search).toBe('?field=total')
    })
  })

  describe('a path inside a validation', () => {
    const validations = [
      { name: 'first', expression: 'total > 0', message: { textKey: 'validation.total' } },
      { name: 'second', expression: 'code is not null', message: { textKey: 'validation.total' }, field: 'code' },
    ]

    it("opens that validation's panel with the focus at the setting", async () => {
      const { router } = renderAddressed(entity({ validations }), ['/'], { path: '/validations/1/expression' })

      const panel = await screen.findByTestId('studio-validation-panel')
      expect(within(panel).getByRole('textbox', { name: labelOf('validations.name') })).toHaveValue('second')
      await waitFor(() =>
        expect(within(panel).getByRole('textbox', { name: labelOf('validations.expression') })).toHaveFocus(),
      )
      expect(router.state.location.search).toBe('?validation=second')
    })

    it('opens the panel for the name of a validation as for any other setting', async () => {
      renderAddressed(entity({ validations }), ['/'], { path: '/validations/1/name' })
      expect(await screen.findByTestId('studio-validation-panel')).toBeInTheDocument()
    })

    it('leaves a name that an earlier validation has to the JSON view, which the editor opens', async () => {
      renderAddressed(entity({ validations: [validations[0], { ...validations[1], name: 'FIRST' }] }), ['/'], {
        path: '/validations/1/name',
      })

      await screen.findByTestId('studio-entity-designer')
      expect(screen.queryByTestId('studio-validation-panel')).toBeNull()
    })
  })

  describe('the Validations table in order', () => {
    it('reorders the validations when a row is dragged with the keyboard', async () => {
      const first = { name: 'first', expression: 'total > 0', message: { textKey: 'validation.total' } }
      const second = { name: 'second', expression: 'total > 1', message: { textKey: 'validation.total' } }
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const rows = [...document.querySelectorAll('[data-testid="studio-field-/validations"] tr[data-row-key]')]
        const row = this.matches('tr[data-row-key]') && rows.includes(this)
        const top = row ? rows.indexOf(this) * 40 : 0
        const height = row ? 40 : 0
        return { top, bottom: top + height, left: 0, right: 600, width: 600, height, x: 0, y: top, toJSON: () => ({}) }
      })
      const { content } = renderAddressed(entity({ validations: [first, second] }))

      const table = within(screen.getByTestId('studio-field-/validations'))
      await waitFor(() =>
        expect(table.getAllByRole('button', { name: text('shell.table.dragToReorder') })[0]).toBeEnabled(),
      )
      const handle = table.getAllByRole('button', { name: text('shell.table.dragToReorder') })[0]
      handle.focus()
      await userEvent.keyboard(' ')
      await userEvent.keyboard('{ArrowDown}')
      await userEvent.keyboard(' ')

      await waitFor(() => expect(content().validations).toEqual([second, first]))
      vi.restoreAllMocks()
    })

    it('moves a validation up and down from its row buttons, with Move up off on the first and Move down off on the last', async () => {
      const first = { name: 'first', expression: 'total > 0', message: { textKey: 'validation.total' } }
      const second = { name: 'second', expression: 'total > 1', message: { textKey: 'validation.total' } }
      const { content } = renderAddressed(entity({ validations: [first, second] }))

      expect(itemButton('/validations/0', 'Move up')).toBeDisabled()
      expect(itemButton('/validations/1', 'Move down')).toBeDisabled()
      await openValidation(0)
      await itemAction('/validations/0', 'Move down')

      expect(content().validations).toEqual([second, first])
      // The panel stays on its validation at its new row.
      expect(within(validationPanel()).getByRole('textbox', { name: labelOf('validations.name') })).toHaveValue('first')
      expect(validationNames()).toEqual(['second', 'first'])
    })

    it('leaves the open panel on its validation when another row moves, so Done does not overwrite a neighbour', async () => {
      const rows = ['a', 'b', 'c'].map((name) => ({
        name,
        expression: 'total > 0',
        message: { textKey: 'validation.total' },
      }))
      const { content } = renderAddressed(entity({ validations: rows }))

      await openValidation(2)
      await itemAction('/validations/0', 'Move down')
      expect(content().validations).toEqual([rows[1], rows[0], rows[2]])
      expect(within(validationPanel()).getByRole('textbox', { name: labelOf('validations.name') })).toHaveValue('c')

      await userEvent.click(within(validationPanel()).getByRole('button', { name: text('shell.sidePanel.done') }))

      expect(content().validations).toEqual([rows[1], rows[0], rows[2]])
    })
  })

  describe('a read-only designer', () => {
    const validations = [{ name: 'first', expression: 'total > 0', message: { textKey: 'validation.total' } }]

    it('shows the Validations table with no Add validation, no drag handle and no row actions', () => {
      renderDesigner(entity({ validations }), vi.fn(), names, true)

      const table = within(screen.getByTestId('studio-field-/validations'))
      expect(
        within(screen.getByTestId('studio-section-validations')).queryByRole('button', {
          name: text('shell.studio.entity.addValidation'),
        }),
      ).toBeNull()
      expect(table.queryByRole('button', { name: text('shell.table.dragToReorder') })).toBeNull()
      for (const name of ['Move up', 'Move down', 'Delete']) {
        expect(table.queryByRole('button', { name })).toBeNull()
      }
      expect(validationNames()).toEqual(['first'])
    })

    it('opens a validation from its name with its inputs off and no bar, and the panel still closes', async () => {
      const { router } = renderAddressed(entity({ validations }), ['/'], { readOnly: true })

      const panel = within(await openValidation(0))

      expect(router.state.location.search).toBe('?validation=first')
      expect(panel.getByRole('textbox', { name: labelOf('validations.name') })).toBeDisabled()
      expect(panel.getByRole('textbox', { name: labelOf('validations.expression') })).toBeDisabled()
      expect(screen.queryByTestId('studio-validation-panel-actions')).toBeNull()
      expect(panel.queryByRole('button', { name: text('shell.sidePanel.done') })).toBeNull()
      await userEvent.click(panel.getByRole('button', { name: text('shell.sidePanel.close') }))
      expect(screen.queryByTestId('studio-validation-panel')).toBeNull()
      expect(router.state.location.search).toBe('')
    })
  })

  it('points to the JSON view for fields or validations that are not arrays', () => {
    renderDesigner(entity({ fields: 'x', validations: 'y' }))

    expect(within(screen.getByTestId('studio-field-/fields')).getByTestId('studio-json-only')).toBeInTheDocument()
    expect(within(screen.getByTestId('studio-field-/validations')).getByTestId('studio-json-only')).toBeInTheDocument()
  })

  it('turns every input off and offers no edit button when it is read-only', async () => {
    const onChange = renderDesigner(
      entity({
        fields: [
          {
            name: 'code',
            type: 'text',
            required: true,
            unique: true,
            maxLength: 20,
            label: { textKey: 'field.total' },
          },
          {
            name: 'status',
            type: 'enum',
            values: ['open', 'closed'],
            valueLabels: { open: { textKey: 'field.total' } },
          },
          { name: 'total', type: 'decimal', precision: 18, scale: 2, expression: 'code' },
          { name: 'price', type: 'money', currency: 'VND' },
          { name: 'receipt', type: 'file', maxSize: 1024, accept: ['image/*'] },
        ],
        indexes: [{ name: 'code', fields: ['code'] }],
        validations: [
          { name: 'totalPositive', expression: 'total > 0', message: { textKey: 'validation.total' }, field: 'total' },
        ],
      }),
      vi.fn(),
      names,
      true,
    )

    const inputsOf = (scope: HTMLElement) => [
      ...within(scope).queryAllByRole('textbox'),
      ...within(scope).queryAllByRole('combobox'),
      ...within(scope).queryAllByRole('checkbox'),
      ...within(scope).queryAllByRole('spinbutton'),
      ...within(scope).queryAllByRole('radio'),
    ]
    // The table and the sections hold no field input: the settings are in the field drawer.
    for (const input of inputsOf(screen.getByTestId('studio-entity-designer'))) {
      expect(input).toBeDisabled()
    }
    expect(within(screen.getByTestId('studio-field-/label')).getByRole('textbox')).toHaveValue('Invoice')
    for (const name of ['Add field', 'Move up', 'Move down', 'Delete', 'Add index', 'Add validation']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
    // A read-only designer has no row menu, so no row of its fields, index or validation has an Actions button.
    const fieldRows = screen.getAllByTestId(/^studio-field-\/fields\/\d+$/)
    expect(fieldRows.length).toBeGreaterThan(0)
    for (const fieldRow of fieldRows) {
      expect(within(fieldRow).queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
      expect(within(fieldRow).queryByRole('button', { name: text('shell.studio.entity.moveUp') })).toBeNull()
      expect(within(fieldRow).queryByRole('button', { name: text('shell.studio.entity.moveDown') })).toBeNull()
      expect(within(fieldRow).queryByRole('button', { name: text('shell.studio.entity.removeField') })).toBeNull()
    }
    for (const section of ['indexes', 'validations']) {
      expect(
        within(screen.getByTestId(`studio-section-${section}`)).queryByRole('button', {
          name: text('shell.table.rowActions'),
        }),
      ).toBeNull()
      expect(
        within(screen.getByTestId(`studio-section-${section}`)).queryByRole('button', {
          name: text('shell.studio.entity.moveUp'),
        }),
      ).toBeNull()
    }

    // Each name still opens its field's drawer, with every input in it off.
    for (const [index, name] of ['code', 'status', 'total', 'price', 'receipt'].entries()) {
      const drawer = await openEntityField(index)
      expect(drawer).toBe(screen.getByRole('complementary', { name }))
      const inputs = inputsOf(drawer)
      expect(inputs.length).toBeGreaterThan(0)
      for (const input of inputs) {
        expect(input).toBeDisabled()
      }
      expect(
        within(drawer).getByRole('combobox', { name: text('shell.studio.field.entity.fields.type') }),
      ).toBeDisabled()
      if (index === 0) {
        expect(within(drawer).getAllByRole('checkbox').length).toBeGreaterThan(0)
      }
      if (index === 3) {
        for (const radio of [/^Fixed code/, /^From a field/]) {
          expect(within(drawer).getByRole('radio', { name: radio })).toBeDisabled()
        }
      }
      if (index === 4) {
        expect(
          within(drawer).getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.maxSize') }),
        ).toBeDisabled()
        expect(
          within(drawer).getByRole('combobox', { name: text('shell.studio.field.entity.fields.accept') }),
        ).toBeDisabled()
      }
      if (index === 1) {
        for (const label of ['Label of open', 'Label of closed']) {
          expect(within(drawer).getByRole('combobox', { name: label })).toBeDisabled()
        }
      }
      expect(screen.getAllByTestId(`studio-field-/fields/${index}`)[0].querySelector('a, button')).toBeEnabled()
    }

    await userEvent.type(
      within(within(await openEntityField(0)).getByTestId('studio-field-/fields/0/name')).getByRole('textbox'),
      'x',
    )
    expect(onChange).not.toHaveBeenCalled()
  })

  it('opens a field in a read-only panel with Close only, no Cancel or Done, every input off and the focus on the panel', async () => {
    const onChange = renderDesigner(entity(), vi.fn(), names, true)
    const panel = await openEntityField(1)
    const inside = within(panel)

    expect(inside.queryByRole('button', { name: text('shell.sidePanel.done') })).toBeNull()
    expect(inside.queryByRole('button', { name: text('shell.sidePanel.cancel') })).toBeNull()
    expect(inside.getByRole('button', { name: text('shell.sidePanel.close') })).toBeEnabled()
    const inputs = ['textbox', 'combobox', 'checkbox', 'switch', 'spinbutton', 'radio'].flatMap((role) =>
      inside.queryAllByRole(role),
    )
    expect(inputs.length).toBeGreaterThan(0)
    for (const input of inputs) {
      expect(input).toBeDisabled()
    }
    expect(screen.getByTestId('studio-field-drawer')).toHaveFocus()

    await userEvent.click(inside.getByRole('button', { name: text('shell.sidePanel.close') }))
    await waitFor(() => expect(screen.queryByTestId('studio-field-drawer')).toBeNull())
    expect(onChange).not.toHaveBeenCalled()
  })

  it('keeps the button of a field with no name enabled in a read-only designer, and opens its drawer', async () => {
    renderDesigner(entity({ fields: [{ name: '', type: 'text' }] }), vi.fn(), names, true)

    const button = within(await screen.findByTestId('studio-field-/fields/0')).getByRole('button', {
      name: text('shell.studio.entity.unnamedField'),
    })
    expect(button).toBeEnabled()

    const drawer = await openEntityField(0)
    expect(drawer).toBe(screen.getByRole('complementary', { name: text('shell.studio.entity.unnamedField') }))
  })

  it('shows disabled label boxes and plain boxes for the rest until the names have loaded', async () => {
    renderDesigner(
      entity({
        validations: [{ name: 'totalPositive', expression: 'total > 0', message: { textKey: 'v' }, field: 'total' }],
      }),
      vi.fn(),
      null,
    )

    expect(within(screen.getByTestId('studio-field-/label')).getByRole('textbox')).toBeDisabled()
    expect(screen.queryByRole('textbox', { name: text('shell.studio.labelKey') })).toBeNull()
    expect(
      within(within(await openEntityField(0)).getByTestId('studio-field-/fields/0/label')).getByRole('textbox'),
    ).toBeDisabled()
    // A message reads as the dash until the texts load, and its box in the panel is off, as the entity's label is.
    expect(validationCells(0)[1]).toBe('—')
    await userEvent.click(
      within(await screen.findByTestId('studio-entity-designer')).getByRole('link', { name: 'totalPositive' }),
    )
    expect(within(screen.getByTestId('studio-field-/validations/0/message')).getByRole('textbox')).toBeDisabled()
  })
})

/** The titles of the parts of the field panel, in order, each one a level-three heading, see docs/reference/entity-designer.md#the-drawer-and-its-groups. */
function groupTitles(drawer: HTMLElement): string[] {
  return within(drawer)
    .getAllByRole('heading', { level: 3 })
    .map((heading) => heading.textContent ?? '')
}

/** Checks that a part's folded summary shows beside its heading, outside it, and that the part is named by its title alone. */
function expectFoldSummary(part: HTMLElement, title: string, summary: string) {
  const shown = within(part).getByText(`· ${summary}`)
  expect(shown).toBeVisible()
  expect(within(part).getByRole('heading', { level: 3 })).not.toContainElement(shown)
  expect(part).toHaveAccessibleName(title)
}

describe('the groups of the field drawer', () => {
  const searchPrivacy = text('shell.studio.field.entity.fields.group.searchPrivacy')
  const showSearchPrivacy = () =>
    screen.getByRole('button', { name: text('shell.section.show', { title: searchPrivacy }) })

  it('shows a text field in the groups General, Text settings, Value, Validations, and Search and privacy, with Search and privacy folded and Max length in Text settings', async () => {
    renderDesigner(entity())

    const drawer = await openEntityField(1)

    expect(groupTitles(drawer)).toEqual(['General', 'Text settings', 'Value', 'Validations', 'Search and privacy'])
    fieldPanelPart(drawer, text('shell.studio.field.entity.fields.group.general'))
    const settings = fieldPanelPart(drawer, text('shell.studio.field.entity.fields.group.type.text'))
    expect(
      within(settings).getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.maxLength') }),
    ).toHaveValue('20')
    // Required and Unique are Input's, under Value, and no limit of the text is.
    const value = fieldPanelPart(drawer, text('shell.studio.field.entity.fields.group.value'))
    expect(value).toContainElement(screen.getByTestId('studio-field-/fields/1/required'))
    expect(
      within(fieldPanelPart(drawer, text('shell.studio.field.entity.fields.group.validation'))).queryByRole(
        'spinbutton',
      ),
    ).toBeNull()

    // Search and privacy starts folded, with "Off" after its title outside the heading, and draws none of its fields.
    const part = fieldPanelPart(drawer, searchPrivacy)
    expectFoldSummary(part, searchPrivacy, text('shell.studio.entity.searchPrivacyOff'))
    expect(showSearchPrivacy()).toHaveAttribute('aria-expanded', 'false')
    expect(within(drawer).queryByRole('checkbox', { name: labelOf('fields.sensitive') })).toBeNull()
    expect(within(drawer).queryByRole('checkbox', { name: labelOf('fields.searchable') })).toBeNull()
  })

  it('says which settings of Search and privacy are on after its title, and opens the group on its fold button', async () => {
    renderDesigner(
      entity({ fields: [{ name: 'code', type: 'text', searchable: true, sensitive: true, exactLookup: true }] }),
    )

    const drawer = await openEntityField(0)

    expectFoldSummary(fieldPanelPart(drawer, searchPrivacy), searchPrivacy, 'Searchable, Sensitive')
    await userEvent.click(showSearchPrivacy())
    expect(within(drawer).getByRole('checkbox', { name: labelOf('fields.sensitive') })).toBeChecked()
    // Searchable is a checkbox with its label on the right, and Exact lookup shows with Sensitive on.
    expect(within(drawer).getByRole('checkbox', { name: labelOf('fields.searchable') })).toBeChecked()
    expect(within(drawer).getByRole('checkbox', { name: labelOf('fields.exactLookup') })).toBeChecked()
    expect(within(drawer).queryByRole('switch')).toBeNull()
  })

  it('runs the rule above each part after the first to the panel edges, through the inset of the panel', async () => {
    renderDesigner(entity())

    const drawer = await openEntityField(1)

    // Five parts draw four rules. Each rule's negative side margin is the panel's inset, so it reaches the panel's edges.
    const rules = within(drawer).getAllByRole('separator')
    expect(rules).toHaveLength(4)
    for (const rule of rules) {
      expect(rule).toHaveStyle({ margin: '0 -12px' })
    }
  })

  it('lets a read-only designer open and close Search and privacy, whose fold stays enabled', async () => {
    renderDesigner(entity(), vi.fn(), names, true)

    const drawer = await openEntityField(1)
    expectFoldSummary(
      fieldPanelPart(drawer, searchPrivacy),
      searchPrivacy,
      text('shell.studio.entity.searchPrivacyOff'),
    )
    expect(showSearchPrivacy()).toBeEnabled()

    await userEvent.click(showSearchPrivacy())

    expect(within(drawer).getByRole('checkbox', { name: labelOf('fields.sensitive') })).toBeDisabled()
    const hide = screen.getByRole('button', { name: text('shell.section.hide', { title: searchPrivacy }) })
    expect(hide).toBeEnabled()
    await userEvent.click(hide)
    expect(within(drawer).queryByRole('checkbox', { name: labelOf('fields.sensitive') })).toBeNull()
  })

  it('shows a boolean field with no group of the type, and a reference field with a Value group for Matched', async () => {
    renderDesigner(
      entity({
        fields: [
          { name: 'active', type: 'boolean' },
          { name: 'supplier', type: 'reference', target: 'Supplier' },
        ],
      }),
    )

    expect(groupTitles(await openEntityField(0))).toEqual(['General', 'Value', 'Validations', 'Search and privacy'])

    expect(groupTitles(await openEntityField(1))).toEqual(['General', 'Reference settings', 'Value', 'Validations'])
  })

  it('leaves out the Validations group of a field with no name, which has no validation to list and none to add', async () => {
    renderDesigner(entity({ fields: [{ type: 'child-collection', target: 'Supplier' }] }))
    expect(groupTitles(await openEntityField(0))).toEqual(['General', 'Child collection settings'])
  })

  it('shows Length, Range and Digits as pairs that share one row, each in the group of its type', async () => {
    renderDesigner(
      entity({
        fields: [
          { name: 'total', type: 'decimal', precision: 18, scale: 2, min: 0, max: 10 },
          { name: 'count', type: 'integer', min: 1, max: 5 },
          { name: 'code', type: 'text', minLength: 2, maxLength: 20 },
        ],
      }),
    )

    const decimal = await openEntityField(0)
    const precision = within(decimal).getByRole('group', {
      name: text('shell.studio.field.entity.fields.precisionScale'),
    })
    expect(text('shell.studio.field.entity.fields.precisionScale')).toBe('Digits')
    expect(
      within(precision).getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.precision') }),
    ).toHaveValue('18')
    expect(
      within(precision).getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.scale') }),
    ).toHaveValue('2')
    expect(
      within(precision).queryByRole('spinbutton', { name: text('shell.studio.field.entity.fields.min') }),
    ).toBeNull()
    const range = within(decimal).getByRole('group', { name: text('shell.studio.field.entity.fields.limits') })
    expect(within(range).getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.min') })).toHaveValue(
      '0',
    )
    expect(within(range).getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.max') })).toHaveValue(
      '10',
    )
    // Range and Digits are in the type's group, not in Value.
    const typeGroup = fieldPanelPart(decimal, text('shell.studio.field.entity.fields.group.type.decimal'))
    expect(typeGroup).toContainElement(range)

    const integer = await openEntityField(1)
    expect(
      within(integer).queryByRole('group', { name: text('shell.studio.field.entity.fields.precisionScale') }),
    ).toBeNull()
    expect(
      within(within(integer).getByRole('group', { name: text('shell.studio.field.entity.fields.limits') })).getByRole(
        'spinbutton',
        { name: text('shell.studio.field.entity.fields.min') },
      ),
    ).toHaveValue('1')
    expect(groupTitles(integer)).toEqual([
      'General',
      'Whole number settings',
      'Value',
      'Validations',
      'Search and privacy',
    ])

    const length = within(await openEntityField(2)).getByRole('group', {
      name: text('shell.studio.field.entity.fields.length'),
    })
    expect(text('shell.studio.field.entity.fields.length')).toBe('Length')
    expect(
      within(length).getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.minLength') }),
    ).toHaveValue('2')
    expect(
      within(length).getByRole('spinbutton', { name: text('shell.studio.field.entity.fields.maxLength') }),
    ).toHaveValue('20')
  })

  it('opens Search and privacy first for a path inside it, and moves the focus to the setting', async () => {
    render(
      <Providers loaded={names}>
        <EntityDesigner value={entity()} onChange={vi.fn()} application="Shop" path="/fields/0/sensitive" />
      </Providers>,
    )

    const sensitive = await screen.findByRole('checkbox', { name: labelOf('fields.sensitive') })
    await waitFor(() => expect(sensitive).toHaveFocus())
    expect(showSearchPrivacy).toThrow()
    expect(screen.getByRole('button', { name: text('shell.section.hide', { title: searchPrivacy }) })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('leaves Search and privacy folded for a path in another group', async () => {
    render(
      <Providers loaded={names}>
        <EntityDesigner value={entity()} onChange={vi.fn()} application="Shop" path="/fields/1/maxLength" />
      </Providers>,
    )

    await waitFor(() => expect(screen.getByRole('spinbutton', { name: labelOf('fields.maxLength') })).toHaveFocus())
    expect(showSearchPrivacy()).toHaveAttribute('aria-expanded', 'false')
  })

  describe('Person', () => {
    const typeBox = (drawer: HTMLElement) => within(drawer).getByTestId('studio-field-/fields/1/type')

    it('lists the types in words with a line of help each, in the order of the docs, Person among them', async () => {
      renderDesigner(entity())
      const drawer = await openEntityField(1)

      await userEvent.click(within(typeBox(drawer)).getByRole('combobox'))
      const options = selectOptions(await openDropdown())
      const choices = [
        'text',
        'integer',
        'decimal',
        'money',
        'boolean',
        'date',
        'date-time',
        'enum',
        'person',
        'reference',
        'references',
        'child-collection',
        'file',
      ] as const
      expect(options.map((option) => option.title)).toEqual(
        choices.map((name) => text(`shell.studio.entity.type.${name}`)),
      )
      expect(options.map((option) => option.textContent)).toEqual(
        choices.map(
          (name) => `${text(`shell.studio.entity.type.${name}`)}${text(`shell.studio.entity.type.${name}.help`)}`,
        ),
      )
      // Each option is named by its type alone, so a person who picks by name, and a test, find it by that name.
      expect(options.map((option) => option.getAttribute('aria-label'))).toEqual(
        choices.map((name) => text(`shell.studio.entity.type.${name}`)),
      )
    })

    it('searches the Type list by name', async () => {
      renderDesigner(entity())
      const drawer = await openEntityField(1)

      await userEvent.type(within(typeBox(drawer)).getByRole('combobox'), 'Pers')

      expect(optionTexts(await openDropdown())).toEqual([
        `${text('shell.studio.entity.type.person')}${text('shell.studio.entity.type.person.help')}`,
      ])
    })

    it('writes userId, drops the length and searchable and shows no Text settings when Person is chosen', async () => {
      const onChange = renderDesigner(
        entity({
          fields: [
            { name: 'total', type: 'decimal', label: aLabel },
            {
              name: 'owner',
              type: 'text',
              label: aLabel,
              maxLength: 20,
              minLength: 2,
              searchable: true,
              required: true,
            },
          ],
        }),
      )
      const drawer = await openEntityField(1)
      expect(groupTitles(drawer)).toContain('Text settings')

      await chooseOption(text('shell.studio.entity.type.person'), typeBox(drawer))

      expect(groupTitles(drawer)).toEqual(['General', 'Value', 'Validations', 'Search and privacy'])
      expect(within(drawer).queryByRole('spinbutton', { name: labelOf('fields.maxLength') })).toBeNull()
      await openSearchPrivacy(drawer)
      expect(within(drawer).queryByRole('checkbox', { name: labelOf('fields.searchable') })).toBeNull()
      expect(onChange).not.toHaveBeenCalled()
      await doneEntityField()

      expect(onChange).toHaveBeenCalledTimes(1)
      expect(onChange).toHaveBeenCalledWith('/fields/1', {
        name: 'owner',
        type: 'text',
        label: aLabel,
        required: true,
        userId: true,
      })
      expect(Object.hasOwn(onChange.mock.calls[0][1] as object, 'maxLength')).toBe(false)
    })

    it('reads a field with userId as Person in the Type list, offers it Input and Creator, and offers no Holds a user box', async () => {
      renderDesigner(
        entity({
          fields: [
            { name: 'total', type: 'decimal' },
            { name: 'owner', type: 'text', userId: true },
          ],
        }),
      )
      const drawer = await openEntityField(1)

      expect(within(typeBox(drawer)).getByText(text('shell.studio.entity.type.person'))).toBeVisible()
      expect(groupTitles(drawer)).toEqual(['General', 'Value', 'Validations', 'Search and privacy'])
      expect(
        within(drawer)
          .getAllByRole('radio')
          .map((radio) => radio.closest('label')?.textContent),
      ).toEqual([`Input${helpOf('fields.valueSource.entered')}`, `Creator${helpOf('fields.valueSource.creator')}`])
      expect(within(drawer).queryByRole('checkbox', { name: 'Holds a user' })).toBeNull()
    })

    it('writes creator and drops userId for Creator, keeps the field a Person, and writes userId again for Input', async () => {
      const fields = renderEditing(
        entity({
          fields: [
            { name: 'total', type: 'decimal' },
            { name: 'owner', type: 'text', label: aLabel, userId: true },
          ],
        }),
      )
      let drawer = await openEntityField(1)

      await userEvent.click(within(drawer).getByRole('radio', { name: /^Creator/ }))
      drawer = await reopenedPanel(1)
      expect(fields()[1]).toEqual({ name: 'owner', type: 'text', label: aLabel, creator: true })
      expect(within(typeBox(drawer)).getByText(text('shell.studio.entity.type.person'))).toBeVisible()
      expect(entityFieldLinkOf(1).closest('tr')).toHaveTextContent(text('shell.studio.entity.type.person'))

      await userEvent.click(within(drawer).getByRole('radio', { name: /^Input/ }))
      await doneEntityField()
      expect(fields()[1]).toEqual({ name: 'owner', type: 'text', label: aLabel, userId: true })
    })

    it('drops userId when another type is chosen, and a plain text field has no Creator', async () => {
      const onChange = renderDesigner(
        entity({
          fields: [
            { name: 'total', type: 'decimal' },
            { name: 'owner', type: 'text', label: aLabel, userId: true },
          ],
        }),
      )
      const drawer = await openEntityField(1)
      await chooseOption(text('shell.studio.entity.type.text'), typeBox(drawer))
      expect(within(drawer).queryByRole('radio', { name: /^Creator/ })).toBeNull()
      expect(groupTitles(drawer)).toContain('Text settings')
      await doneEntityField()

      expect(onChange).toHaveBeenCalledWith('/fields/1', { name: 'owner', type: 'text', label: aLabel })
    })
  })

  describe('the validations at the field', () => {
    const validation = (name: string, field: string) => ({
      name,
      expression: 'total > 0',
      message: { textKey: 'validation.total' },
      field,
    })
    const validations = [validation('first', 'total'), validation('second', 'code'), validation('third', 'total')]
    const group = (drawer: HTMLElement) =>
      fieldPanelPart(drawer, text('shell.studio.field.entity.fields.group.validation'))

    it('lists only the validations whose field is this field, each a link, and the Validations section lists every one', async () => {
      renderDesigner(entity({ validations }))

      const drawer = await openEntityField(0)

      const links = within(group(drawer)).getAllByRole('link')
      expect(links.map((link) => link.textContent)).toEqual(['first', 'third'])
      expect(links[0]).toHaveAttribute('href', expect.stringContaining('validation=first'))
      expect(within(drawer).queryByTestId('studio-field-/validations/0/name')).toBeNull()
      expect(validationNames()).toEqual(['first', 'second', 'third'])
    })

    it('says so when no validation shows its message at the field', async () => {
      renderDesigner(entity({ validations }))

      const drawer = await openEntityField(2)

      expect(within(group(drawer)).getByText(text('shell.studio.entity.noValidationAtField'))).toBeVisible()
      expect(within(group(drawer)).queryByRole('link')).toBeNull()
    })

    it("opens a validation's panel from its link, which takes the field's panel's place", async () => {
      renderDesigner(entity({ validations }))

      const drawer = await openEntityField(0)
      await userEvent.click(within(group(drawer)).getByRole('link', { name: 'third' }))

      const panel = await screen.findByTestId('studio-validation-panel')
      expect(within(panel).getByRole('textbox', { name: labelOf('validations.name') })).toHaveValue('third')
      await waitFor(() => expect(screen.queryByTestId('studio-field-panel')).toBeNull())
    })

    it('puts Add validation on the part heading row as a secondary button, and opens a new validation set to this field', async () => {
      const onChange = renderDesigner(entity({ validations: [validations[0]] }))

      const drawer = await openEntityField(0)
      const part = group(drawer)
      const add = within(part).getByRole('button', { name: text('shell.studio.entity.addValidation') })
      // The heading row is a part's first element, and the button sits in it, beside the heading.
      expect(part.firstElementChild).toContainElement(add)
      expect(part.firstElementChild).toContainElement(within(part).getByRole('heading', { level: 3 }))
      expect(buttonVariant(add)).toBe('outlined')

      await userEvent.click(add)

      const panel = within(await screen.findByTestId('studio-validation-panel'))
      expect(panel.getByRole('heading', { name: text('shell.studio.entity.newValidation') })).toBeInTheDocument()
      // The Field box shows the field by its label, Total, as the draft's `total` has one.
      expect(within(screen.getByTestId('studio-field-/validations/1/field')).getByText('Total')).toBeInTheDocument()
      await waitFor(() => expect(screen.queryByTestId('studio-field-panel')).toBeNull())
      // The panel holds the new validation until Add validation, and the field's nothing is asked of Cancel.
      expect(onChange).not.toHaveBeenCalled()
      await userEvent.click(panel.getByRole('button', { name: text('shell.sidePanel.cancel') }))
      expect(screen.queryByRole('dialog')).toBeNull()
      await waitFor(() => expect(screen.queryByTestId('studio-validation-panel')).toBeNull())
      expect(onChange).not.toHaveBeenCalled()
    })

    it('adds a validation at the field to the draft, with its name in field, on Add validation in its panel', async () => {
      const content = renderContent(entity({ validations }))

      await userEvent.click(
        within(await openEntityField(0)).getByRole('button', { name: text('shell.studio.entity.addValidation') }),
      )
      const panel = within(await screen.findByTestId('studio-validation-panel'))
      await userEvent.type(panel.getByRole('textbox', { name: labelOf('validations.name') }), 'fresh')
      await userEvent.type(
        within(screen.getByTestId('studio-field-/validations/3/expression')).getByRole('textbox'),
        'true',
      )
      await userEvent.type(
        within(screen.getByTestId('studio-field-/validations/3/message')).getByRole('textbox'),
        'Wrong',
      )
      await finishValidation(text('shell.studio.entity.addValidation'))

      expect((content().validations as unknown[])[3]).toMatchObject({ name: 'fresh', field: 'total' })
    })

    it('has no Add validation for a field with no name, and lists no validation of a blank field', async () => {
      renderDesigner(entity({ fields: [{ type: 'text' }], validations: [validation('blank', '')] }))

      const drawer = await openEntityField(0)

      expect(within(drawer).queryByRole('button', { name: text('shell.studio.entity.addValidation') })).toBeNull()
      expect(within(drawer).queryByRole('link', { name: 'blank' })).toBeNull()
    })

    it('lists the validations in a read-only designer but has no Add validation', async () => {
      renderDesigner(entity({ validations }), vi.fn(), names, true)

      const drawer = await openEntityField(0)

      expect(
        within(group(drawer))
          .getAllByRole('link')
          .map((link) => link.textContent),
      ).toEqual(['first', 'third'])
      expect(within(drawer).queryByRole('button', { name: text('shell.studio.entity.addValidation') })).toBeNull()
      expect(within(drawer).queryByRole('button', { name: text('shell.studio.entity.removeValidation') })).toBeNull()
    })

    it('has no Add validation where the validations are not a list', async () => {
      renderDesigner(entity({ validations: 'y' }))

      const drawer = await openEntityField(0)

      expect(within(drawer).queryByRole('button', { name: text('shell.studio.entity.addValidation') })).toBeNull()
      expect(groupTitles(drawer)).not.toContain('Validations')
    })
  })
})

/** The names with the fields of Supplier, which a matched reference is found by: its unique ones and the rest. */
const withSupplierFields = {
  ...names,
  entities: [
    names.entities[0],
    {
      id: 'e2',
      name: 'Supplier',
      module: null,
      fields: [
        { name: 'code', type: 'text', target: null, values: null, unique: true },
        { name: 'vatId', type: 'text', target: null, values: null, unique: true },
        { name: 'title', type: 'text', target: null, values: null, unique: false },
        { name: 'rank', type: 'integer', target: null, values: null, unique: true },
        { name: 'parent', type: 'reference', target: 'Supplier', values: null, unique: true },
      ],
    },
  ],
} as unknown as StudioNames

describe('where the value of a field comes from', () => {
  const sourceLabels = ['Input', 'Computed', 'Sequence', 'Creator', 'Matched']
  const radio = (drawer: HTMLElement, label: string) =>
    within(drawer).getByRole('radio', { name: new RegExp(`^${label}`) })
  const radioLabels = (drawer: HTMLElement) =>
    within(within(drawer).getByRole('radiogroup', { name: labelOf('fields.valueSource') }))
      .getAllByRole('radio')
      .map((input) => sourceLabels.find((label) => within(input.closest('label')!).queryByText(label) !== null))

  it('offers a text field Input, Computed and Sequence, each with its help, and no Creator', async () => {
    renderDesigner(entity({ fields: [{ name: 'code', type: 'text', required: true, default: "'a'" }] }))
    const drawer = await openEntityField(0)

    const group = within(drawer).getByRole('radiogroup', { name: labelOf('fields.valueSource') })
    expect(group).toHaveAccessibleDescription(helpOf('fields.valueSource'))
    expect(radioLabels(drawer)).toEqual(['Input', 'Computed', 'Sequence'])
    for (const [way, label] of [
      ['entered', 'Input'],
      ['computed', 'Computed'],
      ['sequence', 'Sequence'],
    ] as const) {
      expect(radio(drawer, label)).toHaveAccessibleDescription(helpOf(`fields.valueSource.${way}`))
    }
    expect(radio(drawer, 'Input')).toBeChecked()
    expect(within(drawer).getByTestId('studio-field-/fields/0/required')).toBeVisible()
    expect(within(drawer).getByTestId('studio-field-/fields/0/default')).toBeVisible()
    expect(within(drawer).queryByTestId('studio-field-/fields/0/userId')).toBeNull()
  })

  it('shows the chosen way and its settings under it, in the Value group, with the choice named Value comes from', async () => {
    renderDesigner(entity({ fields: [{ name: 'code', type: 'text', required: true }] }))
    const drawer = await openEntityField(0)

    const value = fieldPanelPart(drawer, labelOf('fields.group.value'))
    const choice = within(value).getByRole('radiogroup', { name: labelOf('fields.valueSource') })
    // The settings of the chosen way follow it, under its own radio, and the other ways show none.
    expect(follows(radio(drawer, 'Input'), within(value).getByTestId('studio-field-/fields/0/required'))).toBe(true)
    expect(follows(within(value).getByTestId('studio-field-/fields/0/default'), radio(drawer, 'Computed'))).toBe(true)
    expect(choice).toBeInTheDocument()
  })

  it.each([
    ['integer', ['Input', 'Computed']],
    ['decimal', ['Input', 'Computed']],
    ['boolean', ['Input', 'Computed']],
    ['date', ['Input', 'Computed']],
    ['enum', ['Input', 'Computed']],
    ['money', ['Input', 'Computed']],
    ['reference', ['Input', 'Matched']],
  ])('offers a %s field only the ways its type takes', async (type, expected) => {
    renderDesigner(entity({ fields: [{ name: 'f', type, target: 'Supplier' }] }))

    expect(radioLabels(await openEntityField(0))).toEqual(expected)
  })

  it.each(['references', 'file', 'child-collection'])(
    'offers a %s field no choice, which only has an entered value',
    async (type) => {
      renderDesigner(entity({ fields: [{ name: 'f', type, target: 'Supplier' }] }))

      expect(
        within(await openEntityField(0)).queryByRole('radiogroup', { name: labelOf('fields.valueSource') }),
      ).toBeNull()
    },
  )

  it('rewrites the field once when Computed is chosen, with no default and no Required', async () => {
    const onChange = renderDesigner(
      entity({
        fields: [
          {
            name: 'code',
            type: 'text',
            label: aLabel,
            required: true,
            default: "'a'",
            minLength: 2,
            maxLength: 20,
          },
        ],
      }),
    )
    const drawer = await openEntityField(0)

    await userEvent.click(radio(drawer, 'Computed'))
    expect(onChange).not.toHaveBeenCalled()
    await doneEntityField()

    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('/fields/0', {
      name: 'code',
      type: 'text',
      label: aLabel,
      maxLength: 20,
      expression: '',
    })
  })

  it('shows only the settings of the chosen way, and Required only for an entered value', async () => {
    const fields = renderEditing(
      entity({
        fields: [{ name: 'code', type: 'text', label: aLabel, required: true, default: "'a'", maxLength: 20 }],
      }),
    )
    let drawer = await openEntityField(0)
    const shown = (setting: string) => within(drawer).queryByTestId(`studio-field-/fields/0/${setting}`) !== null

    await userEvent.click(radio(drawer, 'Computed'))
    expect(radio(drawer, 'Computed')).toBeChecked()
    drawer = await reopenedPanel(0)
    expect(fields()[0]).toEqual({ name: 'code', type: 'text', label: aLabel, maxLength: 20, expression: '' })
    expect(['expression', 'default', 'sequence', 'required', 'minLength'].filter(shown)).toEqual(['expression'])
    expect(
      within(drawer).getByTestId('studio-field-/fields/0/expression').querySelector('[aria-hidden="true"]'),
    ).toHaveTextContent('*')

    await userEvent.click(radio(drawer, 'Sequence'))
    drawer = await reopenedPanel(0)
    expect(fields()[0]).toEqual({ name: 'code', type: 'text', label: aLabel, maxLength: 20, sequence: '' })
    expect(['expression', 'default', 'sequence', 'required', 'minLength'].filter(shown)).toEqual(['sequence'])

    await userEvent.click(radio(drawer, 'Input'))
    drawer = await reopenedPanel(0)
    expect(fields()[0]).toEqual({ name: 'code', type: 'text', label: aLabel, maxLength: 20 })
    expect(['default', 'required', 'minLength'].filter(shown)).toEqual(['default', 'required', 'minLength'])
  })

  it('changes nothing when the way the field has is chosen again', async () => {
    const onChange = renderDesigner(
      entity({ fields: [{ name: 'code', type: 'text', expression: 'a', default: "'x'" }] }),
    )
    const drawer = await openEntityField(0)

    await userEvent.click(radio(drawer, 'Computed'))

    expect(onChange).not.toHaveBeenCalled()
  })

  it('leaves an emptied expression or sequence empty, so the field keeps its way', async () => {
    const onChange = renderDesigner(
      entity({ fields: [{ name: 'code', type: 'text', label: aLabel, expression: 'a' }] }),
    )
    const drawer = await openEntityField(0)

    await userEvent.clear(within(within(drawer).getByTestId('studio-field-/fields/0/expression')).getByRole('textbox'))
    await doneEntityField()

    expect(onChange).toHaveBeenLastCalledWith('/fields/0', {
      name: 'code',
      type: 'text',
      label: aLabel,
      expression: '',
    })
  })

  it('shows the sequence picker, marked required, for a field with a sequence', async () => {
    renderDesigner(entity({ fields: [{ name: 'code', type: 'text', sequence: 'InvoiceNumbers' }] }))
    const drawer = await openEntityField(0)

    const picker = within(drawer).getByTestId('studio-field-/fields/0/sequence')
    expect(within(picker).getByText('InvoiceNumbers')).toBeVisible()
    expect(picker).toHaveTextContent('*')
  })

  it('shows Default only for an entered value, and no Holds a user box on any field', async () => {
    renderDesigner(entity({ fields: [{ name: 'count', type: 'integer' }] }))
    const drawer = await openEntityField(0)

    expect(within(drawer).queryByTestId('studio-field-/fields/0/userId')).toBeNull()
    expect(within(drawer).getByTestId('studio-field-/fields/0/default')).toBeVisible()
  })

  describe('Matched', () => {
    function renderMatched(fields: unknown[], index = 0) {
      const onChange = vi.fn()
      render(
        <Providers loaded={withSupplierFields}>
          <EntityDesigner value={entity({ fields })} onChange={onChange} application="Shop" />
        </Providers>,
      )
      return { onChange, open: () => openEntityField(index) }
    }

    it('writes an empty match for Matched and drops Required', async () => {
      const { onChange, open } = renderMatched([
        { name: 'supplier', type: 'reference', label: aLabel, target: 'Supplier', required: true },
      ])
      const drawer = await open()

      await userEvent.click(radio(drawer, 'Matched'))
      await doneEntityField()

      expect(onChange).toHaveBeenCalledTimes(1)
      expect(onChange).toHaveBeenCalledWith('/fields/0', {
        name: 'supplier',
        type: 'reference',
        label: aLabel,
        target: 'Supplier',
        match: { field: '', from: '' },
      })
    })

    it("offers Find by only the target entity's unique fields", async () => {
      const { open } = renderMatched([
        { name: 'supplier', type: 'reference', target: 'supplier', match: { field: '', from: '' } },
      ])
      const drawer = await open()

      const findBy = within(drawer).getByTestId('studio-field-/fields/0/match/field')
      expect(findBy).toHaveTextContent('*')
      await userEvent.click(within(findBy).getByRole('combobox'))
      expect(optionTexts(await openDropdown())).toEqual(['code', 'vatId', 'rank', 'parent'])
    })

    it("offers From only this entity's fields of the Find by field's type, without sensitive, matched or computed ones", async () => {
      const { onChange, open } = renderMatched([
        { name: 'supplier', type: 'reference', label: aLabel, target: 'Supplier', match: { field: 'code', from: '' } },
        { name: 'sku', type: 'text' },
        { name: 'barcode', type: 'text', maxLength: 5 },
        { name: 'quantity', type: 'integer' },
        { name: 'secret', type: 'text', sensitive: true },
        { name: 'derived', type: 'text', expression: "'a'" },
        { name: 'other', type: 'reference', target: 'Supplier', match: { field: 'code', from: 'sku' } },
        { name: '', type: 'text' },
      ])
      const drawer = await open()

      const from = within(drawer).getByTestId('studio-field-/fields/0/match/from')
      expect(from).toHaveTextContent('*')
      await userEvent.click(within(from).getByRole('combobox'))
      expect(optionTexts(await openDropdown())).toEqual(['sku', 'barcode'])

      await chooseOption('barcode')
      await doneEntityField()
      expect(onChange).toHaveBeenLastCalledWith(
        '/fields/0',
        expect.objectContaining({ match: { field: 'code', from: 'barcode' } }),
      )
    })

    it('offers From only a reference to the same target when Find by is a reference, and never the field itself', async () => {
      const { open } = renderMatched([
        { name: 'supplier', type: 'reference', target: 'Supplier', match: { field: 'parent', from: '' } },
        { name: 'partner', type: 'reference', target: 'supplier' },
        { name: 'invoice', type: 'reference', target: 'Invoice' },
        { name: 'sku', type: 'text' },
      ])
      const drawer = await open()

      await userEvent.click(
        within(within(drawer).getByTestId('studio-field-/fields/0/match/from')).getByRole('combobox'),
      )
      expect(optionTexts(await openDropdown())).toEqual(['partner'])
    })

    it('offers From nothing when Find by names no unique field of the target', async () => {
      const { open } = renderMatched([
        { name: 'supplier', type: 'reference', target: 'Supplier', match: { field: 'title', from: '' } },
        { name: 'sku', type: 'text' },
      ])
      const drawer = await open()

      await userEvent.click(
        within(within(drawer).getByTestId('studio-field-/fields/0/match/from')).getByRole('combobox'),
      )
      expect(optionTexts(await openDropdown())).toEqual([])
    })

    it('writes the picked Find by into the match', async () => {
      const { onChange, open } = renderMatched([
        {
          name: 'supplier',
          type: 'reference',
          label: aLabel,
          target: 'Supplier',
          match: { field: 'code', from: 'sku' },
        },
        { name: 'sku', type: 'text' },
      ])
      const drawer = await open()
      const findBy = within(drawer).getByTestId('studio-field-/fields/0/match/field')

      await chooseOption('vatId', findBy)
      await doneEntityField()
      expect(onChange).toHaveBeenLastCalledWith(
        '/fields/0',
        expect.objectContaining({ match: { field: 'vatId', from: 'sku' } }),
      )
    })

    it('draws Find by and From as plain boxes until the names have loaded', async () => {
      const onChange = vi.fn()
      render(
        <Providers loaded={null}>
          <EntityDesigner
            value={entity({
              fields: [
                {
                  name: 'supplier',
                  type: 'reference',
                  label: aLabel,
                  target: 'Supplier',
                  match: { field: 'code', from: 'sku' },
                },
              ],
            })}
            onChange={onChange}
            application="Shop"
          />
        </Providers>,
      )
      const drawer = await openEntityField(0)

      expect(within(within(drawer).getByTestId('studio-field-/fields/0/match/field')).getByRole('textbox')).toHaveValue(
        'code',
      )
      await userEvent.type(
        within(within(drawer).getByTestId('studio-field-/fields/0/match/from')).getByRole('textbox'),
        'x',
      )
      await doneEntityField()
      expect(onChange).toHaveBeenLastCalledWith(
        '/fields/0',
        expect.objectContaining({ match: { field: 'code', from: 'skux' } }),
      )
    })
  })

  describe('a hidden key already in the file', () => {
    it('stays hidden, and its diagnostic opens the drawer with focus on the drawer, with no change', async () => {
      const onChange = vi.fn()
      const value = entity({
        fields: [{ name: 'total', type: 'decimal', expression: 'a', default: '1', required: true }],
      })
      renderRouted(<EntityDesigner value={value} onChange={onChange} application="Shop" path="/fields/0/default" />, [
        '/studio?app=Shop',
      ])

      const drawer = await screen.findByTestId('studio-field-drawer')

      expect(drawer).toHaveFocus()
      expect(within(drawer).queryByTestId('studio-field-/fields/0/default')).toBeNull()
      expect(within(drawer).queryByTestId('studio-field-/fields/0/required')).toBeNull()
      expect(onChange).not.toHaveBeenCalled()
    })

    it('goes only when the author changes the way', async () => {
      const fields = renderEditing(
        entity({
          fields: [{ name: 'total', type: 'decimal', label: aLabel, expression: 'a', default: '1', required: true }],
        }),
      )
      const drawer = await openEntityField(0)

      await userEvent.click(radio(drawer, 'Input'))
      await doneEntityField()

      expect(fields()[0]).toEqual({ name: 'total', type: 'decimal', label: aLabel, default: '1', required: true })
    })
  })
})

describe('the texts of the entity designer', () => {
  it.each(typesWithOwnGroup)(
    'has a title and a help for the settings of a %s field in English and Vietnamese',
    (type) => {
      for (const catalogue of [platformEnglish, platformVietnamese] as Record<string, string>[]) {
        expect(catalogue[`shell.studio.field.entity.fields.group.type.${type}`]).toBeTruthy()
        expect(catalogue[`shell.studio.field.entity.fields.group.type.${type}.help`]).toBeTruthy()
      }
    },
  )

  it.each(drawnPaths)('has a label and a help for %s in English and Vietnamese', (path) => {
    for (const catalogue of [platformEnglish, platformVietnamese] as Record<string, string>[]) {
      expect(catalogue[`shell.studio.field.entity.${path}`]).toBeTruthy()
      expect(catalogue[`shell.studio.field.entity.${path}.help`]).toBeTruthy()
    }
  })

  it.each(fieldTypeChoices)('has a name and a line of help for the %s type in English and Vietnamese', (choice) => {
    for (const catalogue of [platformEnglish, platformVietnamese] as Record<string, string>[]) {
      expect(catalogue[`shell.studio.entity.type.${choice}`]).toBeTruthy()
      expect(catalogue[`shell.studio.entity.type.${choice}.help`]).toBeTruthy()
    }
  })

  it.each(['noValidationAtField', 'searchPrivacyOff'])('has the text %s in English and Vietnamese', (key) => {
    for (const catalogue of [platformEnglish, platformVietnamese] as Record<string, string>[]) {
      expect(catalogue[`shell.studio.entity.${key}`]).toBeTruthy()
    }
  })

  it.each(['general', 'fields', 'validations', 'indexes'])(
    'has a title and a line for the %s section in English and Vietnamese',
    (name) => {
      for (const catalogue of [platformEnglish, platformVietnamese] as Record<string, string>[]) {
        expect(catalogue[`shell.studio.section.entity.${name}`]).toBeTruthy()
        expect(catalogue[`shell.studio.section.entity.${name}.line`]).toBeTruthy()
      }
    },
  )
})

describe('EntityDesigner with a customization layer', () => {
  function renderLayered(value: Record<string, unknown>, elements: LayerElement[], disabled = false) {
    const onReset = vi.fn()
    render(
      <Providers loaded={names}>
        <EntityDesigner value={value} onChange={vi.fn()} application="Shop" layer={{ elements, disabled, onReset }} />
      </Providers>,
    )
    return onReset
  }

  it('names each mark and each Reset to module after the element', async () => {
    const onReset = renderLayered(
      entity({
        validations: [
          { name: 'positive', expression: 'true', message: { textKey: 'validation.total' }, field: 'total' },
        ],
        indexes: [{ name: 'byCode', fields: ['code'] }],
      }),
      [
        { list: '/fields', key: 'note', mark: 'added' },
        { list: '/validations', key: 'positive', mark: 'changed' },
        { list: '/indexes', key: 'byCode', mark: 'added' },
      ],
    )

    expect(screen.getByRole('note', { name: 'note, added by this application' })).toHaveTextContent(
      text('shell.studio.module.added'),
    )
    expect(screen.getByRole('note', { name: 'positive, changed by this application' })).toHaveTextContent(
      text('shell.studio.module.changed'),
    )
    expect(screen.getByRole('note', { name: 'byCode, added by this application' })).toBeInTheDocument()
    expect(screen.getByTestId('studio-layer-mark-/fields/2')).toBeInTheDocument()
    expect(screen.queryByRole('note', { name: /total/ })).toBeNull()
    expect(screen.getAllByRole('button', { name: /^Reset to module/ })).toHaveLength(3)

    await userEvent.click(screen.getByRole('button', { name: 'Reset to module note' }))

    expect(onReset).toHaveBeenCalledWith('/fields', 'note')
  })

  it('shows a removed field as a muted row with its name and Reset to module', async () => {
    const onReset = renderLayered(entity({ fields: [{ name: 'total', type: 'decimal' }] }), [
      { list: '/fields', key: 'code', mark: 'removed' },
    ])

    const row = screen.getByTestId('studio-layer-removed-/fields/code')
    expect(row).toHaveTextContent('code')
    expect(row).toHaveAttribute('data-muted')
    expect(within(row).getByRole('note', { name: 'code, removed by this application' })).toBeInTheDocument()

    await userEvent.click(within(row).getByRole('button', { name: 'Reset to module code' }))

    expect(onReset).toHaveBeenCalledWith('/fields', 'code')
  })

  it('shows a removed index although the entity has none, and turns Reset to module off when disabled', () => {
    renderLayered(entity(), [{ list: '/indexes', key: 'byCode', mark: 'removed' }], true)

    expect(screen.getByTestId('studio-layer-removed-/indexes/byCode')).toHaveTextContent('byCode')
    expect(screen.getByRole('button', { name: 'Reset to module byCode' })).toBeDisabled()
  })
})

describe('typing in the entity designer', () => {
  const field = (name: string, type: string) => ({ name, type, default: "'1'" })
  const content = entity({
    fields: [field('a', 'text'), field('b', 'text'), field('c', 'decimal'), field('d', 'decimal')],
    validations: [0, 1, 2].map((index) => ({
      name: `v${index}`,
      expression: `a = '${index}'`,
      message: { textKey: 'validation.total' },
      field: 'a',
    })),
  })

  /** The designer over a draft that the edits change, with one expression check context that stays the same, as the editor gives it. */
  function renderStable() {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) =>
        input.endsWith('/expressions/scope')
          ? new Response(JSON.stringify({ type: 'text', fields: [], functions: [] }), { status: 200 })
          : new Response(JSON.stringify({ type: null, diagnostics: [] }), { status: 200 }),
      ),
    )
    function Harness() {
      const [value, setValue] = useState<Record<string, unknown>>(content)
      const latest = useRef(value)
      useLayoutEffect(() => {
        latest.current = value
      })
      const check = useMemo(
        () => ({
          application: 'Shop',
          resourceId: 'b5a5f1cb',
          kind: 'entity',
          draft: () => latest.current,
          names: null,
        }),
        [],
      )
      const onChange = useCallback(
        (pointer: string, next: unknown) =>
          setValue((current) => setAt(current, pointer, next) as Record<string, unknown>),
        [],
      )
      return (
        <ExpressionCheckContext.Provider value={check}>
          <EntityDesigner value={value} onChange={onChange} application="Shop" />
          <output data-testid="entity-content">{JSON.stringify(value)}</output>
        </ExpressionCheckContext.Provider>
      )
    }
    render(
      <Providers loaded={names}>
        <Harness />
      </Providers>,
    )
  }

  /**
   * Waits until `editors` expression editors are drawn and have both answers, then forgets the draws so far. An editor
   * shows the type its place needs only once its scope has loaded, and the check answers with no type of its own. The
   * table draws none, so they are the three validations and the editors of the field whose drawer is open.
   */
  async function settled(editors: number) {
    await waitFor(() => {
      expect(document.querySelectorAll('.cm-editor')).toHaveLength(editors)
      expect(screen.getAllByTestId('studio-expression-type')).toHaveLength(editors)
      for (const editor of document.querySelectorAll('.cm-editor')) {
        expect(editor.closest('[aria-busy]')).toHaveAttribute('aria-busy', 'false')
      }
    })
    draws.length = 0
  }

  const saved = () => JSON.parse(screen.getByTestId('entity-content').textContent ?? '') as Record<string, any>

  beforeEach(() => {
    draws.length = 0
  })

  it('draws no other field row and no validation when words go into a field label in the drawer', async () => {
    renderStable()
    const drawer = await openEntityField(1)
    await settled(1)

    await userEvent.type(within(within(drawer).getByTestId('studio-field-/fields/1/label')).getByRole('textbox'), 'x')

    // The edit is held in the panel, so the draft has not changed, and no other editor draws.
    expect(saved().fields[1].label).toBeUndefined()
    expect(draws.filter((pointer) => !pointer.startsWith('/fields/1/'))).toEqual([])
    await doneEntityField()
    expect(saved().fields[1].label).toEqual({ textKey: 'entities.invoice.fields.1.label' })
    expect(draws.filter((pointer) => !pointer.startsWith('/fields/1/'))).toEqual([])
  })

  it('draws no other validation and no field row when a key goes into a validation expression, and puts it on Done', async () => {
    renderStable()
    await openValidation(0)
    await settled(1)

    const editor = screen.getByTestId('studio-field-/validations/0/expression').querySelector('.cm-editor')!
    const view = EditorView.findFromDOM(editor as HTMLElement)!
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: 'x' } }))

    await waitFor(() =>
      expect(
        screen.getByTestId('studio-field-/validations/0/expression').querySelector('.cm-content'),
      ).toHaveTextContent("a = '0'x"),
    )
    expect(draws.filter((pointer) => pointer !== '/validations/0/expression')).toEqual([])
    expect(saved().validations[0].expression).toBe("a = '0'")
    await finishValidation()
    expect(saved().validations[0].expression).toBe("a = '0'x")
  })
})

describe('the Indexes table and its panel', () => {
  /** The entity schema as far as the designer reads it: the pattern of an index's name. */
  const nameSchema: JsonSchema = {
    properties: { indexes: { items: { properties: { name: { pattern: '^[A-Za-z][A-Za-z0-9]*$' } } } } },
  }
  const fields = [
    { name: 'stage', type: 'enum', values: ['open'] },
    { name: 'count', type: 'integer' },
    { name: 'lines', type: 'child-collection', target: 'Line' },
    { name: 'tags', type: 'references', target: 'Supplier' },
    { name: 'receipt', type: 'file' },
    { name: 'total', type: 'decimal', label: { textKey: 'field.total' } },
  ]
  const byStage = { name: 'byStage', fields: ['stage', 'count'], unique: true }
  const byTotal = { name: 'byTotal', fields: ['total'] }

  /** The designer over an entity that it edits, with the props of an index test, as the editor draws it. */
  function renderIndexes(
    initial: Record<string, unknown>,
    {
      entries = ['/studio?app=Shop'],
      path,
      readOnly = false,
    }: { entries?: string[]; path?: string; readOnly?: boolean } = {},
  ) {
    function Harness() {
      const [value, setValue] = useState(initial)
      return (
        <>
          <EntityDesigner
            value={value}
            application="Shop"
            path={path}
            readOnly={readOnly}
            schema={nameSchema}
            onChange={(pointer, next) =>
              setValue((current) => setAt(current, pointer, next) as Record<string, unknown>)
            }
          />
          <output data-testid="entity-content">{JSON.stringify(value)}</output>
        </>
      )
    }
    const router = renderRouted(<Harness />, entries)
    const content = () => JSON.parse(screen.getByTestId('entity-content').textContent ?? '') as Record<string, unknown>
    return { content, router, indexes: () => content().indexes }
  }

  const panel = () => screen.getByTestId('studio-index-panel')
  const panelBox = (name: 'name' | 'fields' | 'unique') => {
    const role = { name: 'textbox', fields: 'combobox', unique: 'checkbox' }[name]
    return within(panel()).getByRole(role, { name: text(`shell.studio.field.entity.indexes.${name}`) })
  }
  const done = (name = text('shell.sidePanel.done')) => userEvent.click(within(panel()).getByRole('button', { name }))
  const rowCells = (index: number) =>
    within(screen.getByTestId(`studio-field-/indexes/${index}`))
      .getAllByRole('cell')
      .slice(1, 4)
      .map((cell) => cell.textContent ?? '')

  it('shows the indexes as a table of Name, Fields by label in the index order, and Unique', async () => {
    stackRows()
    renderIndexes(entity({ fields, indexes: [byStage, byTotal] }))

    await screen.findByTestId('studio-field-/indexes/0')
    const table = within(screen.getByTestId('studio-section-indexes'))
    expect(
      table
        .getAllByRole('columnheader')
        .map((header) => header.textContent ?? '')
        .filter((name) => name !== '' && name !== 'Actions' && name !== text('shell.table.dragToReorder')),
    ).toEqual(['Name', 'Fields', 'Unique'])
    expect(rowCells(0)).toEqual(['byStage', 'stage, count', 'Yes'])
    expect(rowCells(1)).toEqual(['byTotal', 'Total', 'No'])
  })

  it('says there are no indexes yet in the one empty state', () => {
    renderIndexes(entity({ fields }))

    expect(
      within(screen.getByTestId('studio-section-indexes')).getByText(text('shell.studio.entity.noIndexes')),
    ).toBeInTheDocument()
  })

  it('puts Add index on the right of the Indexes heading row in the main role, and Move up, Move down and Delete on each row', async () => {
    renderIndexes(entity({ fields, indexes: [byStage, byTotal] }))

    const section = screen.getByTestId('studio-section-indexes')
    const heading = within(section).getByRole('heading', {
      name: text('shell.studio.section.entity.indexes'),
      level: 2,
    })
    const add = within(section).getByRole('button', { name: text('shell.studio.entity.addIndex') })
    // The heading's block and the button sit side by side in the heading row, above the table.
    expect(heading.parentElement!.parentElement!).toContainElement(add)
    expect(buttonVariant(add)).toBe('outlined')
    const table = screen.getByTestId('studio-field-/indexes')
    expect(table).not.toContainElement(add)
    expect(within(table).queryByTestId('axis-table-actions')).toBeNull()
    expectSmallTable(table)
    for (const pointer of ['/indexes/0', '/indexes/1']) {
      const row = within(await screen.findByTestId(`studio-field-${pointer}`))
      expect(
        row
          .getAllByRole('button', { name: /^(Move up|Move down|Delete)$/ })
          .map((button) => button.getAttribute('aria-label')),
      ).toEqual(['Move up', 'Move down', 'Delete'])
      expect(row.queryByRole('button', { name: text('shell.table.rowActions') })).toBeNull()
    }
    expect(itemButton('/indexes/0', 'Move up')).toBeDisabled()
    expect(itemButton('/indexes/1', 'Move down')).toBeDisabled()
  })

  it('adds an index only by Add index in its panel, which starts with no name and no field', async () => {
    const { indexes } = renderIndexes(entity({ fields }))

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.entity.addIndex') }))

    expect(panel()).toHaveAccessibleName(text('shell.studio.entity.newIndex'))
    expect(panelBox('name')).toHaveValue('')
    expect(panelBox('name')).toHaveFocus()
    await userEvent.type(panelBox('name'), 'byStage')
    await userEvent.click(panelBox('fields'))
    expect(optionTexts(await openDropdown())).toEqual(['stage', 'count', 'Total'])
    await chooseOption('count')
    await chooseOption('stage')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(panelBox('unique'))
    expect(indexes()).toBeUndefined()

    await done(text('shell.studio.entity.addIndex'))

    expect(indexes()).toEqual([{ name: 'byStage', fields: ['count', 'stage'], unique: true }])
    expect(screen.queryByTestId('studio-index-panel')).toBeNull()
    expect(rowCells(0)).toEqual(['byStage', 'count, stage', 'Yes'])
  })

  it('offers only the fields that have a column, by their label', async () => {
    renderIndexes(entity({ fields, indexes: [byTotal] }))

    await userEvent.click(await screen.findByRole('link', { name: 'byTotal' }))
    await userEvent.click(panelBox('fields'))

    const offered = optionTexts(await openDropdown())
    expect(offered).toEqual(['stage', 'count', 'Total'])
    for (const field of ['lines', 'tags', 'receipt']) {
      expect(offered).not.toContain(field)
    }
  })

  it('holds the edits of an open index until Done, and Cancel drops them', async () => {
    const { indexes } = renderIndexes(entity({ fields, indexes: [byTotal] }))

    await userEvent.click(await screen.findByRole('link', { name: 'byTotal' }))
    expect(panelBox('name')).toHaveValue('byTotal')
    await userEvent.click(panelBox('unique'))
    await userEvent.clear(panelBox('name'))
    await userEvent.type(panelBox('name'), 'byAmount')

    expect(indexes()).toEqual([byTotal])
    expect(rowCells(0)).toEqual(['byTotal', 'Total', 'No'])
    await done()
    expect(indexes()).toEqual([{ name: 'byAmount', fields: ['total'], unique: true }])

    await userEvent.click(screen.getByRole('link', { name: 'byAmount' }))
    await userEvent.click(panelBox('unique'))
    await userEvent.click(within(panel()).getByRole('button', { name: text('shell.sidePanel.cancel') }))
    expect(indexes()).toEqual([{ name: 'byAmount', fields: ['total'], unique: true }])
    expect(screen.queryByTestId('studio-index-panel')).toBeNull()
  })

  it('removes the unique key when Unique index is unticked', async () => {
    const { indexes } = renderIndexes(entity({ fields, indexes: [byStage] }))

    await userEvent.click(await screen.findByRole('link', { name: 'byStage' }))
    await userEvent.click(panelBox('unique'))
    await done()

    expect(indexes()).toEqual([{ name: 'byStage', fields: ['stage', 'count'] }])
    expect(Object.hasOwn((indexes() as object[])[0], 'unique')).toBe(false)
  })

  it('shows Enter a name and Pick at least one field with the focus on Name, and changes nothing', async () => {
    const { content } = renderIndexes(entity({ fields }))
    const before = content()

    await userEvent.click(screen.getByRole('button', { name: text('shell.studio.entity.addIndex') }))
    await done(text('shell.studio.entity.addIndex'))

    expect(within(panel()).getByText(text('shell.studio.entity.nameNeeded'))).toBeInTheDocument()
    expect(within(panel()).getByText(text('shell.studio.entity.indexFieldsRequired'))).toBeInTheDocument()
    expect(panelBox('name')).toHaveAttribute('aria-invalid', 'true')
    expect(panelBox('name')).toHaveFocus()
    expect(content()).toEqual(before)
  })

  it("refuses a name that is not a name, and another index's name in other letter case", async () => {
    const { indexes } = renderIndexes(entity({ fields, indexes: [byStage, byTotal] }))

    await userEvent.click(await screen.findByRole('link', { name: 'byTotal' }))
    await userEvent.clear(panelBox('name'))
    await userEvent.type(panelBox('name'), 'BYSTAGE')
    await done()
    expect(within(panel()).getByText(text('shell.studio.entity.indexNameTaken'))).toBeInTheDocument()
    expect(panelBox('name')).toHaveFocus()

    await userEvent.clear(panelBox('name'))
    await userEvent.type(panelBox('name'), '1st')
    await done()
    expect(within(panel()).getByText(text('shell.studio.entity.namePattern'))).toBeInTheDocument()
    expect(indexes()).toEqual([byStage, byTotal])

    await userEvent.clear(panelBox('name'))
    await userEvent.type(panelBox('name'), 'byTotal')
    await done()
    expect(screen.queryByTestId('studio-index-panel')).toBeNull()
  })

  it('moves an index with its buttons and deletes it, and removes the key with the last one', async () => {
    const { indexes, content } = renderIndexes(entity({ fields, indexes: [byStage, byTotal] }))

    await screen.findByTestId('studio-field-/indexes/1')
    await itemAction('/indexes/1', 'Move up')
    expect(indexes()).toEqual([byTotal, byStage])

    await itemAction('/indexes/0', 'Delete')
    expect(indexes()).toEqual([byStage])
    await itemAction('/indexes/0', 'Delete')
    expect(Object.hasOwn(content(), 'indexes')).toBe(false)
  })

  it('moves an index with the keyboard and keeps its panel open on it', async () => {
    stackRows()
    const { indexes } = renderIndexes(entity({ fields, indexes: [byStage, byTotal] }))

    await userEvent.click(await screen.findByRole('link', { name: 'byStage' }))
    const name = text('shell.table.dragToReorder')
    const handles = () => within(screen.getByTestId('studio-section-indexes')).getAllByRole('button', { name })
    await waitFor(() => expect(handles()[0]).toBeEnabled())
    handles()[0].focus()
    await userEvent.keyboard(' ')
    await userEvent.keyboard('{ArrowDown}')
    await userEvent.keyboard(' ')

    await waitFor(() => expect(indexes()).toEqual([byTotal, byStage]))
    expect(panelBox('name')).toHaveValue('byStage')
    await userEvent.click(panelBox('unique'))
    await done()
    expect(indexes()).toEqual([byTotal, { name: 'byStage', fields: ['stage', 'count'] }])
  })

  it('marks the name and the fields as required, and the unique choice not, with their help', async () => {
    renderIndexes(entity({ fields, indexes: [byStage] }))

    await userEvent.click(await screen.findByRole('link', { name: 'byStage' }))

    for (const name of ['name', 'fields'] as const) {
      expect(within(screen.getByTestId(`studio-field-/indexes/0/${name}`)).getByText('*')).toBeInTheDocument()
      expect(panelBox(name)).toHaveAttribute('aria-required', 'true')
    }
    expect(within(screen.getByTestId('studio-field-/indexes/0/unique')).queryByText('*')).toBeNull()
    expect(panelBox('fields')).toHaveAccessibleDescription(helpOf('indexes.fields'))
    expect(panelBox('unique')).toHaveAccessibleDescription(helpOf('indexes.unique'))
  })

  describe('the address', () => {
    it('links a name to &index=<name>, opens the panel in place, and Back closes it', async () => {
      const { router } = renderIndexes(entity({ fields, indexes: [byStage] }))

      const link = await screen.findByRole('link', { name: 'byStage' })
      expect(link).toHaveAttribute('href', '/studio?app=Shop&index=byStage')
      await userEvent.click(link)

      expect(panel()).toHaveAccessibleName('byStage')
      expect(router.state.location.search).toBe('?app=Shop&index=byStage')
      expect(router.state.historyAction).toBe('PUSH')
      await act(() => router.navigate(-1))
      await waitFor(() => expect(screen.queryByTestId('studio-index-panel')).toBeNull())
    })

    it("opens the panel of the address's index", async () => {
      renderIndexes(entity({ fields, indexes: [byStage] }), { entries: ['/studio?app=Shop&index=byStage'] })
      expect(await screen.findByTestId('studio-index-panel')).toHaveAccessibleName('byStage')
    })

    it('drops an unknown name from the address and opens nothing', async () => {
      const { router } = renderIndexes(entity({ fields, indexes: [byStage] }), {
        entries: ['/studio?app=Shop&index=nope'],
      })

      await waitFor(() => expect(router.state.location.search).toBe('?app=Shop'))
      expect(router.state.historyAction).toBe('REPLACE')
      expect(screen.queryByTestId('studio-index-panel')).toBeNull()
    })

    it('opens the panel of index 1 with the focus on Index fields for a diagnostic at /indexes/1/fields', async () => {
      renderIndexes(entity({ fields, indexes: [byStage, byTotal] }), { path: '/indexes/1/fields' })

      expect(await screen.findByTestId('studio-index-panel')).toHaveAccessibleName('byTotal')
      await waitFor(() => expect(panelBox('fields')).toHaveFocus())
    })

    it('closes the panel when its index is removed from outside', async () => {
      const { router } = renderIndexes(entity({ fields, indexes: [byStage] }))

      await userEvent.click(await screen.findByRole('link', { name: 'byStage' }))
      await itemAction('/indexes/0', 'Delete')

      await waitFor(() => expect(screen.queryByTestId('studio-index-panel')).toBeNull())
      expect(router.state.location.search).toBe('?app=Shop')
    })
  })

  it('shows a read-only author no Add, no handle and no row button in Fields, Validations and Indexes, and an index panel with every input off', async () => {
    const validation = { name: 'totalPositive', expression: 'total > 0', message: { textKey: 'validation.total' } }
    renderIndexes(entity({ fields, indexes: [byStage], validations: [validation] }), { readOnly: true })
    await screen.findByTestId('studio-field-/indexes/0')

    for (const name of [
      text('shell.studio.entity.addField'),
      text('shell.studio.entity.addValidation'),
      text('shell.studio.entity.addIndex'),
      text('shell.table.dragToReorder'),
      text('shell.table.reorderOff'),
      text('shell.studio.entity.moveUp'),
      text('shell.studio.entity.moveDown'),
      text('shell.studio.entity.removeField'),
      text('shell.studio.entity.removeIndex'),
      text('shell.studio.entity.removeValidation'),
    ]) {
      expect(screen.queryByRole('button', { name }), name).toBeNull()
    }

    await userEvent.click(screen.getByRole('link', { name: 'byStage' }))

    expect(panel()).toHaveAccessibleName('byStage')
    for (const name of ['name', 'fields', 'unique'] as const) expect(panelBox(name)).toBeDisabled()
    for (const name of [text('shell.sidePanel.cancel'), text('shell.sidePanel.done')]) {
      expect(within(panel()).queryByRole('button', { name })).toBeNull()
    }
    await userEvent.click(within(panel()).getByRole('button', { name: text('shell.sidePanel.close') }))
    expect(screen.queryByTestId('studio-index-panel')).toBeNull()
  })
})
