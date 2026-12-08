import { FilterOutlined } from '@ant-design/icons'
import { Badge, DatePicker, Flex, Input, InputNumber, Modal, Select, Tag } from 'antd'
import dayjs from 'dayjs'
import { useState, type CSSProperties } from 'react'
import { datePickerChevrons } from './datePickerChevrons'
import { AxisButton } from './AxisButton'
import { DialogFooter } from './DialogFooter'
import { fillText } from './fillText'
import { meaningLooks } from './menuActions'
import {
  countConditions,
  filterOps,
  groupMode,
  groupNodes,
  isGroup,
  isUnary,
  makeGroup,
  pruneFilter,
  type FilterCondition,
  type FilterGroup,
  type FilterKind,
  type FilterNode,
  type FilterValue,
} from './tableFilterModel'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'

/** A column of a table that can be filtered on. */
export interface FilterColumn {
  key: string
  title: string
  kind: FilterKind
  /** The values an enum column offers, with their labels. */
  options?: { value: string; label: string }[]
}

const dateFormat = 'YYYY-MM-DD'
// Proposed (#5061): fixed conjunction gutter wide enough for "Where"/"and"/"or" and Vietnamese "Khi"/"và"/"hoặc".
const conjunctionWidth = 84

/** A group of all its conditions with one blank condition on the first column. */
function blankFilter(columns: readonly FilterColumn[]): FilterGroup {
  return makeGroup('all', [blankCondition(columns[0])])
}

function blankCondition(column: FilterColumn): FilterCondition {
  return { field: column.key, op: filterOps[column.kind][0] }
}

/**
 * The Filter button of a table and the builder it opens, see docs/reference/tables.md#tables. The button
 * carries the number of conditions in force, and Apply puts the builder's filter in force without the conditions that
 * have no value.
 */
export function TableFilterButton({
  columns,
  filter,
  onApply,
}: {
  columns: readonly FilterColumn[]
  filter: FilterGroup | undefined
  onApply: (next: FilterGroup | undefined) => void
}) {
  const t = useText()
  const { size } = useDesignTokens()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<FilterGroup>(() => filter ?? blankFilter(columns))
  const count = countConditions(filter)
  return (
    <>
      <Badge count={count} size="small">
        <AxisButton
          role="subtle"
          nameKey="shell.table.filter"
          icon={<FilterOutlined />}
          nameSuffix={count > 0 ? String(count) : undefined}
          onClick={() => {
            setDraft(filter ?? blankFilter(columns))
            setOpen(true)
          }}
        />
      </Badge>
      <Modal
        open={open}
        // Proposed (#5061): large dialog so each condition and nested group stays on one horizontal row.
        width={size.dialog.large}
        title={t('shell.table.filter')}
        footer={
          <DialogFooter
            finishText={t('shell.table.filterApply')}
            cancelText={t('shell.form.cancel')}
            onFinish={() => {
              onApply(pruneFilter(draft))
              setOpen(false)
            }}
            onCancel={() => setOpen(false)}
          />
        }
        onCancel={() => setOpen(false)}
        destroyOnHidden
      >
        <GroupEditor columns={columns} group={draft} onChange={setDraft} depth={0} />
      </Modal>
    </>
  )
}

/**
 * Proposed (#5061): leading conjunction for a row in a group — "Where" on the first row, a Select ("and" / "or") on
 * the second row that governs the group's mode, and muted static "and" / "or" on every later row.
 */
function Conjunction({
  index,
  mode,
  onModeChange,
  style,
}: {
  index: number
  mode: 'all' | 'any'
  onModeChange: (next: 'all' | 'any') => void
  style?: CSSProperties
}) {
  const t = useText()
  const { colour } = useDesignTokens()
  if (index === 1) {
    return (
      <Select<'all' | 'any'>
        aria-label={t('shell.table.filterJoin')}
        style={{ width: '100%', ...style }}
        value={mode}
        onChange={onModeChange}
        options={[
          { value: 'all', label: t('shell.table.filterAnd') },
          { value: 'any', label: t('shell.table.filterOr') },
        ]}
      />
    )
  }
  const label =
    index === 0 ? t('shell.table.filterWhere') : t(mode === 'all' ? 'shell.table.filterAnd' : 'shell.table.filterOr')
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        minHeight: 32,
        paddingInlineStart: 11,
        color: colour.textMuted,
        ...style,
      }}
    >
      {label}
    </span>
  )
}

/**
 * Proposed (#5061): one group of conditions and nested groups. Each item sits on one grid row with its leading
 * conjunction, its controls (or framed inset group box) and its trash icon at the row's end; Add condition and Add
 * group stand under the list.
 */
function GroupEditor({
  columns,
  group,
  onChange,
  depth,
}: {
  columns: readonly FilterColumn[]
  group: FilterGroup
  onChange: (next: FilterGroup) => void
  depth: number
}) {
  const t = useText()
  const { colour, radius, spacing } = useDesignTokens()
  const nodes = groupNodes(group)
  const mode = groupMode(group)
  const replace = (index: number, node: FilterNode) =>
    onChange(
      makeGroup(
        mode,
        nodes.map((current, at) => (at === index ? node : current)),
      ),
    )
  const remove = (index: number) =>
    onChange(
      makeGroup(
        mode,
        nodes.filter((_, at) => at !== index),
      ),
    )
  const setMode = (next: 'all' | 'any') => onChange(makeGroup(next, nodes))
  const nestedOffset: CSSProperties = { marginTop: spacing.sm + 1 }

  return (
    <Flex vertical gap={spacing.xs}>
      {nodes.map((node, index) => {
        const nested = isGroup(node)
        return (
          <div
            key={index}
            style={{
              display: 'grid',
              gridTemplateColumns: `${conjunctionWidth}px minmax(0, 1fr) auto`,
              gap: spacing.xs,
              alignItems: nested ? 'start' : 'center',
            }}
          >
            <Conjunction index={index} mode={mode} onModeChange={setMode} style={nested ? nestedOffset : undefined} />
            {nested ? (
              <div
                // Proposed (#5061): nested groups sit in a framed, inset box alternating fillSubtle and surface.
                style={{
                  background: depth % 2 === 0 ? colour.fillSubtle : colour.surface,
                  border: `1px solid ${colour.borderSubtle}`,
                  borderRadius: radius.base,
                  padding: spacing.sm,
                }}
              >
                <GroupEditor
                  columns={columns}
                  group={node}
                  onChange={(next) => replace(index, next)}
                  depth={depth + 1}
                />
              </div>
            ) : (
              <ConditionFields columns={columns} condition={node} onChange={(next) => replace(index, next)} />
            )}
            <AxisButton
              role="subtle"
              destructive={meaningLooks.remove.destructive}
              // Proposed (#5061): distinguish removing a group from removing a condition on hover and for screen readers.
              nameKey={nested ? 'shell.table.filterRemoveGroup' : 'shell.table.filterRemove'}
              icon={meaningLooks.remove.icon}
              style={nested ? nestedOffset : undefined}
              onClick={() => remove(index)}
            />
          </div>
        )
      })}
      <Flex gap={spacing.xs} style={{ marginTop: nodes.length > 0 ? spacing.xs / 2 : 0 }}>
        <AxisButton role="secondary" onClick={() => onChange(makeGroup(mode, [...nodes, blankCondition(columns[0])]))}>
          {t('shell.table.filterAddCondition')}
        </AxisButton>
        <AxisButton
          role="secondary"
          onClick={() => onChange(makeGroup(mode, [...nodes, makeGroup('all', [blankCondition(columns[0])])]))}
        >
          {t('shell.table.filterAddGroup')}
        </AxisButton>
      </Flex>
    </Flex>
  )
}

/** One condition's column, operator and (unless unary) value inputs, aligned in three tracks. */
function ConditionFields({
  columns,
  condition,
  onChange,
}: {
  columns: readonly FilterColumn[]
  condition: FilterCondition
  onChange: (next: FilterCondition) => void
}) {
  const t = useText()
  const { spacing } = useDesignTokens()
  const column = columns.find((candidate) => candidate.key === condition.field) ?? columns[0]
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 1fr) minmax(0, 1.3fr)',
        gap: spacing.xs,
        alignItems: 'center',
      }}
    >
      <Select
        aria-label={t('shell.table.filterColumn')}
        style={{ width: '100%' }}
        value={column.key}
        options={columns.map((candidate) => ({ value: candidate.key, label: candidate.title }))}
        onChange={(key) => {
          const next = columns.find((candidate) => candidate.key === key)
          if (next) {
            onChange(blankCondition(next))
          }
        }}
      />
      <Select
        aria-label={t('shell.table.filterOperator')}
        style={{ width: '100%' }}
        value={condition.op}
        options={filterOps[column.kind].map((op) => ({ value: op, label: t(`shell.table.filterOp.${op}`) }))}
        onChange={(op) => onChange(isUnary(op) ? { field: condition.field, op } : { ...condition, op })}
      />
      {isUnary(condition.op) ? (
        <span />
      ) : (
        <ValueInput column={column} value={condition.value} onChange={(value) => onChange({ ...condition, value })} />
      )}
    </div>
  )
}

function ValueInput({
  column,
  value,
  onChange,
}: {
  column: FilterColumn
  value: FilterValue | undefined
  onChange: (next: FilterValue | undefined) => void
}) {
  const t = useText()
  const label = t('shell.table.filterValue')
  switch (column.kind) {
    case 'number':
      return (
        <InputNumber
          aria-label={label}
          style={{ width: '100%' }}
          value={typeof value === 'number' ? value : null}
          onChange={(next) => onChange(next ?? undefined)}
        />
      )
    case 'date':
      return (
        <DatePicker
          {...datePickerChevrons}
          aria-label={label}
          style={{ width: '100%' }}
          format={dateFormat}
          value={typeof value === 'string' && value ? dayjs(value) : null}
          onChange={(_date, text) => onChange(typeof text === 'string' && text ? text : undefined)}
        />
      )
    case 'enum':
      return (
        <Select
          aria-label={label}
          style={{ width: '100%' }}
          value={typeof value === 'string' ? value : undefined}
          options={column.options ?? []}
          onChange={onChange}
        />
      )
    case 'text':
      return (
        <Input
          aria-label={label}
          style={{ width: '100%' }}
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
        />
      )
  }
}

/**
 * The chips of the filter in force: one for each condition and group of its root, which closes to remove it, and Clear
 * all. `locale` formats a number.
 */
export function TableFilterChips({
  columns,
  filter,
  locale,
  onChange,
}: {
  columns: readonly FilterColumn[]
  filter: FilterGroup
  locale: string
  onChange: (next: FilterGroup | undefined) => void
}) {
  const t = useText()
  const nodes = groupNodes(filter)
  const number = new Intl.NumberFormat(locale)
  const text = (node: FilterNode): string => {
    if (isGroup(node)) {
      return fillText(t(groupMode(node) === 'all' ? 'shell.table.filterGroupAll' : 'shell.table.filterGroupAny'), {
        count: String(countConditions(node)),
      })
    }
    const column = columns.find((candidate) => candidate.key === node.field)
    const operator = t(`shell.table.filterOp.${node.op}`)
    const given =
      node.value === undefined || isUnary(node.op)
        ? undefined
        : typeof node.value === 'number'
          ? number.format(node.value)
          : (column?.options?.find((option) => option.value === node.value)?.label ?? node.value)
    return [column?.title ?? node.field, operator, given].filter((part) => part !== undefined).join(' ')
  }
  return (
    <Flex gap="small" align="center" wrap>
      {nodes.map((node, index) => (
        // oxlint-disable-next-line axis/no-antd-tag -- A removable filter chip is a control, not a tag, see docs/reference/actions-and-controls.md#text.
        <Tag
          key={index}
          closable={{ 'aria-label': t(isGroup(node) ? 'shell.table.filterRemoveGroup' : 'shell.table.filterRemove') }}
          onClose={(event) => {
            // The chip leaves with the filter, so Ant Design need not hide it.
            event.preventDefault()
            const rest = nodes.filter((_, at) => at !== index)
            onChange(rest.length > 0 ? makeGroup(groupMode(filter), rest) : undefined)
          }}
        >
          {text(node)}
        </Tag>
      ))}
      <AxisButton role="secondary" onClick={() => onChange(undefined)}>
        {t('shell.table.filterClearAll')}
      </AxisButton>
    </Flex>
  )
}
