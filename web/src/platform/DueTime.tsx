import { Flex } from 'antd'
import { formatValue } from './formatValue'
import { StatusTag } from './StatusTag'
import { useText } from './texts'

const dueAtField = { name: 'dueAt', type: 'date-time' } as const

/**
 * A task's due date and time, with the Overdue `StatusTag` in `attention` beside it while the task is overdue, see
 * docs/reference/task-inbox-widget.md and docs/reference/process-inspector-widget.md. The task inbox and the step run
 * panel share it. Proposed (#4408): the run panel's Due, once for a task for several people.
 */
export function DueTime({ value, overdue, locale }: { value: string; overdue: boolean; locale: string }) {
  const t = useText()
  return (
    <Flex gap="small" align="center">
      {formatValue(dueAtField, value, {}, { locale, text: t })}
      {overdue && <StatusTag tone="attention">{t('shell.tasks.overdue')}</StatusTag>}
    </Flex>
  )
}
