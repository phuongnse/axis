import { Flex, Input, Tabs, Tooltip, Typography } from 'antd'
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
 * The fields, operators and functions that the place of an expression allows, in three tabs with one search over all
 * three. Proposed (#5032): compact two-column grid with search beside the tabs on desktop, click-to-insert tiles, and
 * hover/focus tooltips for full signature, description and examples instead of a separate detail pane.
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
  const { spacing } = useDesignTokens()
  const narrow = useNarrowWidth()
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const [search, setSearch] = useState('')
  const [activeTab, setActiveTab] = useState<EntryKind>('field')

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
  const visibleEntries = useMemo(
    () => (searching ? rankEntries(entries, search) : entries.filter((entry) => entry.kind === activeTab)),
    [entries, searching, search, activeTab],
  )

  const searchInput = (
    <Input
      allowClear
      value={search}
      onChange={(event) => setSearch(event.target.value)}
      aria-label={t('shell.studio.expression.search')}
      placeholder={t('shell.studio.expression.search')}
      style={narrow ? undefined : { width: 280 }}
    />
  )

  return (
    <Flex vertical gap={spacing.sm}>
      {narrow && searchInput}
      <Tabs
        activeKey={searching ? undefined : activeTab}
        onChange={(key) => {
          setActiveTab(key as EntryKind)
          if (searching) {
            setSearch('')
          }
        }}
        tabBarExtraContent={narrow ? undefined : searchInput}
        items={kinds.map((kind) => ({
          key: kind,
          label: t(kindTexts[kind]),
          children: null,
        }))}
      />
      <EntryGrid
        label={searching ? t('shell.studio.expression.search') : t(kindTexts[activeTab])}
        entries={visibleEntries}
        tagged={searching}
        narrow={narrow}
        locale={locale}
        onPick={onPick}
      />
    </Flex>
  )
}

function EntryGrid({
  label,
  entries,
  tagged = false,
  narrow,
  locale,
  onPick,
}: {
  label: string
  entries: PanelEntry[]
  /** Tags each entry with the word of its tab, for a list that mixes the three. */
  tagged?: boolean
  narrow: boolean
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
        display: 'grid',
        gridTemplateColumns: narrow ? 'minmax(0, 1fr)' : 'repeat(2, minmax(0, 1fr))',
        gap: spacing.xs,
      }}
    >
      {entries.map((entry, index) => {
        const key = entryKey(entry)
        const hovered = key === hoveredKey
        const focused = key === focusedKey
        const resolvedType = typeLabel(entry.valueType, t)
        const subtitle = entry.kind === 'field' ? entry.label : entry.description
        const tooltip = entryTooltip(entry, resolvedType, locale, t)

        const tile = (
          /* Proposed (#5032): compact click-to-insert tile in a 2-column grid, replacing the subtle indented button and detail pane. */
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
              height: '100%',
              padding: `${spacing.xs}px ${spacing.sm}px`,
              border: `1px solid ${hovered ? colour.border : colour.borderSubtle}`,
              borderRadius: radius.base,
              backgroundColor: hovered ? colour.fillSubtle : colour.surface,
              color: colour.text,
              font: 'inherit',
              textAlign: 'start',
              cursor: 'pointer',
              outline: focused ? `2px solid ${colour.focusRing}` : 'none',
              outlineOffset: -2,
            }}
          >
            <Flex justify="space-between" align="baseline" gap={spacing.xs}>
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
          </button>
        )

        return (
          <li key={`${key}:${index}`} style={{ minWidth: 0 }}>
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
