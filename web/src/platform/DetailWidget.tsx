import { Flex } from 'antd'
import { AxisAlert } from './AxisAlert'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { AxisButton } from './AxisButton'
import { ChildCollectionTable } from './ChildCollectionTable'
import { useCanvasActions } from './canvasActions'
import { NotSet } from './EmptyValue'
import { FileLink } from './FileInput'
import { formatValue } from './formatValue'
import { LinkList } from './LinkList'
import { navigateTarget, type NavigateOpen } from './navigateAction'
import { PageName } from './PageLayout'
import { newIdempotencyKey, startProcess } from './processes'
import { recordName } from './recordName'
import {
  fetchRecord,
  isFileValue,
  type FieldLabel,
  type RecordItem,
  type RecordRow,
  type RecordValue,
  type RowLabels,
} from './records'
import { RecordLink } from './RecordLink'
import { RecordNotFound } from './RecordNotFound'
import type { EntityWidgetMetadata, FieldMetadata, NavigateAction, StartProcessAction } from './site'
import { SectionPart, SectionParts, PartBoundary } from './SectionParts'
import { TermList } from './TermList'
import { useText } from './texts'
import { sectionsOf } from './useRecordForm'

interface DetailWidgetProps {
  /** A detail widget: it has an entity, maybe a form, and its `detail` metadata. */
  widget: EntityWidgetMetadata
  sitePath: string
  /** The id of the record to show, from the page parameter the widget's `detail.record` names. */
  recordId: string
  /** The UI locale, for formatting values. */
  locale: string
  /** Whether the page is the entity's record page, so the record names the page's heading. */
  namesPage?: boolean
}

type LoadState = 'loading' | 'ready' | 'missing' | 'failed'

const noRows: RecordRow[] = []
const noLabels: RowLabels[] = []

/** The labels of a child collection's rows, which are an array only for a collection with references. */
const rowLabelsOf = (label: FieldLabel | undefined) => (Array.isArray(label) ? (label as RowLabels[]) : noLabels)

/** The labels of a set of references, by position, with `null` where a record has no label for the reader. */
const referenceLabels = (label: FieldLabel | undefined): (string | null)[] =>
  Array.isArray(label) ? label.map((item) => (typeof item === 'string' ? item : null)) : []

/**
 * Shows one record of the widget's entity, read-only. A widget that names a form shows the form's
 * sections under their titles, with only the fields they list. Otherwise it shows every field in one
 * section without a title. Each section's fields form a description list in the sections' column widths.
 * A value looks as it does in a table cell, and a child collection shows its
 * rows in a read-only table. A reference is a link to its record page, see `RecordLink`. The entries of a set of
 * references are such links too, and read as one comma-separated line through `LinkList`. The server leaves out the
 * fields the user may not read. A record that is missing or unreadable shows the missing-record line, see
 * `RecordNotFound`.
 *
 * A button for each `startProcess` action starts its process for the record straight away, with
 * nothing to save first, and then loads the record again. A button for each `navigate` action opens
 * its target page with the record's values, and is hidden when the SPA cannot work out an expression. On the
 * page designer's canvas the SPA draws a button for every action, also one it cannot work out.
 *
 * With `namesPage`, a detail on a page that the site names as its entity's record page heads the page with the record's
 * name and the entity's label under it, see docs/reference/shell.md#page-header. It does so only once the record loads,
 * and never on a designer's canvas.
 */
export function DetailWidget({ widget, sitePath, recordId, locale, namesPage }: DetailWidgetProps) {
  const t = useText()
  const navigate = useNavigate()
  const location = useLocation()
  const canvas = useCanvasActions()
  const { entity } = widget
  const sections = useMemo(() => sectionsOf(entity, widget.form), [entity, widget.form])
  const [load, setLoad] = useState<LoadState>('loading')
  const [record, setRecord] = useState<RecordItem | null>(null)
  const [starting, setStarting] = useState(false)
  const [started, setStarted] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  // The Idempotency-Key of each action's start that got no final answer, by start endpoint, so a
  // retry cannot start a second instance.
  const startKeys = useRef(new Map<string, string>())

  useEffect(() => {
    startKeys.current = new Map()
    const controller = new AbortController()
    fetchRecord(entity.recordsPath, recordId, controller.signal)
      .then((loaded) => {
        setRecord(loaded)
        setLoad(loaded ? 'ready' : 'missing')
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn(`Loading the record '${recordId}' of '${entity.name}' failed`, error)
          setLoad('failed')
        }
      })
    return () => controller.abort()
  }, [entity.recordsPath, entity.name, recordId])

  const reload = async () => {
    try {
      const loaded = await fetchRecord(entity.recordsPath, recordId)
      setRecord(loaded)
      setLoad(loaded ? 'ready' : 'missing')
    } catch (error) {
      console.warn(`Loading the record '${recordId}' of '${entity.name}' failed`, error)
      setErrors([t('shell.form.loadFailed')])
    }
  }

  const runAction = async (action: StartProcessAction) => {
    if (starting) {
      return
    }
    setStarting(true)
    setStarted(false)
    setErrors([])
    try {
      // A key is kept only while its start has no final answer: a network error or a 5xx.
      const key = startKeys.current.get(action.instancesPath) ?? newIdempotencyKey()
      startKeys.current.set(action.instancesPath, key)
      let result
      try {
        result = await startProcess(action.instancesPath, recordId, key, action.labelKey)
      } catch (error) {
        console.warn(`Starting the process '${action.process}' for '${recordId}' failed`, error)
        setErrors([t('shell.form.startFailed')])
        return
      }
      startKeys.current.delete(action.instancesPath)
      if (result.ok) {
        setStarted(true)
        await reload()
        return
      }
      const { problem } = result
      const messages = Object.values(problem.errors).flat()
      if (messages.length > 0) {
        // A start condition's message is a text key. A fixed message is no key, so it shows as is.
        setErrors(messages.map((message) => t(message)))
      } else if (problem.status === 409) {
        setErrors([t('shell.form.processRunning')])
      } else {
        setErrors([t('shell.form.startFailed')])
      }
    } finally {
      setStarting(false)
    }
  }

  if (load === 'loading') {
    return <div data-testid="detail" aria-busy="true" />
  }
  if (load === 'failed') {
    return <AxisAlert data-testid="detail-load-error" kind="error" message={t('shell.form.loadFailed')} />
  }
  if (load === 'missing' || record === null) {
    return <RecordNotFound />
  }

  // A refused read on the path of an expression opens nothing and shows a message.
  const runNavigate = async (open: NavigateOpen) => {
    setErrors([])
    const address = await open()
    if (address === null) {
      setErrors([t('shell.navigate.failed')])
    } else {
      navigate(address, { state: { from: `${location.pathname}${location.search}` } })
    }
  }

  const startActions = widget.actions.filter((action): action is StartProcessAction => action.type === 'startProcess')
  const navigateActions = widget.actions.filter((action): action is NavigateAction => action.type === 'navigate')
  const buttons = [
    ...startActions.map((action) => (
      <AxisButton
        role="main"
        key={action.instancesPath}
        disabled={starting}
        onClick={() => void runAction(action)}
        {...canvas.props(`actions/${widget.actions.indexOf(action)}`)}
      >
        {t(action.labelKey)}
      </AxisButton>
    )),
    ...navigateActions.flatMap((action, index) => {
      const open = navigateTarget(sitePath, action, { id: recordId, values: record.values })
      return open || canvas.active
        ? [
            <AxisButton
              role="secondary"
              key={`navigate-${index}`}
              disabled={starting}
              onClick={() => {
                if (open) {
                  void runNavigate(open)
                }
              }}
              {...canvas.props(`actions/${widget.actions.indexOf(action)}`)}
            >
              {t(action.labelKey)}
            </AxisButton>,
          ]
        : []
    }),
  ]

  const valueOf = (field: FieldMetadata) => {
    const value = record.values[field.name] ?? null
    return field.type === 'child-collection' ? (
      <ChildCollectionTable
        readOnly
        field={field}
        rows={Array.isArray(value) ? (value as RecordRow[]) : noRows}
        labels={rowLabelsOf(record.labels[field.name])}
        onChange={() => {}}
        errors={{}}
        locale={locale}
      />
    ) : field.type === 'references' ? (
      Array.isArray(value) && value.length > 0 ? (
        <LinkList
          data-testid={`detail-references-${field.name}`}
          links={(value as string[]).map((target, index) => (
            <RecordLink
              key={target}
              entity={field.target?.entity ?? ''}
              id={target}
              label={referenceLabels(record.labels[field.name])[index] ?? null}
            />
          ))}
        />
      ) : (
        <NotSet />
      )
    ) : field.type === 'reference' && typeof value === 'string' ? (
      <RecordLink
        entity={field.target?.entity ?? ''}
        id={value}
        label={typeof record.labels[field.name] === 'string' ? (record.labels[field.name] as string) : null}
      />
    ) : field.type === 'file' && isFileValue(value) ? (
      <FileLink field={field} value={value} />
    ) : value === null ? (
      <NotSet />
    ) : (
      formatValue(field, value as RecordValue, record.labels, { locale, text: t }, record.values)
    )
  }

  const label = entity.labelKey ? t(entity.labelKey) : entity.name
  const name = recordName(entity, record, { locale, text: t })
  return (
    <Flex vertical gap="middle" data-testid="detail" aria-busy="false">
      {namesPage && !canvas.active && name !== null && <PageName name={name} line={label} />}
      {started && <AxisAlert data-testid="detail-started" kind="success" message={t('shell.form.processStarted')} />}
      {errors.length > 0 && <AxisAlert data-testid="detail-error" kind="error" message={errors.join(' ')} />}
      <PartBoundary>
        <SectionParts>
          {sections.map((section, index) => (
            <SectionPart
              key={index}
              testId={`detail-section-${index}`}
              // The configuration gives no description, so the part has no line, see docs/reference/shell.md#layout.
              heading={section.titleKey !== null ? { title: t(section.titleKey), line: '' } : undefined}
            >
              <TermList
                terms={section.fields.map(({ field, width }) => ({
                  key: field.name,
                  term: field.labelKey ? t(field.labelKey) : field.name,
                  value: valueOf(field),
                  width,
                }))}
              />
            </SectionPart>
          ))}
        </SectionParts>
      </PartBoundary>
      {buttons.length > 0 && <Flex gap="small">{buttons}</Flex>}
    </Flex>
  )
}
