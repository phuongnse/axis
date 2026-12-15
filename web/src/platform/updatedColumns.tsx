import type { AxisColumn } from './AxisTable'
import { EventTime } from './EventTime'
import { PersonName } from './PersonName'
import { localDay } from './tableFilterModel'

/** Who last updated a row: a person identity rendered through `PersonName`, a plain display name, or `null`. */
export type UpdatedByValue = string | { id: string; name: string } | null | undefined

function actorName(actor: UpdatedByValue): string | null {
  if (!actor) {
    return null
  }
  const raw = typeof actor === 'string' ? actor : actor.name
  const trimmed = raw.trim()
  return trimmed === '' ? null : trimmed
}

/**
 * Builds the `Updated` and `Updated by` columns that end every table holding editable or managed rows before its row
 * actions, see docs/reference/tables.md#tables.
 *
 * Proposed (#5820) classification rule for any `<AxisTable>`:
 * 1. Shared editable/managed rows (`Updated` + `Updated by`, pass `by`): records, definitions, users, tenants,
 *    packages, runners, connected apps, host requests — any independent row edited, toggled, approved, or revoked by
 *    more than one actor (or over time by administrators).
 * 2. Personal configured rows (`Updated` only, omit `by`): independent per-row items owned solely by the signed-in
 *    person under `/account` (`AccountSecrets`, `AccountAi`).
 * 3. Exempt (do not add `updatedColumns`): append-only logs/histories/jobs/dead letters & immutable releases/requests;
 *    immutable enrolled credentials (`AccountPage` authenticators), runtime sessions & workflow tasks/instances
 *    (`TaskInboxWidget`); read-only rollups/usage/lookup tables; child/sub-part rows tracked under a parent resource's
 *    version; single-document preference toggle tables (`AccountNotifications`).
 */
export function updatedColumns<T>({
  t,
  at,
  atKey = 'updatedAt',
  by,
  byKey = 'updatedBy',
  viewControls = false,
  clientSide = false,
}: {
  t: (key: string) => string
  at: (row: T) => string | null | undefined
  atKey?: string
  by?: (row: T) => UpdatedByValue
  byKey?: string
  viewControls?: boolean
  clientSide?: boolean
}): AxisColumn<T>[] {
  const columns: AxisColumn<T>[] = [
    {
      key: atKey,
      kind: 'fixed',
      priority: 'low',
      title: t('shell.table.updated'),
      render: (_value, row) => {
        const value = at(row)
        return value ? <EventTime value={value} /> : null
      },
      ...(viewControls
        ? {
            sorter: true,
            ...(clientSide ? { sortValue: (row: T) => at(row) ?? null } : {}),
            filter: {
              kind: 'date' as const,
              ...(clientSide ? { value: (row: T) => localDay(at(row) ?? null) } : {}),
            },
          }
        : {}),
    },
  ]

  if (by) {
    columns.push({
      key: byKey,
      kind: 'freeText',
      priority: 'low',
      title: t('shell.table.updatedBy'),
      render: (_value, row) => {
        const actor = by(row)
        const name = actorName(actor)
        if (name === null || !actor) {
          return null
        }
        return typeof actor === 'string' ? name : <PersonName id={actor.id} name={name} />
      },
      ...(viewControls
        ? {
            sorter: true,
            ...(clientSide
              ? {
                  sortValue: (row: T) => actorName(by(row)),
                  searchText: (row: T) => actorName(by(row)) ?? '',
                }
              : {}),
            filter: {
              kind: 'text' as const,
              ...(clientSide ? { value: (row: T) => actorName(by(row)) } : {}),
            },
          }
        : {}),
    })
  }

  return columns
}
