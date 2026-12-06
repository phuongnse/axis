import type { FieldMetadata } from './site'
import { setOwn } from './ownProperty'
import { parseFilter, type FilterGroup } from './tableFilterModel'

/** The page sizes a table offers. */
export const pageSizes = [10, 20, 50, 100]

const defaultPage = 1
/** The record API's default page size. A data source declares its own. */
export const recordPageSize = 20

/** The page sizes a table offers, with its default page size among them, in ascending order. */
export function tablePageSizes(defaultPageSize: number = recordPageSize): number[] {
  return pageSizes.includes(defaultPageSize) ? pageSizes : [...pageSizes, defaultPageSize].sort((a, b) => a - b)
}

/** The column a table is sorted by. */
export interface TableSort {
  field: string
  descending: boolean
}

/** The paging, sorting, search, filter and data source parameter values of a table, as kept in the URL. */
export interface TableQuery {
  page: number
  pageSize: number
  sort: TableSort | null
  /** The data source parameter values by parameter name, in declaration order. None is empty. */
  parameters?: Record<string, string>
  /** The search text, as typed. Never empty: no search leaves it out. */
  search?: string
  /** The filter in force. Never empty: no filter leaves it out. */
  filter?: FilterGroup
  /** The keys of the shown columns in order, identifying column first. Never empty: every column in its first order leaves it out. */
  columns?: string[]
}

/** The shown keys: the first key first, then the choice's known keys in order, each once. No choice, or none known, shows every key. */
export function shownColumns(keys: readonly string[], choice?: readonly string[]): string[] {
  const known = new Set(keys)
  const kept = [...new Set((choice ?? []).filter((key) => known.has(key)))]
  return kept.length > 0 ? [keys[0], ...kept.filter((key) => key !== keys[0])] : [...keys]
}

/** The choice to keep for `shown`, or undefined when it is every key in its first order. */
export function columnsChoice(keys: readonly string[], shown: readonly string[]): string[] | undefined {
  return shown.length === keys.length && shown.every((key, index) => key === keys[index]) ? undefined : [...shown]
}

/**
 * Reads `page`, `pageSize`, `sort`, `search`, `filter`, `columns` and the values of `parameterNames` from the URL. An invalid value
 * falls back to its default: a `page` that is not a positive integer, a `pageSize` the table does
 * not offer, or a `sort` that names no field or a reference or file field. `fields` are the table's columns.
 * A repeated parameter keeps its first value, and an empty value is left out. `search` is read only
 * when the table is `searchable`, and it is not trimmed. `filter` is read only when the table is `filterable`, and
 * a `filter` that is not valid for `fields` is dropped, see docs/reference/record-api.md#paging-and-sorting.
 * `columns` is read only when the table has the `columnsControl`, with the first field first and unknown or repeated
 * names dropped, see docs/reference/tables.md#tables. A `prefix` goes before every name in the URL, so a
 * second table on a page keeps its view under names of its own, and the other names are never read.
 */
export function parseTableQuery(
  params: URLSearchParams,
  fields: readonly Pick<FieldMetadata, 'name' | 'type'>[],
  defaultPageSize: number = recordPageSize,
  parameterNames: readonly string[] = [],
  searchable = false,
  filterable = false,
  columnsControl = false,
  prefix = '',
): TableQuery {
  const parameters: Record<string, string> = {}
  for (const name of parameterNames) {
    // `get` returns the first value of a repeated parameter.
    const value = params.get(prefix + name)
    if (value) {
      setOwn(parameters, name, value)
    }
  }
  const search = searchable ? params.get(`${prefix}search`) : null
  const filterText = filterable ? params.get(`${prefix}filter`) : null
  const filter = filterText
    ? parseFilter(
        filterText,
        fields.map((field) => field.name),
      )
    : undefined
  const columnsText = columnsControl ? params.get(`${prefix}columns`) : null
  const names = fields.map((field) => field.name)
  const columns = columnsText ? columnsChoice(names, shownColumns(names, columnsText.split(','))) : undefined
  const page = params.get(`${prefix}page`)
  const pageSize = tablePageSizes(defaultPageSize).find((size) => String(size) === params.get(`${prefix}pageSize`))
  const sort = params.get(`${prefix}sort`)
  const sortField = sort?.startsWith('-') ? sort.slice(1) : sort
  const sortable = fields.some(
    (field) => field.name === sortField && field.type !== 'reference' && field.type !== 'file',
  )
  return {
    page: page !== null && /^[1-9]\d*$/.test(page) ? Number(page) : defaultPage,
    pageSize: pageSize ?? defaultPageSize,
    sort: sortField && sortable ? { field: sortField, descending: sort !== sortField } : null,
    parameters,
    ...(search ? { search } : {}),
    ...(filter ? { filter } : {}),
    ...(columns ? { columns } : {}),
  }
}

/**
 * Writes the table's parameters into a copy of the URL parameters. Other parameters stay first, as
 * they are. The data source parameter values follow, then `search`, `filter`, `page`, `pageSize`, `sort` and `columns`
 * in that order, and defaults are left out. `parameterNames`, `search`, `filter` and `columns` are removed first, so a
 * cleared value goes. `columns` is for the address only, so the record query never has it. A `prefix` goes before every
 * name written or removed, and the other names stay as they are.
 */
export function writeTableQuery(
  current: URLSearchParams,
  query: TableQuery,
  defaultPageSize: number = recordPageSize,
  parameterNames: readonly string[] = [],
  prefix = '',
): URLSearchParams {
  const next = new URLSearchParams(current)
  for (const name of parameterNames) {
    next.delete(prefix + name)
  }
  for (const name of ['search', 'filter', 'columns', 'page', 'pageSize', 'sort']) {
    next.delete(prefix + name)
  }
  for (const [name, value] of new URLSearchParams(recordQuery(query, defaultPageSize))) {
    next.append(prefix + name, value)
  }
  if (query.columns) {
    next.set(`${prefix}columns`, query.columns.join(','))
  }
  return next
}

/**
 * The entries of `current` that a hook owns, as text in address order: those named in `names`, each with the `prefix`. A
 * hook compares these, not the whole address, to see whether its part is written in canonical form, so two hooks on one
 * page never rewrite each other's keys or their order, see docs/reference/frontend.md#routing.
 */
export function ownQueryEntries(current: URLSearchParams, names: readonly string[], prefix = ''): string {
  const own = new Set(names.map((name) => prefix + name))
  return new URLSearchParams([...current].filter(([name]) => own.has(name))).toString()
}

/**
 * The entries of `current` that a table owns, as text in address order: its data source parameters and its `search`,
 * `filter`, `columns`, `page`, `pageSize` and `sort`, each with the `prefix`.
 */
export function ownEntries(current: URLSearchParams, parameterNames: readonly string[] = [], prefix = ''): string {
  return ownQueryEntries(
    current,
    [...parameterNames, 'search', 'filter', 'columns', 'page', 'pageSize', 'sort'],
    prefix,
  )
}

/**
 * The record API query for a table query: the data source parameter values, the search text, the filter as compact
 * JSON, then only the paging and sorting parameters that differ from the defaults.
 */
export function recordQuery(query: TableQuery, defaultPageSize: number = recordPageSize): string {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(query.parameters ?? {})) {
    if (value) {
      params.append(name, value)
    }
  }
  if (query.search) {
    params.set('search', query.search)
  }
  if (query.filter) {
    params.set('filter', JSON.stringify(query.filter))
  }
  if (query.page !== defaultPage) {
    params.set('page', String(query.page))
  }
  if (query.pageSize !== defaultPageSize) {
    params.set('pageSize', String(query.pageSize))
  }
  if (query.sort) {
    params.set('sort', `${query.sort.descending ? '-' : ''}${query.sort.field}`)
  }
  return params.toString()
}
