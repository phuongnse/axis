import { Flex, Input, Tooltip, Typography } from 'antd'
import { useContext, useMemo, useState } from 'react'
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

const kinds: readonly EntryKind[] = ['field', 'operator', 'function']
const kindTexts: Record<EntryKind, string> = {
  field: 'shell.studio.expression.fields',
  operator: 'shell.studio.expression.operators',
  function: 'shell.studio.expression.functions',
}

/** Proposed (#5032): platform text key to add for the tooltip example label. */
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
 * The fields, operators and functions that the place of an expression allows, with one search over all three.
 * Proposed (#5032): show Fields, Operators and Functions side by side in three columns instead of tabs, with
 * click-to-insert rows and hover/focus tooltips for full signatures and examples.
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
          kind: 'field',
          name: field.name,
          insert: field.name,
          cursorInside: false,
          label,
          valueType: field.type,
          description: label,
        }
      }),
      ...expressionOperators.map((item): PanelEntry => ({
        kind: 'operator',
        name: item.name,
        insert: item.insert,
        cursorInside: item.cursorInside,
        description: t(`shell.studio.expression.op.${item.id}`),
        example: item.example,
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
      })),
      ...rules.map((rule): PanelEntry => ({
        kind: 'function',
        name: rule.label,
        insert: rule.label,
        cursorInside: true,
        signature: rule.label,
        description: '',
      })),
    ],
    [scope, rules, names, locale, t],
  )

  const searching = search.trim() !== ''
  const searchResults = useMemo(() => (searching ? rankEntries(entries, search) : []), [entries, searching, search])

  return (
    <Flex vertical gap={spacing.md}>
      <Input
        allowClear
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        aria-label={t('shell.studio.expression.search')}
        placeholder={t('shell.studio.expression.search')}
      />
      {searching ? (
        <EntryList
          label={t('shell.studio.expression.search')}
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
          {kinds.map((kind) => (
            <section key={kind} style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: 12,
                  lineHeight: '20px',
                  fontWeight: 600,
                  color: colour.textMuted,
                  marginBottom: spacing.xs,
                }}
              >
                {t(kindTexts[kind])}
              </div>
              <EntryList
                label={t(kindTexts[kind])}
                entries={entries.filter((entry) => entry.kind === kind)}
                columns={kind === 'operator' ? 2 : 1}
                compactGrid={kind === 'operator'}
                locale={locale}
                onPick={onPick}
              />
            </section>
          ))}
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
  compactGrid = false,
  locale,
  onPick,
}: {
  label: string
  entries: PanelEntry[]
  /** Tags each entry with the word of its group, for a list that mixes the three. */
  tagged?: boolean
  columns: 1 | 2
  compactGrid?: boolean
  locale: string
  onPick: (text: string, cursorInside: boolean) => void
}) {
  const t = useText()
  const { colour, radius, spacing, type } = useDesignTokens()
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
              gap: spacing.xs,
            }
          : undefined),
      }}
    >
      {entries.map((entry, index) => {
        const key = entryKey(entry)
        const hovered = key === hoveredKey
        const focused = key === focusedKey
        const resolvedType = typeLabel(entry.valueType, t)
        const subtitle = entry.kind === 'field' ? entry.label : entry.description
        const compactOperator = compactGrid && entry.kind === 'operator' && !tagged
        const tooltip = entryTooltip(entry, resolvedType, locale, t)

        const tile = (
          /* Proposed (#5032): flush click-to-insert row inside each of the three columns. */
          <button
            type="button"
            aria-label={entry.name}
            onMouseEnter={() => setHoveredKey(key)}
            onMouseLeave={() => setHoveredKey((current) => (current === key ? null : current))}
            onFocus={() => setFocusedKey(key)}
            onBlur={() => setFocusedKey((current) => (current === key ? null : current))}
            onClick={() => onPick(entry.insert, entry.cursorInside)}
            style={{
              display: 'block',
              width: '100%',
              padding: compactOperator ? `6px ${spacing.xs}px` : `${spacing.xs}px ${spacing.xs}px`,
              border: columns > 1 ? `1px solid ${hovered ? colour.border : colour.borderSubtle}` : 0,
              borderRadius: radius.base,
              backgroundColor: hovered ? colour.fillSubtle : columns > 1 ? colour.surface : 'transparent',
              color: colour.text,
              font: 'inherit',
              textAlign: compactOperator ? 'center' : 'start',
              cursor: 'pointer',
              outline: focused ? `2px solid ${colour.focusRing}` : 'none',
              outlineOffset: -2,
            }}
          >
            {compactOperator ? (
              <code style={{ fontFamily: type.codeFontFamily, fontWeight: 500, color: colour.text }}>{entry.name}</code>
            ) : (
              <>
                <Flex justify="space-between" align="baseline" gap={spacing.xs} wrap>
                  <Flex gap={spacing.xs} align="center" style={{ minWidth: 0 }}>
                    <code style={{ fontFamily: type.codeFontFamily, fontWeight: 500, color: colour.text }}>
                      {entry.name}
                    </code>
                    {tagged && <StatusTag tone="neutral">{t(kindTexts[entry.kind])}</StatusTag>}
                  </Flex>
                  {resolvedType && (
                    <Typography.Text type="secondary" style={{ fontSize: 12, lineHeight: '20px', flexShrink: 0 }}>
                      {resolvedType}
                    </Typography.Text>
                  )}
                </Flex>
                {subtitle && (
                  <div
                    style={{
                      fontSize: 12,
                      lineHeight: '20px',
                      color: colour.textMuted,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {subtitle}
                  </div>
                )}
              </>
            )}
          </button>
        )

        return (
          <li
            key={`${key}:${index}`}
            style={{
              minWidth: 0,
              borderBottom: columns === 1 ? `1px solid ${colour.borderSubtle}` : undefined,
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
  if (entry.kind === 'field') {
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
