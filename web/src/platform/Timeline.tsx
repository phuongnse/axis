import { Flex, Typography } from 'antd'
import type { ReactNode } from 'react'
import { SectionPart, SectionParts } from './SectionParts'
import { useDesignTokens } from './themeMode'

/**
 * One entry of a {@link Timeline}. A comment has a `body`, and its `line` is one sentence that ends with who did it and
 * when, such as "Plan proposed on <time> by AI". An event has no body, and its `line` is a clause that goes on the line
 * of the comment before it, such as "approved on <time> by Alex Morgan".
 */
export interface TimelineEntry {
  key: string
  line: ReactNode
  body?: ReactNode
  /** A comment's heading and the line under it that says what the comment is, as every part of a page has. */
  heading?: { title: string; line: string }
  testName?: string
}

/**
 * Proposed (#4012): a thing's story as comments and events, oldest first, as an issue reads: the thing as its first
 * comment, then each comment and event that followed. No entry has a mark or an icon. A comment has a heading and
 * the line under it that says what it is, as every part of a page has. Every entry's line has one look,
 * in `textMuted`, and always ends its entry: a comment's line comes under its body, so who did what and when is read
 * last everywhere. The events after a comment join its line as clauses, such as "Plan proposed on <time> by AI, approved
 * on <time> by Alex Morgan", so a comment ends in one line, never in a stack of lines. Each comment is a `SectionPart`
 * with the events that follow it, so comments sit a rule apart that reaches the page area's edges, as every page's parts
 * do, see docs/reference/shell.md#layout ('Parts a rule apart').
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
  return (
    <SectionParts>
      {groups.map(({ comment, events }) => (
        <SectionPart key={comment.key} testId={comment.testName ?? `timeline-${comment.key}`} heading={comment.heading}>
          <Flex vertical gap={spacing.sm}>
            {comment.body}
            <Typography.Text style={{ color: colour.textMuted }}>
              {comment.line}
              {events.map((event) => (
                <span key={event.key} data-testid={event.testName}>
                  {', '}
                  {event.line}
                </span>
              ))}
            </Typography.Text>
          </Flex>
        </SectionPart>
      ))}
    </SectionParts>
  )
}
