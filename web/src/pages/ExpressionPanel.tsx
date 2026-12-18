import { SearchOutlined } from '@ant-design/icons'
import { Flex, Input, Tabs, Tooltip } from 'antd'
import { useContext, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { FieldHelp } from '../platform/AxisField'
import { ContentInsetContext } from '../platform/contentInsetContext'
import { EmptyState } from '../platform/EmptyState'
import { FocusRingStyle } from '../platform/FocusRingStyle'
import { textIn, type ExpressionScope, type StudioNames } from '../platform/studio'
import { labelText } from '../platform/studioNames'
import { focusFollowsTab } from '../platform/tabFocus'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { useNarrowWidth } from '../platform/useNarrowWidth'
import { workspaceTabRow } from '../platform/workspaceTabRow'
import { PlatformContext } from './context'
import { expressionOperators } from './expressionOperators'
import type { EntryKind, PanelEntry } from './expressionPanelEntries'
import { displayType, formatTypedSignature, rankEntries, ruleSignatureOf, signatureOf } from './expressionPanelEntries'
import type { ScopeOption } from './expressionScope'

const columnKinds = ['data', 'function'] as const satisfies readonly EntryKind[]

/** Proposed (#5032): platform text keys to add/update in `Texts/{en,vi}.json` when building. */
const kindHelpTexts: Record<EntryKind, Record<string, string>> = {
  data: { en: 'Fields and parameters available here.', vi: 'Trường và tham số dùng được ở đây.' },
  operator: { en: 'Compare, combine or write values.', vi: 'So sánh, kết hợp hoặc viết giá trị.' },
  function: { en: 'Context, built-in functions and rules.', vi: 'Ngữ cảnh, hàm có sẵn và quy tắc.' },
}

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
  const narrow = useNarrowWidth()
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
      <OperatorStrip
        label={kindLabel('operator', locale, t)}
        entries={entries}
        locale={locale}
        narrow={narrow}
        onPick={onPick}
      />
    </>
  )
}

/**
 * The searchable Data (fields, parameters and event payload) and Functions directory for the expanded editor.
 * Proposed (#5032): render two spacious columns (Data | Functions) filtered in place by Search inside a collapsible SectionPart.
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
  const tokens = useDesignTokens()
  const { colour, spacing } = tokens
  const inset = useContext(ContentInsetContext)
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<'data' | 'function'>('data')

  const entries: PanelEntry[] = useMemo(
    () => [
      ...(scope?.fields ?? []).map((field): PanelEntry => {
        const description = (names ? labelText(names, field.labelKey, locale) : undefined) ?? ''
        return {
          kind: 'data',
          name: field.name,
          insert: field.name,
          cursorInside: false,
          valueType: field.type,
          description,
          group: field.group ?? 'field',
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
    ],
    [scope, rules, names, locale],
  )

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
  const showSubGroups = !searching && (tab === 'function' || activeGroups.length > 1)
  const { size, tabBarStyle } = workspaceTabRow(tokens, inset ? { bleed: inset } : {})

  return (
    <Flex vertical gap={spacing.md}>
      <FocusRingStyle selector="[data-expression-row]:focus-visible" inset />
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
          margin: inset ? `0 -${inset}px` : 0,
        }}
        activeKey={tab}
        onChange={(key) => setTab(key as 'data' | 'function')}
        items={columnKinds.map((kind) => ({
          key: kind,
          label: kindLabel(kind, locale, t),
        }))}
      />
      <FieldHelp style={{ marginTop: -spacing.xs }}>{textIn(kindHelpTexts[tab], locale)}</FieldHelp>
      {activeList.length === 0 ? (
        <EmptyState text={t('shell.studio.expression.noMatch')} />
      ) : showSubGroups ? (
        <GroupedEntryList label={activeTitle} groups={activeGroups} locale={locale} inset={inset} onPick={onPick} />
      ) : (
        <EntryList label={activeTitle} entries={activeList} locale={locale} inset={inset} onPick={onPick} />
      )}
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
    label: texts[key] ? (textIn(texts[key], locale) ?? key) : key,
    entries: buckets.get(key)!,
  }))
}

function GroupedEntryList({
  label,
  groups,
  locale,
  inset,
  onPick,
}: {
  label: string
  groups: { key: string; label: string; entries: PanelEntry[] }[]
  locale: string
  inset: number
  onPick: (text: string, cursorInside: boolean) => void
}) {
  const { colour, spacing } = useDesignTokens()
  return (
    <ul aria-label={label} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {groups.map((group, index) => (
        <li key={group.key} style={{ marginTop: index > 0 ? spacing.md : 0 }}>
          {/* Proposed (#5032): quiet sub-group label shared across Data and Functions. */}
          <div
            style={{
              fontSize: 12,
              lineHeight: '18px',
              fontWeight: 600,
              color: colour.textMuted,
              marginBottom: spacing.xs,
            }}
          >
            {group.label}
          </div>
          <EntryList label={group.label} entries={group.entries} locale={locale} inset={inset} onPick={onPick} />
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
  onPick,
}: {
  label: string
  entries: PanelEntry[]
  locale: string
  inset: number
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
        margin: inset ? `0 -${inset}px` : 0,
        padding: 0,
        borderTop: `1px solid ${colour.borderSubtle}`,
      }}
    >
      {entries.map((entry, index) => {
        const key = entryKey(entry)
        const subtitle = entry.description
        /* Proposed (#5032): show the clean expression type right-aligned without a leading arrow on the row. */
        const typeText = displayType(entry.valueType)

        return (
          <li
            key={`${key}:${index}`}
            style={{
              minWidth: 0,
              borderBottom: `1px solid ${colour.borderSubtle}`,
            }}
          >
            <EntryPickButton
              entry={entry}
              locale={locale}
              ringAttribute="data-expression-row"
              style={(hovered) => ({
                display: 'block',
                width: '100%',
                padding: `6px ${inset || spacing.xs}px`,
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
