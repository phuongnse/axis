import type { ReactNode } from 'react'
import { useBulletList } from './useBulletList'

/** One entry of an {@link EntryList}. */
export interface Entry {
  key: string | number
  /** What leads the entry, such as a review's `ReviewMark`, before its text. */
  lead?: ReactNode
  text: ReactNode
  /** What ends the entry's line, such as the resource a finding is about. */
  after?: ReactNode
  /** The entry's reason, which goes on after its text in the same line, or null for none. */
  note?: ReactNode
}

/**
 * Proposed (#4012): a bulleted list of entries, each its lead, its text, its reason and what ends it, in one line that
 * wraps, as one thought reads: a plan's decisions and a review's outcomes and findings. A line breaks only where what
 * follows is another kind of thing, see docs/reference/actions-and-controls.md#text. It draws its bullets through
 * `useBulletList`.
 */
export function EntryList({ entries, testId }: { entries: Entry[]; testId?: string }) {
  const bullets = useBulletList()
  return (
    <ul style={bullets.list} data-testid={testId}>
      {entries.map((entry) => (
        <li key={entry.key} style={bullets.item}>
          {entry.lead !== undefined && <>{entry.lead} </>}
          {entry.text}
          {entry.note !== undefined && entry.note !== null && <> {entry.note}</>}
          {entry.after !== undefined && <> {entry.after}</>}
        </li>
      ))}
    </ul>
  )
}
