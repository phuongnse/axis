import { Checkbox, Flex, Input, Tooltip, Typography } from 'antd'
import { useContext, useMemo, useState } from 'react'
import { FieldHelp } from '../platform/AxisField'
import { EmptyState } from '../platform/EmptyState'
import { StatusTag } from '../platform/StatusTag'
import type { ExpressionScope, StudioNames } from '../platform/studio'
import { labelText } from '../platform/studioNames'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { useNarrowWidth } from '../platform/useNarrowWidth'
import { PlatformContext } from './context'
import { fitsOperandType, panelFilterAt } from './expressionCompletion'
import { expressionOperators } from './expressionOperators'
import type { EntryKind, PanelEntry } from './expressionPanelEntries'
import { rankEntries, signatureOf } from './expressionPanelEntries'
import type { ScopeOption } from './expressionScope'

const kinds: readonly EntryKind[] = ['data', 'operator', 'function']

/** Proposed (#5032): platform text keys to add/update for the Data column, column help lines, sub-groups, cursor filter, search and tooltip example label. */
const kindHelpTexts: Record<EntryKind, { en: string; vi: string }> = {
  data: { en: 'Fields and parameters available here.', vi: 'Trường và tham số dùng được ở đây.' },
  operator: { en: 'Compare, combine or write values.', vi: 'So sánh, kết hợp hoặc viết giá trị.' },
  function: { en: 'Context, built-in functions and rules.', vi: 'Ngữ cảnh, hàm có sẵn và quy tắc.' },
}

const subGroupOrder: Record<EntryKind, readonly string[]> = {
  data: ['field', 'parameter', 'payload'],
  operator: ['compare', 'logic', 'math', 'value'],
  function: ['context', 'date', 'text', 'number', 'logic', 'aggregate', 'rule'],
}

const subGroupTexts: Record<EntryKind, Record<string, { en: string; vi: string }>> = {
  data: {
    field: { en: 'Fields', vi: 'Trường' },
    parameter: { en: 'Parameters', vi: 'Tham số' },
    payload: { en: 'Event', vi: 'Sự kiện' },
  },
  operator: {
    compare: { en: 'Compare', vi: 'So sánh' },
    logic: { en: 'Logic', vi: 'Logic' },
    math: { en: 'Math', vi: 'Tính toán' },
    value: { en: 'Values', vi: 'Giá trị' },
  },
  function: {
    context: { en: 'Context', vi: 'Ngữ cảnh' },
    date: { en: 'Date & time', vi: 'Ngày giờ' },
    text: { en: 'Text', vi: 'Văn bản' },
    number: { en: 'Number', vi: 'Số' },
    logic: { en: 'Logic', vi: 'Logic' },
    aggregate: { en: 'List', vi: 'Danh sách' },
    rule: { en: 'Rules', vi: 'Quy tắc' },
  },
}

function uiLabel(locale: string, en: string, vi: string): string {
  return locale.startsWith('vi') ? vi : en
}

function kindLabel(kind: EntryKind, locale: string, t: (key: string) => string): string {
  if (kind === 'data') {
    return uiLabel(locale, 'Data', 'Dữ liệu')
  }
  return t(kind === 'operator' ? 'shell.studio.expression.operators' : 'shell.studio.expression.functions')
}

/** Proposed (#5032): format a scope type name using `shell.studio.expression.type.<type>` when known. */
function typeLabel(type: string | null | undefined, t: (key: string) => string): string | null {
  if (!type) {
    return null
  }
  const key = `shell.studio.expression.type.${type}`
  const translated = t(key)
  return translated === key ? type : translated
}

function entryKey(entry: PanelEntry): string {
  return `${entry.kind}:${entry.name}`
}

/**
 * The data (fields, parameters and event payload), operators and functions that the place of an expression allows,
 * with one search over all three and optional filtering by what fits at the cursor.
 * Proposed (#5032): show Data, Operators and Functions side by side in three categorized columns with group help lines,
 * cursor-aware filtering, straight-edged flush click-to-insert rows, and hover/focus tooltips.
 */
export function ExpressionPanel({
  scope,
  rules,
  names,
  options = [],
  beforeCursor,
  onPick,
}: {
  scope: ExpressionScope | null
  rules: ScopeOption[]
  names: StudioNames | null | undefined
  options?: ScopeOption[]
  beforeCursor?: string
  onPick: (text: string, cursorInside: boolean) => void
}) {
  const t = useText()
  const { colour, spacing } = useDesignTokens()
  const narrow = useNarrowWidth()
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const [search, setSearch] = useState('')
  const [fitToCursor, setFitToCursor] = useState(true)

  const entries: PanelEntry[] = useMemo(
    () => [
      ...(scope?.fields ?? []).map((field): PanelEntry => {
        const label = (names ? labelText(names, field.labelKey, locale) : undefined) ?? ''
        return {
          kind: 'data',
          name: field.name,
          insert: field.name,
          cursorInside: false,
          label,
          valueType: field.type,
          description: label,
          group: field.group ?? 'field',
        }
      }),
      ...expressionOperators.map((item): PanelEntry => ({
        kind: 'operator',
        id: item.id,
        name: item.name,
        insert: item.insert,
        cursorInside: item.cursorInside,
        description: t(`shell.studio.expression.op.${item.id}`),
        example: item.example,
        group: item.group,
      })),
      ...(scope?.functions ?? []).map((item): PanelEntry => ({
        kind: 'function',
        name: `${item.name}()`,
        insert: `${item.name}()`,
        cursorInside: item.parameters.length > 0,
        signature: signatureOf(item.name, item.parameters),
        valueType: item.result,
        description: item.description,
        example: item.example,
        group: item.group,
      })),
      ...rules.map((rule): PanelEntry => ({
        kind: 'function',
        name: rule.label,
        insert: rule.label,
        cursorInside: true,
        signature: rule.label,
        valueType: rule.valueType,
        description: '',
        group: 'rule',
      })),
    ],
    [scope, rules, names, locale, t],
  )

  const cursorFilter = useMemo(
    () =>
      fitToCursor && beforeCursor !== undefined
        ? panelFilterAt(beforeCursor, options, scope)
        : { kind: 'all' as const },
    [fitToCursor, beforeCursor, options, scope],
  )

  const visibleByKind = useMemo(() => {
    const filterOperand = (entry: PanelEntry) => {
      if (cursorFilter.kind === 'operators' || cursorFilter.kind === 'enum') {
        return false
      }
      if (cursorFilter.kind === 'names') {
        return fitsOperandType(entry.valueType, cursorFilter.strictType)
      }
      return true
    }

    const dataEntries = entries.filter((entry) => entry.kind === 'data' && filterOperand(entry))
    const functionEntries = entries.filter((entry) => entry.kind === 'function' && filterOperand(entry))

    let operatorEntries: PanelEntry[]
    if (cursorFilter.kind === 'enum') {
      operatorEntries = cursorFilter.values.map((value) => ({
        kind: 'operator',
        name: `'${value}'`,
        insert: `${value.replaceAll("'", "''")}'`,
        cursorInside: false,
        description: uiLabel(locale, 'Enum value', 'Giá trị lựa chọn'),
        group: 'value',
      }))
    } else if (cursorFilter.kind === 'operators' || cursorFilter.kind === 'names') {
      operatorEntries = entries.filter(
        (entry) => entry.kind === 'operator' && entry.id !== undefined && cursorFilter.operatorIds.has(entry.id),
      )
    } else {
      operatorEntries = entries.filter((entry) => entry.kind === 'operator')
    }

    return {
      data: dataEntries,
      operator: operatorEntries,
      function: functionEntries,
    } satisfies Record<EntryKind, PanelEntry[]>
  }, [entries, cursorFilter, locale])

  const emptyHintFor = (kind: EntryKind): string => {
    if (cursorFilter.kind === 'operators') {
      return uiLabel(locale, 'Choose an operator next.', 'Chọn toán tử tiếp theo.')
    }
    if (cursorFilter.kind === 'enum') {
      return uiLabel(locale, 'Choose a value from the list.', 'Chọn một giá trị trong danh sách.')
    }
    if (cursorFilter.kind === 'names' && kind !== 'operator') {
      return uiLabel(locale, 'No items match this type.', 'Không có mục phù hợp với kiểu này.')
    }
    return t('shell.studio.expression.noMatch')
  }

  const searching = search.trim() !== ''
  const searchResults = useMemo(() => (searching ? rankEntries(entries, search) : []), [entries, searching, search])
  const searchLabel = uiLabel(locale, 'Search data, operators and functions', 'Tìm dữ liệu, toán tử và hàm')

  return (
    <Flex vertical gap={spacing.md}>
      <Flex gap={spacing.sm} align="center" wrap>
        <Input
          allowClear
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label={searchLabel}
          placeholder={searchLabel}
          style={{ flex: 1, minWidth: 200 }}
        />
        {beforeCursor !== undefined || options.length > 0 ? (
          /* Proposed (#5032): let the author toggle cursor-aware filtering on or off beside Search. */
          <Checkbox checked={fitToCursor} onChange={(event) => setFitToCursor(event.target.checked)}>
            {uiLabel(locale, 'Fits at cursor', 'Phù hợp tại con trỏ')}
          </Checkbox>
        ) : null}
      </Flex>
      {searching ? (
        <EntryList
          label={searchLabel}
          entries={searchResults}
          tagged
          columns={narrow ? 1 : 2}
          locale={locale}
          onPick={onPick}
        />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: narrow ? 'minmax(0, 1fr)' : 'repeat(3, minmax(0, 1fr))',
            gap: spacing.md,
            alignItems: 'start',
          }}
        >
          {kinds.map((kind) => {
            const title = kindLabel(kind, locale, t)
            const kindEntries = visibleByKind[kind]
            const groups = groupEntries(kind, kindEntries, locale)
            return (
              <section key={kind} style={{ minWidth: 0 }}>
                {/* Proposed (#5032): match Axis's group-label + FieldHelp scale (`14px / 22px` medium muted + `12px / 20px` muted help). */}
                <div style={{ marginBottom: spacing.xs }}>
                  <div style={{ fontSize: 14, lineHeight: '22px', fontWeight: 500, color: colour.textMuted }}>
                    {title}
                  </div>
                  <FieldHelp>{uiLabel(locale, kindHelpTexts[kind].en, kindHelpTexts[kind].vi)}</FieldHelp>
                </div>
                {groups.length === 0 ? (
                  <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12, lineHeight: '20px' }}>
                    {emptyHintFor(kind)}
                  </Typography.Text>
                ) : (
                  <GroupedEntryList label={title} groups={groups} locale={locale} onPick={onPick} />
                )}
              </section>
            )
          })}
        </div>
      )}
    </Flex>
  )
}

function groupEntries(kind: EntryKind, entries: readonly PanelEntry[], locale: string) {
  const buckets = new Map<string, PanelEntry[]>()
  for (const entry of entries) {
    const key = entry.group ?? 'other'
    const bucket = buckets.get(key)
    if (bucket) {
      bucket.push(entry)
    } else {
      buckets.set(key, [entry])
    }
  }
  const order = subGroupOrder[kind]
  const orderedKeys = [
    ...order.filter((key) => buckets.has(key)),
    ...[...buckets.keys()].filter((key) => !order.includes(key)),
  ]
  const texts = subGroupTexts[kind]
  return orderedKeys.map((key) => ({
    key,
    label: texts[key] ? uiLabel(locale, texts[key].en, texts[key].vi) : key,
    entries: buckets.get(key)!,
  }))
}

function GroupedEntryList({
  label,
  groups,
  locale,
  onPick,
}: {
  label: string
  groups: { key: string; label: string; entries: PanelEntry[] }[]
  locale: string
  onPick: (text: string, cursorInside: boolean) => void
}) {
  const { colour, spacing } = useDesignTokens()
  return (
    <ul aria-label={label} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {groups.map((group, index) => (
        <li key={group.key} style={{ marginTop: index > 0 ? spacing.sm : 0 }}>
          {/* Proposed (#5032): quiet sub-group label shared across Data, Operators and Functions. */}
          <div
            style={{
              fontSize: 12,
              lineHeight: '18px',
              fontWeight: 600,
              color: colour.textMuted,
              marginBottom: 2,
            }}
          >
            {group.label}
          </div>
          <EntryList label={group.label} entries={group.entries} columns={1} locale={locale} onPick={onPick} />
        </li>
      ))}
    </ul>
  )
}

function EntryList({
  label,
  entries,
  tagged = false,
  columns,
  locale,
  onPick,
}: {
  label: string
  entries: PanelEntry[]
  /** Tags each entry with the word of its group, for a list that mixes the three. */
  tagged?: boolean
  columns: 1 | 2
  locale: string
  onPick: (text: string, cursorInside: boolean) => void
}) {
  const t = useText()
  const { colour, spacing, type } = useDesignTokens()
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [focusedKey, setFocusedKey] = useState<string | null>(null)

  if (entries.length === 0) {
    return <EmptyState text={t('shell.studio.expression.noMatch')} />
  }

  return (
    <ul
      aria-label={label}
      style={{
        listStyle: 'none',
        margin: 0,
        padding: 0,
        ...(columns > 1
          ? {
              display: 'grid',
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              columnGap: spacing.md,
            }
          : undefined),
      }}
    >
      {entries.map((entry, index) => {
        const key = entryKey(entry)
        const hovered = key === hoveredKey
        const focused = key === focusedKey
        const resolvedType = typeLabel(entry.valueType, t)
        const subtitle = entry.description
        const tooltip = entryTooltip(entry, resolvedType, locale, t)

        const tile = (
          /* Proposed (#5032): straight-edged flush click-to-insert row in IBM Plex Mono 400; focus ring only on `:focus-visible`. */
          <button
            type="button"
            aria-label={entry.name}
            onMouseEnter={() => setHoveredKey(key)}
            onMouseLeave={() => setHoveredKey((current) => (current === key ? null : current))}
            onFocus={(event) => {
              if (event.currentTarget.matches(':focus-visible')) {
                setFocusedKey(key)
              }
            }}
            onBlur={() => setFocusedKey((current) => (current === key ? null : current))}
            onClick={() => onPick(entry.insert, entry.cursorInside)}
            style={{
              display: 'block',
              width: '100%',
              padding: `6px ${spacing.xs}px`,
              border: 0,
              borderRadius: 0,
              backgroundColor: hovered ? colour.fillSubtle : 'transparent',
              color: colour.text,
              font: 'inherit',
              textAlign: 'start',
              cursor: 'pointer',
              outline: focused ? `2px solid ${colour.focusRing}` : 'none',
              outlineOffset: -2,
            }}
          >
            <Flex gap={spacing.xs} align="center" style={{ minWidth: 0 }}>
              <code style={{ fontFamily: type.codeFontFamily, color: colour.text }}>{entry.name}</code>
              {tagged && <StatusTag tone="neutral">{kindLabel(entry.kind, locale, t)}</StatusTag>}
            </Flex>
            {subtitle && (
              <div
                style={{
                  fontSize: 12,
                  lineHeight: '18px',
                  color: colour.textMuted,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {subtitle}
              </div>
            )}
          </button>
        )

        return (
          <li
            key={`${key}:${index}`}
            style={{
              minWidth: 0,
              borderBottom: `1px solid ${colour.borderSubtle}`,
            }}
          >
            {tooltip ? (
              <Tooltip
                title={tooltip}
                trigger={['hover', 'focus']}
                placement="top"
                styles={{ root: { maxWidth: 360 } }}
              >
                {tile}
              </Tooltip>
            ) : (
              tile
            )}
          </li>
        )
      })}
    </ul>
  )
}

function entryTooltip(entry: PanelEntry, resolvedType: string | null, locale: string, t: (key: string) => string) {
  if (entry.kind === 'data') {
    return null
  }
  const hasExtra = Boolean(entry.signature || entry.example || entry.description)
  if (!hasExtra) {
    return null
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {entry.signature && (
        <div style={{ fontWeight: 600 }}>
          <code>{entry.signature}</code>
          {resolvedType ? ` — ${t('shell.studio.expression.gives').replace('{type}', resolvedType)}` : ''}
        </div>
      )}
      {entry.description && <div>{entry.description}</div>}
      {entry.example !== undefined && (
        <div>
          {uiLabel(locale, 'Example:', 'Ví dụ:')} <code>{entry.example}</code>
        </div>
      )}
    </div>
  )
}
