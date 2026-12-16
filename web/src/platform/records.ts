import { apiFetch } from './api'
import { quotaRefusalTitle } from './quota'

/**
 * A value of a record as the SPA holds it. Integers and decimals keep their JSON source text, so
 * they are strings.
 */
export type RecordValue = string | boolean | FileValue | null

/** The stored file of a file field. `size` is the source text of the number, as every number of a record is. */
export interface FileValue {
  id: string
  name: string
  mediaType: string
  size: string
}

/** Whether a record value is a file field's stored file. */
export function isFileValue(value: unknown): value is FileValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'id' in value && 'name' in value
}

/** One row of a child collection: its child fields' values. */
export type RecordRow = Record<string, RecordValue>

/** The labels of the reference fields of one child row, by field name. */
export type RowLabels = Record<string, string>

/** A value of a record field. A child collection holds its rows in order, and a references field its ids in order. */
export type FieldValue = RecordValue | RecordRow[] | string[]

/**
 * A field's label: a reference's text, a child collection's labels of each row in row order, or a
 * references field's label of each id in order, where `null` is a label the user may not read.
 */
export type FieldLabel = string | RowLabels[] | (string | null)[]

/** One record of the record API. `version` is record metadata, so it is a number. */
export interface RecordItem {
  id: string
  version: number
  /** When the record was last changed, a system field the server leaves out when the user may not read the record. */
  updatedAt?: string | null
  /** The actor of the last change: a user id, a service account id or `system`. Left out like `updatedAt`. */
  updatedBy?: string | null
  values: Record<string, FieldValue>
  /** A reference field's label, the labels of a references field's ids, and for a child collection with references the labels of each row, in row order. */
  labels: Record<string, FieldLabel>
}

/** One page of records of the record API. */
export interface RecordPage {
  items: RecordItem[]
  page: number
  pageSize: number
  totalCount: number
}

// The reviver context of "JSON.parse source text access" is not in the TypeScript lib yet.
type SourceContext = { source?: string }
type SourceReviver = (key: string, value: unknown, context?: SourceContext) => unknown

/**
 * Parses a record API response and turns every JSON number into its source text, so a decimal
 * such as `1250.50` keeps its digits. The `String(value)` fallback serves browsers without
 * source text access.
 */
export function parseRecordJson<T>(text: string): T {
  const parse = JSON.parse as (text: string, reviver: SourceReviver) => T
  return parse(text, (_key, value, context) => (typeof value === 'number' ? (context?.source ?? String(value)) : value))
}

/** A 400 answer to a records or rows request. `errors` maps a query parameter name to its messages. */
export class RecordQueryProblem extends Error {
  readonly errors: Record<string, string[]>

  constructor(errors: Record<string, string[]>) {
    super('The records request was rejected.')
    this.name = 'RecordQueryProblem'
    this.errors = errors
  }
}

/**
 * Loads one page of records. `query` holds the record API's `page`, `pageSize` and `sort`, and a
 * data source's parameter values. A 400 throws a {@link RecordQueryProblem}.
 */
export async function fetchRecords(recordsPath: string, query: string, signal?: AbortSignal): Promise<RecordPage> {
  const response = await apiFetch(`${recordsPath}${query ? `?${query}` : ''}`, { signal })
  if (response.status === 400) {
    const problem = JSON.parse(await response.text()) as { errors?: Record<string, string[]> }
    throw new RecordQueryProblem(problem.errors ?? {})
  }
  if (!response.ok) {
    throw new Error(`Loading the records of '${recordsPath}' failed with status ${response.status}.`)
  }
  // The reviver turned the metadata numbers into strings too. Only `values` keep the source text.
  const body = parseRecordJson<{
    items: (Omit<RecordItem, 'version'> & { version: string })[]
    page: string
    pageSize: string
    totalCount: string
  }>(await response.text())
  return {
    items: body.items.map((item) => ({ ...item, version: Number(item.version) })),
    page: Number(body.page),
    pageSize: Number(body.pageSize),
    totalCount: Number(body.totalCount),
  }
}

/**
 * A 400 or 409 problem of the record API, or a quota refusal of a 403, which has no `errors`. `errors` maps a JSON Pointer
 * into the body to its messages.
 */
export interface RecordProblem {
  status: number
  title: string
  errors: Record<string, string[]>
}

/** The outcome of a create or update: the saved record, or the problem the server reported. */
export type SaveResult = { ok: true; record: RecordItem } | { ok: false; problem: RecordProblem }

function parseRecord(text: string): RecordItem {
  // The reviver turned `version` into a string too. Only `values` keep the source text.
  const record = parseRecordJson<Omit<RecordItem, 'version'> & { version: string }>(text)
  return { ...record, version: Number(record.version) }
}

/** Loads one record, or returns `null` when the entity has no record with the id. */
export async function fetchRecord(recordsPath: string, id: string, signal?: AbortSignal): Promise<RecordItem | null> {
  const response = await apiFetch(`${recordsPath}/${id}`, { signal })
  if (response.status === 404) {
    return null
  }
  if (!response.ok) {
    throw new Error(`Loading the record '${id}' of '${recordsPath}' failed with status ${response.status}.`)
  }
  return parseRecord(await response.text())
}

/**
 * Deletes one record and returns the response status: 204 when it is deleted, and for example 403,
 * 404 or 409 when it is refused. A network error throws.
 */
export async function deleteRecord(recordsPath: string, id: string, signal?: AbortSignal): Promise<number> {
  const response = await apiFetch(`${recordsPath}/${id}`, { method: 'DELETE', signal })
  return response.status
}

/**
 * Creates a record when `id` is `null`, and updates the record otherwise. `body` is the prepared
 * body text, so number text reaches the server unchanged. With `form`, the request names that form
 * in `?form=`, so the server also enforces the form's `requiredWhen`. A 400 or 409, and a 403 for a
 * tenant refusal (past a quota or while the tenant is read-only, see
 * docs/reference/subscriptions.md#the-read-only-tenant), come back as the problem; any other failure throws.
 */
export async function saveRecord(
  recordsPath: string,
  id: string | null,
  body: string,
  form?: string,
  signal?: AbortSignal,
): Promise<SaveResult> {
  const path = id === null ? recordsPath : `${recordsPath}/${id}`
  const response = await apiFetch(form === undefined ? path : `${path}?form=${encodeURIComponent(form)}`, {
    method: id === null ? 'POST' : 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body,
    signal,
  })
  if (response.status === 200 || response.status === 201) {
    return { ok: true, record: parseRecord(await response.text()) }
  }
  if (response.status === 400 || response.status === 409) {
    const problem = JSON.parse(await response.text()) as Partial<RecordProblem>
    return {
      ok: false,
      problem: { status: response.status, title: problem.title ?? '', errors: problem.errors ?? {} },
    }
  }
  const title = await quotaRefusalTitle(response)
  if (title !== null) {
    return { ok: false, problem: { status: 403, title, errors: {} } }
  }
  throw new Error(`Saving a record of '${recordsPath}' failed with status ${response.status}.`)
}

/**
 * One audit record of a record's history. `actorName` is the display name in the actor's user
 * profile, else the one stored with the audit record, else `null`. It is always `null` for `system` and `anonymous`.
 * `details` depends on the action and never holds a field value. `inspectPath` is the detail path of
 * the process instance that wrote the entry, or `null` when the signed-in user may not inspect its
 * process or it has no instance. The server decides.
 */
export interface HistoryItem {
  id: string
  occurredAt: string
  actor: string
  actorName: string | null
  action: string
  processInstanceId: string | null
  details: Record<string, unknown>
  inspectPath: string | null
}

/** One page of a record's history, newest first. */
export interface HistoryPage {
  items: HistoryItem[]
  page: number
  pageSize: number
  totalCount: number
}

/** The number of history entries on one page. */
export const historyPageSize = 20

/** Loads one page of a record's history. Any answer but a `200` throws. */
export async function fetchHistory(
  recordsPath: string,
  id: string,
  page: number,
  signal?: AbortSignal,
): Promise<HistoryPage> {
  const response = await apiFetch(`${recordsPath}/${id}/history?page=${page}&pageSize=${historyPageSize}`, { signal })
  if (!response.ok) {
    throw new Error(`Loading the history of '${id}' of '${recordsPath}' failed with status ${response.status}.`)
  }
  // The history holds no field values, so plain numbers are safe.
  return JSON.parse(await response.text()) as HistoryPage
}
