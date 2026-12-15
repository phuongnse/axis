/**
 * The Updated and Updated by columns of a table of editable or managed rows, drawn by one helper so every table shows
 * them alike. See docs/reference/tables.md#tables.
 */
import type { AxisColumn } from './AxisTable'
import { EmptyDash } from './EmptyValue'
import { EventTime } from './EventTime'
import { PersonName } from './PersonName'

/**
 * Who changed a row: a person as `{ id, name }` with a `null` name when there is no profile, a bare text such as an actor
 * kind, or `null` when nothing recorded it. `system` is the platform's own change, see docs/reference/tables.md#tables.
 */
export type UpdatedActor = { id: string; name: string | null } | string | null

export interface UpdatedColumnsOptions<T> {
  /** When the row was last changed, as an ISO time, or `null` when nothing recorded it. */
  updatedAt: (row: T) => string | null
  /** Who changed the row. Omit it for Updated alone, as on the account's own tables. */
  updatedBy?: (row: T) => UpdatedActor
  /** The column keys. The defaults are `updatedAt` and `updatedBy`. */
  keys?: { updatedAt: string; updatedBy: string }
  /** Whether the table has view controls, which add sort and filter to both columns, see docs/reference/tables.md#tables. */
  viewControls?: boolean
  /** Whether a person shows as plain words, never as `PersonName`, so the page makes no `GET /api/me` request. */
  plainActor?: boolean
}

/**
 * The plain words of an actor, for search, sort and filter: its name, else its id, `System` for `system`, else `null`.
 */
export function actorText(t: (key: string) => string, actor: UpdatedActor): string | null {
  if (actor === null) {
    return null
  }
  if (typeof actor === 'string') {
    return actor === 'system' ? t('shell.table.system') : actor
  }
  return actor.name ?? actor.id
}

/**
 * The Updated and Updated by columns that end a table of editable or managed rows, right before its row actions. Updated
 * shows through `EventTime`, and Updated by through `PersonName`, or as plain words with `plainActor`. Both columns have
 * `low` priority, so they move under the row first on a narrow screen. With `viewControls` they sort and filter, and a
 * table that holds its rows searches them. Without `updatedBy`, the result is Updated alone. See
 * docs/reference/tables.md#tables.
 */
export function updatedColumns<T>(t: (key: string) => string, options: UpdatedColumnsOptions<T>): AxisColumn<T>[] {
  const keys = options.keys ?? { updatedAt: 'updatedAt', updatedBy: 'updatedBy' }
  const { updatedAt, updatedBy } = options
  const viewControls = options.viewControls === true

  const updated: AxisColumn<T> = {
    key: keys.updatedAt,
    kind: 'fixed',
    priority: 'low',
    title: t('shell.table.updated'),
    render: (_value, row) => {
      const value = updatedAt(row)
      return value ? <EventTime value={value} /> : <EmptyDash />
    },
    ...(viewControls ? { sorter: true, sortValue: updatedAt, filter: { kind: 'date', value: updatedAt } } : {}),
  }
  if (updatedBy === undefined) {
    return [updated]
  }

  const actorOf = (row: T) => actorText(t, updatedBy(row))
  const byColumn: AxisColumn<T> = {
    key: keys.updatedBy,
    kind: 'fixed',
    priority: 'low',
    title: t('shell.table.updatedBy'),
    render: (_value, row) => {
      const actor = updatedBy(row)
      if (actor === null) {
        return <EmptyDash />
      }
      if (typeof actor === 'string') {
        return actorText(t, actor)
      }
      if (actor.name === null) {
        return actor.id
      }
      return options.plainActor ? actor.name : <PersonName id={actor.id} name={actor.name} />
    },
    ...(viewControls
      ? {
          sorter: true,
          sortValue: actorOf,
          searchText: (row: T) => actorOf(row) ?? '',
          filter: { kind: 'text', value: actorOf },
        }
      : {}),
  }
  return [updated, byColumn]
}
