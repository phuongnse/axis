import { CloseOutlined, SearchOutlined } from '@ant-design/icons'
import { Form, Input, Space } from 'antd'
import { Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AxisAlert } from './AxisAlert'
import { AxisButton } from './AxisButton'
import { FieldHelp } from './AxisField'
import { ChildCollectionTable } from './ChildCollectionTable'
import { ColumnGrid, ColumnGridCell } from './ColumnGrid'
import { NotSet } from './EmptyValue'
import { FieldInput } from './FieldInput'
import { FileInput, FileLink } from './FileInput'
import { FormCanvasContext } from './formCanvas'
import {
  emptyHistory,
  endStep,
  recordStep,
  redoStep,
  typingStep,
  undoStep,
  useUndoShortcuts,
  type DraftHistory,
} from './draftHistory'
import { focusElement, focusFirstError } from './focusFirstError'
import { fetchFormState, type FormStateAnswer } from './formState'
import { formatValue, moneyCurrency } from './formatValue'
import { placeProblemErrors } from './problemErrors'
import { buildFormStateBody } from './recordBody'
import {
  isFileValue,
  type FieldLabel,
  type FieldValue,
  type RecordItem,
  type RecordProblem,
  type RecordRow,
  type RecordValue,
  type RowLabels,
} from './records'
import { LinkList } from './LinkList'
import { ReadOnlyValue } from './ReadOnlyValue'
import { OpenRecordButton, RecordLink } from './RecordLink'
import { ReferenceLookup } from './ReferenceLookup'
import { ReferencesInput } from './ReferencesInput'
import { requiredMark } from './requiredMark'
import { PartBoundary, SectionPart, SectionParts } from './SectionParts'
import type { EntityMetadata, FieldMetadata, FormMetadata } from './site'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'
import { setOwn } from './ownProperty'

/** The values the form started from, which decide what changed, with the record's labels and version. */
interface Snapshot {
  initial: Record<string, FieldValue>
  labels: Record<string, FieldLabel>
  version: number
}

/** The values and the reference labels at one moment, which the form's Undo and Redo put back. */
interface RecordDraft {
  values: Record<string, FieldValue>
  labels: Record<string, FieldLabel>
}

/** A field the form shows, whether it is shown without letting it be changed, and its width in twelfths of the row. */
interface ShownField {
  field: FieldMetadata
  readOnly: boolean
  width: number
}

/** A titled group of shown fields. The entity shorthand has one section without a title. */
export interface Section {
  /** The name a wizard step lists, or `null` when the section has none, as the entity shorthand's. */
  name: string | null
  titleKey: string | null
  fields: ShownField[]
}

/**
 * The sections a form shows over its entity. With no form, every field is in one section without
 * a title. A computed, sequence or creator field is set by the server, so it is read-only in any
 * form. With `writable`, a field it does not hold is read-only too, because the user may not write
 * it.
 */
export function sectionsOf(
  entity: EntityMetadata,
  form: FormMetadata | null,
  writable?: ReadonlySet<string>,
): Section[] {
  const fixed = (field: FieldMetadata) =>
    field.computed || field.sequence || field.creator || (writable !== undefined && !writable.has(field.name))
  if (form === null) {
    return [
      {
        name: null,
        titleKey: null,
        fields: entity.fields.map((field) => ({ field, readOnly: fixed(field), width: 12 })),
      },
    ]
  }
  return form.sections.map((section) => ({
    name: section.name,
    titleKey: section.titleKey,
    fields: section.fields.flatMap((entry) => {
      const field = entity.fields.find((candidate) => candidate.name === entry.name)
      return field ? [{ field, readOnly: entry.readOnly || fixed(field), width: entry.width ?? 12 }] : []
    }),
  }))
}

/**
 * Where a form asks the server for its states: the form state endpoint, and the id of the record
 * being edited, or `null` for a new one. It is left out for an endpoint that knows its record, such
 * as a task's, which rejects the key.
 */
export interface FormConditions {
  statePath: string
  recordId?: string | null
}

/** A call to the form state endpoint waits `delay` ms. A new `n` replaces the call that waits. */
interface StateRequest {
  delay: 0 | 300
  n: number
}

const fieldPointer = '/values/'

/** The field a refused request's message goes to: a field the form shows, or a cell of a child collection. */
type Target = { name: string } | { collection: string; key: string }

// Typing sends many changes, so a text or number input and a child collection wait for a pause. A
// choice is one change, so it asks at once.
function delayOf(type: FieldMetadata['type'] | undefined): StateRequest['delay'] {
  return type === 'text' || type === 'integer' || type === 'decimal' || type === 'money' || type === 'child-collection'
    ? 300
    : 0
}

function emptySnapshot(fields: readonly FieldMetadata[]): Snapshot {
  return {
    initial: Object.fromEntries(
      fields.map((field) => [field.name, field.type === 'child-collection' || field.type === 'references' ? [] : null]),
    ),
    labels: {},
    version: 0,
  }
}

function snapshotOf(record: RecordItem): Snapshot {
  return { initial: record.values, labels: record.labels, version: record.version }
}

function rowsOf(value: FieldValue | undefined): RecordRow[] {
  return Array.isArray(value) ? (value as RecordRow[]) : []
}

/** The labels of a child collection's rows, which are an array only for a collection with references. */
function rowLabelsOf(label: FieldLabel | undefined): RowLabels[] {
  return Array.isArray(label) ? (label as RowLabels[]) : []
}

// A computed, sequence or creator field is set by the server, so the form never takes its input.
const asText = (field: FieldMetadata, readOnly: boolean) =>
  field.type !== 'child-collection' && (readOnly || field.computed || field.sequence || field.creator)

// Rows and ids are compared by value, so an edit that is typed and then undone sends nothing. A set of
// references is the same only with the same ids in the same order.
function sameValue(field: FieldMetadata, a: FieldValue | undefined, b: FieldValue | undefined): boolean {
  if (field.type === 'references') {
    const idsA = Array.isArray(a) ? (a as string[]) : []
    const idsB = Array.isArray(b) ? (b as string[]) : []
    return idsA.length === idsB.length && idsA.every((id, index) => id === idsB[index])
  }
  if (field.type !== 'child-collection') {
    return a === b
  }
  const rowsA = rowsOf(a)
  const rowsB = rowsOf(b)
  return (
    rowsA.length === rowsB.length &&
    rowsA.every((row, index) =>
      (field.fields ?? []).every((child) => (row[child.name] ?? null) === (rowsB[index][child.name] ?? null)),
    )
  )
}

/**
 * The inputs of a record form, shared by the form widget and the task page. It holds the values
 * the form started from and the edited ones, renders the sections with their inputs and reference
 * lookups, tells which editable fields changed, and puts a problem's messages on the shown fields
 * their JSON Pointer names, on child collection cells, or above the form. A shown input with a message is
 * marked `aria-invalid`. A refused save or Next focuses the first field in error among the fields it draws,
 * unless an error above the form takes the focus. See docs/reference/form-widget.md#saving. It also counts the problems of
 * a refused save for the save bar: the fields and collections in error that are not hidden, each cell in error and each
 * message above the form.
 *
 * With `conditions`, it also asks the server's form state endpoint which fields to show, require
 * and lock, and which messages to show. It asks once when a record is started, at once after a
 * choice or the first blur of a field, and 300 ms after typing stops. It keeps the last answered
 * states while a call is pending and drops an answer that a newer call has overtaken. It never
 * sends a field the answer hides or locks, and shows the answer's messages under touched fields.
 * A task's conditions have no `recordId`, so the hook asks when the task's subject record starts.
 * For a new record it fills each empty, untouched field from the answer's `defaults`, as both the
 * starting and the current value, so an unchanged default is not sent.
 *
 * With `editing`, it keeps a history of the values and the reference labels, which the form's save bar offers as
 * Undo and Redo, see docs/reference/form-widget.md#saving. The history holds up to 100 steps. Typing in one field is
 * one step until the field loses focus, and a choice, a picked or cleared reference and a change to a child
 * collection's rows are one step each. `start` clears the history, and `discard` records one step, so a Discard can
 * be undone. `history` reports the steps that exist, and Undo and Redo do nothing while `editing.busy`, as a save,
 * a process start or a task outcome runs. Undo and Redo clear the save errors on the fields they change, and with
 * `conditions` they touch those fields and ask the form state endpoint again. Ctrl+Z and Ctrl+Shift+Z (Cmd on
 * macOS) work while the focus is in the form's fields or the shell bar slot. Without `editing` the form takes no
 * keys, as on a designer's canvas, where Studio's own Undo runs.
 */
export function useRecordForm(
  entity: EntityMetadata,
  sections: readonly Section[],
  locale: string,
  conditions?: FormConditions,
  editing?: { busy: boolean },
) {
  const t = useText()
  const canvas = useContext(FormCanvasContext)
  const { spacing, colour } = useDesignTokens()
  const shown = useMemo(() => sections.flatMap((section) => section.fields), [sections])
  const [snapshot, setSnapshot] = useState<Snapshot>(() => emptySnapshot(entity.fields))
  const [values, setValues] = useState<Record<string, FieldValue>>(snapshot.initial)
  // The label of each reference, which follows the record picked in the lookup.
  const [labels, setLabels] = useState<Record<string, FieldLabel>>(snapshot.labels)
  const [history, setHistory] = useState<DraftHistory<RecordDraft>>(emptyHistory)
  // The name of the reference field whose lookup is open.
  const [lookup, setLookup] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})
  // The errors of each child collection's cells, keyed by collection, then by `<index>/<field>`.
  const [cellErrors, setCellErrors] = useState<Record<string, Record<string, string[]>>>({})
  const [formErrors, setFormErrors] = useState<string[]>([])
  const formErrorRef = useRef<HTMLElement | null>(null)
  // The element around the fields the form draws, which a refused action focuses its first error in.
  const fieldsRoot = useRef<HTMLDivElement>(null)
  // Counts the refusals that ask for the focus, so each one focuses again, even when the errors are the same.
  const [refusals, setRefusals] = useState(0)
  const asking = conditions !== undefined
  // The fields the user has changed or left.
  const [touched, setTouched] = useState<ReadonlySet<string>>(() => new Set())
  const [answer, setAnswer] = useState<FormStateAnswer | null>(null)
  // A new record has nothing to wait for, so it asks when it opens. A saved one asks when it starts.
  const [request, setRequest] = useState<StateRequest>({ delay: 0, n: asking && conditions.recordId === null ? 1 : 0 })
  // The number of the newest call sent. An answer that is not for it is dropped.
  const sequence = useRef(0)
  // The touched fields as of the last render, read when an answer arrives.
  const touchedNow = useRef(touched)
  // The handler of an answer, read when the timer's call returns so it uses the newest render.
  const receiving = useRef<((next: FormStateAnswer) => void) | null>(null)
  // The call the timer sends, read when it fires so it uses the newest values.
  const draft = useRef<(() => { statePath: string; body: string }) | null>(null)

  const ask = useCallback(
    (delay: StateRequest['delay']) => setRequest((previous) => ({ delay, n: previous.n + 1 })),
    [],
  )

  const clearErrors = useCallback(() => {
    setFieldErrors({})
    setCellErrors({})
    setFormErrors([])
  }, [])

  const start = useCallback(
    (record: RecordItem) => {
      const next = snapshotOf(record)
      setSnapshot(next)
      setValues(next.initial)
      setLabels(next.labels)
      setHistory(emptyHistory)
      clearErrors()
      if (asking) {
        // An answer for the record that was open before is no answer for this one.
        sequence.current++
        setTouched(new Set())
        setAnswer(null)
        ask(0)
      }
    },
    [clearErrors, asking, ask],
  )

  // Puts every value back as the form started: the saved record, or a new record with its defaults filled.
  // It records the values it leaves as one step, so Undo brings them back.
  const discard = useCallback(() => {
    setHistory((previous) => recordStep(previous, { values, labels }, null))
    setValues(snapshot.initial)
    setLabels(snapshot.labels)
    clearErrors()
    if (asking) {
      sequence.current++
      setTouched(new Set())
      ask(0)
    }
  }, [snapshot, values, labels, clearErrors, asking, ask])

  const stateOf = (name: string) => answer?.fields[name]
  // A field the form or the answer locks is shown but never sent.
  const lockedOf = ({ field, readOnly }: ShownField) => readOnly || stateOf(field.name)?.readOnly === true
  const hiddenOf = (field: FieldMetadata) => stateOf(field.name)?.visible === false

  // A read-only field is shown but never sent, so a hand edit of its input changes nothing. A field
  // the answer hides is not sent either.
  const changed = (): Record<string, FieldValue> =>
    Object.fromEntries(
      shown
        .filter((entry) => !lockedOf(entry) && !hiddenOf(entry.field))
        .map(({ field }) => field)
        .filter(
          (field) =>
            !field.computed &&
            !field.sequence &&
            !field.creator &&
            !sameValue(field, values[field.name], snapshot.initial[field.name]),
        )
        .map((field) => [field.name, values[field.name]]),
    )

  // Whether the form or the answer locks the shown field of that name.
  const locked = (name: string) => {
    const entry = shown.find(({ field }) => field.name === name)
    return entry !== undefined && lockedOf(entry)
  }

  // Whether the answer hides the shown field of that name.
  const hidden = (name: string) => {
    const entry = shown.find(({ field }) => field.name === name)
    return entry !== undefined && hiddenOf(entry.field)
  }

  // The fields and collections in error that the person can reach, and the problems the save bar counts: each of them,
  // each cell in error, and each message above the form. A hidden field cannot take the focus, so it is not counted.
  const fieldsInError = Object.keys(fieldErrors).filter((name) => !hidden(name))
  const collectionsInError = Object.keys(cellErrors).filter(
    (name) => Object.keys(cellErrors[name]).length > 0 && !hidden(name),
  )
  const problemCount =
    fieldsInError.length +
    collectionsInError.reduce((sum, name) => sum + Object.keys(cellErrors[name]).length, 0) +
    formErrors.length

  // A pointer such as `/values/lines/1/quantity` names a cell when the collection, its row and the child
  // field all exist.
  const cellOf = (collection: string, index: string, child: string) => {
    const field = shown.find((candidate) => candidate.field.name === collection)?.field
    if (
      field?.type !== 'child-collection' ||
      !/^(0|[1-9]\d*)$/.test(index) ||
      Number(index) >= rowsOf(values[collection]).length ||
      !field.fields?.some((candidate) => candidate.name === child)
    ) {
      return null
    }
    return { collection, key: `${index}/${child}` }
  }

  // Returns the names of the fields and collections that got a message, so a wizard can open the
  // step that has them. Unless `focus` is `false`, the refusal moves the focus, see
  // docs/reference/form-widget.md#saving.
  const showProblem = (problem: RecordProblem, { focus = true }: { focus?: boolean } = {}): string[] => {
    const placed = placeProblemErrors<Target>(problem.errors, ([root, name, index, child, ...rest]) => {
      if (root !== 'values' || name === undefined || rest.length > 0) {
        return null
      }
      if (index === undefined) {
        return shown.some(({ field }) => field.name === name) ? { name } : null
      }
      return child === undefined ? null : cellOf(name, index, child)
    })
    const onFields: Record<string, string[]> = {}
    const onCells: Record<string, Record<string, string[]>> = {}
    const named = new Set<string>()
    // A failed validation's message is a text key. A fixed message is no key, so it shows as is.
    for (const { field, messages } of placed.fields) {
      const texts = messages.map((message) => t(message))
      if ('collection' in field) {
        setOwn(onCells, field.collection, { ...onCells[field.collection], [field.key]: texts })
        named.add(field.collection)
      } else {
        setOwn(onFields, field.name, texts)
        named.add(field.name)
      }
    }
    setFieldErrors(onFields)
    setCellErrors(onCells)
    setFormErrors(placed.form.map((message) => t(message)))
    if (focus) {
      setRefusals((count) => count + 1)
    }
    return [...named]
  }

  // Keeps the answer. For a new record, an empty field the user has not touched takes the answer's
  // default as its starting and its current value, so the form does not count it as changed.
  const receive = (next: FormStateAnswer) => {
    setAnswer(next)
    if (conditions?.recordId !== null) {
      return
    }
    const fill = Object.entries(next.defaults ?? {}).filter(
      ([name]) =>
        !touchedNow.current.has(name) &&
        entity.fields.some((field) => field.name === name && field.type !== 'child-collection'),
    )
    if (fill.length === 0) {
      return
    }
    const filled = (record: Record<string, FieldValue>) => {
      const empty = fill.filter(([name]) => (record[name] ?? null) === null)
      return empty.length === 0 ? record : { ...record, ...Object.fromEntries(empty) }
    }
    setSnapshot((previous) => {
      const initial = filled(previous.initial)
      return initial === previous.initial ? previous : { ...previous, initial }
    })
    setValues(filled)
  }

  // The field becomes touched, and the form asks for its states: at once, or after typing pauses.
  const touch = (name: string, delay: StateRequest['delay']) => {
    if (asking) {
      setTouched((previous) => (previous.has(name) ? previous : new Set(previous).add(name)))
      ask(delay)
    }
  }

  // A save's message under the field goes as the person changes it. The answer may show it again.
  const set = (name: string, value: FieldValue) => {
    setHistory((previous) => recordStep(previous, { values, labels }, typingStep(name)))
    setValues((previous) => ({ ...previous, [name]: value }))
    setFieldErrors((previous) => {
      if (!Object.hasOwn(previous, name)) {
        return previous
      }
      const next = { ...previous }
      delete next[name]
      return next
    })
    touch(name, delayOf(entity.fields.find((field) => field.name === name)?.type))
  }

  // Steps through the history. It restores the values and labels, drops the save errors on the fields that change, and
  // with `conditions` touches them and asks again. It does nothing while a save, a start or an outcome runs.
  const step = (move: typeof undoStep<RecordDraft>) => {
    const result = editing?.busy ? null : move(history, { values, labels })
    if (!result) {
      return
    }
    const { history: next, snapshot: restored } = result
    const names = Object.keys({ ...values, ...restored.values }).filter(
      (name) => values[name] !== restored.values[name],
    )
    setHistory(next)
    setValues(restored.values)
    setLabels(restored.labels)
    const without = <T,>(previous: Record<string, T>) => {
      if (!names.some((name) => Object.hasOwn(previous, name))) {
        return previous
      }
      const rest = { ...previous }
      for (const name of names) {
        delete rest[name]
      }
      return rest
    }
    setFieldErrors(without)
    setCellErrors(without)
    if (asking) {
      setTouched((previous) => new Set([...previous, ...names]))
      ask(0)
    }
  }
  const undo = () => step(undoStep)
  const redo = () => step(redoStep)

  // Ctrl+Z and Ctrl+Shift+Z work while the focus is in the form's fields or on the bar, never in a dialog and never
  // without `editing`.
  useUndoShortcuts(
    (target) =>
      editing !== undefined &&
      ((target instanceof Node && fieldsRoot.current?.contains(target) === true) ||
        (target instanceof Element && target.closest('[data-shell-bar-slot]') !== null)),
    undo,
    redo,
  )

  // Leaving a field touches it, so its messages show. A field that is touched already asked.
  const leave = (name: string) => {
    if (!touched.has(name)) {
      touch(name, 0)
    }
  }

  /**
   * Touches the fields and asks the state endpoint at once, without the timer. Resolves `false`
   * when the newest answer has an error for one of them. Without `conditions`, or when the call
   * fails, it resolves `true`, because the server checks the save again.
   */
  const check = async (names: readonly string[]): Promise<boolean> => {
    if (!conditions) {
      return true
    }
    const all = new Set([...touched, ...names])
    setTouched(all)
    const mine = ++sequence.current
    try {
      const next = await fetchFormState(
        conditions.statePath,
        buildFormStateBody(entity.fields, changed(), conditions.recordId, [...all]),
      )
      if (mine === sequence.current) {
        receive(next)
      }
      const accepted = !names.some((name) => `${fieldPointer}${name}` in next.errors)
      if (!accepted) {
        setRefusals((count) => count + 1)
      }
      return accepted
    } catch (error) {
      console.warn(`Loading the form state from '${conditions.statePath}' failed`, error)
      return true
    }
  }

  // Error keys use row indexes, so adding or removing a row clears the collection's cell errors.
  const setRows = (field: FieldMetadata, rows: RecordRow[], rowLabels: RowLabels[]) => {
    if (rows.length !== rowsOf(values[field.name]).length) {
      setCellErrors((previous) => {
        const next = { ...previous }
        delete next[field.name]
        return next
      })
    }
    set(field.name, rows)
    setLabels((previous) => ({ ...previous, [field.name]: rowLabels }))
  }
  const labelOf = (field: FieldMetadata) => (field.labelKey ? t(field.labelKey) : field.name)
  // A field's label and help are drawn the same on its form item and on a child collection's toolbar.
  const labelText = (field: FieldMetadata) => (
    <span style={{ fontWeight: 500, color: colour.textMuted }}>{labelOf(field)}</span>
  )
  // An editable child collection's label, required mark and help, on the left of its table's toolbar.
  const toolbarTitle = (field: FieldMetadata, required: boolean, helpId: string | undefined) => (
    <div>
      <div>{requiredMark(labelText(field), { required })}</div>
      {field.helpKey && <FieldHelp id={helpId}>{t(field.helpKey)}</FieldHelp>}
    </div>
  )

  const pick = (field: FieldMetadata, record: RecordItem) => {
    const display = field.target?.displayField
    set(field.name, record.id)
    setLabels((previous) => ({
      ...previous,
      [field.name]: display ? String(record.values[display] ?? '') : record.id,
    }))
    setLookup(null)
  }

  const clear = (field: FieldMetadata) => {
    set(field.name, null)
    setLabels((previous) => {
      const next = { ...previous }
      delete next[field.name]
      return next
    })
  }

  const input = (
    field: FieldMetadata,
    readOnly: boolean,
    required: boolean,
    helpId: string | undefined,
    invalid: boolean,
  ): ReactNode => {
    const value = values[field.name] ?? null
    const id = field.name
    if (asText(field, readOnly)) {
      if (field.type === 'references') {
        const entity = field.target?.entity ?? ''
        const raw = Array.isArray(labels[field.name]) ? (labels[field.name] as (string | null)[]) : []
        const ids = Array.isArray(value) ? (value as string[]) : []
        return (
          <ReadOnlyValue field={id}>
            {ids.length > 0 ? (
              <LinkList
                links={ids.map((target, index) => (
                  <RecordLink key={target} entity={entity} id={target} label={raw[index] ?? null} />
                ))}
              />
            ) : (
              <NotSet />
            )}
          </ReadOnlyValue>
        )
      }
      if (field.type === 'reference' && typeof value === 'string') {
        const label = labels[field.name]
        return (
          <ReadOnlyValue field={id}>
            <RecordLink
              entity={field.target?.entity ?? ''}
              id={value}
              label={typeof label === 'string' ? label : null}
            />
          </ReadOnlyValue>
        )
      }
      if (field.type === 'file') {
        return (
          <ReadOnlyValue field={id}>
            {isFileValue(value) ? <FileLink field={field} value={value} /> : <NotSet />}
          </ReadOnlyValue>
        )
      }
      // An empty value shows the words, because fields are read one by one.
      if (value === null) {
        return (
          <ReadOnlyValue field={id}>
            <NotSet />
          </ReadOnlyValue>
        )
      }
      // The server sets the value on save, so it is shown as a table cell shows it.
      return (
        <ReadOnlyValue field={id}>
          {formatValue(field, value as RecordValue, labels, { locale, text: t }, values)}
        </ReadOnlyValue>
      )
    }
    switch (field.type) {
      case 'reference': {
        const label = labels[field.name]
        // The label cannot be typed. The record is chosen in the lookup, and its id is sent.
        return (
          <Space.Compact block data-testid={`reference-${field.name}`}>
            <Input
              id={id}
              readOnly
              aria-required={required || undefined}
              aria-describedby={helpId}
              aria-invalid={invalid || undefined}
              value={typeof label === 'string' ? label : ''}
            />
            <AxisButton
              role="subtle"
              joined
              nameKey="shell.form.choose"
              icon={<SearchOutlined />}
              onClick={() => setLookup(field.name)}
            />
            <OpenRecordButton
              entity={field.target?.entity ?? ''}
              id={value as string | null}
              label={typeof label === 'string' ? label : null}
            />
            {!field.required && value !== null && (
              <AxisButton
                role="subtle"
                joined
                nameKey="shell.form.clear"
                icon={<CloseOutlined />}
                onClick={() => clear(field)}
              />
            )}
          </Space.Compact>
        )
      }
      case 'references':
        return (
          <ReferencesInput
            field={field}
            title={labelOf(field)}
            ids={Array.isArray(value) ? (value as string[]) : []}
            labels={Array.isArray(labels[field.name]) ? (labels[field.name] as (string | null)[]) : []}
            ariaDescribedBy={helpId}
            ariaInvalid={invalid}
            onChange={(ids, idLabels) => {
              set(field.name, ids)
              setLabels((previous) => ({ ...previous, [field.name]: idLabels }))
            }}
          />
        )
      case 'file':
        return (
          <FileInput
            field={field}
            id={id}
            value={isFileValue(value) ? value : null}
            label={labelOf(field)}
            ariaInvalid={invalid}
            onChange={(next) => set(field.name, next)}
          />
        )
      case 'child-collection':
        return (
          <ChildCollectionTable
            readOnly={readOnly}
            field={field}
            title={toolbarTitle(field, required, helpId)}
            rows={rowsOf(value)}
            labels={rowLabelsOf(labels[field.name])}
            onChange={(rows, rowLabels) => setRows(field, rows, rowLabels)}
            errors={cellErrors[field.name] ?? {}}
            locale={locale}
          />
        )
      default:
        return (
          <FieldInput
            field={field}
            id={id}
            value={value as RecordValue}
            currency={moneyCurrency(field, values)}
            locale={locale}
            ariaRequired={required}
            ariaDescribedBy={helpId}
            ariaInvalid={invalid}
            onChange={(next) => set(field.name, next)}
          />
        )
    }
  }

  // A save error wins. Otherwise the answer's messages show under a touched field.
  const errorsOf = (name: string) =>
    fieldErrors[name] ??
    (touched.has(name) ? answer?.errors[`${fieldPointer}${name}`]?.map((message) => t(message)) : undefined)

  // The inputs of the sections a wizard step lists, or of every section with `null`. In the Studio canvas each
  // section and each field is wrapped, so the canvas can mark it.
  const fieldsFor = (names: readonly string[] | null): ReactNode => {
    const nodes = sections.map((section, index) => {
      if (names !== null && !(section.name !== null && names.includes(section.name))) {
        return null
      }
      const visible = section.fields.filter(({ field }) => !hiddenOf(field))
      // Outside the canvas a section with no field to show draws nothing, so it adds no gap of its own.
      if (!canvas && visible.length === 0) {
        return null
      }
      const showTitle =
        section.titleKey !== null &&
        !(section.fields.length > 0 && section.fields.every(({ field }) => hiddenOf(field)))
      const content = (
        <SectionPart
          key={index}
          testId={`form-group-${index}`}
          // The configuration gives no description, so the part has no line, see docs/reference/shell.md#layout.
          heading={showTitle && section.titleKey !== null ? { title: t(section.titleKey), line: '' } : undefined}
        >
          <ColumnGrid rowGap={spacing.lg}>
            {visible.map((entry) => {
              const { field } = entry
              const errors = errorsOf(field.name)
              const required = stateOf(field.name)?.required ?? field.required
              const helpId = field.helpKey ? `${field.name}-help` : undefined
              const control = input(field, lockedOf(entry), required, helpId, errors !== undefined)
              // An editable child collection's label and help move to its table's toolbar, see `toolbarTitle`.
              const onToolbar = field.type === 'child-collection' && !lockedOf(entry)
              const item = (
                <Form.Item
                  key={field.name}
                  label={onToolbar ? undefined : labelText(field)}
                  // A child collection and a read-only value have no input for the label to point to.
                  htmlFor={field.type === 'child-collection' || asText(field, lockedOf(entry)) ? undefined : field.name}
                  required={required}
                  validateStatus={errors ? 'error' : undefined}
                  help={
                    errors && (
                      <div role="alert" data-testid={`field-error-${field.name}`}>
                        {errors.join(' ')}
                      </div>
                    )
                  }
                >
                  {field.helpKey && !onToolbar && (
                    // The label has Ant Design's 8px padding below it, so this pulls the help 4px under it.
                    <FieldHelp id={helpId} style={{ marginTop: -4, marginBottom: spacing.xs }}>
                      {t(field.helpKey)}
                    </FieldHelp>
                  )}
                  {asking ? <div onBlur={() => leave(field.name)}>{control}</div> : control}
                </Form.Item>
              )
              return (
                <ColumnGridCell key={field.name} width={entry.width} data-testid={`field-column-${field.name}`}>
                  {canvas ? canvas.field(field.name, item) : item}
                </ColumnGridCell>
              )
            })}
          </ColumnGrid>
        </SectionPart>
      )
      return canvas ? <Fragment key={index}>{canvas.section(index, content)}</Fragment> : content
    })
    return (
      <div ref={fieldsRoot} onBlur={() => setHistory(endStep)}>
        {nodes.some((node) => node !== null) && (
          // The boundary keeps a rule off the first group, whatever comes before the form, see docs/reference/form-widget.md#form-widget.
          <PartBoundary>
            <SectionParts>{nodes}</SectionParts>
          </PartBoundary>
        )}
        {shown
          .filter(
            (entry) =>
              !lockedOf(entry) && !hiddenOf(entry.field) && entry.field.type === 'reference' && entry.field.target,
          )
          .map(({ field }) => (
            <ReferenceLookup
              key={field.name}
              field={field}
              title={labelOf(field)}
              open={lookup === field.name}
              onPick={(record) => pick(field, record)}
              onClose={() => setLookup(null)}
            />
          ))}
      </div>
    )
  }

  const fields = fieldsFor(null)

  const formError: ReactNode = formErrors.length > 0 && (
    <AxisAlert data-testid="form-error" focusRef={formErrorRef} kind="error" message={formErrors.join(' ')} />
  )

  // Each refusal sets a new list of errors, so a repeated refusal scrolls and focuses again. The error is
  // centred, because a band held at the top of the page's frame would cover it at the top.
  useEffect(() => {
    if (formErrors.length === 0) {
      return
    }
    focusElement(formErrorRef.current)
  }, [formErrors])

  // A refused save or Next focuses the first field in error, unless an error above the form took the focus.
  // See docs/reference/form-widget.md#saving.
  useEffect(() => {
    if (refusals === 0 || formErrorRef.current !== null) {
      return
    }
    focusFirstError(fieldsRoot.current)
  }, [refusals])

  const formErrorFocused = useCallback(() => formErrorRef.current?.contains(document.activeElement) === true, [])

  // The newest body is read when the timer fires. A write in an effect keeps the render pure.
  useEffect(() => {
    draft.current = conditions
      ? () => ({
          statePath: conditions.statePath,
          body: buildFormStateBody(entity.fields, changed(), conditions.recordId, [...touched]),
        })
      : null
    touchedNow.current = touched
    receiving.current = receive
  })

  // One timer for the request that waits: a newer request clears it, which debounces typing.
  useEffect(() => {
    if (request.n === 0) {
      return
    }
    const timer = setTimeout(() => {
      const call = draft.current?.()
      if (!call) {
        return
      }
      const mine = ++sequence.current
      fetchFormState(call.statePath, call.body)
        .then((next) => {
          if (mine === sequence.current) {
            receiving.current?.(next)
          }
        })
        .catch((error: unknown) => {
          // The server checks a save again, so a lost answer keeps the last states and tells no one.
          console.warn(`Loading the form state from '${call.statePath}' failed`, error)
        })
    }, request.delay)
    return () => clearTimeout(timer)
  }, [request])

  // An answer that arrives after the form is gone is dropped.
  useEffect(
    () => () => {
      sequence.current++
    },
    [],
  )

  return {
    fields,
    fieldsFor,
    hidden,
    locked,
    check,
    start,
    discard,
    changed,
    version: snapshot.version,
    showProblem,
    clearErrors,
    formError,
    // The message above the form, which the save bar's count focuses when no field is in error.
    formErrorRef,
    // The problems the save bar counts, see docs/reference/form-widget.md#saving.
    problemCount,
    // The names of the fields and collections in error that the person can reach, a field or a collection each.
    inError: [...fieldsInError, ...collectionsInError],
    // Focuses the first field in error among the fields drawn now, and returns whether one took the focus.
    focusFieldError: () => focusFirstError(fieldsRoot.current),
    // Whether the error above the form holds the focus now. A step move keeps that focus, see
    // docs/reference/form-widget.md#saving.
    formErrorFocused,
    setFormErrors,
    // Undo and Redo report the real history while a save runs and do nothing then, so the bar does not hide.
    history: { undoable: history.past.length > 0, redoable: history.future.length > 0, onUndo: undo, onRedo: redo },
  }
}
