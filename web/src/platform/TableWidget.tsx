import { Modal } from 'antd'
import { AxisAlert } from './AxisAlert'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { AxisButton, AxisMenuButton } from './AxisButton'
import { AxisTable, type AxisColumn } from './AxisTable'
import type { AxisAction } from './menuActions'
import { DialogFooter } from './DialogFooter'
import { useCanvasActions } from './canvasActions'
import { EmptyDash } from './EmptyValue'
import { downloadExport, exportAddress, exportPath, saveFile, type ExportFormat } from './exports'
import { FileLink } from './FileInput'
import { FilterBar } from './FilterBar'
import { enumLabel, formatValue, isNumeric } from './formatValue'
import { ImportDialog } from './ImportDialog'
import { importsPath } from './imports'
import { numberColumn } from './numberColumn'
import { navigatePath, navigateTarget, type NavigateOpen, type NavigateScope } from './navigateAction'
import { newIdempotencyKey, startProcess } from './processes'
import {
  deleteRecord,
  fetchRecords,
  isFileValue,
  type FileValue,
  RecordQueryProblem,
  type RecordItem,
  type RecordPage,
  type RecordValue,
} from './records'
import type {
  DataSourceColumn,
  DataSourceParameter,
  DeleteAction,
  FieldMetadata,
  NavigateAction,
  StartProcessAction,
  WidgetMetadata,
} from './site'
import { useSiteTableKey } from './tableChoices'
import { siteAddress } from './siteLinks'
import { RecordLink } from './RecordLink'
import { recordPageSize, recordQuery, tablePageSizes } from './tableQuery'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'
import { updatedColumns } from './updatedColumns'
import { useTableView } from './useTableView'
import { isVisible } from './visibleWhen'
import { setOwn } from './ownProperty'

interface TableWidgetProps {
  sitePath: string
  /** The page's name, which gives the table its key. */
  pageName: string
  widget: WidgetMetadata
  /** The UI locale, for formatting values. */
  locale: string
  /** The values of the page's parameters from its URL, by page parameter name. Absent ones are not sent. */
  pageValues?: Record<string, string>
}

/** The outcome of the last finished request. */
interface LoadState {
  /** The request URL, so a result for an older request shows as loading. */
  url?: string
  /** The last page loaded. It stays while the next page loads. */
  page?: RecordPage
  failed: boolean
  /** The server's messages for the data source parameter values it rejected, by parameter name. */
  parameterErrors?: Record<string, string[]>
}

/** A table row: a record, a data source row, or a group of a grouped data source, which has no id. */
type TableRow = Omit<RecordItem, 'id'> & { id: string | null }

/** The system fields an entity table ends with, as the record API sorts and filters them. */
const updatedViewFields: readonly Pick<FieldMetadata, 'name' | 'type'>[] = [
  { name: 'updatedAt', type: 'date' },
  { name: 'updatedBy', type: 'text' },
]

/** What a table reads, from its entity or its data source. */
interface TableSource {
  /** The entity or data source name, for messages. */
  name: string
  /** The record API or the data source rows endpoint. */
  path: string
  columns: readonly (FieldMetadata | DataSourceColumn)[]
  /** The data source parameters. An entity has none. */
  parameters: readonly DataSourceParameter[]
  defaultPageSize: number
  /** Whether the rows route takes `search`, so the table shows a search box. */
  searchable: boolean
}

// The types whose values are free text. Every other column fits its content.
const freeTextTypes: readonly string[] = ['text', 'reference', 'file']

function tableSource({ entity, dataSource }: WidgetMetadata): TableSource {
  if (dataSource) {
    return {
      name: dataSource.name,
      path: dataSource.rowsPath,
      // The first column identifies a row of a data source.
      columns: dataSource.columns,
      parameters: dataSource.parameters,
      defaultPageSize: dataSource.pageSize,
      searchable: dataSource.search,
    }
  }
  // The server sets exactly one of the two.
  const { name, recordsPath, fields, displayField } = entity!
  // A child collection and a references field have no column and cannot be sorted by.
  const columns = fields.filter((field) => field.type !== 'child-collection' && field.type !== 'references')
  // The display field identifies a row when the table shows it, and it comes first. Otherwise the first column does.
  const identifying = columns.findIndex((field) => field.name === displayField)
  return {
    name,
    path: recordsPath,
    columns: identifying > 0 ? [columns[identifying], ...columns.filter((_, index) => index !== identifying)] : columns,
    parameters: [],
    defaultPageSize: recordPageSize,
    // The record API searches the display field, so the user must be able to read it.
    searchable: displayField !== null && fields.some((field) => field.name === displayField),
  }
}

/**
 * The link of an identifying cell whose address needs a reference path. The path is read once when its row draws, so
 * the link has its `href` before any click. While the read runs, or when it fails, the cell is plain text, and no
 * message shows, see docs/reference/table-widget.md#opening-a-row.
 */
function ResolvedOpenLink({
  sitePath,
  action,
  scope,
  label,
  from,
}: {
  sitePath: string
  action: NavigateAction
  scope: NavigateScope
  label: ReactNode
  from: string
}) {
  const { id, values } = scope
  // The address that the read gave for these inputs. A row whose inputs change shows plain text until its own read answers.
  const [answer, setAnswer] = useState<{
    sitePath: string
    action: NavigateAction
    id: string | null
    values: NavigateScope['values']
    href: string
  } | null>(null)
  useEffect(() => {
    let live = true
    const open = navigateTarget(sitePath, action, { id, values })
    void open?.().then((address) => {
      if (live && address !== null) {
        setAnswer({ sitePath, action, id, values, href: address })
      }
    })
    return () => {
      live = false
    }
  }, [sitePath, action, id, values])
  const href =
    answer !== null &&
    answer.sitePath === sitePath &&
    answer.action === action &&
    answer.id === id &&
    answer.values === values
      ? answer.href
      : null
  return href === null ? (
    label
  ) : (
    <Link to={href} state={{ from }}>
      {label}
    </Link>
  )
}

/**
 * Shows the records of the widget's entity, or the rows of its data source. A row of a data source
 * carries the id of its root record, so a row action can open a form for it. A row of a grouped
 * data source is a group with no id, so it has no row action buttons. Each `navigate` row action is
 * a link or a button on every row with an id, and each toolbar action a button above the table. Both open
 * the target page with the parameter values in the URL query. Each `startProcess` row action is a
 * button on every row with an id that starts the process with that row's record as subject, with an
 * `Idempotency-Key` kept until the start has a final answer. A `201` loads the current page of rows
 * again, and a failure shows above the table. Each `delete` row action is a button on every row with an
 * id that opens a confirmation dialog, then sends `DELETE` to the record API. A `204` shows a success
 * message above the table and loads the current page of rows again. A `403`, `404` or `409` shows its own
 * message above the table and keeps the rows, and any other answer shows a generic failure. A table
 * over an entity whose access lists `import` has an Import button next to the toolbar actions, which opens the
 * import dialog. When the import is committed the dialog closes, a success message shows above the table and
 * the current page of rows loads again. The canvas draws the button and opens nothing. A table whose access lists
 * `export` has an Export dropdown with CSV and Excel. It fetches the export route with the table's parameter
 * values, search and sort, but no paging, and saves the file under the server's name. A file the server cut
 * at the row limit shows a notice above the table. A `403`, `409` or `503` shows its own message, and any
 * other failure a generic one. The canvas draws the button and exports nothing. A toolbar action to a form page
 * without `record` needs the user's `create` grant on the entity, as the widget's access says, and
 * a button whose expressions the SPA cannot work out is hidden. The identifying column, which is the entity's
 * display field when the table shows it and otherwise the first column, comes first. The first `navigate` row action is
 * the link of its cell, with a real address, so Ctrl+click opens a new tab. An address that needs a reference path is
 * read when the row draws, so the link has its `href` before any click. The cell is plain text when `visibleWhen` hides
 * the action, and shows the action's label when the cell is empty. A file column keeps its download link, so then no
 * action is the link. A `reference` cell is a link to its record's page, in every column where the row's link does not
 * hold it, and plain text where the entity has no record page. The other row actions show in the row, a delete as a
 * trash icon. Three or more configured ones fold a row into one "Actions" menu, and below 992 px a row with two or more
 * does, so a row with one action shows it as a button. The toolbar always shows. Its left side ends in a Refresh
 * button that loads the current page of rows again, after Search, Filter, Columns and Views. Its right side holds
 * Import, Export and the toolbar actions, with the first toolbar action last, see docs/reference/tables.md#tables. The
 * table is drawn on `AxisTable`, which owns the toolbar order, the column widths, the 40 px rows, the folding of row actions, the paging and the em dash of an empty
 * cell. Text, reference and file columns are free text: they share the width left in equal parts and wrap at the
 * edge of their column. Every other column, an enum too, fits its content.
 * Paging and sorting live in the URL as the API's `page`, `pageSize` and `sort`, so reload, sharing
 * and the back button keep them. A table with a column the builder offers has a Filter button, and its filter
 * lives in the URL as `filter` and goes to the rows and export routes as it is. A measure column of a grouped data
 * source has no filter. A data source table also has a filter bar, whose values live in the URL under the parameter
 * names. A data source parameter that the widget binds to a page parameter has no filter input: the table sends the
 * page parameter's value under the data source parameter's name,
 * and leaves that page parameter in the URL as it is. A table whose rows can be searched has a search
 * box, which AxisTable draws and whose text lives in the URL as `search`. The text is sent as typed.
 */
export function TableWidget({ sitePath, pageName, widget, locale, pageValues }: TableWidgetProps) {
  const t = useText()
  const { size } = useDesignTokens()
  const navigate = useNavigate()
  const { rowActions, toolbarActions } = widget
  const canvas = useCanvasActions()
  // The form returns to this address, with its paging and sorting, after save or cancel.
  const location = useLocation()
  const from = `${location.pathname}${location.search}`

  const {
    name,
    path,
    columns: fields,
    parameters: allParameters,
    defaultPageSize,
    searchable,
  } = useMemo(() => tableSource(widget), [widget])
  // The filter bar, the URL and the server's errors cover only the parameters that no page parameter binds.
  const parameters = useMemo(
    () => allParameters.filter((parameter) => !Object.hasOwn(widget.parameters, parameter.name)),
    [allParameters, widget.parameters],
  )
  const parameterNames = useMemo(() => parameters.map((parameter) => parameter.name), [parameters])
  const sizes = useMemo(() => tablePageSizes(defaultPageSize), [defaultPageSize])
  // An entity table ends with Updated and Updated by, which read the record's system fields and sort and filter through
  // the record API. A data source table has neither, because its rows carry no system fields, see
  // docs/reference/table-widget.md and docs/reference/tables.md#tables.
  const hasUpdated = widget.entity !== null && !widget.dataSource
  const viewFields = useMemo(() => (hasUpdated ? [...fields, ...updatedViewFields] : fields), [hasUpdated, fields])
  const {
    view: query,
    setView,
    saved,
  } = useTableView(viewFields, {
    pageSize: defaultPageSize,
    parameters: parameterNames,
    search: searchable,
    // No Columns until the column chooser for site tables arrives, see docs/reference/table-widget.md and D159.
    columns: false,
    tableKey: useSiteTableKey(sitePath, pageName),
  })
  // The bound values and the filter values, in declaration order.
  const parameterValues = useMemo(() => {
    const values: Record<string, string> = {}
    for (const parameter of allParameters) {
      const value = Object.hasOwn(widget.parameters, parameter.name)
        ? pageValues?.[widget.parameters[parameter.name]]
        : query.parameters?.[parameter.name]
      if (value) {
        setOwn(values, parameter.name, value)
      }
    }
    return values
  }, [allParameters, widget.parameters, pageValues, query.parameters])
  const requestQuery = useMemo(
    () => recordQuery({ ...query, parameters: parameterValues }, defaultPageSize),
    [parameterValues, query, defaultPageSize],
  )
  const requestUrl = `${path}?${requestQuery}`
  const [state, setState] = useState<LoadState>({ failed: false })
  // Bumped after a row start, so the same URL is requested again.
  const [reloads, setReloads] = useState(0)
  // A key is kept per process and row while its start has no final answer: a network error or a 5xx.
  const startKeys = useRef(new Map<string, string>())
  const [starting, setStarting] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionDone, setActionDone] = useState<string | null>(null)
  // The delete waiting for the user's confirmation.
  const [confirming, setConfirming] = useState<{ action: DeleteAction; rowId: string } | null>(null)
  const [deleting, setDeleting] = useState(false)
  // Whether the import dialog is open.
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState(false)
  // Whether the last export stopped at the row limit.
  const [exportTruncated, setExportTruncated] = useState(false)
  const loading = state.url !== requestUrl
  const failed = state.failed && !loading
  const parameterErrors = loading ? undefined : state.parameterErrors
  const totalCount = loading ? undefined : state.page?.totalCount

  // A page past the end becomes the last page once the total is known, so the URL and the
  // pagination agree.
  useEffect(() => {
    if (totalCount === undefined) {
      return
    }
    const lastPage = Math.max(1, Math.ceil(totalCount / query.pageSize))
    if (query.page > lastPage) {
      setView({ ...query, page: lastPage }, { replace: true })
    }
  }, [totalCount, query, setView])

  // Data source rows have the shape of records without a version, which the table never reads. A
  // rejected parameter value shows under its filter input, with no rows, rather than as a failure.
  useEffect(() => {
    const controller = new AbortController()
    const url = `${path}?${requestQuery}`
    fetchRecords(path, requestQuery, controller.signal)
      .then((page) => setState({ url, page, failed: false }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return
        }
        const errors =
          error instanceof RecordQueryProblem
            ? Object.fromEntries(Object.entries(error.errors).filter(([key]) => parameterNames.includes(key)))
            : {}
        if (Object.keys(errors).length > 0) {
          setState({ url, failed: false, parameterErrors: errors })
          return
        }
        console.warn(`Loading the records of '${name}' failed`, error)
        setState({ url, failed: true })
      })
    return () => controller.abort()
  }, [path, name, requestQuery, parameterNames, reloads])

  const runStart = useCallback(
    async (action: StartProcessAction, rowId: string) => {
      if (starting) {
        return
      }
      setStarting(true)
      setActionError(null)
      setActionDone(null)
      const keyName = `${action.instancesPath} ${rowId}`
      try {
        const key = startKeys.current.get(keyName) ?? newIdempotencyKey()
        startKeys.current.set(keyName, key)
        let result
        try {
          result = await startProcess(action.instancesPath, rowId, key, action.labelKey)
        } catch (error) {
          console.warn(`Starting the process '${action.process}' for '${rowId}' failed`, error)
          setActionError(t('shell.form.startFailed'))
          return
        }
        startKeys.current.delete(keyName)
        if (result.ok) {
          setReloads((count) => count + 1)
          return
        }
        const { problem } = result
        const messages = Object.values(problem.errors).flat()
        if (messages.length > 0) {
          // A start condition's message is a text key. A fixed message is no key, so it shows as is.
          setActionError(messages.map((message) => t(message)).join(' '))
        } else if (problem.status === 409) {
          setActionError(t('shell.form.processRunning'))
        } else {
          setActionError(t('shell.form.startFailed'))
        }
      } finally {
        setStarting(false)
      }
    },
    [starting, t],
  )

  // A 403, 404 and 409 each have their own message. Only a 204 deletes the record.
  const runDelete = useCallback(async () => {
    if (!confirming || deleting) {
      return
    }
    const { action, rowId } = confirming
    setDeleting(true)
    setActionError(null)
    setActionDone(null)
    try {
      let status
      try {
        status = await deleteRecord(action.recordsPath, rowId)
      } catch (error) {
        console.warn(`Deleting the record '${rowId}' of '${action.recordsPath}' failed`, error)
        setActionError(t('shell.table.deleteFailed'))
        return
      }
      if (status === 204) {
        setActionDone(t('shell.table.deleted'))
        setReloads((count) => count + 1)
      } else if (status === 403) {
        setActionError(t('shell.table.deleteDenied'))
      } else if (status === 404) {
        setActionError(t('shell.table.deleteMissing'))
      } else if (status === 409) {
        setActionError(t('shell.table.deleteInUse'))
      } else {
        setActionError(t('shell.table.deleteFailed'))
      }
    } finally {
      setDeleting(false)
      setConfirming(null)
    }
  }, [confirming, deleting, t])

  // Fetches the file with the table's parameters, filter, search and sort, and saves it. A 403, 409 and 503 each have their own message.
  const runExport = useCallback(
    async (format: ExportFormat) => {
      if (exporting) {
        return
      }
      setExporting(true)
      setActionError(null)
      setActionDone(null)
      setExportTruncated(false)
      try {
        let result
        try {
          result = await downloadExport(
            exportAddress(exportPath(widget), query, parameterValues, format, defaultPageSize),
          )
        } catch (error) {
          console.warn(`Exporting the records of '${name}' failed`, error)
          setActionError(t('shell.table.exportFailed'))
          return
        }
        if (result.ok) {
          saveFile(result.blob, result.fileName)
          setExportTruncated(result.truncated)
        } else if (result.status === 403) {
          setActionError(t('shell.table.exportDenied'))
        } else if (result.status === 409) {
          setActionError(t('shell.table.exportPending'))
        } else if (result.status === 503) {
          setActionError(t('shell.table.exportTimeout'))
        } else {
          setActionError(t('shell.table.exportFailed'))
        }
      } finally {
        setExporting(false)
      }
    },
    [exporting, widget, query, parameterValues, defaultPageSize, name, t],
  )

  // Opens the page of a navigate action. A refused read on its path opens nothing and shows a message.
  const runNavigate = useCallback(
    async (open: NavigateOpen) => {
      setActionError(null)
      setActionDone(null)
      const address = await open()
      if (address === null) {
        setActionError(t('shell.navigate.failed'))
      } else {
        navigate(address, { state: { from } })
      }
    },
    [from, navigate, t],
  )

  // The first `navigate` row action is the link of the identifying column, which is the first column. A file
  // column keeps its download link, and a link cannot hold a link, so then every action stays a row action.
  const openIndex = fields[0]?.type === 'file' ? -1 : rowActions.findIndex((action) => action.type === 'navigate')
  // The rule of three counts the configured actions, so every row has the same layout.
  const otherIndexes = useMemo(
    () => rowActions.flatMap((_, index) => (index === openIndex ? [] : [index])),
    [rowActions, openIndex],
  )

  const columns = useMemo<AxisColumn<TableRow>[]>(() => {
    // The types the record API filters, see docs/reference/record-api.md#paging-and-sorting.
    const filterOf = (field: FieldMetadata | DataSourceColumn): AxisColumn<TableRow>['filter'] => {
      // The rows route filters group fields only, see docs/reference/data-sources.md#query-parameters.
      if ('measure' in field && field.measure) {
        return undefined
      }
      switch (field.type) {
        case 'text':
          return { kind: 'text' }
        case 'enum':
          return {
            kind: 'enum',
            options: (field.values ?? []).map((value) => ({ value, label: enumLabel(field, value, t) })),
          }
        case 'integer':
        case 'decimal':
        case 'money':
          return { kind: 'number' }
        case 'date':
          return { kind: 'date' }
        default:
          return undefined
      }
    }
    // The link of the identifying cell. A cell with no id, or with no address the SPA can build, is plain text.
    const openLink = (shown: ReactNode, text: string, record: TableRow): ReactNode => {
      const action = rowActions[openIndex]
      if (openIndex < 0 || action.type !== 'navigate' || record.id === null) {
        return shown
      }
      const label = text === '' ? t(action.labelKey) : shown
      const scope = { id: record.id, values: record.values }
      if (canvas.active) {
        // The canvas has no page to open, so a reference path stands in for the target page's own address.
        return (
          <Link
            to={navigatePath(sitePath, action, scope) ?? siteAddress(sitePath, action.page.toLowerCase())}
            {...canvas.props(`rowActions/${openIndex}`)}
          >
            {label}
          </Link>
        )
      }
      if (!isVisible(action.visibleWhen, scope)) {
        return shown
      }
      const href = navigatePath(sitePath, action, scope)
      if (href !== null) {
        return (
          <Link to={href} state={{ from }}>
            {label}
          </Link>
        )
      }
      // A reference path is read when the row draws, see ResolvedOpenLink.
      if (navigateTarget(sitePath, action, scope) === null) {
        return shown
      }
      return <ResolvedOpenLink sitePath={sitePath} action={action} scope={scope} label={label} from={from} />
    }
    const fieldColumns = fields.map((field, column): AxisColumn<TableRow> => ({
      key: field.name,
      dataIndex: ['values', field.name],
      title: field.labelKey ? t(field.labelKey) : field.name,
      kind: freeTextTypes.includes(field.type) ? 'freeText' : 'fixed',
      // The record API sorts a reference by its id, which is not the label people see, and cannot sort a file.
      sorter: field.type !== 'reference' && field.type !== 'file',
      // The author's priority decides which columns move under the row first when room runs out.
      priority: widget.priorities[field.name],
      filter: filterOf(field),
      // A number column sits on the right in digits of equal width.
      ...(isNumeric(field.type) ? numberColumn : {}),
      render: (value: unknown, record: TableRow) => {
        // A group row of a data source has no id and stays blank. The table draws the dash of any other empty cell.
        if (value === null || value === undefined) {
          return column === 0 && record.id !== null ? openLink(<EmptyDash />, '', record) : null
        }
        if (field.type === 'file' && 'downloadPath' in field && isFileValue(value as RecordValue)) {
          return <FileLink field={field} value={value as FileValue} />
        }
        const text = formatValue(field, value as RecordValue, record.labels, { locale, text: t }, record.values)
        // A reference links to its record's page, unless the identifying cell's link opens the row.
        if (field.type === 'reference' && typeof value === 'string' && (column !== 0 || openIndex < 0)) {
          const label = record.labels[field.name]
          return (
            <RecordLink
              entity={field.target?.entity ?? ''}
              id={value}
              label={typeof label === 'string' ? label : null}
            />
          )
        }
        return column === 0 ? openLink(text, text, record) : text
      },
    }))
    if (!hasUpdated) {
      return fieldColumns
    }
    // The person's name is the record's `labels.updatedBy`. `system` and an actor with no name have none.
    return [
      ...fieldColumns,
      ...updatedColumns<TableRow>(t, {
        updatedAt: (row) => row.updatedAt ?? null,
        updatedBy: (row) => {
          if (row.updatedBy === null || row.updatedBy === undefined) {
            return null
          }
          const name = row.labels.updatedBy
          return row.updatedBy === 'system'
            ? 'system'
            : { id: row.updatedBy, name: typeof name === 'string' ? name : null }
        },
        viewControls: true,
      }),
    ]
  }, [fields, hasUpdated, locale, rowActions, openIndex, sitePath, from, t, canvas, widget.priorities])

  // The row's actions other than the one its identifying cell opens. A start action runs for the row, a delete asks
  // first, a navigate action opens its page or is dropped when its path is unknown, and an action whose visibleWhen
  // is not plainly true is dropped. A group row has no id and no actions.
  const actionsOf = (record: TableRow): AxisAction[] | null => {
    if (record.id === null) {
      return null
    }
    const scope = { id: record.id, values: record.values }
    return otherIndexes.flatMap((index): AxisAction[] => {
      const action = rowActions[index]
      const base = {
        key: String(index),
        labelKey: action.labelKey,
        disabled: action.type !== 'navigate' && (starting || deleting),
        attributes: canvas.props(`rowActions/${index}`),
        // A delete takes its trash icon through `meaning`. An author's action has no icon, so its row folds into one menu, see
        // docs/reference/tables.md#tables.
        ...(action.type === 'delete' ? { meaning: 'remove' as const } : {}),
      }
      // The canvas draws every action, also one that the site would hide.
      if (canvas.active) {
        return [{ ...base, onClick: () => {} }]
      }
      if (!isVisible(action.visibleWhen, scope)) {
        return []
      }
      if (action.type === 'startProcess') {
        return [{ ...base, onClick: () => void runStart(action, record.id!) }]
      }
      if (action.type === 'delete') {
        return [{ ...base, onClick: () => setConfirming({ action, rowId: record.id! }) }]
      }
      const open = navigateTarget(sitePath, action, scope)
      return open ? [{ ...base, onClick: () => void runNavigate(open) }] : []
    })
  }

  // A new filter value starts again at page 1 and adds a history entry. The values keep the
  // declaration order, so the URL order is stable.
  const onFilter = (changed: string, value: string | null) => {
    const current = { ...query.parameters, [changed]: value ?? '' }
    const next: Record<string, string> = {}
    for (const parameter of parameterNames) {
      if (current[parameter]) {
        setOwn(next, parameter, current[parameter])
      }
    }
    setView({ ...query, page: 1, parameters: next })
  }

  // A toolbar has no row, so only the literals of its expressions resolve. An action to a form page
  // without a record creates one, so it needs the `create` grant.
  // The canvas draws every toolbar action, also one that the site would hide.
  const toolbarButtons = toolbarActions.flatMap((action, index) => {
    if (canvas.active) {
      return [{ action, path: '', index }]
    }
    const path = navigatePath(sitePath, action, null)
    const creates = action.opensForm && action.record === null
    return path && (!creates || widget.access?.actions.includes('create')) ? [{ action, path, index }] : []
  })

  // An entity table offers an import to a user whose access lists it. The canvas draws the button and opens nothing.
  const canImport = widget.entity !== null && widget.access?.actions.includes('import') === true
  // A table whose access lists export offers a file of what it shows. The canvas draws the button and exports nothing.
  const canExport = widget.access?.actions.includes('export') === true
  // The right side of the toolbar is drawn only when it has an action, see docs/reference/tables.md#tables.
  const hasSecondary = canImport || canExport || toolbarButtons.length > 1

  // The first shown toolbar action is the main action, so it comes last, after the secondary ones.
  const toolbarButton = ({ action, path, index }: (typeof toolbarButtons)[number]) => (
    <AxisButton
      key={index}
      role={index === toolbarButtons[0]?.index ? 'main' : 'secondary'}
      onClick={() => navigate(path, { state: { from } })}
      {...canvas.props(`toolbarActions/${index}`)}
    >
      {t(action.labelKey)}
    </AxisButton>
  )

  return (
    <AxisTable<TableRow>
      // The group values are unique per group row.
      rowKey={(row) => row.id ?? JSON.stringify(row.values)}
      columns={columns}
      dataSource={parameterErrors ? [] : state.page?.items}
      loading={loading}
      emptyText={t('shell.table.empty')}
      view={{
        query,
        onChange: setView,
        saved,
        pageSizes: sizes,
        total: parameterErrors ? 0 : (state.page?.totalCount ?? 0),
        search: searchable,
        columns: false,
      }}
      rowActions={{ configured: otherIndexes.length, actions: actionsOf }}
      blankRow={(row) => row.id === null}
      toolbar={{
        onRefresh: () => {
          if (!canvas.active) {
            // The same URL is requested again, so the table shows busy meanwhile.
            setState((current) => ({ ...current, url: undefined }))
            setReloads((count) => count + 1)
          }
        },
        secondary: hasSecondary ? (
          <>
            {canImport && (
              <AxisButton role="secondary" onClick={() => !canvas.active && setImporting(true)}>
                {t('shell.table.import')}
              </AxisButton>
            )}
            {canExport && (
              <AxisMenuButton
                nameKey="shell.table.export"
                loading={exporting}
                actions={[
                  {
                    key: 'csv',
                    labelKey: 'shell.table.exportCsv',
                    onClick: () => !canvas.active && void runExport('csv'),
                  },
                  {
                    key: 'xlsx',
                    labelKey: 'shell.table.exportXlsx',
                    onClick: () => !canvas.active && void runExport('xlsx'),
                  },
                ]}
              />
            )}
            {toolbarButtons.slice(1).map(toolbarButton)}
          </>
        ) : undefined,
        main: toolbarButtons[0] ? toolbarButton(toolbarButtons[0]) : undefined,
      }}
      below={
        <>
          {parameters.length > 0 && (
            <FilterBar
              parameters={parameters}
              values={query.parameters ?? {}}
              errors={parameterErrors ?? {}}
              onChange={onFilter}
              locale={locale}
            />
          )}
          {actionError !== null && <AxisAlert data-testid="table-action-error" kind="error" message={actionError} />}
          {actionDone !== null && <AxisAlert data-testid="table-action-done" kind="success" message={actionDone} />}
          {exportTruncated && (
            <AxisAlert data-testid="table-export-truncated" kind="warning" message={t('shell.table.exportTruncated')} />
          )}
          {importing && (
            <ImportDialog
              importsPath={importsPath(path)}
              fields={widget.entity?.fields ?? []}
              onClose={() => setImporting(false)}
              onCommitted={() => {
                setImporting(false)
                setActionError(null)
                setActionDone(t('shell.table.imported'))
                setReloads((count) => count + 1)
              }}
            />
          )}
          {confirming !== null && (
            <Modal
              open
              width={size.dialog.small}
              title={t('shell.table.deleteConfirm')}
              footer={
                <DialogFooter
                  destructive
                  finishText={t('shell.table.delete')}
                  cancelText={t('shell.form.cancel')}
                  finishing={deleting}
                  onFinish={() => void runDelete()}
                  onCancel={() => setConfirming(null)}
                />
              }
              onCancel={() => setConfirming(null)}
            />
          )}
        </>
      }
      failure={
        failed ? (
          <AxisAlert data-testid="records-error" kind="error" message={t('shell.table.loadFailed')} />
        ) : undefined
      }
    />
  )
}
