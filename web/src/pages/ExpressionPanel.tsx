import { SearchOutlined } from '@ant-design/icons'
import { Flex, Input, Tooltip } from 'antd'
import { useContext, useMemo, useState } from 'react'
import { FieldHelp } from '../platform/AxisField'
import { EmptyState } from '../platform/EmptyState'
import type { ExpressionScope, StudioNames } from '../platform/studio'
import { labelText } from '../platform/studioNames'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { useNarrowWidth } from '../platform/useNarrowWidth'
import { PlatformContext } from './context'
import { expressionOperators } from './expressionOperators'
import type { EntryKind, PanelEntry } from './expressionPanelEntries'
import { displayType, rankEntries, signatureOf } from './expressionPanelEntries'
import type { ScopeOption } from './expressionScope'

const columnKinds = ['data', 'function'] as const satisfies readonly EntryKind[]

/** Proposed (#5032): platform text keys to add/update for the Data column, column help lines, sub-groups, search and tooltip example label. */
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

function entryKey(entry: PanelEntry): string {
  return `${entry.kind}:${entry.name}`
}

/**
 * The operators/values link strip, data (fields, parameters and event payload) and functions that the place of an
 * expression allows, with one in-place search over Data and Functions.
 * Proposed (#5032): show an always-available link-style operator & value strip above Search and two spacious columns
 * (Data | Functions) filtered in place by Search, with clean expression types and hover/focus tooltips.
 */
export function ExpressionPanel({
  scope,
  rules,
  names,
  onPick,
}: {
  scope: ExpressionScope | null
  rules: ScopeOption[]
  names: StudioNames | null | undefined
  onPick: (text: string, cursorInside: boolean) => void
}) {
  const t = useText()
  const { colour, spacing } = useDesignTokens()
  const narrow = useNarrowWidth()
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const [search, setSearch] = useState('')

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

  const searching = search.trim() !== ''
  const operatorEntries = useMemo(() => entries.filter((entry) => entry.kind === 'operator'), [entries])
  const columnEntries = useMemo(() => {
    const byKind = {
      data: entries.filter((entry) => entry.kind === 'data'),
      function: entries.filter((entry) => entry.kind === 'function'),
    }
    return searching
      ? {
          data: rankEntries(byKind.data, search),
          function: rankEntries(byKind.function, search),
        }
      : byKind
  }, [entries, searching, search])

  const totalMatches = columnEntries.data.length + columnEntries.function.length
  const searchLabel = uiLabel(locale, 'Search data and functions', 'Tìm dữ liệu và hàm')

  return (
    <Flex vertical gap={spacing.md}>
      <OperatorStrip
        label={kindLabel('operator', locale, t)}
        entries={operatorEntries}
        locale={locale}
        narrow={narrow}
        onPick={onPick}
      />
      <div style={{ borderTop: `1px solid ${colour.borderSubtle}`, paddingTop: spacing.md }}>
        <Flex vertical gap={spacing.md}>
          <Input
            allowClear
            prefix={<SearchOutlined style={{ color: colour.textMuted }} />}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={searchLabel}
            placeholder={searchLabel}
          />
          {searching && totalMatches === 0 ? (
            <EmptyState text={t('shell.studio.expression.noMatch')} />
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: narrow ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))',
                gap: spacing.lg,
                alignItems: 'start',
              }}
            >
              {columnKinds.map((kind, columnIndex) => {
                const title = kindLabel(kind, locale, t)
                const list = columnEntries[kind]
                const groups = groupEntries(kind, list, locale)
                const showSubGroups = !searching && (kind === 'function' || groups.length > 1)
                return (
                  <section
                    key={kind}
                    style={{
                      minWidth: 0,
                      ...(!narrow && columnIndex > 0
                        ? { borderLeft: `1px solid ${colour.borderSubtle}`, paddingLeft: spacing.lg }
                        : undefined),
                    }}
                  >
                    {/* Proposed (#5032): match Axis's group-label + FieldHelp scale (`14px / 22px` medium muted + `12px / 20px` muted help). */}
                    <div style={{ marginBottom: spacing.xs }}>
                      <div style={{ fontSize: 14, lineHeight: '22px', fontWeight: 500, color: colour.textMuted }}>
                        {title}
                      </div>
                      <FieldHelp>{uiLabel(locale, kindHelpTexts[kind].en, kindHelpTexts[kind].vi)}</FieldHelp>
                    </div>
                    {list.length === 0 ? (
                      <EmptyState text={t('shell.studio.expression.noMatch')} />
                    ) : showSubGroups ? (
                      <GroupedEntryList label={title} groups={groups} locale={locale} onPick={onPick} />
                    ) : (
                      <EntryList label={title} entries={list} locale={locale} onPick={onPick} />
                    )}
                  </section>
                )
              })}
            </div>
          )}
        </Flex>
      </div>
    </Flex>
  )
}

function OperatorStrip({
  label,
  entries,
  locale,
  narrow,
  onPick,
}: {
  label: string
  entries: readonly PanelEntry[]
  locale: string
  narrow: boolean
  onPick: (text: string, cursorInside: boolean) => void
}) {
  const { colour, radius, spacing, type } = useDesignTokens()
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [focusedKey, setFocusedKey] = useState<string | null>(null)

  if (entries.length === 0) {
    return null
  }

  const groups = groupEntries('operator', entries, locale)
  const rows = [
    groups.filter((group) => group.key === 'compare' || group.key === 'math'),
    groups.filter((group) => group.key === 'logic' || group.key === 'value'),
  ].filter((row) => row.length > 0)

  return (
    /* Proposed (#5032): compact 2-line Operator & Value link strip with inline group labels and hairline dividers. */
    <div role="region" aria-label={label}>
      <Flex vertical gap={spacing.xs}>
        {rows.map((row, rowIndex) => (
          <Flex key={rowIndex} wrap style={{ columnGap: spacing.md, rowGap: spacing.xs }} align="center">
            {row.map((group, groupIndex) => (
              <Flex
                key={group.key}
                wrap
                gap={4}
                align="center"
                role="group"
                aria-label={group.label}
                style={
                  !narrow && groupIndex > 0
                    ? { borderLeft: `1px solid ${colour.borderSubtle}`, paddingLeft: spacing.md }
                    : undefined
                }
              >
                <span
                  style={{
                    fontSize: 12,
                    lineHeight: '20px',
                    fontWeight: 500,
                    color: colour.textMuted,
                    marginRight: 2,
                  }}
                >
                  {group.label}
                </span>
                {group.entries.map((entry) => {
                  const key = entryKey(entry)
                  const hovered = key === hoveredKey
                  const focused = key === focusedKey
                  const tooltip = entryTooltip(entry, locale)
                  const button = (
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
                        padding: '1px 5px',
                        border: 0,
                        borderRadius: radius.base,
                        backgroundColor: hovered ? colour.fillSubtle : 'transparent',
                        color: colour.primaryText,
                        fontFamily: type.codeFontFamily,
                        fontSize: 13,
                        lineHeight: '20px',
                        textDecoration: hovered ? 'underline' : 'none',
                        cursor: 'pointer',
                        outline: focused ? `2px solid ${colour.focusRing}` : 'none',
                        outlineOffset: 1,
                      }}
                    >
                      {entry.name}
                    </button>
                  )
                  return tooltip ? (
                    <Tooltip
                      key={key}
                      title={tooltip}
                      trigger={['hover', 'focus']}
                      placement="top"
                      styles={{ root: { maxWidth: 360 } }}
                    >
                      {button}
                    </Tooltip>
                  ) : (
                    <span key={key}>{button}</span>
                  )
                })}
              </Flex>
            ))}
          </Flex>
        ))}
      </Flex>
    </div>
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
          {/* Proposed (#5032): quiet sub-group label shared across Data and Functions. */}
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
          <EntryList label={group.label} entries={group.entries} locale={locale} onPick={onPick} />
        </li>
      ))}
    </ul>
  )
}

function EntryList({
  label,
  entries,
  locale,
  onPick,
}: {
  label: string
  entries: PanelEntry[]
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
      }}
    >
      {entries.map((entry, index) => {
        const key = entryKey(entry)
        const hovered = key === hoveredKey
        const focused = key === focusedKey
        const subtitle = entry.description
        const tooltip = entryTooltip(entry, locale)
        /* Proposed (#5032): show the clean expression type right-aligned without a leading arrow on the row. */
        const typeText = displayType(entry.valueType)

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
            <Flex justify="space-between" align="baseline" gap={spacing.xs} style={{ minWidth: 0 }}>
              <code
                style={{
                  fontFamily: type.codeFontFamily,
                  color: colour.text,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {entry.name}
              </code>
              {typeText && (
                <code
                  style={{
                    fontFamily: type.codeFontFamily,
                    fontSize: 12,
                    lineHeight: '18px',
                    color: colour.textMuted,
                    flexShrink: 0,
                  }}
                >
                  {typeText}
                </code>
              )}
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

function entryTooltip(entry: PanelEntry, locale: string) {
  if (entry.kind === 'data') {
    return null
  }
  const hasExtra = Boolean(entry.signature || entry.example || entry.description)
  if (!hasExtra) {
    return null
  }
  const returnType = displayType(entry.valueType)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {entry.signature && (
        <div style={{ fontWeight: 600 }}>
          <code>
            {entry.signature}
            {returnType ? ` → ${returnType}` : ''}
          </code>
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
