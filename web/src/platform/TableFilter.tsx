import { FilterOutlined } from '@ant-design/icons'
import { DatePicker, Flex, Input, InputNumber, Modal, Select, Tag, theme as antTheme } from 'antd'
import dayjs from 'dayjs'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { datePickerChevrons } from './datePickerChevrons'
import { AxisButton } from './AxisButton'
import { CountBadge } from './CountBadge'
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

/** A group of all its conditions with one blank condition on the first column. */
function blankFilter(columns: readonly FilterColumn[]): FilterGroup {
  return { all: [blankCondition(columns[0])] }
}

function blankCondition(column: FilterColumn): FilterCondition {
  return { field: column.key, op: filterOps[column.kind][0] }
}

/** The text key of the name of a row's remove button: a condition or a nested group. */
function removeNameKey(node: FilterNode): string {
  return isGroup(node) ? 'shell.table.filterRemoveGroup' : 'shell.table.filterRemove'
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
      <CountBadge count={count}>
        <AxisButton
          data-testid="axis-table-filter"
          role="subtle"
          nameKey="shell.table.filter"
          icon={<FilterOutlined />}
          nameSuffix={count > 0 ? String(count) : undefined}
          onClick={() => {
            setDraft(filter ?? blankFilter(columns))
            setOpen(true)
          }}
        />
      </CountBadge>
      <Modal
        open={open}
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
 * The builder of one group: its conjunctions, its rows of conditions and nested groups, and the buttons that add
 * more, see docs/reference/tables.md#tables. The root group has no frame, and each nested group is drawn in one.
 * Only the root group offers Add group, so the builder makes at most two levels.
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
  return (
    <Flex vertical gap={spacing.xs}>
      {nodes.map((node, index) => {
        // A nested group's first row starts inside its frame's border and padding, so its side cells start there too.
        const top = isGroup(node) ? 1 + spacing.sm : 0
        return (
          <div
            key={index}
            data-testid="table-filter-row"
            style={{
              display: 'grid',
              gridTemplateColumns: '84px minmax(0,1fr) auto',
              gap: spacing.xs,
              alignItems: 'start',
            }}
          >
            <div style={{ paddingTop: top }}>
              {index === 0 && <Lead>{t('shell.table.filterWhere')}</Lead>}
              {index === 1 && (
                <Select<'all' | 'any'>
                  aria-label={t('shell.table.filterJoin')}
                  value={mode}
                  options={[
                    { value: 'all', label: t('shell.table.filterAnd') },
                    { value: 'any', label: t('shell.table.filterOr') },
                  ]}
                  onChange={(next) => onChange(makeGroup(next, nodes))}
                  style={{ width: '100%' }}
                />
              )}
              {index > 1 && <Lead>{t(mode === 'all' ? 'shell.table.filterAnd' : 'shell.table.filterOr')}</Lead>}
            </div>
            {isGroup(node) ? (
              <div
                data-testid="table-filter-group"
                style={{
                  border: `1px solid ${colour.borderSubtle}`,
                  borderRadius: radius.base,
                  padding: spacing.sm,
                  background: (depth + 1) % 2 === 1 ? colour.fillSubtle : colour.surface,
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
              <ConditionEditor columns={columns} condition={node} onChange={(next) => replace(index, next)} />
            )}
            <div style={{ paddingTop: top }}>
              <AxisButton
                role="subtle"
                nameKey={removeNameKey(node)}
                icon={meaningLooks.remove.icon}
                destructive={meaningLooks.remove.destructive}
                onClick={() => remove(index)}
              />
            </div>
          </div>
        )
      })}
      <Flex gap={spacing.xs}>
        <AxisButton role="secondary" onClick={() => onChange(makeGroup(mode, [...nodes, blankCondition(columns[0])]))}>
          {t('shell.table.filterAddCondition')}
        </AxisButton>
        {depth === 0 && (
          <AxisButton role="secondary" onClick={() => onChange(makeGroup(mode, [...nodes, blankFilter(columns)]))}>
            {t('shell.table.filterAddGroup')}
          </AxisButton>
        )}
      </Flex>
    </Flex>
  )
}

/**
 * A word that leads a row, muted and set at the text inset of a Select and centred on its height, so it lines up
 * with the Match picker or with the first control of the row.
 */
function Lead({ children }: { children: ReactNode }) {
  const { colour } = useDesignTokens()
  const { token } = antTheme.useToken()
  return (
    <Flex
      align="center"
      style={{
        minHeight: token.controlHeight,
        paddingInlineStart: token.controlPaddingHorizontal,
        color: colour.textMuted,
      }}
    >
      {children}
    </Flex>
  )
}

/** The narrowest the column and operator controls get before they wrap onto a second line, in px. */
const columnMinWidth = 120
/** The narrowest the value control gets before it wraps onto a second line, in px. */
const valueMinWidth = 140

/**
 * A flex track of a condition's row. It takes its share of the spare width by `grow`, from a basis of 0, and never
 * gets narrower than `minWidth`, so a control wraps instead of breaking, see docs/reference/tables.md#tables.
 */
const track = (grow: number, minWidth: number): CSSProperties => ({
  flexGrow: grow,
  flexShrink: 1,
  flexBasis: 0,
  minWidth,
})

/**
 * One condition: a column, an operator that fits its kind and, unless the operator takes none, a value. The three
 * share the row in the ratio 1.1 : 1 : 1.3 and wrap onto a second line when the row is too narrow, see
 * docs/reference/tables.md#tables. A value that takes none leaves an empty spacer that needs no width.
 */
function ConditionEditor({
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
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: spacing.xs }}>
      <div style={track(1.1, columnMinWidth)}>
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
      </div>
      <div style={track(1, columnMinWidth)}>
        <Select
          aria-label={t('shell.table.filterOperator')}
          style={{ width: '100%' }}
          value={condition.op}
          options={filterOps[column.kind].map((op) => ({ value: op, label: t(`shell.table.filterOp.${op}`) }))}
          onChange={(op) => onChange(isUnary(op) ? { field: condition.field, op } : { ...condition, op })}
        />
      </div>
      {isUnary(condition.op) ? (
        <div aria-hidden style={track(1.3, 0)} />
      ) : (
        <div style={track(1.3, valueMinWidth)}>
          <ValueInput column={column} value={condition.value} onChange={(value) => onChange({ ...condition, value })} />
        </div>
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
        count: countConditions(node),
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
          closable={{ 'aria-label': t(removeNameKey(node)) }}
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
