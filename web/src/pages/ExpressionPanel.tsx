import { Flex, Input, Tabs, Typography } from 'antd'
import { useContext, useMemo, useState } from 'react'
import { AxisButton } from '../platform/AxisButton'
import { EmptyState } from '../platform/EmptyState'
import { StatusTag } from '../platform/StatusTag'
import { useSelectedItemTint } from '../platform/antTheme'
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

const singularKindTexts: Record<EntryKind, { en: string; vi: string }> = {
  field: { en: 'Field', vi: 'Trường' },
  operator: { en: 'Operator', vi: 'Toán tử' },
  function: { en: 'Function', vi: 'Hàm' },
}

/** Proposed (#5032): platform text keys to add for the dialog's Insert button and Example heading. */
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
 * three. Proposed (#5032): laid out as a master-detail split so the left list stays compact for fast scanning while
 * the right card shows the hovered or focused entry's signature, type, description and example, with an Insert button.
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
  const { colour, radius, spacing, type } = useDesignTokens()
  const narrow = useNarrowWidth()
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const [search, setSearch] = useState('')
  const [activeTab, setActiveTab] = useState<EntryKind>('field')
  const [inspectedKey, setInspectedKey] = useState<string | null>(null)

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
  const inspected = visibleEntries.find((entry) => entryKey(entry) === inspectedKey) ?? visibleEntries[0] ?? null

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: narrow ? 'minmax(0, 1fr)' : 'minmax(0, 1.1fr) minmax(0, 0.9fr)',
        gap: spacing.lg,
        alignItems: 'start',
      }}
    >
      <Flex vertical gap={spacing.xs} style={{ minWidth: 0 }}>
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
            entries={visibleEntries}
            tagged
            inspectedKey={inspected ? entryKey(inspected) : null}
            onInspect={setInspectedKey}
            onPick={onPick}
          />
        ) : (
          <Tabs
            activeKey={activeTab}
            onChange={(key) => {
              setActiveTab(key as EntryKind)
              setInspectedKey(null)
            }}
            items={kinds.map((kind) => ({
              key: kind,
              label: t(kindTexts[kind]),
              children: (
                <EntryList
                  label={t(kindTexts[kind])}
                  entries={entries.filter((entry) => entry.kind === kind)}
                  inspectedKey={inspected ? entryKey(inspected) : null}
                  onInspect={setInspectedKey}
                  onPick={onPick}
                />
              ),
            }))}
          />
        )}
      </Flex>

      {/* Proposed (#5032): sticky detail card so the dialog body stays the single vertical scroll area. */}
      {inspected && (
        <aside
          data-testid="studio-expression-detail"
          aria-label={inspected.signature ?? inspected.name}
          style={{
            position: narrow ? 'static' : 'sticky',
            top: 0,
            backgroundColor: colour.fillSubtle,
            border: `1px solid ${colour.borderSubtle}`,
            borderRadius: radius.base,
            padding: spacing.md,
          }}
        >
          <Flex vertical gap={spacing.sm}>
            <Flex justify="space-between" align="flex-start" gap={spacing.xs} wrap>
              <code
                style={{
                  fontFamily: type.codeFontFamily,
                  fontSize: 15,
                  fontWeight: 600,
                  color: colour.text,
                  wordBreak: 'break-word',
                }}
              >
                {inspected.signature ?? inspected.name}
              </code>
              <StatusTag tone="neutral">
                {uiLabel(locale, singularKindTexts[inspected.kind].en, singularKindTexts[inspected.kind].vi)}
              </StatusTag>
            </Flex>

            {(inspected.label || typeLabel(inspected.valueType, t)) && (
              <Flex gap={spacing.xs} align="center" wrap>
                {inspected.label && <Typography.Text strong>{inspected.label}</Typography.Text>}
                {inspected.label && typeLabel(inspected.valueType, t) && (
                  <Typography.Text type="secondary">·</Typography.Text>
                )}
                {typeLabel(inspected.valueType, t) && (
                  <Typography.Text type="secondary">
                    {inspected.kind === 'function'
                      ? t('shell.studio.expression.gives').replace('{type}', typeLabel(inspected.valueType, t)!)
                      : typeLabel(inspected.valueType, t)}
                  </Typography.Text>
                )}
              </Flex>
            )}

            {inspected.description !== '' &&
              !(inspected.kind === 'field' && inspected.label === inspected.description) && (
                <Typography.Text>{inspected.description}</Typography.Text>
              )}

            {inspected.example !== undefined && (
              <Flex vertical gap={4}>
                <Typography.Text type="secondary" style={{ fontSize: 12, lineHeight: '20px' }}>
                  {uiLabel(locale, 'Example', 'Ví dụ')}
                </Typography.Text>
                <div
                  style={{
                    backgroundColor: colour.surface,
                    border: `1px solid ${colour.borderSubtle}`,
                    borderRadius: radius.base,
                    padding: `${spacing.xs}px ${spacing.sm}px`,
                    fontFamily: type.codeFontFamily,
                    fontSize: type.fontSize,
                    color: colour.text,
                    wordBreak: 'break-word',
                  }}
                >
                  {inspected.example}
                </div>
              </Flex>
            )}

            <div>
              <AxisButton
                role="secondary"
                size="small"
                onClick={() => onPick(inspected.insert, inspected.cursorInside)}
              >
                {uiLabel(locale, 'Insert', 'Chèn')}
              </AxisButton>
            </div>
          </Flex>
        </aside>
      )}
    </div>
  )
}

function EntryList({
  label,
  entries,
  tagged = false,
  inspectedKey,
  onInspect,
  onPick,
}: {
  label: string
  entries: PanelEntry[]
  /** Tags each entry with the word of its tab, for a list that mixes the three. */
  tagged?: boolean
  inspectedKey: string | null
  onInspect: (key: string) => void
  onPick: (text: string, cursorInside: boolean) => void
}) {
  const t = useText()
  const { colour, radius, spacing, type } = useDesignTokens()
  const selectedTint = useSelectedItemTint()
  const [focusedKey, setFocusedKey] = useState<string | null>(null)

  if (entries.length === 0) {
    return <EmptyState text={t('shell.studio.expression.noMatch')} />
  }

  return (
    <ul aria-label={label} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {entries.map((entry, index) => {
        const key = entryKey(entry)
        const selected = key === inspectedKey
        const focused = key === focusedKey
        const resolvedType = typeLabel(entry.valueType, t)
        const subtitle = entry.kind === 'field' ? entry.label : entry.description

        return (
          <li key={`${key}:${index}`} style={{ borderBottom: `1px solid ${colour.borderSubtle}` }}>
            {/* Proposed (#5032): flush full-width row button so name, subtitle and type align without button-padding indent. */}
            <button
              type="button"
              aria-label={entry.name}
              onMouseEnter={() => onInspect(key)}
              onFocus={() => {
                setFocusedKey(key)
                onInspect(key)
              }}
              onBlur={() => setFocusedKey((current) => (current === key ? null : current))}
              onClick={() => {
                onInspect(key)
                onPick(entry.insert, entry.cursorInside)
              }}
              style={{
                display: 'block',
                width: '100%',
                padding: `${spacing.xs}px ${spacing.xs}px`,
                border: 0,
                borderRadius: radius.base,
                backgroundColor: selected ? selectedTint : 'transparent',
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
                  <code
                    style={{
                      fontFamily: type.codeFontFamily,
                      fontWeight: 500,
                      color: selected ? colour.primaryText : colour.text,
                    }}
                  >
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
          </li>
        )
      })}
    </ul>
  )
}
