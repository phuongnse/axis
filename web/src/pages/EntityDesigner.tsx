import { ConfigProvider, Flex, Input, InputNumber, Select, DatePicker } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import dayjs from 'dayjs'
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ContextType,
} from 'react'
import { Link, useSearchParams } from 'react-router'
import { ItemPanel } from '../platform/ItemPanel'
import { AxisCheckboxField } from '../platform/AxisCheckboxField'
import { AxisChoiceField } from '../platform/AxisChoiceField'
import { AxisField, FieldHelp } from '../platform/AxisField'
import { AxisFieldGroup } from '../platform/AxisFieldGroup'
import { AxisFieldRow } from '../platform/AxisFieldRow'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import { datePickerChevrons } from '../platform/datePickerChevrons'
import { EmptyDash } from '../platform/EmptyValue'
import { fillText } from '../platform/fillText'
import { FilledText } from '../platform/FilledText'
import { booleanText } from '../platform/formatValue'
import {
  drawnSettings,
  editableSettings,
  fieldSettings,
  fieldTypeChoices,
  fieldTypes,
  isPerson,
  nameProblem,
  typeChoiceOf,
  valueSourceOf,
  valueSourcesOfField,
  withFieldValueSource,
  withTypeChoice,
  type FieldSetting,
  type ValueSource,
} from '../platform/entityFields'
import type { FieldOrigin, FieldWarning } from '../platform/entityMigrations'
import { escapePointerSegment } from '../platform/jsonPatch'
import { SectionPart, SectionParts } from '../platform/SectionParts'
import { SidePanel } from '../platform/SidePanel'
import { textIn, withoutModulePrefix } from '../platform/studio'
import { nameFromLabel } from '../platform/labelKeys'
import { studioResourceAddress, withStudioItem } from '../platform/studioAddress'
import { namePatternOf, type JsonSchema } from '../platform/studioSchemas'
import { labelText, referenceOptions, StudioNamesContext, textsOf, type ReferenceOption } from '../platform/studioNames'
import { useText } from '../platform/texts'
import { useTableView } from '../platform/useTableView'
import { takenValidationName } from './entityDesignerPaths'
import { LabelTexts } from './LabelTexts'
import { LabelTextsContext, useHeldTexts, useLabelWords } from './labelTextsContext'
import { useItemEditing } from './useItemEditing'
import { PartNameCell } from './PartNameCell'
import { focusableInput, useFocusPath, useStudioPartAddress } from './useStudioPartAddress'
import { type DesignerLayer, RemovedRows } from './LayerMarkViews'
import { PlatformContext } from './context'
import { Expression } from './ProcessFields'
import { ReferencePicker } from './ReferencePicker'
import { fieldElement } from './studioFieldElement'
import type { ChangeHandler } from './SchemaForm'
import { setOwn } from '../platform/ownProperty'

type Content = Record<string, unknown>

/**
 * What the Validations section lends to the Fields section, so a field's panel can open a validation's panel and add one at
 * the field, see docs/reference/entity-designer.md#the-drawer-and-its-groups. A new validation has no address to follow,
 * and the two sections are siblings, so `EntityDesigner` holds the opener and Validations sets it.
 */
interface ValidationOpeners {
  /** Opens the panel of the validation at `index`. */
  open: (index: number) => void
  /** Opens a new validation already set to the field named `field`. */
  addAt: (field: string) => void
}

/**
 * The settings of the type's group of the field drawer, which is titled by the type, in the order it shows them, see
 * docs/reference/entity-designer.md#the-drawer-and-its-groups. A pair shares one row under one title. The group holds
 * every plain limit of a value, and a group with no setting the field's type takes is left out.
 */
const typeSettings: (FieldSetting | [FieldSetting, FieldSetting])[] = [
  'target',
  'values',
  'valueLabels',
  'currency',
  ['precision', 'scale'],
  ['minLength', 'maxLength'],
  ['min', 'max'],
  'maxSize',
  'accept',
]

/**
 * The settings under each way of Value that the way shows when it is chosen, see
 * docs/reference/entity-designer.md#settings. Required and Default are an entered value's alone. Unique holds for every
 * way, as a sequence's number or a computed value may be unique, so it follows the chosen way's own settings.
 */
const waySettings: Record<ValueSource, FieldSetting[]> = {
  entered: ['required', 'unique', 'default'],
  computed: ['expression', 'unique'],
  sequence: ['sequence', 'unique'],
  matched: ['match', 'unique'],
  creator: ['unique'],
}

/** The settings of Search and privacy, which starts folded. */
const searchPrivacySettings: FieldSetting[] = ['searchable', 'sensitive', 'exactLookup']

/** The titles of a pair's row, by the pair's first setting. */
const pairTitles = { precision: 'fields.precisionScale', minLength: 'fields.length', min: 'fields.limits' } as const

/** Whether a focus path is inside Search and privacy, so the folded group opens before the focus moves to the setting. */
function inSearchPrivacy(path: string | null): boolean {
  return path !== null && /^\/fields\/\d+\/(searchable|sensitive|exactLookup)(\/|$)/.test(path)
}

/** Joins the field names into one text that tells whether the list changed. */
const nameSeparator = '\u0000'

/** Joins the parts of one field in such a text. */
const partSeparator = '\u0001'

/** A field that a matched reference may take its value from: its name, its type and, for a reference, its target. */
interface MatchSource {
  name: string
  type: string
  target: string
}

function isContent(value: unknown): value is Content {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/** A placeholder for what the designer cannot show, which points to the JSON view. */
/** The names of the items of a list other than the one at `index`, or of all of them for a new item (`null`). */
function otherNames(entries: readonly Content[], index: number | null): string[] {
  return entries.flatMap((entry, position) => (position === index ? [] : [text(entry.name)]))
}

function JsonOnly() {
  const t = useText()
  return <span data-testid="studio-json-only">{t('shell.studio.editInJson')}</span>
}

/** The label and the help of an entity's input, from `shell.studio.field.entity.<path>`, see docs/reference/frontend.md#platform-field-help. */
function fieldTexts(t: (key: string) => string, path: string) {
  return { label: t(`shell.studio.field.entity.${path}`), help: t(`shell.studio.field.entity.${path}.help`) }
}

/** The title and the help of an entity's group of inputs, which has no one input to label. */
function groupTexts(t: (key: string) => string, path: string) {
  const { label, help } = fieldTexts(t, path)
  return { title: label, help }
}

function partHeadingTexts(t: (key: string) => string, path: string) {
  const { label, help } = fieldTexts(t, path)
  return { title: label, line: help }
}

/** The heading and the line of an entity's section, from `shell.studio.section.entity.<name>`, see docs/reference/entity-designer.md#sections. */
function sectionHeading(t: (key: string) => string, name: 'general' | 'fields' | 'validations' | 'indexes') {
  const prefix = `shell.studio.section.entity.${name}`
  return { title: t(prefix), line: t(`${prefix}.line`) }
}

/**
 * A picker over `options`, or over the application's names of `kind` when `options` is not given. It is a plain box
 * while the application's names have not loaded and `options` is not given.
 */
const Picker = memo(function Picker({
  pointer,
  label,
  help,
  kind,
  options,
  value,
  required,
  onPick,
}: {
  pointer: string
  label: string
  help: string
  kind?: string
  options?: (string | ReferenceOption)[]
  value: unknown
  required: boolean
  onPick: (next: string | undefined) => void
}) {
  const names = useContext(StudioNamesContext)
  const choices =
    options ??
    (names === undefined || kind === undefined ? undefined : referenceOptions(names, kind, undefined, pointer))

  return (
    <div data-testid={`studio-field-${pointer}`}>
      <AxisField label={label} help={help} required={required}>
        {choices === undefined ? (
          <Input
            value={text(value)}
            onChange={(event) => onPick(event.target.value === '' && !required ? undefined : event.target.value)}
          />
        ) : (
          <ReferencePicker
            name={label}
            value={typeof value === 'string' ? value : undefined}
            required={required}
            options={choices}
            onChange={onPick}
          />
        )}
      </AxisField>
    </div>
  )
})

/**
 * The designer of an entity, in the sections General, Fields, Validations and Indexes, see
 * docs/reference/entity-designer.md#sections. General shows the entity's name, label, description and display field.
 * Fields is a table of name, label, type, Required, Unique and source, reordered by dragging, with Add field on its toolbar, and a field's name opens the field drawer with
 * the field's inputs in groups, and the validations at the field, see docs/reference/entity-designer.md#field-drawer,
 * docs/reference/entity-designer.md#the-drawer-and-its-groups and docs/reference/entity-designer.md#fields.
 * Validations is a table of name, message and field, each validation edited in its own side panel until Done, see
 * docs/reference/entity-designer.md#validations. A field can be
 * added, removed and moved, and a type change drops the settings the new type does not take. A computed field's
 * `expression` and each validation's expression use the expression editor, and so does a field's `default`, which has
 * no field in scope. A field's settings also include `min` and `max` in the type of the field, `minLength` and
 * `searchable`. The drawer's Value group is one choice of where the value comes from, and only the chosen way's settings
 * follow, see docs/reference/entity-designer.md#settings. The Indexes section, after Validations, is a table of the entity's `indexes`, each a name, a
 * list of the entity's fields and a Unique choice, edited in a side panel, see docs/reference/entity-designer.md#indexes.
 * The author names a validation or an index in its panel. The designer edits the draft through `onChange`, so a key it
 * does not show, such as `id`, `kind` or an unknown key on a field, stays as it is. Every input has the id
 * `studio-field-<pointer>`, and each row of the table has the id of its field. A diagnostic at a setting inside a field
 * opens that field's drawer with focus at the setting, see docs/reference/entity-designer.md#diagnostics, and `path` is
 * that diagnostic's path, or none. Clearing an optional value
 * removes its key. With `application`, the name of the application, a reference's target is a link to its entity, see
 * docs/reference/entity-designer.md#fields. With `readOnly`, as for an entity of a module, every input is off, the label
 * is its plain text key, and there are no buttons that
 * add, remove or move a field or a validation. With `schema`, the entity's schema, the name of a validation or an index is checked against its pattern. With `origins`, the loaded name of each row of the fields table or
 * `null` for a row added in this session, Add field, Remove, Move and a drag report the origins that follow through
 * `onOriginsChange`, and Remove also reports the origin of the removed row as touched. With `warnings`, the row
 * numbers of fields whose change no migration follows, a warning shows at the top of that field's drawer. With `layer`,
 * as for a module entity that has a customization layer, a field, an index or a validation that the layer added or
 * changed shows an Added or Changed tag, found by its name and not by its position. The layer's removed ones show as
 * muted Removed rows under their list. Each has Reset to module, which calls `onReset` with the list and the name, and is
 * off while `layer.disabled`.
 */
export function EntityDesigner({
  value,
  onChange,
  application,
  path,
  readOnly = false,
  origins,
  warnings,
  onOriginsChange,
  layer,
  schema,
}: {
  value: Content
  onChange: ChangeHandler
  application: string
  path?: string | null
  readOnly?: boolean
  origins?: FieldOrigin[]
  warnings?: Map<number, FieldWarning>
  onOriginsChange?: (next: FieldOrigin[], touched?: string) => void
  layer?: DesignerLayer
  schema?: JsonSchema
}) {
  const t = useText()
  const fieldNamePattern = useMemo(() => (schema === undefined ? undefined : namePatternOf(schema, 'fields')), [schema])
  const namePattern = useMemo(() => (schema === undefined ? undefined : namePatternOf(schema, 'validations')), [schema])
  const indexNamePattern = useMemo(
    () => (schema === undefined ? undefined : namePatternOf(schema, 'indexes')),
    [schema],
  )
  const fields = Array.isArray(value.fields) ? value.fields : undefined
  const validationOpeners = useRef<ValidationOpeners | null>(null)
  // The names, the same list while no name changes, so the rows that pick among them stay as they are on a key elsewhere.
  const joinedNames = (fields ?? [])
    .flatMap((field) => (isContent(field) && typeof field.name === 'string' && field.name !== '' ? [field.name] : []))
    .join(nameSeparator)
  const fieldNames = useMemo(() => (joinedNames === '' ? [] : joinedNames.split(nameSeparator)), [joinedNames])
  const pickDisplayField = useCallback((next: string | undefined) => onChange('/displayField', next), [onChange])

  const designer = (
    <div data-testid="studio-entity-designer">
      <SectionParts>
        <SectionPart testName="general" heading={sectionHeading(t, 'general')}>
          <Flex vertical gap="middle">
            <div data-testid="studio-field-/name">
              <AxisField {...fieldTexts(t, 'name')} required>
                <Input value={text(value.name)} onChange={(event) => onChange('/name', event.target.value)} />
              </AxisField>
            </div>
            <div data-testid="studio-field-/label">
              <AxisFieldGroup {...groupTexts(t, 'label')}>
                <LabelTexts pointer="/label" value={value.label} onChange={onChange} />
              </AxisFieldGroup>
            </div>
            <div data-testid="studio-field-/description">
              <AxisFieldGroup {...groupTexts(t, 'description')}>
                <LabelTexts pointer="/description" value={value.description} onChange={onChange} />
              </AxisFieldGroup>
            </div>
            <Picker
              pointer="/displayField"
              {...fieldTexts(t, 'displayField')}
              options={fieldNames}
              value={value.displayField}
              required={false}
              onPick={pickDisplayField}
            />
          </Flex>
        </SectionPart>
        <Fields
          fields={fields}
          application={application}
          path={path}
          readOnly={readOnly}
          origins={origins}
          warnings={warnings}
          onOriginsChange={onOriginsChange}
          layer={layer}
          validations={value.validations}
          namePattern={fieldNamePattern}
          validationOpeners={validationOpeners}
          onChange={onChange}
        />
        <Validations
          openers={validationOpeners}
          validations={value.validations}
          fields={fields ?? []}
          path={path}
          readOnly={readOnly}
          layer={layer}
          namePattern={namePattern}
          onChange={onChange}
        />
        <Indexes
          indexes={value.indexes}
          fields={fields ?? []}
          path={path}
          readOnly={readOnly}
          layer={layer}
          namePattern={indexNamePattern}
          onChange={onChange}
        />
      </SectionParts>
    </div>
  )

  return readOnly ? <ConfigProvider componentDisabled>{designer}</ConfigProvider> : designer
}

interface FieldRow {
  index: number
  field: unknown
}

/** A field's name, or `null` where the field has none, as an address's `field` names it. */
function fieldName(field: unknown): string | null {
  return text(isContent(field) ? field.name : undefined) || null
}

/** What a field's panel refuses on Done or Add field, named by the text under the box, see docs/reference/entity-designer.md#field-drawer. */
type FieldProblem = 'labelNeeded' | 'nameNeeded' | 'namePattern' | 'nameTaken'

/** The origin of each row, `null` for a row that has none. */
function rowOrigins(fields: unknown[], origins: FieldOrigin[] | undefined): FieldOrigin[] {
  return fields.map((_, index) => origins?.[index] ?? null)
}

/** The columns of the Fields table that have a filter, by the name their filter has in the address. */
const fieldTableFields = [
  { name: 'name', type: 'text' },
  { name: 'label', type: 'text' },
  { name: 'type', type: 'enum' },
  { name: 'required', type: 'enum' },
  { name: 'unique', type: 'enum' },
  { name: 'source', type: 'enum' },
] as const

/** The ways a value comes from, in the order the Source column's filter lists them, see docs/reference/entity-designer.md#fields. */
const valueWays: ValueSource[] = ['entered', 'computed', 'sequence', 'creator', 'matched']

/** Whether a field's type takes a yes-or-no setting, with its value, or `null` where the type does not take it. */
function yesNoSetting(field: unknown, setting: 'required' | 'unique'): boolean | null {
  if (!isContent(field) || !fieldSettings(text(field.type)).includes(setting)) {
    return null
  }
  return field[setting] === true
}

/**
 * A column of a yes-or-no setting, Yes or No, with the dash where the field's type does not take it. It filters as a
 * choice of Yes and No, and the dash is empty for the filter.
 */
function yesNoColumn(setting: 'required' | 'unique', title: string, t: (key: string) => string): AxisColumn<FieldRow> {
  return {
    key: setting,
    kind: 'fixed',
    title,
    filter: {
      kind: 'enum',
      value: ({ field }) => {
        const value = yesNoSetting(field, setting)
        return value === null ? null : value ? 'yes' : 'no'
      },
      options: [
        { value: 'yes', label: booleanText(true, t) },
        { value: 'no', label: booleanText(false, t) },
      ],
    },
    render: (_, { field }) => {
      const value = yesNoSetting(field, setting)
      return value === null ? null : booleanText(value, t)
    },
  }
}

/** The Fields table keeps no data source parameter in the address, only its view. */

/**
 * The fields of the entity as a table, in the Fields section, with Add field on the right of the table's toolbar as its
 * main action. A row starts with a handle that moves the field by dragging, by mouse or keyboard, and reads the field's
 * name as a link with its layer mark, its label as the draft's texts give it, its type in words, Required and Unique as
 * Yes or No, and Source, the way its value comes from, see docs/reference/entity-designer.md#fields. The name opens
 * the field's side panel, which holds the field's inputs in a copy until Done, see
 * docs/reference/entity-designer.md#field-drawer. Every cell is a
 * memo component of stable props, so a key in one row draws that row's cells and no other. Only the row has an id in the
 * table, and the drawer has the ids of its inputs. The table has a search over Name and Label, as the Label cell shows
 * it, kept in the address as `fields.search`. It also has a Filter on Name, Label, Type, Required, Unique and Source,
 * kept as `fields.filter`. A filter only hides rows: every row shows on one page, an edit to a hidden row stays in the
 * draft, and a field whose origin is `null`, one added since the last save, stays shown. While a search or a filter
 * hides rows, the handles are off. A drop puts the new order into the draft's `fields`, and the origins and the open
 * panel follow their fields, the held copy with them. Add field opens the new field's panel. Move up and Move down keep
 * the open panel on its field at the field's new index, and Remove closes the panel, and drops its copy, only when it
 * removes that field, see docs/reference/entity-designer.md#field-drawer. The texts typed in its Label and Help text are
 * held with the copy: Done writes them after the field, and Cancel, Close or opening another field drops them, see
 * docs/reference/studio.md#label-texts. A read-only designer shows no Add field, no
 * handle and no row buttons, see docs/reference/entity-designer.md#fields.
 *
 * The open panel's field is in the address as `field=<name>`, see docs/reference/studio.md#route-and-address. Opening
 * and closing it add a history entry, and a removal replaces the entry. A rename held in the panel reaches the address
 * when Done puts it, with a replace, and the panel then closes with its own entry. A `field` that names no field opens
 * nothing and is dropped. `path` is a diagnostic's path: one inside a field, such as `/fields/2/maxLength`, opens that
 * field's panel with focus at the setting, see docs/reference/entity-designer.md#diagnostics.
 */
const Fields = memo(function Fields({
  fields,
  application,
  path,
  readOnly,
  origins,
  warnings,
  onOriginsChange,
  layer,
  validations,
  namePattern,
  validationOpeners,
  onChange,
}: {
  fields: unknown[] | undefined
  application: string
  path: string | null | undefined
  readOnly: boolean
  origins: FieldOrigin[] | undefined
  warnings: Map<number, FieldWarning> | undefined
  onOriginsChange: ((next: FieldOrigin[], touched?: string) => void) | undefined
  layer: DesignerLayer | undefined
  validations: unknown
  namePattern: RegExp | undefined
  validationOpeners: React.RefObject<ValidationOpeners | null>
  onChange: ChangeHandler
}) {
  const t = useText()
  const names = useContext(StudioNamesContext)
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const [searchParams, setSearchParams] = useSearchParams()
  const addressed = searchParams.get('field')
  // The row of the field whose panel is open or leaving. The panel keeps its field while it closes, and shows as
  // closed when its row is gone, as after an Undo. `opening` counts the times a field was opened, so each opening
  // draws a panel of its own, with a fresh copy and the focus on its first box.
  // `index` is null for a new field, which has no row until Add field in the panel puts it.
  const [drawer, setDrawer] = useState<{ index: number | null; open: boolean; opening: number } | null>(null)
  const shown =
    drawer !== null && drawer.index !== null && fields !== undefined && drawer.index < fields.length
      ? drawer.index
      : null
  const adding = drawer?.open === true && drawer.index === null
  // The name of the open drawer's field, or `null` while the drawer is closed or its field has no name.
  const drawerName = shown !== null && drawer?.open === true && fields !== undefined ? fieldName(fields[shown]) : null
  // The address and the path that the drawer last followed. A change of either is followed while drawing, as the editor
  // follows its path, so the drawer never draws the field of a stale address.
  const [seenAddress, setSeenAddress] = useState<string | null | undefined>(undefined)
  const [seenPath, setSeenPath] = useState<string | null | undefined>(undefined)
  // The path inside the field that the drawer focuses once it has opened.
  const [focusPath, setFocusPath] = useState<string | null>(null)
  // The name of the open field that the address holds, as this component last wrote it or followed it.
  const written = useRef<string | null | undefined>(undefined)
  // The row whose name takes focus once its drawer has closed, set by Close and not by a removal or by Back. A cancelled
  // new field has no row, so its focus goes back to the toolbar's Add field, `'add'`.
  const returnFocus = useRef<number | 'add' | null>(null)
  const addButton = useRef<HTMLButtonElement | null>(null)
  // Whether the author has typed in the new field's Name, so the name stops following its label.
  const nameTyped = useRef(false)
  // What the handlers below read when they are pressed, so they stay the same between draws.
  // The held copy of the open field: its edits stay in it until Done puts the whole field into the draft in one change.
  // Done puts it at the field's row now, so a field that moved while its panel was open lands where it is.
  // The label texts typed in the panel are held with the copy: Done writes them to the draft after the field, and Cancel
  // drops them, see docs/reference/studio.md#label-texts.
  const labels = useContext(LabelTextsContext)
  const heldTexts = useHeldTexts(labels)
  const dropHeldTexts = heldTexts.drop
  const entries = useMemo(() => (fields ?? []).map((field) => (isContent(field) ? field : {})), [fields])
  /**
   * Whether a field's label has words in some language, the held texts over the draft's. Where no label texts are kept,
   * as in the module editor, or while the names load, a key stands for its words.
   */
  const labelHasWords = (copy: Content) => {
    const key = isContent(copy.label) ? text(copy.label.textKey) : ''
    if (labels === null || names === undefined) {
      return key !== ''
    }
    const texts = heldTexts.context?.texts[key] ?? textsOf(names, key)
    return key !== '' && Object.values(texts).some((words) => words.trim() !== '')
  }
  const edit = useItemEditing<Content>({
    items: entries,
    newItem: () => ({ name: '', type: 'text' }),
    problems: (copy, index): FieldProblem[] => {
      // Done and Add field check the label, then the name, so the focus goes to Label first, see
      // docs/reference/entity-designer.md#field-drawer. An open field's own row, where it is now, never counts as taken,
      // so a rename by letter case passes.
      const found: FieldProblem[] = labelHasWords(copy) ? [] : ['labelNeeded']
      const problem = nameProblem(text(copy.name), otherNames(entries, index === null ? null : shown), namePattern)
      return problem === null ? found : [...found, problem]
    },
    put: (index, copy) => {
      const { onChange, shown, fields, origins, onOriginsChange } = latest.current
      if (index === null) {
        onChange('/fields', [...(fields ?? []), copy])
        onOriginsChange?.([...rowOrigins(fields ?? [], origins), null])
      } else if (shown !== null) {
        onChange(`/fields/${shown}`, copy)
      }
    },
    onPut: heldTexts.put,
    onDrop: heldTexts.drop,
  })
  const latest = useRef({
    fields,
    origins,
    onOriginsChange,
    onChange,
    searchParams,
    setSearchParams,
    shown,
    adding,
    edit,
    validationOpeners,
  })
  useLayoutEffect(() => {
    latest.current = {
      fields,
      origins,
      onOriginsChange,
      onChange,
      searchParams,
      setSearchParams,
      shown,
      adding,
      edit,
      validationOpeners,
    }
  })
  // The name `useItemEditing`'s Done has put and whose address entry replaces the old name before the panel closes.
  const closeAfterRename = useRef<{ name: string | null } | null>(null)
  const labelWords = useLabelWords()
  const { view, setView } = useTableView(fieldTableFields, { prefix: 'fields.' })

  /**
   * Writes the open field's name as `field` into the address, or removes `field` for no name, and remembers the name.
   * A write that changes nothing adds no history entry, and returns false.
   */
  const writeField = useCallback((name: string | null, replace: boolean): boolean => {
    const { searchParams, setSearchParams } = latest.current
    written.current = name
    // Closing leaves an address that names another part's open item as it is, as it names no field to close.
    const next =
      name === null && !searchParams.has('field') ? searchParams : withStudioItem(searchParams, { part: 'field', name })
    if (next.toString() === searchParams.toString()) {
      return false
    }
    setSearchParams(next, { replace, preventScrollReset: true })
    return true
  }, [])

  /**
   * Opens the panel of the field at `index`, and adds its name to the address as a history entry. A field whose panel is
   * open already stays as it is, with its held edits.
   */
  const openDrawer = useCallback(
    (index: number) => {
      setDrawer((current) =>
        current?.open && current.index === index
          ? current
          : { index, open: true, opening: (current?.opening ?? 0) + 1 },
      )
      writeField(fieldName(latest.current.fields?.[index]), false)
    },
    [writeField],
  )

  const closeDrawer = useCallback(() => {
    setDrawer((current) => current && { ...current, open: false })
    returnFocus.current = latest.current.shown
    writeField(null, false)
  }, [writeField])

  /**
   * Cancel and Close: drops the held edits and closes the panel, and the focus returns to the field's name, or to Add
   * field for a new field, which has no row.
   */
  const cancelField = useCallback(() => {
    const { edit, adding } = latest.current
    edit.cancel()
    closeDrawer()
    if (adding) returnFocus.current = 'add'
  }, [closeDrawer])

  /**
   * Done: puts the whole field into the draft as one change, then closes the panel with the focus back on the field's
   * name. A rename first replaces the open history entry's name with the new one, so Back after Done reopens the
   * renamed field, and the panel closes once that replace has landed. Returns false when the copy is not put.
   */
  const doneField = useCallback((): boolean => {
    const { edit, fields, shown } = latest.current
    if (edit.editing === null) {
      return false
    }
    if (edit.editing.index === null) {
      // A new field takes the last row, and the focus goes to its name.
      const at = fields?.length ?? 0
      if (!edit.done()) {
        return false
      }
      closeDrawer()
      returnFocus.current = at
      return true
    }
    if (shown === null) {
      return false
    }
    const name = fieldName(edit.editing.copy)
    const renamed = name !== fieldName(fields?.[shown])
    if (!edit.done()) {
      return false
    }
    if (renamed && writeField(name, true)) {
      closeAfterRename.current = { name }
    } else {
      closeDrawer()
    }
    return true
  }, [writeField, closeDrawer])

  // The replace of a held rename has landed in the address, so the panel closes with its own history entry.
  useEffect(() => {
    if (closeAfterRename.current !== null && closeAfterRename.current.name === addressed) {
      closeAfterRename.current = null
      closeDrawer()
    }
  }, [addressed, closeDrawer])

  /**
   * The change handler of the panel's inputs, as `SchemaForm`'s list of objects makes it: a pointer at the open field or
   * under it goes to the held copy, and any other, such as a validation at the field, goes straight to the draft.
   */
  const heldChange = useCallback<ChangeHandler>((pointer, value) => {
    const { edit, shown, adding, fields, onChange } = latest.current
    // A new field's inputs use the row it will take, the last one.
    const at = adding ? (fields?.length ?? 0) : shown
    const prefix = `/fields/${at}`
    if (at !== null && (pointer === prefix || pointer.startsWith(`${prefix}/`))) {
      if (adding && pointer === `${prefix}/name`) nameTyped.current = true
      edit.change(pointer.slice(prefix.length), value)
    } else {
      onChange(pointer, value)
    }
  }, [])

  const clearFocusPath = useCallback(() => setFocusPath(null), [])
  // A validation at the field opens in its own panel, which closes this one as the address gains `validation`.
  const openValidation = useCallback((index: number) => latest.current.validationOpeners.current?.open(index), [])
  const addValidation = useCallback((field: string) => latest.current.validationOpeners.current?.addAt(field), [])

  // The label texts of the panel. While a new field's name has not been typed by hand, each change of its label's texts
  // sets the name from the words, in the author's language, else English, see docs/reference/entity-designer.md#field-drawer.
  const heldContext = heldTexts.context
  const panelTexts = useMemo(
    () =>
      heldContext === null
        ? null
        : {
            ...heldContext,
            onTextsChange: (at: string, key: string, texts: Record<string, string>) => {
              heldContext.onTextsChange(at, key, texts)
              const { adding, fields, edit } = latest.current
              if (adding && !nameTyped.current && at === `/fields/${fields?.length ?? 0}/label`) {
                edit.change('/name', nameFromLabel(textIn(texts, locale) ?? ''))
              }
            },
          },
    [heldContext, locale],
  )

  // The drawer follows an address that changed from outside, such as Back, a link or a reload. An address that names
  // the drawer's field already, or that is no name while the drawer's field has none, leaves the drawer as it is.
  if (fields !== undefined && addressed !== seenAddress) {
    setSeenAddress(addressed)
    if (addressed !== drawerName) {
      const index = addressed === null ? -1 : fields.findIndex((field) => fieldName(field) === addressed)
      setDrawer(
        index === -1
          ? (current) => current && { ...current, open: false }
          : (current) => ({ index, open: true, opening: (current?.opening ?? 0) + 1 }),
      )
    }
  }

  // Only one item is open at a time, so an address that gains a validation or an index closes the drawer, whether or not
  // the field has a name for the address to lose, see docs/reference/entity-designer.md#validations.
  const otherAddressed = searchParams.get('validation') ?? searchParams.get('index')
  const [seenOther, setSeenOther] = useState<string | null>(otherAddressed)
  if (otherAddressed !== seenOther) {
    setSeenOther(otherAddressed)
    if (otherAddressed !== null) {
      setDrawer((current) => current && { ...current, open: false })
    }
  }

  // A path inside a field opens that field's drawer at the setting, once for each path. The drawer's name then goes
  // into the address with a replace, see the effect below.
  if (fields !== undefined && path !== seenPath) {
    setSeenPath(path)
    const match = path ? /^\/fields\/(\d+)\/.+/.exec(path) : null
    if (path && match && Number(match[1]) < fields.length) {
      setDrawer((current) => ({ index: Number(match[1]), open: true, opening: (current?.opening ?? 0) + 1 }))
      setFocusPath(path)
    }
  }

  // A `field` that the address holds from outside is the name this component follows. A name that no field has is
  // dropped from the address with a replace, so it opens nothing and leaves no history entry.
  useEffect(() => {
    if (fields === undefined || addressed === written.current) {
      return
    }
    written.current = addressed
    if (addressed !== null && !fields.some((field) => fieldName(field) === addressed)) {
      writeField(null, true)
    }
  }, [addressed, fields, writeField])

  // The open drawer's name is the address's `field`. A rename, an Undo or the removal of the open field changes the
  // address with a replace, and an edit that names the drawer's field already writes nothing.
  useEffect(() => {
    if (fields !== undefined && drawerName !== written.current) {
      writeField(drawerName, true)
    }
  }, [drawerName, fields, writeField])

  // Focus returns to the row's name once its panel has closed, see docs/reference/entity-designer.md#field-drawer.
  const drawerOpen = drawer?.open === true
  const opening = drawer?.opening ?? 0
  const panelOpen = drawerOpen && (shown !== null || adding)
  // The copy is taken when a field opens and dropped when its panel closes in any way, such as Back, a removal of its
  // field or an Undo that takes its row away. `latest` holds the hook's functions, so the effect runs only on those two.
  useEffect(() => {
    const { edit, shown } = latest.current
    if (panelOpen) {
      // The texts that the field left open held are not the next field's.
      dropHeldTexts()
      nameTyped.current = false
      if (shown !== null) edit.openEdit(shown)
      else edit.openAdd()
    } else if (edit.editing !== null) {
      edit.cancel()
    }
  }, [opening, panelOpen, dropHeldTexts])
  useEffect(() => {
    if (drawerOpen || returnFocus.current === null) {
      return
    }
    const target =
      returnFocus.current === 'add'
        ? addButton.current
        : document.querySelector<HTMLElement>(
            `[data-testid="studio-field-/fields/${returnFocus.current}"] [data-field-name] :is(a, button)`,
          )
    target?.focus()
    returnFocus.current = null
  }, [drawerOpen])

  // The names a money field can take its currency from, by row: a text or enum field's name, else `null`.
  const currencySignature = (fields ?? [])
    .map((other) =>
      isContent(other) &&
      (other.type === 'enum' || other.type === 'text') &&
      typeof other.name === 'string' &&
      other.name !== ''
        ? other.name
        : '',
    )
    .join(nameSeparator)
  const currencyNames = useMemo(
    () => currencySignature.split(nameSeparator).map((name) => (name === '' ? null : name)),
    [currencySignature],
  )

  // The fields a matched reference may take its value from, by row: a named field that is neither sensitive, matched nor
  // computed, else `null`. The drawer filters them by the Find by field's type.
  const matchSignature = (fields ?? [])
    .map((other) =>
      isContent(other) &&
      typeof other.name === 'string' &&
      other.name !== '' &&
      other.sensitive !== true &&
      !isContent(other.match) &&
      typeof other.expression !== 'string'
        ? [other.name, text(other.type), text(other.target)].join(partSeparator)
        : '',
    )
    .join(nameSeparator)
  const matchSources = useMemo(
    () =>
      matchSignature.split(nameSeparator).map((row): MatchSource | null => {
        const [name, type, target] = row.split(partSeparator)
        return row === '' ? null : { name, type, target }
      }),
    [matchSignature],
  )

  const onMove = useCallback((index: number, offset: number) => {
    const { fields, origins, onOriginsChange, onChange } = latest.current
    // The drawer's field moves with it, and a closed drawer keeps its index in step, so it never opens on another field.
    setDrawer(
      (current) =>
        current &&
        (current.index === index
          ? { ...current, index: index + offset }
          : current.index === index + offset
            ? { ...current, index }
            : current),
    )
    const next = [...fields!]
    ;[next[index], next[index + offset]] = [next[index + offset], next[index]]
    onChange('/fields', next)
    if (onOriginsChange) {
      const moved = rowOrigins(fields!, origins)
      ;[moved[index], moved[index + offset]] = [moved[index + offset], moved[index]]
      onOriginsChange(moved)
    }
  }, [])

  const onRemove = useCallback((index: number) => {
    const { fields, origins, onOriginsChange, onChange } = latest.current
    // Removing the drawer's own field closes the drawer. Removing a field before it moves the drawer up an index.
    setDrawer((current) =>
      current === null
        ? null
        : current.index === index
          ? { ...current, open: false }
          : current.index !== null && current.index > index
            ? { ...current, index: current.index - 1 }
            : current,
    )
    onChange(
      '/fields',
      fields!.filter((_, position) => position !== index),
    )
    onOriginsChange?.(
      rowOrigins(fields!, origins).filter((_, position) => position !== index),
      origins?.[index] ?? undefined,
    )
  }, [])

  /** A drop puts every row in its new order into the draft, and the origins and the open drawer follow their fields. */
  const onReorder = useCallback((rows: FieldRow[]) => {
    const { origins, onOriginsChange, onChange } = latest.current
    onChange(
      '/fields',
      rows.map((row) => row.field),
    )
    onOriginsChange?.(rows.map((row) => origins?.[row.index] ?? null))
    setDrawer(
      (current) =>
        current &&
        (current.index === null
          ? current
          : { ...current, index: rows.findIndex((row) => row.index === current.index) }),
    )
  }, [])

  const unnamed = t('shell.studio.entity.unnamedField')
  const reorder = useMemo(
    () => (readOnly ? undefined : { onReorder, nameOf: ({ field }: FieldRow) => fieldName(field) ?? unnamed }),
    [readOnly, onReorder, unnamed],
  )

  /** Opens a new field in the panel. It has no row until Add field in the panel puts it, and the address names none. */
  function addField() {
    setDrawer((current) => ({ index: null, open: true, opening: (current?.opening ?? 0) + 1 }))
    writeField(null, false)
  }

  if (fields === undefined) {
    return (
      <SectionPart testName="fields" heading={sectionHeading(t, 'fields')}>
        <div data-testid="studio-field-/fields">
          <JsonOnly />
        </div>
      </SectionPart>
    )
  }

  const columns: AxisColumn<FieldRow>[] = [
    {
      key: 'name',
      kind: 'freeText',
      title: t('shell.studio.entity.fieldName'),
      filter: { kind: 'text', value: ({ field }) => text(isContent(field) ? field.name : undefined) || null },
      searchText: ({ field }) => text(isContent(field) ? field.name : undefined),
      render: (_, { field, index }) => (
        <PartNameCell
          part="field"
          list="/fields"
          index={index}
          name={text(isContent(field) ? field.name : undefined)}
          unnamed={t('shell.studio.entity.unnamedField')}
          layer={layer}
          onOpen={openDrawer}
        />
      ),
    },
    {
      key: 'label',
      kind: 'freeText',
      title: t('shell.studio.entity.fieldLabel'),
      // The filter and the search read the label as the Label cell shows it, so a person finds what they read in the row.
      filter: { kind: 'text', value: ({ field }) => labelOf(field, labelWords) || null },
      searchText: ({ field }) => labelOf(field, labelWords),
      render: (_, { field }) => <LabelCell field={field} />,
    },
    {
      key: 'type',
      kind: 'freeText',
      title: t('shell.studio.entity.fieldType'),
      filter: {
        kind: 'enum',
        value: ({ field }) => (isPerson(field) ? 'person' : text(isContent(field) ? field.type : undefined)) || null,
        // The Type list's choices, Person among them, in the Type list's order.
        options: fieldTypeChoices.map((option) => ({ value: option, label: t(`shell.studio.entity.type.${option}`) })),
      },
      render: (_, { field }) => <TypeCell application={application} field={field} />,
    },
    yesNoColumn('required', t('shell.studio.entity.required'), t),
    yesNoColumn('unique', t('shell.studio.entity.unique'), t),
    {
      key: 'source',
      kind: 'fixed',
      title: t('shell.studio.entity.fieldSource'),
      filter: {
        kind: 'enum',
        value: ({ field }) => (isContent(field) ? valueSourceOf(field) : null),
        options: valueWays.map((way) => ({ value: way, label: fieldTexts(t, `fields.valueSource.${way}`).label })),
      },
      render: (_, { field }) => <SourceCell field={field} />,
    },
  ]

  return (
    <SectionPart testName="fields" heading={sectionHeading(t, 'fields')}>
      <div data-testid="studio-field-/fields">
        <Flex vertical gap="small">
          <AxisTable<FieldRow>
            dataSource={fields.map((field, index) => ({ field, index }))}
            view={{ query: view, onChange: setView, paging: false }}
            keep={(row) => origins !== undefined && (origins[row.index] ?? null) === null}
            rowKey={(row) => String(row.index)}
            emptyText={t('shell.table.empty')}
            toolbar={
              readOnly
                ? undefined
                : {
                    main: (
                      <AxisButton role="main" ref={addButton} onClick={addField}>
                        {t('shell.studio.entity.addField')}
                      </AxisButton>
                    ),
                  }
            }
            reorder={reorder}
            rowAttributes={(row) =>
              ({ 'data-testid': `studio-field-/fields/${row.index}` }) as React.HTMLAttributes<HTMLElement>
            }
            rowActions={
              readOnly
                ? undefined
                : {
                    configured: 3,
                    actions: ({ index }) => [
                      {
                        key: 'moveUp',
                        labelKey: 'shell.studio.entity.moveUp',
                        meaning: 'moveUp',
                        disabled: index === 0,
                        onClick: () => onMove(index, -1),
                      },
                      {
                        key: 'moveDown',
                        labelKey: 'shell.studio.entity.moveDown',
                        meaning: 'moveDown',
                        disabled: index === fields.length - 1,
                        onClick: () => onMove(index, 1),
                      },
                      {
                        key: 'remove',
                        labelKey: 'shell.studio.entity.removeField',
                        meaning: 'remove',
                        onClick: () => onRemove(index),
                      },
                    ],
                  }
            }
            columns={columns}
          />
          <RemovedRows layer={layer} list="/fields" />
        </Flex>
      </div>
      {/* The panel asks before Cancel or Close drops what it holds, see docs/reference/entity-designer.md#field-drawer. */}
      {panelOpen && edit.editing !== null && (
        <FieldDrawer
          key={opening}
          index={shown ?? fields.length}
          adding={adding}
          problems={edit.shownProblems as FieldProblem[]}
          focusPath={focusPath}
          onFocused={clearFocusPath}
          field={edit.editing.copy}
          savedName={shown === null ? '' : (fieldName(fields[shown]) ?? '')}
          currencyNames={editableSettings(edit.editing.copy).includes('currency') ? currencyNames : undefined}
          matchSources={editableSettings(edit.editing.copy).includes('match') ? matchSources : undefined}
          readOnly={readOnly}
          warning={shown === null ? undefined : warnings?.get(shown)}
          validations={validations}
          layer={layer}
          onOpenValidation={openValidation}
          onAddValidation={addValidation}
          heldTexts={panelTexts}
          edited={edit.editing.changed || heldTexts.holding}
          onChange={heldChange}
          onCancel={cancelField}
          onDone={doneField}
          onClose={closeDrawer}
        />
      )}
    </SectionPart>
  )
})

/**
 * A field's label as the Label cell shows it: the draft's text in the author's language, else English. It is '' where
 * the field has no label or no text, see docs/reference/entity-designer.md#fields.
 */
function labelOf(field: unknown, words: (key: string) => string): string {
  const label = isContent(field) ? field.label : undefined
  const key = isContent(label) ? text(label.textKey) : ''
  return key === '' ? '' : words(key)
}

/** The label of a field's row in the author's language, else English, and the dash when it has none. */
const LabelCell = memo(function LabelCell({ field }: { field: unknown }) {
  const label = labelOf(field, useLabelWords())
  return label === '' ? <EmptyDash /> : label
})

/**
 * The type of a field in words. For a reference, references or child collection, the target's label fills in its
 * place, or the target's name where the entity has no label. The target is matched by name, ignoring letter case. A
 * target that is one of the application's entities is a link to it, at its module view for a module's entity. A name
 * the application does not have reads as written and is not a link. A type the designer does not know reads as written
 * too, see docs/reference/entity-designer.md#fields.
 */
/** The types that read with the entity they point to, from `shell.studio.entity.typeOf.<type>`. */
const linkedTypes = new Set(['reference', 'references', 'child-collection'])

const TypeCell = memo(function TypeCell({ field, application }: { field: unknown; application: string }) {
  const t = useText()
  const names = useContext(StudioNamesContext)
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const type = text(isContent(field) ? field.type : undefined)
  if (type === '') {
    return <EmptyDash />
  }
  if (isPerson(field)) {
    return t('shell.studio.entity.type.person')
  }
  if (!(fieldTypes as readonly string[]).includes(type)) {
    return type
  }
  if (!linkedTypes.has(type)) {
    return t(`shell.studio.entity.type.${type}`)
  }
  const target = text(isContent(field) ? field.target : undefined)
  if (target === '') {
    return <FilledText text={t(`shell.studio.entity.typeOf.${type}`)} parts={{ target: <EmptyDash /> }} />
  }
  const entity = names?.entities.find((other) => other.name.toLowerCase() === target.toLowerCase())
  if (names === undefined || entity === undefined) {
    return <FilledText text={t(`shell.studio.entity.typeOf.${type}`)} parts={{ target }} />
  }
  const label = labelText(names, entity.labelKey, locale) || withoutModulePrefix(entity.name, entity.module)
  return (
    <FilledText
      text={t(`shell.studio.entity.typeOf.${type}`)}
      parts={{ target: <Link to={studioResourceAddress(application, entity.id)}>{label}</Link> }}
    />
  )
})

/** The way a field's value comes from in the drawer's words, or the dash for a field that is not an object, see docs/reference/entity-designer.md#fields. */
const SourceCell = memo(function SourceCell({ field }: { field: unknown }) {
  const t = useText()
  return isContent(field) ? t(`shell.studio.field.entity.fields.valueSource.${valueSourceOf(field)}`) : <EmptyDash />
})

/**
 * Moves focus to the input of the field at `path`, scrolled to, or to the panel when the path shows no input, see
 * docs/reference/actions-and-controls.md#fields.
 */
function focusInDrawer(root: HTMLElement, path: string) {
  const target = fieldElement(root, path)
  target?.scrollIntoView?.({ block: 'center' })
  const input = target?.querySelector<HTMLElement>(focusableInput)
  ;(input && !input.matches(':disabled') ? input : root).focus()
}

/**
 * The side panel of a field, in the shell's right column beside the table, see
 * docs/reference/entity-designer.md#field-drawer. It is titled by the field's name in the draft, `savedName`, or Unnamed
 * field. From the top it holds the migration warning, then the groups General (the field's label, name, type and help
 * text, so the focus opens on Label) and those of its settings, see
 * docs/reference/entity-designer.md#the-drawer-and-its-groups. They draw `field`, the copy that the panel holds, and
 * `onChange` writes into it, except for the validations at the field, which write straight to the draft. Label and Help
 * text are label texts typed in words, and the texts typed in them stay in `heldTexts` until Done writes them,
 * see docs/reference/entity-designer.md#settings and docs/reference/studio.md#label-texts. Cancel and Close call `onCancel`, and Done calls `onDone`. A read-only designer draws a plain
 * `SidePanel` with Close alone and every input off.
 *
 * Opening it moves the focus to its first box, as `ItemPanel` does. A `focusPath` inside the field moves it to that
 * setting instead, and is reported back through `onFocused` once the focus has moved. That works because the effect of
 * `ItemPanel`, a child, runs before this one. A read-only panel takes the focus itself. The caller keys the panel by
 * its opening, so each field that opens gets a fresh copy and the focus on its first box.
 */
const FieldDrawer = memo(function FieldDrawer({
  index,
  adding,
  problems,
  focusPath,
  onFocused,
  field,
  savedName,
  currencyNames,
  matchSources,
  readOnly,
  warning,
  validations,
  layer,
  onOpenValidation,
  onAddValidation,
  heldTexts,
  edited,
  onChange,
  onCancel,
  onDone,
  onClose,
}: {
  index: number
  /** Whether the field is new, so the panel is titled New field and its main action is Add field. */
  adding: boolean
  /** What the last refused Add field found, shown under the boxes. */
  problems: FieldProblem[]
  focusPath: string | null
  onFocused: () => void
  field: Content
  savedName: string
  currencyNames: (string | null)[] | undefined
  matchSources: (MatchSource | null)[] | undefined
  readOnly: boolean
  warning: FieldWarning | undefined
  validations: unknown
  layer: DesignerLayer | undefined
  /** Opens the panel of the validation at an index of the draft's `validations`, which takes this panel's place. */
  onOpenValidation: (index: number) => void
  /** Opens a new validation already set to the field named so, which takes this panel's place. */
  onAddValidation: (field: string) => void
  /** The label texts typed in the panel, held until Done, or `null` outside Studio's editor. */
  heldTexts: ContextType<typeof LabelTextsContext>
  /** Whether the panel holds typed changes, so Cancel and Close ask before they drop them. */
  edited: boolean
  onChange: ChangeHandler
  onCancel: () => void
  onDone: () => boolean
  onClose: () => void
}) {
  const t = useText()
  const name = text(field.name)
  const pointer = `/fields/${index}`
  // The panel's root, set once its content has drawn, so the focus effect below runs after the panel has opened.
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const focused = useRef(false)

  useEffect(() => {
    if (root === null) {
      return
    }
    if (focusPath !== null) {
      focused.current = true
      focusInDrawer(root, focusPath)
      onFocused()
    } else if (readOnly && !focused.current) {
      focused.current = true
      root.focus()
    }
  }, [root, focusPath, readOnly, onFocused])

  const title = adding ? t('shell.studio.entity.newField') : savedName || t('shell.studio.entity.unnamedField')
  const labelNeeded = problems.includes('labelNeeded')
  const nameError = problems.find((problem) => problem !== 'labelNeeded')
  const body = (
    <Flex vertical gap="middle" data-testid="studio-field-drawer" ref={setRoot} tabIndex={-1}>
      {warning && (
        <AxisAlert
          kind="warning"
          data-testid={`studio-migration-warning-${pointer}`}
          message={t(
            warning === 'enum'
              ? 'shell.studio.entity.migration.enumWarning'
              : 'shell.studio.entity.migration.uniqueWarning',
          )}
        />
      )}
      <SectionParts>
        {/* Label and Help text hold their typed texts in the panel, as the copy holds the field, so only General is in the
            held context. The Validation group's messages write straight to the draft. */}
        <LabelTextsContext.Provider value={heldTexts}>
          <SectionPart testName="field-general" heading={partHeadingTexts(t, 'fields.group.general')}>
            <Flex vertical gap="middle">
              <div data-testid={`studio-field-${pointer}/label`}>
                <AxisFieldGroup
                  {...groupTexts(t, 'fields.label')}
                  required
                  error={labelNeeded ? t('shell.studio.entity.labelNeeded') : undefined}
                >
                  <LabelTexts
                    pointer={`${pointer}/label`}
                    value={field.label}
                    onChange={onChange}
                    invalid={labelNeeded}
                  />
                </AxisFieldGroup>
              </div>
              <div data-testid={`studio-field-${pointer}/name`}>
                <AxisField
                  {...fieldTexts(t, 'fields.name')}
                  required
                  error={
                    nameError === undefined
                      ? undefined
                      : t(`shell.studio.entity.${nameError === 'nameTaken' ? 'fieldNameTaken' : nameError}`)
                  }
                >
                  <Input value={name} onChange={(event) => onChange(`${pointer}/name`, event.target.value)} />
                </AxisField>
              </div>
              <div data-testid={`studio-field-${pointer}/type`}>
                <AxisField {...fieldTexts(t, 'fields.type')} required>
                  {/* Each type shows its name in words with a line of help under it, Person among them, and the list
                      is searched by name, see docs/reference/entity-designer.md#settings. */}
                  <Select
                    showSearch
                    optionFilterProp="label"
                    virtual={false}
                    value={typeChoiceOf(field)}
                    options={fieldTypeChoices.map((choice) => ({
                      value: choice,
                      label: t(`shell.studio.entity.type.${choice}`),
                      help: t(`shell.studio.entity.type.${choice}.help`),
                      // A list that is not virtual names an option by its whole content, the help included. The
                      // option is named by the type alone, as a virtual list names it, and the help is read as its
                      // description.
                      'aria-label': t(`shell.studio.entity.type.${choice}`),
                    }))}
                    optionRender={(option) => (
                      <>
                        <div>{option.label}</div>
                        <FieldHelp>{option.data.help}</FieldHelp>
                      </>
                    )}
                    onChange={(next: string) => onChange(pointer, withTypeChoice(field, next))}
                  />
                </AxisField>
              </div>
              <div data-testid={`studio-field-${pointer}/help`}>
                <AxisFieldGroup {...groupTexts(t, 'fields.helpText')}>
                  <LabelTexts pointer={`${pointer}/help`} value={field.help} onChange={onChange} />
                </AxisFieldGroup>
              </div>
            </Flex>
          </SectionPart>
        </LabelTextsContext.Provider>
        <Settings
          index={index}
          field={field}
          savedName={savedName}
          currencyNames={currencyNames}
          matchSources={matchSources}
          readOnly={readOnly}
          validations={validations}
          layer={layer}
          searchOpenAtStart={inSearchPrivacy(focusPath)}
          onOpenValidation={onOpenValidation}
          onAddValidation={onAddValidation}
          onChange={onChange}
        />
      </SectionParts>
    </Flex>
  )

  return readOnly ? (
    <SidePanel
      id="studio-field-panel"
      testId="studio-field-panel"
      title={title}
      closeNameKey="shell.sidePanel.close"
      onClose={onClose}
    >
      {body}
    </SidePanel>
  ) : (
    <ItemPanel
      id="studio-field-panel"
      testId="studio-field-panel"
      title={title}
      mainText={adding ? t('shell.studio.entity.addField') : undefined}
      edited={edited}
      onCancel={onCancel}
      onDone={onDone}
    >
      {body}
    </ItemPanel>
  )
})

/**
 * The settings of one field that its type takes, in the groups the type's settings, Value, Validations, and Search and
 * privacy, each with its own input and id, see docs/reference/entity-designer.md#the-drawer-and-its-groups. A group with
 * nothing to show is left out, and a pair of settings shares one row. Value is one choice of the ways the type takes, and
 * the chosen way's settings show under it, see docs/reference/entity-designer.md#settings. A Person has no Text
 * settings, and offers Input and Creator. Validations lists the validations whose `field` is this field, each a link to its
 * own panel, with Add validation on the title row, by the name the draft has. Search and privacy starts folded, with its
 * summary after its title, and opens first when `searchOpenAtStart`, a focus path inside it.
 */
function Settings({
  index,
  field,
  savedName,
  currencyNames,
  matchSources,
  readOnly,
  validations,
  layer,
  searchOpenAtStart,
  onOpenValidation,
  onAddValidation,
  onChange,
}: {
  index: number
  field: Content
  /** The field's name in the draft, by which its validations are listed and added. */
  savedName: string
  currencyNames: (string | null)[] | undefined
  matchSources: (MatchSource | null)[] | undefined
  readOnly: boolean
  validations: unknown
  layer: DesignerLayer | undefined
  searchOpenAtStart: boolean
  onOpenValidation: (index: number) => void
  onAddValidation: (field: string) => void
  onChange: ChangeHandler
}) {
  const t = useText()
  const pointer = `/fields/${index}`
  const taken = drawnSettings(field)
  const type = text(field.type)
  const sources = valueSourcesOfField(field)
  const [searchOpen, setSearchOpen] = useState(searchOpenAtStart)
  // A validation's `field` must name a field the draft has, so a field with no saved name has none and adds none. A name
  // held in the panel does not count until Done puts it.
  const name = savedName
  const list: unknown[] | undefined =
    validations === undefined ? [] : Array.isArray(validations) ? validations : undefined
  const canAdd = name !== '' && list !== undefined && !readOnly
  const atField =
    name === '' || list === undefined
      ? []
      : list.flatMap((validation, position) =>
          isContent(validation) && validation.field === name ? [{ validation, position }] : [],
        )

  const settingTexts = (setting: FieldSetting) => fieldTexts(t, `fields.${setting}`)

  function number(setting: 'maxLength' | 'minLength' | 'precision' | 'scale' | 'maxSize') {
    return (
      <InputNumber
        precision={0}
        min={setting === 'maxSize' || setting === 'minLength' ? 1 : 0}
        value={typeof field[setting] === 'number' ? field[setting] : null}
        onChange={(next) => onChange(`${pointer}/${setting}`, typeof next === 'number' ? next : undefined)}
      />
    )
  }

  /** The yes-or-no setting `setting`, a checkbox, as every yes-or-no setting of the drawer is. */
  function flag(setting: 'required' | 'unique' | 'sensitive' | 'exactLookup' | 'searchable') {
    return (
      <AxisCheckboxField
        {...settingTexts(setting)}
        checked={field[setting] === true}
        onChange={(checked) => {
          if (setting === 'sensitive' && !checked && Object.hasOwn(field, 'exactLookup')) {
            // Unticking Sensitive takes Exact lookup with it, as one change, because a field that is not sensitive may not
            // have it, even as false.
            const rebuilt: Content = {}
            for (const [key, value] of Object.entries(field)) {
              if (key !== 'exactLookup') {
                setOwn(rebuilt, key, key === 'sensitive' ? false : value)
              }
            }
            onChange(pointer, rebuilt)
            return
          }
          // Even a false exactLookup is refused on a field that is not sensitive, so unchecking removes it, as it does for
          // searchable.
          onChange(
            `${pointer}/${setting}`,
            (setting === 'exactLookup' || setting === 'searchable') && !checked ? undefined : checked,
          )
        }}
      />
    )
  }

  function input(setting: FieldSetting) {
    switch (setting) {
      case 'maxLength':
      case 'minLength':
      case 'precision':
      case 'scale':
      case 'maxSize':
        return number(setting)
      case 'min':
      case 'max':
        return (
          <Limit
            type={text(field.type)}
            value={field[setting]}
            onChange={(next) => onChange(`${pointer}/${setting}`, next)}
          />
        )
      case 'default':
        return (
          <Expression
            pointer={`${pointer}/default`}
            name={settingTexts(setting).label}
            value={text(field.default)}
            required={false}
            readOnly={readOnly}
            onChange={onChange}
          />
        )
      case 'values':
        return (
          <Select
            mode="tags"
            virtual={false}
            style={{ minWidth: 200 }}
            value={Array.isArray(field.values) ? field.values.filter((item) => typeof item === 'string') : []}
            onChange={(next: string[]) => onChange(`${pointer}/values`, next.length === 0 ? undefined : next)}
          />
        )
      case 'accept':
        return (
          <Select
            mode="tags"
            virtual={false}
            style={{ minWidth: 200 }}
            value={Array.isArray(field.accept) ? field.accept.filter((item) => typeof item === 'string') : []}
            onChange={(next: string[]) => onChange(`${pointer}/accept`, next.length === 0 ? undefined : next)}
          />
        )
      case 'valueLabels':
        return <ValueLabels pointer={`${pointer}/valueLabels`} field={field} onChange={onChange} />
      case 'expression':
        return (
          <Expression
            pointer={`${pointer}/expression`}
            name={settingTexts(setting).label}
            value={text(field.expression)}
            required
            readOnly={readOnly}
            onChange={onChange}
          />
        )
      default:
        return null
    }
  }

  function labelled(setting: FieldSetting) {
    const control = input(setting)
    return (
      control && (
        <AxisField {...settingTexts(setting)} required={setting === 'expression'}>
          {control}
        </AxisField>
      )
    )
  }

  function drawn(setting: FieldSetting) {
    return setting === 'currency' ? (
      <CurrencySource
        key={setting}
        pointer={pointer}
        field={field}
        currencyFields={(currencyNames ?? []).flatMap((name, position) =>
          position !== index && name !== null ? [name] : [],
        )}
        onChange={onChange}
      />
    ) : setting === 'match' ? (
      <MatchedSource
        key={setting}
        pointer={pointer}
        index={index}
        field={field}
        matchSources={matchSources}
        onChange={onChange}
      />
    ) : setting === 'target' || setting === 'sequence' ? (
      <Picker
        key={setting}
        pointer={`${pointer}/${setting}`}
        {...settingTexts(setting)}
        kind={setting === 'target' ? 'entity' : 'sequence'}
        value={field[setting]}
        required
        // An emptied sequence stays an empty key, so the field keeps its way and Validate reports it.
        onPick={(next) => onChange(`${pointer}/${setting}`, next ?? '')}
      />
    ) : (
      <div key={setting} data-testid={`studio-field-${pointer}/${setting}`}>
        {setting === 'required' ||
        setting === 'unique' ||
        setting === 'sensitive' ||
        setting === 'exactLookup' ||
        setting === 'searchable'
          ? flag(setting)
          : setting === 'valueLabels'
            ? input(setting)
            : labelled(setting)}
      </div>
    )
  }

  /** A pair that the field's type takes whole shares a row. A type that takes one of them draws that one alone. */
  function drawnEntry(entry: FieldSetting | [FieldSetting, FieldSetting]) {
    const entered = (typeof entry === 'string' ? [entry] : entry).filter((setting) => taken.includes(setting))
    if (typeof entry === 'string' || entered.length < 2) {
      return entered.map(drawn)
    }
    return [
      <AxisFieldRow key={entry[0]} {...groupTexts(t, pairTitles[entry[0] as keyof typeof pairTitles])}>
        {entered.map(drawn)}
      </AxisFieldRow>,
    ]
  }

  const way = valueSourceOf(field)
  const typeDrawn = typeSettings.flatMap(drawnEntry)
  const wayDrawn = (source: ValueSource) =>
    waySettings[source].filter((setting) => taken.includes(setting)).flatMap(drawnEntry)
  const valueRows = wayDrawn(way)
  const searchDrawn = searchPrivacySettings.filter((setting) => taken.includes(setting)).flatMap(drawnEntry)
  // Search and privacy says which of its settings are on after its title, so a privacy setting is never out of sight
  // unseen. Exact lookup shows only once the field is sensitive, so Sensitive covers it.
  const privacyOn = (['searchable', 'sensitive'] as const).filter(
    (setting) => taken.includes(setting) && field[setting] === true,
  )
  const searchHeading = partHeadingTexts(t, 'fields.group.searchPrivacy')
  const searchSummary =
    privacyOn.length === 0
      ? t('shell.studio.entity.searchPrivacyOff')
      : privacyOn.map((setting) => settingTexts(setting).label).join(', ')
  const stacked = (rows: React.ReactNode) => (
    <Flex vertical gap="middle">
      {rows}
    </Flex>
  )

  const hasValue = sources.length > 1 || valueRows.length > 0
  const hasValidation = name !== '' && list !== undefined
  if (typeDrawn.length === 0 && !hasValue && !hasValidation && searchDrawn.length === 0) {
    return null
  }

  return (
    <SectionParts>
      {typeDrawn.length > 0 && (
        <SectionPart testName={`field-type-${type}`} heading={partHeadingTexts(t, `fields.group.type.${type}`)}>
          {stacked(typeDrawn)}
        </SectionPart>
      )}
      {hasValue && (
        <SectionPart testName="field-value" heading={partHeadingTexts(t, 'fields.group.value')}>
          {sources.length > 1 ? (
            <AxisChoiceField
              {...fieldTexts(t, 'fields.valueSource')}
              hideLabel
              value={way}
              options={sources.map((source) => ({
                value: source,
                ...fieldTexts(t, `fields.valueSource.${source}`),
                // Only the chosen way draws its settings, under its own option.
                detail: source === way && valueRows.length > 0 ? stacked(valueRows) : undefined,
              }))}
              onChange={(next) => onChange(pointer, withFieldValueSource(field, next as ValueSource))}
            />
          ) : (
            stacked(valueRows)
          )}
        </SectionPart>
      )}
      {name !== '' && list !== undefined && (
        <SectionPart
          testName="field-validation"
          heading={partHeadingTexts(t, 'fields.group.validation')}
          action={
            canAdd ? (
              <AxisButton role="secondary" onClick={() => onAddValidation(name)}>
                {t('shell.studio.entity.addValidation')}
              </AxisButton>
            ) : undefined
          }
        >
          {atField.length === 0 ? (
            <div>{t('shell.studio.entity.noValidationAtField')}</div>
          ) : (
            stacked(
              atField.map(({ validation, position }) => (
                <PartNameCell
                  key={position}
                  part="validation"
                  list="/validations"
                  index={position}
                  name={text(isContent(validation) ? validation.name : undefined)}
                  unnamed={t('shell.studio.entity.unnamedValidation')}
                  layer={layer}
                  onOpen={onOpenValidation}
                />
              )),
            )
          )}
        </SectionPart>
      )}
      {searchDrawn.length > 0 && (
        <SectionPart
          testName="field-search-privacy"
          heading={searchHeading}
          fold={{
            open: searchOpen,
            onToggle: () => setSearchOpen((open) => !open),
            title: searchHeading.title,
            summary: searchSummary,
          }}
        >
          {stacked(searchDrawn)}
        </SectionPart>
      )}
    </SectionParts>
  )
}

/**
 * The Find by and From of a matched reference, see docs/reference/entity-designer.md#settings. Find by offers only the
 * target entity's fields that are `unique`, from the application's names. From offers only this entity's fields of the
 * Find by field's type, and of its target for a reference, without the field itself, as `matchSources` lists them. Both
 * are plain boxes while the names have not loaded, and Find by names no field that the names know, so From offers none.
 * Clearing either leaves it empty and Validate reports it.
 */
function MatchedSource({
  pointer,
  index,
  field,
  matchSources,
  onChange,
}: {
  pointer: string
  index: number
  field: Content
  matchSources: (MatchSource | null)[] | undefined
  onChange: ChangeHandler
}) {
  const t = useText()
  const names = useContext(StudioNamesContext)
  const match = isContent(field.match) ? field.match : {}
  const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase()
  const targetFields = names?.entities.find((entity) => same(entity.name, text(field.target)))?.fields ?? []
  const findBy = targetFields.find((other) => other.unique && same(other.name, text(match.field)))
  return (
    <div data-testid={`studio-field-${pointer}/match`}>
      <Flex vertical gap="small">
        <Picker
          pointer={`${pointer}/match/field`}
          {...fieldTexts(t, 'fields.match.field')}
          options={
            names === undefined
              ? undefined
              : targetFields.flatMap(({ name, labelKey, unique }) => (unique ? [{ name, labelKey }] : []))
          }
          value={match.field}
          required
          onPick={(next) => onChange(`${pointer}/match/field`, next ?? '')}
        />
        <Picker
          pointer={`${pointer}/match/from`}
          {...fieldTexts(t, 'fields.match.from')}
          options={
            names === undefined
              ? undefined
              : findBy === undefined
                ? []
                : (matchSources ?? []).flatMap((source, position) =>
                    source !== null &&
                    position !== index &&
                    source.type === findBy.type &&
                    (findBy.type !== 'reference' || same(source.target, findBy.target ?? ''))
                      ? [source.name]
                      : [],
                  )
          }
          value={match.from}
          required
          onPick={(next) => onChange(`${pointer}/match/from`, next ?? '')}
        />
      </Flex>
    </div>
  )
}

/**
 * The `min` or `max` of a field, in the format of its type: a number for integer, decimal and money, a date written
 * `yyyy-MM-dd` and a date-time written as an RFC 3339 UTC string. Clearing it writes undefined.
 */
function Limit({
  type,
  value,
  id,
  'aria-describedby': describedBy,
  onChange,
}: {
  type: string
  value: unknown
  id?: string
  'aria-describedby'?: string
  onChange: (next: number | string | undefined) => void
}) {
  if (type === 'date') {
    return (
      <DatePicker
        {...datePickerChevrons}
        id={id}
        aria-describedby={describedBy}
        value={typeof value === 'string' && dayjs(value).isValid() ? dayjs(value) : null}
        onChange={(date) => onChange(date ? date.format('YYYY-MM-DD') : undefined)}
      />
    )
  }
  if (type === 'date-time') {
    return (
      <DatePicker
        {...datePickerChevrons}
        id={id}
        aria-describedby={describedBy}
        showTime
        format="YYYY-MM-DD HH:mm:ss"
        value={typeof value === 'string' && dayjs(value).isValid() ? dayjs(value) : null}
        // UTC to the second, as an RFC 3339 string.
        onChange={(date) =>
          onChange(date ? new Date(date.valueOf()).toISOString().replace(/\.\d{3}Z$/, 'Z') : undefined)
        }
      />
    )
  }
  return (
    <InputNumber
      id={id}
      aria-describedby={describedBy}
      precision={type === 'integer' ? 0 : undefined}
      value={typeof value === 'number' ? value : null}
      onChange={(next) => onChange(typeof next === 'number' ? next : undefined)}
    />
  )
}

/**
 * The currency of a money field: a fixed code or the name of a field that holds it. The field's keys say which, so
 * the field holds `currencyField` or `currency`, never both. A typed code is turned into upper case.
 */
function CurrencySource({
  pointer,
  field,
  currencyFields,
  onChange,
}: {
  pointer: string
  field: Content
  currencyFields: string[]
  onChange: ChangeHandler
}) {
  const t = useText()
  const fromField = Object.hasOwn(field, 'currencyField')
  const source = fieldTexts(t, 'fields.currencySource')

  function switchTo(next: 'code' | 'field') {
    if ((next === 'field') === fromField) {
      return
    }
    const rebuilt: Content = {}
    for (const [key, value] of Object.entries(field)) {
      if (key !== 'currency' && key !== 'currencyField') {
        setOwn(rebuilt, key, value)
      }
    }
    if (next === 'field') {
      rebuilt.currencyField = ''
    }
    onChange(pointer, rebuilt)
  }

  return (
    <Flex vertical gap="small">
      <AxisChoiceField
        {...source}
        value={fromField ? 'field' : 'code'}
        onChange={(next) => switchTo(next === 'field' ? 'field' : 'code')}
        options={[
          { value: 'code', ...fieldTexts(t, 'fields.currencySource.code') },
          { value: 'field', ...fieldTexts(t, 'fields.currencySource.field') },
        ]}
      />
      {fromField ? (
        <Picker
          pointer={`${pointer}/currencyField`}
          {...fieldTexts(t, 'fields.currencyField')}
          options={currencyFields}
          value={field.currencyField}
          required
          onPick={(next) => onChange(`${pointer}/currencyField`, next ?? '')}
        />
      ) : (
        <div data-testid={`studio-field-${pointer}/currency`}>
          <AxisField {...fieldTexts(t, 'fields.currency')}>
            <Input
              value={text(field.currency)}
              onChange={(event) =>
                onChange(
                  `${pointer}/currency`,
                  event.target.value === '' ? undefined : event.target.value.toUpperCase(),
                )
              }
            />
          </AxisField>
        </div>
      )}
    </Flex>
  )
}

/**
 * A label picker for each value of an enum field. Each change writes the whole `valueLabels` map, in the order of
 * `values`, and the last cleared label removes the key.
 */
function ValueLabels({ pointer, field, onChange }: { pointer: string; field: Content; onChange: ChangeHandler }) {
  const t = useText()
  const names = useContext(StudioNamesContext)
  const values = Array.isArray(field.values) ? field.values.filter((item) => typeof item === 'string') : []
  const labels = isContent(field.valueLabels) ? field.valueLabels : {}

  function write(value: string, key: string | undefined) {
    const merged: Content = { ...labels }
    if (key === undefined) {
      delete merged[value]
    } else {
      setOwn(merged, value, { textKey: key })
    }
    const ordered: Content = {}
    for (const name of [...values, ...Object.keys(merged)]) {
      if (Object.hasOwn(merged, name) && !Object.hasOwn(ordered, name)) {
        setOwn(ordered, name, merged[name])
      }
    }
    onChange(pointer, Object.keys(ordered).length === 0 ? undefined : ordered)
  }

  return (
    <AxisFieldGroup {...groupTexts(t, 'fields.valueLabels')}>
      <Flex vertical gap="small">
        {values.map((value) => {
          const name = fillText(t('shell.studio.entity.valueLabel'), { value })
          const current = labels[value]
          const key = isContent(current) && typeof current.textKey === 'string' ? current.textKey : undefined
          return (
            <div key={value} data-testid={`studio-field-${pointer}/${escapePointerSegment(value)}`}>
              <AxisField label={name} help="">
                {names === undefined ? (
                  <Input
                    value={text(key)}
                    onChange={(event) => write(value, event.target.value === '' ? undefined : event.target.value)}
                  />
                ) : (
                  <ReferencePicker
                    name={name}
                    value={key}
                    required={false}
                    options={referenceOptions(names, 'text', undefined, pointer)}
                    onChange={(next) => write(value, next)}
                  />
                )}
              </AxisField>
            </div>
          )
        })}
      </Flex>
    </AxisFieldGroup>
  )
}

/** A row of the Indexes table: the index and its place in the entity's `indexes`. */
interface IndexRow {
  index: number
  item: Content
}

/** What an index's panel refuses on Done, named by the text under the box, see docs/reference/entity-designer.md#indexes. */
type IndexProblem = 'nameNeeded' | 'namePattern' | 'nameTaken' | 'fieldsNeeded'

/** An index of a new one: no name and no fields. */
const newIndex = (): Content => ({ name: '', fields: [] })

/** The fields an index may name: those that have a column, so not a child collection, references or file field. */
function indexableFields(fields: unknown[], labelWords: (key: string) => string): { value: string; label: string }[] {
  return fields.flatMap((field) =>
    isContent(field) &&
    typeof field.name === 'string' &&
    field.name !== '' &&
    !['child-collection', 'references', 'file'].includes(text(field.type))
      ? [{ value: field.name, label: labelOf(field, labelWords) || field.name }]
      : [],
  )
}

/**
 * The indexes of the entity as a table of Name, Fields and Unique, each opened in its own side panel, see
 * docs/reference/entity-designer.md#indexes. A name is a real link to `&index=<name>`. Fields are the index's fields by
 * their labels, else their names, in the index's order. Rows are ordered by dragging, and each has Move up, Move down and
 * Delete as icon buttons. Add index sits on the right of the section's heading row. A read-only designer shows none of
 * these, and a name still opens the panel with its inputs off.
 *
 * The panel holds Name, Index fields and Unique index as a copy until Done, or Add index for a new index, which checks the
 * name and the fields and puts the copy into the draft, see `useItemEditing`. Cancel and Close drop it. Index fields
 * offers the fields that have a column. Every change that reaches the draft writes the whole `indexes` array, and an
 * empty list removes the key.
 *
 * The open panel's name is in the address as `index=<name>`, as a validation's is as `validation`, see
 * docs/reference/studio.md#route-and-address. Opening one adds a history entry, and the address names at most one open
 * item, so opening an index closes a field's drawer and a validation's panel, and opening them closes this panel. An
 * address that names an index that does not exist is dropped with a replace. `path` is a diagnostic's path: one inside an
 * index, such as `/indexes/1/fields`, opens that index's panel with the focus at the setting, see
 * docs/reference/entity-designer.md#diagnostics. `namePattern` is the entity schema's pattern of a name, and none skips
 * that check.
 */
const Indexes = memo(function Indexes({
  indexes,
  fields,
  path,
  readOnly,
  layer,
  namePattern,
  onChange,
}: {
  indexes: unknown
  fields: unknown[]
  path: string | null | undefined
  readOnly: boolean
  layer: DesignerLayer | undefined
  namePattern: RegExp | undefined
  onChange: ChangeHandler
}) {
  const t = useText()
  const labelWords = useLabelWords()
  const list = indexes === undefined ? [] : Array.isArray(indexes) ? indexes : undefined
  const entries = useMemo(
    () => (Array.isArray(indexes) ? indexes : []).map((item) => (isContent(item) ? item : {})),
    [indexes],
  )
  const choices = indexableFields(fields, labelWords)

  const { editing, shownProblems, openAdd, openEdit, change, done, cancel, moveTo } = useItemEditing<Content>({
    items: entries,
    newItem: newIndex,
    problems: (copy, index): IndexProblem[] => {
      const problem = nameProblem(text(copy.name), otherNames(entries, index), namePattern)
      const found: IndexProblem[] = problem === null ? [] : [problem]
      if (!Array.isArray(copy.fields) || copy.fields.length === 0) {
        found.push('fieldsNeeded')
      }
      return found
    },
    put: (index, copy) => {
      const current = list ?? []
      write(index === null ? [...current, copy] : current.map((item, position) => (position === index ? copy : item)))
    },
  })

  /** Writes the whole `indexes` array, and removes the key for an empty list. */
  function write(next: unknown[]) {
    onChange('/indexes', next.length === 0 ? undefined : next)
  }

  const {
    write: writeAddress,
    focusPath,
    clearFocusPath,
  } = useStudioPartAddress({
    part: 'index',
    entries: list === undefined ? undefined : entries,
    path,
    follow: (index) => openEdit(index),
    dismiss: cancel,
  })
  // The row whose name takes focus once its panel has closed, set by Cancel and Close and not by a removal or by Back.
  const returnFocus = useRef<number | null>(null)

  // An open index past the end of the list, as after an Undo or an edit of the JSON, shows no panel.
  const shown = editing !== null && (editing.index === null || editing.index < entries.length) ? editing : null

  const open = (index: number) => {
    openEdit(index)
    writeAddress(text(entries[index].name) || null, false)
  }
  const add = () => {
    openAdd()
    writeAddress(null, false)
  }
  const close = () => {
    returnFocus.current = shown?.index ?? null
    cancel()
    writeAddress(null, false)
  }

  const panelOpen = shown !== null
  // Focus returns to the row's name once its panel has closed, see docs/reference/entity-designer.md#indexes.
  useEffect(() => {
    if (panelOpen || returnFocus.current === null) {
      return
    }
    document
      .querySelector<HTMLElement>(
        `[data-testid="studio-field-/indexes/${returnFocus.current}"] [data-field-name] :is(a, button)`,
      )
      ?.focus()
    returnFocus.current = null
  }, [panelOpen])

  if (list === undefined) {
    return (
      <SectionPart testName="indexes" heading={sectionHeading(t, 'indexes')}>
        <div data-testid="studio-field-/indexes">
          <JsonOnly />
        </div>
      </SectionPart>
    )
  }

  function move(index: number, offset: number) {
    const next = [...(list ?? [])]
    ;[next[index], next[index + offset]] = [next[index + offset], next[index]]
    write(next)
    // The open panel follows its own row only: a swap of two other rows leaves it on its index.
    if (shown?.index === index) moveTo(index + offset)
    else if (shown?.index === index + offset) moveTo(index)
  }

  function remove(index: number) {
    // Deleting the open index closes its panel, and one above it moves the panel up a row.
    if (shown?.index === index) {
      cancel()
      writeAddress(null, false)
    } else if (shown !== null && shown.index !== null && shown.index > index) {
      moveTo(shown.index - 1)
    }
    write((list ?? []).filter((_, position) => position !== index))
  }

  const unnamed = t('shell.studio.entity.unnamedIndex')
  const columns: AxisColumn<IndexRow>[] = [
    {
      key: 'name',
      kind: 'freeText',
      title: t('shell.studio.entity.indexName'),
      render: (_, { index, item }) => (
        <PartNameCell
          part="index"
          list="/indexes"
          index={index}
          name={text(item.name)}
          unnamed={unnamed}
          layer={layer}
          onOpen={open}
        />
      ),
    },
    {
      key: 'fields',
      kind: 'freeText',
      title: t('shell.studio.entity.indexFields'),
      render: (_, { item }) => {
        const labels = (Array.isArray(item.fields) ? item.fields : [])
          .filter((name): name is string => typeof name === 'string')
          .map((name) => choices.find((choice) => choice.value === name)?.label ?? name)
        return labels.length === 0 ? <EmptyDash /> : labels.join(', ')
      },
    },
    {
      key: 'unique',
      kind: 'fixed',
      title: t('shell.studio.entity.unique'),
      render: (_, { item }) => booleanText(item.unique === true, t),
    },
  ]

  const rows = entries.map((item, index): IndexRow => ({ index, item }))
  const nameOfRow = ({ item }: IndexRow) => text(item.name) || unnamed

  return (
    <SectionPart
      testName="indexes"
      heading={sectionHeading(t, 'indexes')}
      action={
        readOnly ? undefined : (
          <AxisButton role="main" onClick={add}>
            {t('shell.studio.entity.addIndex')}
          </AxisButton>
        )
      }
    >
      <div data-testid="studio-field-/indexes">
        <Flex vertical gap="small">
          <AxisTable<IndexRow>
            dataSource={rows}
            rowKey={(row) => String(row.index)}
            emptyText={t('shell.studio.entity.noIndexes')}
            rowAttributes={(row) =>
              ({ 'data-testid': `studio-field-/indexes/${row.index}` }) as React.HTMLAttributes<HTMLElement>
            }
            reorder={
              readOnly
                ? undefined
                : {
                    onReorder: (next) => {
                      write(next.map((row) => list[row.index]))
                      if (shown !== null && shown.index !== null) {
                        moveTo(next.findIndex((row) => row.index === shown.index))
                      }
                    },
                    nameOf: nameOfRow,
                  }
            }
            rowActions={
              readOnly
                ? undefined
                : {
                    configured: 3,
                    actions: ({ index }) => [
                      {
                        key: 'moveUp',
                        labelKey: 'shell.studio.entity.moveUp',
                        meaning: 'moveUp',
                        disabled: index === 0,
                        onClick: () => move(index, -1),
                      },
                      {
                        key: 'moveDown',
                        labelKey: 'shell.studio.entity.moveDown',
                        meaning: 'moveDown',
                        disabled: index === list.length - 1,
                        onClick: () => move(index, 1),
                      },
                      {
                        key: 'remove',
                        labelKey: 'shell.studio.entity.removeIndex',
                        meaning: 'remove',
                        onClick: () => remove(index),
                      },
                    ],
                  }
            }
            columns={columns}
          />
          <RemovedRows layer={layer} list="/indexes" />
        </Flex>
      </div>
      {shown !== null && (
        <IndexPanel
          key={shown.index ?? 'new'}
          index={shown.index}
          base={`/indexes/${shown.index ?? list.length}`}
          copy={shown.copy}
          title={
            shown.index === null
              ? t('shell.studio.entity.newIndex')
              : text(entries[shown.index]?.name) || t('shell.studio.entity.unnamedIndex')
          }
          problems={shownProblems as IndexProblem[]}
          choices={choices}
          readOnly={readOnly}
          focusPath={focusPath}
          onFocused={clearFocusPath}
          onChange={change}
          onDone={() => {
            const written = done()
            if (written) {
              writeAddress(null, false)
            }
            return written
          }}
          onCancel={close}
        />
      )}
    </SectionPart>
  )
})

/**
 * The side panel of one index, see docs/reference/entity-designer.md#indexes. It holds Name, Index fields and Unique
 * index of a copy that nothing reads until Done, or Add index for a new index, so its `onChange` takes pointers relative to
 * the index. A problem shows its text under the box in error. A read-only designer shows the panel with its inputs off and
 * no bar. A `focusPath` inside the index moves the focus to that setting once the panel has opened, and is reported back
 * through `onFocused`. `title` is the name of the index as the draft has it, New index for a new one, or Unnamed index.
 */
function IndexPanel({
  index,
  base,
  copy,
  title,
  problems,
  choices,
  readOnly,
  focusPath,
  onFocused,
  onChange,
  onDone,
  onCancel,
}: {
  index: number | null
  base: string
  copy: Content
  title: string
  problems: IndexProblem[]
  choices: { value: string; label: string }[]
  readOnly: boolean
  focusPath: string | null
  onFocused: () => void
  onChange: (relative: string, value: unknown) => void
  onDone: () => boolean
  onCancel: () => void
}) {
  const t = useText()
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const problemAt = (...names: IndexProblem[]) => names.find((problem) => problems.includes(problem))
  const nameProblem = problemAt('nameNeeded', 'namePattern', 'nameTaken')
  const fieldsProblem = problemAt('fieldsNeeded')
  useFocusPath(root, focusPath, onFocused)

  return (
    <ItemPanel
      id="studio-index-panel"
      testId="studio-index-panel"
      title={title}
      mainText={index === null ? t('shell.studio.entity.addIndex') : undefined}
      readOnly={readOnly}
      onCancel={onCancel}
      onDone={onDone}
    >
      <Flex vertical gap="middle" ref={setRoot}>
        <div data-testid={`studio-field-${base}/name`}>
          <AxisField
            {...fieldTexts(t, 'indexes.name')}
            required
            error={
              nameProblem === undefined
                ? undefined
                : t(`shell.studio.entity.${nameProblem === 'nameTaken' ? 'indexNameTaken' : nameProblem}`)
            }
          >
            <Input value={text(copy.name)} onChange={(event) => onChange('/name', event.target.value)} />
          </AxisField>
        </div>
        <div data-testid={`studio-field-${base}/fields`}>
          <AxisField
            {...fieldTexts(t, 'indexes.fields')}
            required
            error={fieldsProblem === undefined ? undefined : t('shell.studio.entity.indexFieldsRequired')}
          >
            <Select
              mode="multiple"
              virtual={false}
              value={Array.isArray(copy.fields) ? copy.fields.filter((item) => typeof item === 'string') : []}
              options={choices}
              optionFilterProp="label"
              onChange={(next: string[]) => onChange('/fields', next)}
            />
          </AxisField>
        </div>
        <div data-testid={`studio-field-${base}/unique`}>
          <AxisCheckboxField
            {...fieldTexts(t, 'indexes.unique')}
            checked={copy.unique === true}
            onChange={(checked) => onChange('/unique', checked ? true : undefined)}
          />
        </div>
      </Flex>
    </ItemPanel>
  )
}

/** A validation in the Validations table: its place in the list and what the list holds there. */
interface ValidationRow {
  index: number
  validation: unknown
}

/** What a validation's panel refuses on Done, named by the text under the box, see docs/reference/entity-designer.md#validations. */
type ValidationProblem = 'nameNeeded' | 'namePattern' | 'nameTaken' | 'messageNeeded'

/** A validation of a new one: no name, no expression, a message with no key and no field. */
const newValidation = (): Content => ({ name: '', expression: '', message: { textKey: '' } })

/**
 * The validations of the entity as a table of Name, Message and Field, each opened in its own side panel, see
 * docs/reference/entity-designer.md#validations. A name is a real link to `&validation=<name>`. Message is read in the
 * author's language, else in English, and Field is the field's label, else its name, and the dash for a validation of the
 * whole record. Rows are ordered by dragging, and each has Move up, Move down and Delete as icon buttons. Add validation
 * sits on the right of the section's heading row. A read-only designer shows none of these, and a name still opens the
 * panel with its inputs off.
 *
 * The panel holds a copy until Done, or Add validation for a new one, which checks the name and the message and puts the
 * copy into the draft, see `useItemEditing`. Cancel and Close drop it. A field that is left empty leaves no `field` key,
 * which makes the validation one of the whole record, see docs/reference/entity-designer.md#validations.
 *
 * The open panel's name is in the address as `validation=<name>`, as a field's is as `field`, see
 * docs/reference/studio.md#route-and-address. Opening one adds a history entry, and the address names at most one open
 * item, so opening a validation closes a field's drawer and opening a field closes this panel. An address that names a
 * validation that does not exist is dropped with a replace. `path` is a diagnostic's path: one inside a validation opens
 * its panel at the setting, except the name that an earlier validation has too, which the address cannot tell apart and
 * the JSON view shows, see docs/reference/entity-designer.md#diagnostics.
 */
const Validations = memo(function Validations({
  openers,
  validations,
  fields,
  path,
  readOnly,
  layer,
  namePattern,
  onChange,
}: {
  /** Set to what a field's panel opens a validation with, see {@link ValidationOpeners}. */
  openers: React.RefObject<ValidationOpeners | null>
  validations: unknown
  fields: unknown[]
  path: string | null | undefined
  readOnly: boolean
  layer: DesignerLayer | undefined
  namePattern: RegExp | undefined
  onChange: ChangeHandler
}) {
  const t = useText()
  const names = useContext(StudioNamesContext)
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const labels = useContext(LabelTextsContext)
  const heldTexts = useHeldTexts(labels)
  const labelWords = useLabelWords()
  const list = validations === undefined ? [] : Array.isArray(validations) ? validations : undefined
  const entries = useMemo(
    () =>
      (Array.isArray(validations) ? validations : []).map((validation) => (isContent(validation) ? validation : {})),
    [validations],
  )

  /**
   * The words of a message's text key in the panel: the held texts over the draft's, in the author's language, else English.
   * Where no texts are kept, as outside Studio's editor, or while the names load, the key stands for its words.
   */
  const messageWords = (key: string) =>
    key === ''
      ? ''
      : names === undefined || labels === null
        ? key
        : (textIn(heldTexts.context?.texts[key] ?? textsOf(names, key), locale) ?? '')

  const { editing, shownProblems, openAdd, openEdit, change, done, cancel, moveTo } = useItemEditing<Content>({
    items: entries,
    newItem: newValidation,
    problems: (copy, index): ValidationProblem[] => {
      const problem = nameProblem(text(copy.name), otherNames(entries, index), namePattern)
      const found: ValidationProblem[] = problem === null ? [] : [problem]
      if (messageWords(isContent(copy.message) ? text(copy.message.textKey) : '').trim() === '') {
        found.push('messageNeeded')
      }
      return found
    },
    put: (index, copy) =>
      index === null ? onChange('/validations', [...(list ?? []), copy]) : onChange(`/validations/${index}`, copy),
    onPut: heldTexts.put,
    onDrop: heldTexts.drop,
  })

  // What the handlers below read when they are pressed, so they stay the same between draws.
  const latest = useRef({ list, onChange, openIndex: null as number | null })
  useLayoutEffect(() => {
    latest.current = { list, onChange, openIndex: editing?.index ?? null }
  })
  const {
    write: writeAddress,
    focusPath,
    clearFocusPath,
  } = useStudioPartAddress({
    part: 'validation',
    entries: list === undefined ? undefined : entries,
    path,
    follow: (index) => {
      heldTexts.drop()
      openEdit(index)
    },
    dismiss: cancel,
    // The name that an earlier validation has too is the editor's, which opens the JSON view there.
    opensPath: (at) => !takenValidationName({ validations: list }, at),
  })

  // An open index past the end of the list, as after an Undo or an edit of the JSON, shows no panel.
  const openIndex = editing === null ? null : editing.index
  const shown = editing !== null && (openIndex === null || openIndex < entries.length) ? editing : null

  const open = (index: number) => {
    // The texts that the item left open held are not the next item's.
    heldTexts.drop()
    openEdit(index)
    writeAddress(text(entries[index].name) || null, false)
  }
  /** A new validation, set to the field named `field` when a field's panel adds it, so the copy is not yet edited. */
  const add = (field?: string) => {
    heldTexts.drop()
    openAdd(field === undefined ? undefined : { ...newValidation(), field })
    writeAddress(null, false)
  }
  const close = () => {
    cancel()
    writeAddress(null, false)
  }
  // A field's panel opens a validation, or adds one at its field, through these. Writing the address closes that panel,
  // as the address then names no field.
  useLayoutEffect(() => {
    openers.current = { open, addAt: add }
    return () => {
      openers.current = null
    }
  })

  const moveRow = useCallback(
    (index: number, offset: number) => {
      const { list: current, onChange: change, openIndex: open } = latest.current
      const next = [...(current ?? [])]
      ;[next[index], next[index + offset]] = [next[index + offset], next[index]]
      change('/validations', next)
      // The open panel follows its own row only: a swap of two other rows leaves it on its validation.
      if (open === index) moveTo(index + offset)
      else if (open === index + offset) moveTo(index)
    },
    // `moveTo` only sets state, so the handler may keep the first one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  if (list === undefined) {
    return (
      <SectionPart testName="validations" heading={sectionHeading(t, 'validations')}>
        <div data-testid="studio-field-/validations">
          <JsonOnly />
        </div>
      </SectionPart>
    )
  }

  const fieldOptions: ReferenceOption[] = fields.flatMap((other) =>
    isContent(other) && text(other.name) !== ''
      ? [
          {
            name: text(other.name),
            label: labelWords(isContent(other.label) ? text(other.label.textKey) : '').trim() || undefined,
          },
        ]
      : [],
  )
  const labelOfField = (name: string) => fieldOptions.find((option) => option.name === name)?.label ?? name

  const columns: AxisColumn<ValidationRow>[] = [
    {
      key: 'name',
      kind: 'freeText',
      title: t('shell.studio.field.entity.validations.name'),
      render: (_, { index, validation }) => (
        <PartNameCell
          part="validation"
          list="/validations"
          index={index}
          name={text(isContent(validation) ? validation.name : undefined)}
          unnamed={t('shell.studio.entity.unnamedValidation')}
          layer={layer}
          onOpen={open}
        />
      ),
    },
    {
      key: 'message',
      kind: 'freeText',
      title: t('shell.studio.field.entity.validations.messageText'),
      render: (_, { validation }) => {
        const message = isContent(validation) && isContent(validation.message) ? text(validation.message.textKey) : ''
        return labelWords(message) || <EmptyDash />
      },
    },
    {
      key: 'field',
      kind: 'freeText',
      title: t('shell.studio.field.entity.validations.field'),
      render: (_, { validation }) => {
        const name = isContent(validation) ? text(validation.field) : ''
        return name === '' ? <EmptyDash /> : labelOfField(name)
      },
    },
  ]

  const rows: ValidationRow[] = list.map((validation, index) => ({ index, validation }))
  const nameOfRow = ({ validation }: ValidationRow) =>
    (isContent(validation) ? text(validation.name) : '') || t('shell.studio.entity.unnamedValidation')

  return (
    <SectionPart
      testName="validations"
      heading={sectionHeading(t, 'validations')}
      action={
        readOnly ? undefined : (
          <AxisButton role="main" onClick={() => add()}>
            {t('shell.studio.entity.addValidation')}
          </AxisButton>
        )
      }
    >
      <div data-testid="studio-field-/validations">
        <Flex vertical gap="small">
          <AxisTable<ValidationRow>
            dataSource={rows}
            rowKey={(row) => String(row.index)}
            emptyText={t('shell.studio.entity.noValidations')}
            rowAttributes={(row) =>
              ({ 'data-testid': `studio-field-/validations/${row.index}` }) as React.HTMLAttributes<HTMLElement>
            }
            reorder={
              readOnly
                ? undefined
                : {
                    onReorder: (next) => {
                      onChange(
                        '/validations',
                        next.map((row) => row.validation),
                      )
                      if (shown !== null && shown.index !== null) {
                        moveTo(next.findIndex((row) => row.index === shown.index))
                      }
                    },
                    nameOf: nameOfRow,
                  }
            }
            rowActions={
              readOnly
                ? undefined
                : {
                    configured: 3,
                    actions: ({ index }) => [
                      {
                        key: 'moveUp',
                        labelKey: 'shell.studio.entity.moveUp',
                        meaning: 'moveUp',
                        disabled: index === 0,
                        onClick: () => moveRow(index, -1),
                      },
                      {
                        key: 'moveDown',
                        labelKey: 'shell.studio.entity.moveDown',
                        meaning: 'moveDown',
                        disabled: index === list.length - 1,
                        onClick: () => moveRow(index, 1),
                      },
                      {
                        key: 'remove',
                        labelKey: 'shell.studio.entity.removeValidation',
                        meaning: 'remove',
                        onClick: () => {
                          // Deleting the open validation closes its panel, and one above it moves the panel up a row.
                          if (shown?.index === index) {
                            close()
                          } else if (shown !== null && shown.index !== null && shown.index > index) {
                            moveTo(shown.index - 1)
                          }
                          onChange(
                            '/validations',
                            list.filter((_, position) => position !== index),
                          )
                        },
                      },
                    ],
                  }
            }
            columns={columns}
          />
          <RemovedRows layer={layer} list="/validations" />
        </Flex>
      </div>
      {shown !== null && (
        <ValidationPanel
          index={shown.index}
          base={`/validations/${shown.index ?? list.length}`}
          copy={shown.copy}
          problems={shownProblems as ValidationProblem[]}
          fieldOptions={fieldOptions}
          heldTexts={heldTexts.context}
          readOnly={readOnly}
          focusPath={focusPath}
          onFocused={clearFocusPath}
          onChange={change}
          onDone={() => {
            const written = done()
            if (written) {
              writeAddress(null, false)
            }
            return written
          }}
          onCancel={close}
        />
      )}
    </SectionPart>
  )
})

/**
 * The side panel of one validation, see docs/reference/entity-designer.md#validations. It holds Name, Validation
 * expression, Message as label texts and an optional Field, all of a copy that nothing reads until Done, or Add
 * validation for a new one, so its `onChange` takes pointers relative to the validation. A problem shows its text under
 * the box in error. A read-only designer shows the panel with its inputs off and no bar. A `focusPath` inside the
 * validation moves the focus to that setting once the panel has opened, and is reported back through `onFocused`.
 */
function ValidationPanel({
  index,
  base,
  copy,
  problems,
  fieldOptions,
  heldTexts,
  readOnly,
  focusPath,
  onFocused,
  onChange,
  onDone,
  onCancel,
}: {
  index: number | null
  base: string
  copy: Content
  problems: ValidationProblem[]
  fieldOptions: ReferenceOption[]
  heldTexts: ContextType<typeof LabelTextsContext>
  readOnly: boolean
  focusPath: string | null
  onFocused: () => void
  onChange: (relative: string, value: unknown) => void
  onDone: () => boolean
  onCancel: () => void
}) {
  const t = useText()
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const name = text(copy.name)
  const expression = fieldTexts(t, 'validations.expression')
  const nameTexts = fieldTexts(t, 'validations.name')
  const problemAt = (...names: ValidationProblem[]) => names.find((problem) => problems.includes(problem))
  const nameProblem = problemAt('nameNeeded', 'namePattern', 'nameTaken')
  const messageProblem = problemAt('messageNeeded')
  /** A change of the form's inputs, which name their pointer in the draft, as a change of the copy. */
  const changeCopy: ChangeHandler = (pointer, value) => onChange(pointer.slice(base.length), value)
  useFocusPath(root, focusPath, onFocused)

  const body = (
    <Flex vertical gap="middle" ref={setRoot}>
      <div data-testid={`studio-field-${base}/name`}>
        <AxisField
          {...nameTexts}
          required
          error={
            nameProblem === undefined
              ? undefined
              : t(`shell.studio.entity.${nameProblem === 'nameTaken' ? 'validationNameTaken' : nameProblem}`)
          }
        >
          <Input value={name} onChange={(event) => onChange('/name', event.target.value)} />
        </AxisField>
      </div>
      <div data-testid={`studio-field-${base}/expression`}>
        <AxisField {...expression} required>
          <Expression
            pointer={`${base}/expression`}
            name={expression.label}
            value={text(copy.expression)}
            required
            readOnly={readOnly}
            onChange={changeCopy}
          />
        </AxisField>
      </div>
      <div data-testid={`studio-field-${base}/message`}>
        <AxisFieldGroup
          {...groupTexts(t, 'validations.messageText')}
          required
          error={messageProblem === undefined ? undefined : t('shell.studio.entity.messageNeeded')}
        >
          <LabelTexts
            pointer={`${base}/message`}
            value={copy.message}
            onChange={changeCopy}
            invalid={messageProblem !== undefined}
          />
        </AxisFieldGroup>
      </div>
      <Picker
        pointer={`${base}/field`}
        {...fieldTexts(t, 'validations.field')}
        options={fieldOptions}
        value={copy.field}
        required={false}
        onPick={(next) => onChange('/field', next === '' ? undefined : next)}
      />
    </Flex>
  )

  return (
    <ItemPanel
      id="studio-validation-panel"
      testId="studio-validation-panel"
      title={name || t('shell.studio.entity.newValidation')}
      mainText={index === null ? t('shell.studio.entity.addValidation') : undefined}
      readOnly={readOnly}
      onCancel={onCancel}
      onDone={onDone}
    >
      {heldTexts === null ? body : <LabelTextsContext.Provider value={heldTexts}>{body}</LabelTextsContext.Provider>}
    </ItemPanel>
  )
}
