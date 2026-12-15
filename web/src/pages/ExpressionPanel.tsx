import { Flex, Input, Tooltip } from 'antd'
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
import { expressionOperators } from './expressionOperators'
import type { EntryKind, PanelEntry } from './expressionPanelEntries'
import { rankEntries, signatureOf } from './expressionPanelEntries'
import type { ScopeOption } from './expressionScope'

const kinds: readonly EntryKind[] = ['data', 'operator', 'function']

/** Proposed (#5032): platform text keys to add/update for the Data column, group help lines, search label and tooltip example label. */
const kindHelpTexts: Record<EntryKind, { en: string; vi: string }> = {
  data: {
    en: 'Fields, parameters and context available here.',
    vi: 'Các trường, tham số và ngữ cảnh dùng được ở đây.',
  },
  operator: { en: 'Compare, join or check values.', vi: 'So sánh, nối hoặc kiểm tra giá trị.' },
  function: { en: 'Built-in calculations and rules.', vi: 'Phép tính có sẵn và quy tắc.' },
}

function kindLabel(kind: EntryKind, locale: string, t: (key: string) => string): string {
  if (kind === 'data') {
    return uiLabel(locale, 'Data', 'Dữ liệu')
  }
  return t(kind === 'operator' ? 'shell.studio.expression.operators' : 'shell.studio.expression.functions')
}

function uiLabel(locale: string, en: string, vi: string): string {
  return locale.startsWith('vi') ? vi : en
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
 * The data (fields, parameters and 0-parameter context values), operators and functions that the place of an
 * expression allows, with one search over all three.
 * Proposed (#5032): show Data, Operators and Functions side by side in three columns with group help lines,
 * consistent two-line click-to-insert rows, and hover/focus tooltips for full signatures and examples.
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

  const entries: PanelEntry[] = useMemo(() => {
    const scopeFunctions = scope?.functions ?? []
    const contextFunctions = scopeFunctions.filter((item) => item.parameters.length === 0)
    const callableFunctions = scopeFunctions.filter((item) => item.parameters.length > 0)
    return [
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
        }
      }),
      ...contextFunctions.map((item): PanelEntry => ({
        kind: 'data',
        name: `${item.name}()`,
        insert: `${item.name}()`,
        cursorInside: false,
        signature: signatureOf(item.name, item.parameters),
        valueType: item.result,
        description: item.description,
        example: item.example,
      })),
      ...expressionOperators.map((item): PanelEntry => ({
        kind: 'operator',
        name: item.name,
        insert: item.insert,
        cursorInside: item.cursorInside,
        description: t(`shell.studio.expression.op.${item.id}`),
        example: item.example,
      })),
      ...callableFunctions.map((item): PanelEntry => ({
        kind: 'function',
        name: `${item.name}()`,
        insert: `${item.name}()`,
        cursorInside: true,
        signature: signatureOf(item.name, item.parameters),
        valueType: item.result,
        description: item.description,
        example: item.example,
      })),
      ...rules.map((rule): PanelEntry => ({
        kind: 'function',
        name: rule.label,
        insert: rule.label,
        cursorInside: true,
        signature: rule.label,
        description: '',
      })),
    ]
  }, [scope, rules, names, locale, t])

  const searching = search.trim() !== ''
  const searchResults = useMemo(() => (searching ? rankEntries(entries, search) : []), [entries, searching, search])
  const searchLabel = uiLabel(locale, 'Search data, operators and functions', 'Tìm dữ liệu, toán tử và hàm')

  return (
    <Flex vertical gap={spacing.md}>
      <Input
        allowClear
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        aria-label={searchLabel}
        placeholder={searchLabel}
      />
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
            return (
              <section key={kind} style={{ minWidth: 0 }}>
                {/* Proposed (#5032): match Axis's group-label + FieldHelp scale (`14px / 22px` medium muted + `12px / 20px` muted help). */}
                <div style={{ marginBottom: spacing.xs }}>
                  <div style={{ fontSize: 14, lineHeight: '22px', fontWeight: 500, color: colour.textMuted }}>
                    {title}
                  </div>
                  <FieldHelp>{uiLabel(locale, kindHelpTexts[kind].en, kindHelpTexts[kind].vi)}</FieldHelp>
                </div>
                <EntryList
                  label={title}
                  entries={entries.filter((entry) => entry.kind === kind)}
                  columns={1}
                  locale={locale}
                  onPick={onPick}
                />
              </section>
            )
          })}
        </div>
      )}
    </Flex>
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
  if (entry.kind === 'data' && !entry.signature && !entry.example) {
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
