import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router'
import type { FieldMetadata } from './site'
import { useTableChoices, type SavedTableView } from './tableChoices'
import {
  columnsChoice,
  ownEntries,
  parseTableQuery,
  recordPageSize,
  shownColumns,
  writeTableQuery,
  type TableQuery,
} from './tableQuery'

/**
 * The saved views of a table with a key, and the means to open, save, rename, overwrite and delete them, see
 * docs/reference/tables.md#tables. The writes answer whether the server took them.
 */
export interface TableSavedViews {
  views: SavedTableView[]
  /** Writes the view's search, filter and sort into the address at page 1, with a history entry. An empty part clears that part. */
  open: (view: SavedTableView) => void
  /** Saves the address's search, filter and sort under `name`. */
  save: (name: string) => Promise<boolean>
  rename: (view: SavedTableView, name: string) => Promise<boolean>
  /** Replaces the view's search, filter and sort with the address's, and keeps its name. */
  overwrite: (view: SavedTableView) => Promise<boolean>
  remove: (view: SavedTableView) => Promise<boolean>
}

/** The options of `useTableView`. Every option has a default, so a table gives only the ones it changes. */
export interface TableViewOptions {
  /** The page size when the address has none. Default `recordPageSize`. */
  pageSize?: number
  /** The names of the data source parameters the address holds. Default none. */
  parameters?: readonly string[]
  /** Whether the table reads Search from the address. Default `true`. Filter is always on. */
  search?: boolean
  /** Whether the table reads Columns from the address and keeps them. Default `true`. */
  columns?: boolean
  /** Goes before each address name, so a second table on a page keeps its view apart. Default none. */
  prefix?: string
  /** The key that keeps the table's columns and saved views on the server. Default none, so nothing is kept. */
  tableKey?: string
}

const noParameters: readonly string[] = []

/**
 * A table's view, its search, filter, columns, sort, page, page size and data source parameter values, kept in the address, see
 * docs/reference/tables.md#tables. An invalid, empty, repeated or out-of-order value, or a search the
 * table cannot make or a filter that is not valid for `fields`, is rewritten without a history entry. `setView` adds a history entry unless `replace` is set.
 * A view change keeps the scroll position, see docs/reference/frontend.md#routing.
 * Filter is always on. Search and Columns are on unless `options` turns them off, so `{ search: false }` drops the search from the address.
 * `options.prefix` goes before every address name, so a second table on a page keeps its view under names of its own.
 * `fields` and `options.parameters` must be stable between renders.
 * A table with Columns and a `tableKey` keeps the columns that Apply sets for the person on the server,
 * and Reset followed by Apply forgets them. A table opened with no `columns` in the address gets the kept columns,
 * written without a history entry. `columns` in the address wins. A table without a key keeps nothing, see
 * docs/reference/frontend.md#table-views-and-columns.
 * A table with a `tableKey` also gives `saved`, the person's saved views, once they have loaded. Opening a view reads
 * its search, filter and sort as the address is read, so a filter that names a lost field is dropped.
 */
export function useTableView(
  fields: readonly Pick<FieldMetadata, 'name' | 'type'>[],
  options: TableViewOptions = {},
): {
  view: TableQuery
  setView: (next: TableQuery, writeOptions?: { replace?: boolean }) => void
  saved: TableSavedViews | undefined
} {
  // Only these values are read below, and each dependency list names them, never `options`, which a caller builds anew on every render.
  const {
    pageSize: defaultPageSize = recordPageSize,
    parameters: parameterNames = noParameters,
    search: searchable = true,
    columns: columnsControl = true,
    prefix = '',
    tableKey,
  } = options
  const [searchParams, setSearchParams] = useSearchParams()
  const { choices, keepColumns, saveView, replaceView, deleteView } = useTableChoices(tableKey)
  const view = useMemo(
    () =>
      parseTableQuery(searchParams, fields, defaultPageSize, parameterNames, searchable, true, columnsControl, prefix),
    [searchParams, fields, defaultPageSize, parameterNames, searchable, columnsControl, prefix],
  )

  useEffect(() => {
    const canonical = writeTableQuery(searchParams, view, defaultPageSize, parameterNames, prefix)
    // Only the table's own names are compared, so a second table on the page, which writes its names last, is not
    // rewritten back and forth with this one.
    if (ownEntries(canonical, parameterNames, prefix) !== ownEntries(searchParams, parameterNames, prefix)) {
      setSearchParams(canonical, { replace: true, preventScrollReset: true })
    }
  }, [searchParams, view, defaultPageSize, parameterNames, prefix, setSearchParams])

  // The key whose kept columns are settled: written into the address, or beaten by the person's own Apply.
  const settledKey = useRef<string>(undefined)

  useEffect(() => {
    if (!columnsControl || choices === undefined || settledKey.current === tableKey) {
      return
    }
    settledKey.current = tableKey
    if (searchParams.has(`${prefix}columns`)) {
      return
    }
    const names = fields.map((field) => field.name)
    const columns = columnsChoice(names, shownColumns(names, choices.columns ?? []))
    if (columns) {
      setSearchParams(writeTableQuery(searchParams, { ...view, columns }, defaultPageSize, parameterNames, prefix), {
        replace: true,
        preventScrollReset: true,
      })
    }
  }, [
    columnsControl,
    choices,
    tableKey,
    searchParams,
    fields,
    view,
    defaultPageSize,
    parameterNames,
    prefix,
    setSearchParams,
  ])

  const setView = useCallback(
    (next: TableQuery, writeOptions?: { replace?: boolean }) => {
      if ((next.columns ?? []).join(',') !== (view.columns ?? []).join(',')) {
        settledKey.current = tableKey
        keepColumns(next.columns)
      }
      setSearchParams(writeTableQuery(searchParams, next, defaultPageSize, parameterNames, prefix), {
        ...writeOptions,
        preventScrollReset: true,
      })
    },
    [view.columns, tableKey, keepColumns, searchParams, defaultPageSize, parameterNames, prefix, setSearchParams],
  )

  const saved = useMemo<TableSavedViews | undefined>(() => {
    if (choices === undefined) {
      return undefined
    }
    // What a saved view holds of the address: its search, filter and sort, and not the columns, page size or data source values.
    const current = () => {
      const written = writeTableQuery(new URLSearchParams(), view, defaultPageSize, parameterNames, prefix)
      return {
        search: written.get(`${prefix}search`),
        filter: written.get(`${prefix}filter`),
        sort: written.get(`${prefix}sort`),
      }
    }
    return {
      views: choices.views,
      open: (opened) => {
        const params = new URLSearchParams()
        for (const [name, value] of [
          ['search', opened.search],
          ['filter', opened.filter],
          ['sort', opened.sort],
        ] as const) {
          if (value !== null) {
            params.set(prefix + name, value)
          }
        }
        const parsed = parseTableQuery(params, fields, defaultPageSize, [], searchable, true, false, prefix)
        setView({ ...view, page: 1, search: parsed.search, filter: parsed.filter, sort: parsed.sort })
      },
      save: (name) => saveView({ name, ...current() }),
      rename: (renamed, name) => replaceView({ ...renamed, name }),
      overwrite: (replaced) => replaceView({ ...replaced, ...current() }),
      remove: deleteView,
    }
  }, [
    choices,
    fields,
    view,
    defaultPageSize,
    parameterNames,
    searchable,
    prefix,
    setView,
    saveView,
    replaceView,
    deleteView,
  ])
  return { view, setView, saved }
}
