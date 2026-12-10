import { Flex, Typography } from 'antd'
import type { ReactNode } from 'react'
import { SectionPart, SectionParts } from './SectionParts'
import { useDesignTokens } from './themeMode'

/**
 * One entry of a {@link Timeline}. `line` is one sentence that ends with who did it and when, such as "Plan approved on
 * <time> by Alex Morgan". An entry with a `body` is a comment, and one without is an event.
 */
export interface TimelineEntry {
  key: string
  line: ReactNode
  body?: ReactNode
  testName?: string
}

/**
 * Proposed (#4012): a thing's story as comments and events, oldest first, as an issue reads: the thing as its first
 * comment, then each comment and event that followed. No entry has a mark or an icon. Every entry's line has one look,
 * in `textMuted`, and always ends its entry: a comment's line comes under its body, so who did what and when is read
 * last everywhere. Each comment is a `SectionPart` with the events that follow it, so comments sit a rule apart that
 * reaches the page area's edges, as every page's parts do, see docs/reference/shell.md#layout ('Parts a rule apart').
 */
export function Timeline({ entries }: { entries: TimelineEntry[] }) {
  const { colour, spacing } = useDesignTokens()
  const groups: { comment: TimelineEntry; events: TimelineEntry[] }[] = []
  for (const entry of entries) {
    const last = groups.at(-1)
    if (entry.body === undefined && last !== undefined) {
      last.events.push(entry)
    } else {
      groups.push({ comment: entry, events: [] })
    }
  }
  const line = (entry: TimelineEntry) => (
    <Typography.Text key={entry.key} data-testid={entry.testName} style={{ color: colour.textMuted }}>
      {entry.line}
    </Typography.Text>
  )
  return (
    <SectionParts>
      {groups.map(({ comment, events }) => (
        <SectionPart key={comment.key} testId={comment.testName ?? `timeline-${comment.key}`}>
          <Flex vertical gap={spacing.sm}>
            {comment.body}
            {line({ ...comment, testName: undefined })}
            {events.map(line)}
          </Flex>
        </SectionPart>
      ))}
    </SectionParts>
  )
}
