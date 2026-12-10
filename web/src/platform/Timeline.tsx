import { Flex, Typography } from 'antd'
import type { ReactNode } from 'react'
import { useDesignTokens } from './themeMode'

/**
 * One entry of a {@link Timeline}. `line` is one sentence that ends with who did it and when, such as "Approved by Alex
 * Morgan on <time>". An entry with a `body` is a comment, and one without is an event.
 */
export interface TimelineEntry {
  key: string
  line: ReactNode
  body?: ReactNode
  testName?: string
}

/**
 * Proposed (#4012): a thing's story as a list of comments and events, oldest first, as an issue reads: the thing as its
 * first comment, then each comment and event that followed. No entry has a mark or an icon. Every entry's line has one
 * look, in `textMuted`, and always ends its entry: a comment's line comes under its body, so who did what and when is
 * read last everywhere. A comment sits a `borderSubtle` rule apart from the entry above. An event is its line alone.
 */
export function Timeline({ entries, testId }: { entries: TimelineEntry[]; testId?: string }) {
  const { colour, spacing } = useDesignTokens()
  return (
    <ol data-testid={testId} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {entries.map((entry, index) => {
        const comment = entry.body !== undefined
        const line = <Typography.Text style={{ color: colour.textMuted }}>{entry.line}</Typography.Text>
        return (
          <li
            key={entry.key}
            data-testid={entry.testName}
            style={{
              paddingTop: index === 0 ? 0 : comment ? spacing.md : spacing.sm,
              marginTop: comment && index > 0 ? spacing.md : 0,
              borderTop: comment && index > 0 ? `1px solid ${colour.borderSubtle}` : undefined,
            }}
          >
            {comment ? (
              <Flex vertical gap={spacing.sm}>
                {entry.body}
                {line}
              </Flex>
            ) : (
              line
            )}
          </li>
        )
      })}
    </ol>
  )
}
