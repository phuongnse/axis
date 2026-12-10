import { Flex, Typography } from 'antd'
import type { ReactNode } from 'react'
import { EventTime } from './EventTime'
import { useDesignTokens } from './themeMode'

/**
 * One entry of a {@link Timeline}. `line` says who did what, as a sentence with the person's name in it. `time` is when,
 * or null while it goes on. An entry with a `body` is a comment, and one without is an event.
 */
export interface TimelineEntry {
  key: string
  line: ReactNode
  time: string | null
  body?: ReactNode
  testName?: string
}

/**
 * Proposed (#4012): a thing's story as a list of comments and events, oldest first, as an issue reads: the thing as its
 * first comment, then each comment and event that followed. No entry has a mark or an icon. A comment is its line and
 * its time, then its body, a `borderSubtle` rule apart from the comment above. An event is one line in `textMuted`
 * between comments.
 */
export function Timeline({ entries, testId }: { entries: TimelineEntry[]; testId?: string }) {
  const { colour, spacing } = useDesignTokens()
  return (
    <ol data-testid={testId} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {entries.map((entry, index) => {
        const comment = entry.body !== undefined
        const head = (
          <Flex wrap gap={spacing.sm} align="baseline">
            <Typography.Text style={comment ? undefined : { color: colour.textMuted }}>{entry.line}</Typography.Text>
            {entry.time !== null && (
              <Typography.Text style={{ color: colour.textMuted }}>
                <EventTime value={entry.time} />
              </Typography.Text>
            )}
          </Flex>
        )
        return (
          <li
            key={entry.key}
            data-testid={entry.testName}
            style={{
              paddingTop: index === 0 ? 0 : spacing.md,
              marginTop: comment && index > 0 ? spacing.md : 0,
              borderTop: comment && index > 0 ? `1px solid ${colour.borderSubtle}` : undefined,
            }}
          >
            {comment ? (
              <Flex vertical gap={spacing.sm}>
                {head}
                {entry.body}
              </Flex>
            ) : (
              head
            )}
          </li>
        )
      })}
    </ol>
  )
}
