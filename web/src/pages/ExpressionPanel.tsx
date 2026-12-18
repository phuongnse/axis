import { SearchOutlined } from '@ant-design/icons'
import { Flex, Input, Tabs, Tooltip } from 'antd'
import { useContext, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { ContentInsetContext } from '../platform/contentInsetContext'
import { EmptyState } from '../platform/EmptyState'
import { FocusRingStyle } from '../platform/FocusRingStyle'
import { scrollArea } from '../platform/scrollArea'
import { textIn, type ExpressionScope, type StudioNames } from '../platform/studio'
import { labelText } from '../platform/studioNames'
import { focusFollowsTab } from '../platform/tabFocus'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { workspaceTabRow } from '../platform/workspaceTabRow'
import { PlatformContext } from './context'
import { expressionOperators } from './expressionOperators'
import type { EntryKind, PanelEntry } from './expressionPanelEntries'
import { displayType, formatTypedSignature, rankEntries, ruleSignatureOf, signatureOf } from './expressionPanelEntries'
import type { ScopeOption } from './expressionScope'

const columnKinds = ['data', 'function'] as const satisfies readonly EntryKind[]

const subGroupOrder: Record<EntryKind, readonly string[]> = {
  data: ['field', 'parameter', 'payload'],
  operator: ['compare', 'logic', 'math', 'value'],
  function: ['context', 'date', 'text', 'number', 'logic', 'aggregate', 'rule'],
}

const subGroupTexts: Record<EntryKind, Record<string, Record<string, string>>> = {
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

const dataTitleTexts = { en: 'Data', vi: 'Dữ liệu' }
const searchLabelTexts = { en: 'Search data and functions', vi: 'Tìm dữ liệu và hàm' }
const exampleLabelTexts = { en: 'Example:', vi: 'Ví dụ:' }

function kindLabel(kind: EntryKind, locale: string, t: (key: string) => string): string {
  if (kind === 'data') {
    return textIn(dataTitleTexts, locale)!
  }
  return t(kind === 'operator' ? 'shell.studio.expression.operators' : 'shell.studio.expression.functions')
}

function entryKey(entry: PanelEntry): string {
  return `${entry.kind}:${entry.name}`
}

/**
 * The operators/values link strip shown under the dialog's expression editor.
 * Proposed (#5032): keep the compact 2-line operator & value strip visible with the editor while the Data & Functions directory stays folded by default.
 */
export function ExpressionOperatorStrip({ onPick }: { onPick: (text: string, cursorInside: boolean) => void }) {
  const t = useText()
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const entries = useMemo(
    () =>
      expressionOperators.map((item): PanelEntry => ({
        kind: 'operator',
        name: item.name,
        insert: item.insert,
        cursorInside: item.cursorInside,
        description: t(`shell.studio.expression.op.${item.id}`),
        example: item.example,
        group: item.group,
      })),
    [t],
  )
  return (
    <>
      <FocusRingStyle selector="[data-expression-chip]:focus-visible" />
      <OperatorStrip label={kindLabel('operator', locale, t)} entries={entries} locale={locale} onPick={onPick} />
    </>
  )
}

/**
 * The searchable Data (fields, parameters and event payload) and Functions directory for the expanded editor.
 * Proposed (#5032): render Search + Axis Tabs (Data | Functions) above a single scrollable list inside the right pane.
 */
export function ExpressionPanel({
  scope,
  rules,
  names,
  dataSources,
  parameterNames,
  onPick,
}: {
  scope: ExpressionScope | null
  rules: ScopeOption[]
  names: StudioNames | null | undefined
  dataSources?: Partial<Record<'field' | 'parameter' | 'payload', string>>
  parameterNames?: readonly string[]
  onPick: (text: string, cursorInside: boolean) => void
}) {
  const t = useText()
  const tokens = useDesignTokens()
  const { colour, spacing } = tokens
  const inset = useContext(ContentInsetContext) || spacing.md
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<'data' | 'function'>('data')

  const entries: PanelEntry[] = useMemo(() => {
    const parameters = new Set((parameterNames ?? []).map((item) => item.toLowerCase()))
    return [
      ...(scope?.fields ?? []).map((field): PanelEntry => {
        const description = (names ? labelText(names, field.labelKey, locale) : undefined) ?? ''
        const group = field.group ?? (parameters.has(field.name.toLowerCase()) ? 'parameter' : 'field')
        return {
          kind: 'data',
          name: field.name,
          insert: field.name,
          cursorInside: false,
          valueType: field.type,
          description,
          group,
          source: field.source ?? dataSources?.[group],
        }
      }),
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
        signature: ruleSignatureOf(rule.label, rule.parameters),
        valueType: rule.valueType,
        description: '',
        group: 'rule',
      })),
    ]
  }, [scope, rules, names, dataSources, parameterNames, locale])

  const searching = search.trim() !== ''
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

  const searchLabel = textIn(searchLabelTexts, locale)!
  const activeList = columnEntries[tab]
  const activeTitle = kindLabel(tab, locale, t)
  const activeGroups = groupEntries(tab, activeList, locale)
  const showSubGroups = !searching
  const { size, tabBarStyle } = workspaceTabRow(tokens, { bleed: inset })

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
      <FocusRingStyle selector="[data-expression-row]:focus-visible" inset />
      <div style={{ flex: 'none', padding: `${spacing.md}px ${inset}px 0` }}>
        <Input
          allowClear
          prefix={<SearchOutlined style={{ color: colour.textMuted }} />}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label={searchLabel}
          placeholder={searchLabel}
        />
        <Tabs
          size={size}
          tabBarStyle={{
            ...tabBarStyle,
            margin: `${spacing.xs}px -${inset}px 0`,
          }}
          activeKey={tab}
          onChange={(key) => setTab(key as 'data' | 'function')}
          items={columnKinds.map((kind) => ({
            key: kind,
            label: kindLabel(kind, locale, t),
          }))}
        />
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, ...scrollArea }}>
        {activeList.length === 0 ? (
          <div style={{ padding: spacing.md }}>
            <EmptyState text={t('shell.studio.expression.noMatch')} />
          </div>
        ) : showSubGroups ? (
          <GroupedEntryList label={activeTitle} groups={activeGroups} locale={locale} inset={inset} onPick={onPick} />
        ) : (
          <EntryList label={activeTitle} entries={activeList} locale={locale} inset={inset} onPick={onPick} />
        )}
      </div>
    </div>
  )
}

function OperatorStrip({
  label,
  entries,
  locale,
  onPick,
}: {
  label: string
  entries: readonly PanelEntry[]
  locale: string
  onPick: (text: string, cursorInside: boolean) => void
}) {
  const { colour, radius, spacing, type } = useDesignTokens()

  if (entries.length === 0) {
    return null
  }

  const groups = groupEntries('operator', entries, locale)

  return (
    /* Proposed (#5032): flowing Operator & Value link strip with inline group labels separated by spacing rather than hairline dividers. */
    <div role="region" aria-label={label}>
      <Flex wrap style={{ columnGap: spacing.xl, rowGap: spacing.sm }} align="center">
        {groups.map((group) => (
          <Flex key={group.key} wrap gap={spacing.xs} align="center" role="group" aria-label={group.label}>
            <span
              style={{
                fontSize: 12,
                lineHeight: '20px',
                fontWeight: 500,
                color: colour.textMuted,
                marginRight: 4,
              }}
            >
              {group.label}
            </span>
            {group.entries.map((entry) => (
              <EntryPickButton
                key={entryKey(entry)}
                entry={entry}
                locale={locale}
                ringAttribute="data-expression-chip"
                style={(hovered) => ({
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
                })}
                onPick={onPick}
              >
                {entry.name}
              </EntryPickButton>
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
  return orderedKeys.map((key) => {
    const grouped = buckets.get(key)!
    const distinctSources = [
      ...new Set(grouped.map((entry) => entry.source).filter((source): source is string => Boolean(source))),
    ]
    const singleSource = distinctSources.length === 1 ? distinctSources[0] : undefined
    const defaultLabel = texts[key] ? (textIn(texts[key], locale) ?? key) : key
    const label =
      kind === 'data' && (key === 'field' || key === 'payload') && singleSource ? singleSource : defaultLabel
    return {
      key,
      label,
      source: singleSource && label !== singleSource ? singleSource : undefined,
      mixedSource: distinctSources.length > 1,
      entries: grouped,
    }
  })
}

function GroupedEntryList({
  label,
  groups,
  locale,
  inset,
  onPick,
}: {
  label: string
  groups: { key: string; label: string; source?: string; mixedSource: boolean; entries: PanelEntry[] }[]
  locale: string
  inset: number
  onPick: (text: string, cursorInside: boolean) => void
}) {
  const { colour, spacing } = useDesignTokens()
  return (
    <ul aria-label={label} style={{ listStyle: 'none', margin: 0, padding: `${spacing.xs}px 0` }}>
      {groups.map((group, index) => (
        <li
          key={group.key}
          style={
            index > 0
              ? {
                  marginTop: spacing.xs,
                  paddingTop: spacing.xs,
                  borderTop: `1px solid ${colour.borderSubtle}`,
                }
              : undefined
          }
        >
          {/* Proposed (#5032): section divider lines sit between sections, while the section label stays directly above its items. */}
          <Flex
            align="baseline"
            justify="space-between"
            gap={spacing.xs}
            style={{
              fontSize: 12,
              lineHeight: '18px',
              fontWeight: 600,
              color: colour.textMuted,
              padding: `${spacing.xs}px ${inset}px 2px`,
            }}
          >
            <span>{group.label}</span>
            {group.source && <span style={{ fontWeight: 400 }}>{group.source}</span>}
          </Flex>
          <EntryList
            label={group.label}
            entries={group.entries}
            locale={locale}
            inset={inset}
            showRowSource={group.mixedSource}
            onPick={onPick}
          />
        </li>
      ))}
    </ul>
  )
}

function EntryList({
  label,
  entries,
  locale,
  inset,
  showRowSource = false,
  onPick,
}: {
  label: string
  entries: PanelEntry[]
  locale: string
  inset: number
  showRowSource?: boolean
  onPick: (text: string, cursorInside: boolean) => void
}) {
  const t = useText()
  const { colour, spacing, type } = useDesignTokens()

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
        const subtitle =
          showRowSource && entry.source
            ? entry.description
              ? `${entry.description} (${entry.source})`
              : entry.source
            : entry.description
        /* Proposed (#5032): show the clean expression type right-aligned without a leading arrow on the row. */
        const typeText = displayType(entry.valueType)

        return (
          <li key={`${key}:${index}`} style={{ minWidth: 0 }}>
            <EntryPickButton
              entry={entry}
              locale={locale}
              ringAttribute="data-expression-row"
              style={(hovered) => ({
                display: 'block',
                width: '100%',
                padding: `6px ${inset}px`,
                border: 0,
                borderRadius: 0,
                backgroundColor: hovered ? colour.fillSubtle : 'transparent',
                color: colour.text,
                font: 'inherit',
                textAlign: 'start',
                cursor: 'pointer',
              })}
              onPick={onPick}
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
            </EntryPickButton>
          </li>
        )
      })}
    </ul>
  )
}

/** Shared click-to-insert button with hover state, `FocusRingStyle` attribute, and hover/Tab-focus tooltip. */
function EntryPickButton({
  entry,
  locale,
  ringAttribute,
  style,
  onPick,
  children,
}: {
  entry: PanelEntry
  locale: string
  ringAttribute: 'data-expression-chip' | 'data-expression-row'
  style: (hovered: boolean) => CSSProperties
  onPick: (text: string, cursorInside: boolean) => void
  children: ReactNode
}) {
  const [hovered, setHovered] = useState(false)
  const [open, setOpen] = useState(false)
  const pointerOver = useRef(false)
  const hushed = useRef(false)
  const tooltip = entryTooltip(entry, locale)

  const button = (
    <button
      type="button"
      aria-label={entry.name}
      {...{ [ringAttribute]: '' }}
      onMouseEnter={() => {
        pointerOver.current = true
        setHovered(true)
      }}
      onMouseLeave={() => {
        pointerOver.current = false
        hushed.current = false
        setHovered(false)
      }}
      onClick={(event) => {
        if (event.detail > 0) {
          hushed.current = true
          setOpen(false)
        }
        onPick(entry.insert, entry.cursorInside)
      }}
      style={style(hovered)}
    >
      {children}
    </button>
  )

  return tooltip ? (
    <Tooltip
      title={tooltip}
      trigger={['hover', 'focus']}
      placement="top"
      open={open}
      onOpenChange={(next) => setOpen(next && !hushed.current && (pointerOver.current || focusFollowsTab()))}
      styles={{ root: { maxWidth: 360 } }}
    >
      {button}
    </Tooltip>
  ) : (
    button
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
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {entry.signature && (
        <div style={{ fontWeight: 600 }}>
          <code>{formatTypedSignature(entry.signature, entry.valueType)}</code>
        </div>
      )}
      {entry.description && <div>{entry.description}</div>}
      {entry.example !== undefined && (
        <div>
          {textIn(exampleLabelTexts, locale)} <code>{entry.example}</code>
        </div>
      )}
    </div>
  )
}
