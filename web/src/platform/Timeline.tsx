import { Flex, Typography } from 'antd'
import type { ReactNode } from 'react'
import { SectionPart, SectionParts } from './SectionParts'
import { useDesignTokens } from './themeMode'

/**
 * One entry of a {@link Timeline}. A part has a `body`, and an event has none. `line`, when it has one, is one sentence
 * of what a person did, ending with when and then who, such as "Approved on <time> by Alex Morgan". What AI did has no
 * line, as the part's heading and body already show it.
 */
export interface TimelineEntry {
  key: string
  line?: ReactNode
  body?: ReactNode
  /**
   * A part's heading and the line under it, which says what the part holds for the reader now, as every part of a page
   * has. None for the first part, which sits under the page's own heading.
   */
  heading?: { title: string; line: string }
  testName?: string
}

/**
 * Proposed (#4012): a thing's story as parts and events, oldest first, as an issue reads: the thing as its first part,
 * then each part and event that followed. No entry has a mark or an icon. Each part is a `SectionPart` with the events
 * that follow it, so parts sit a rule apart that reaches the page area's edges, as every page's parts do, see
 * docs/reference/shell.md#layout ('Parts a rule apart'). The lines of what people did end their part, under its body,
 * in `textMuted`, so who did what and when is read last everywhere.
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
            {[comment, ...events]
              .filter((entry) => entry.line !== undefined)
              .map((entry) => (
                <Typography.Text
                  key={entry.key}
                  data-testid={entry === comment ? undefined : entry.testName}
                  style={{ color: colour.textMuted }}
                >
                  {entry.line}
                </Typography.Text>
              ))}
          </Flex>
        </SectionPart>
      ))}
    </SectionParts>
  )
}
