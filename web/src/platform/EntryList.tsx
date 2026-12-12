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
  /** The entry's reason or how, a line of its own under it, or null for none. */
  note?: ReactNode
}

/**
 * Proposed (#4012): a bulleted list of entries, each its lead, its text and what ends its line, with its reason or how
 * as a line of its own under it, in the text colour, so the reason never reads as part of the entry: a plan's decisions
 * and checklist, and a review's outcomes and findings. It draws its bullets through `useBulletList`.
 */
export function EntryList({ entries, testId }: { entries: Entry[]; testId?: string }) {
  const bullets = useBulletList()
  return (
    <ul style={bullets.list} data-testid={testId}>
      {entries.map((entry) => (
        <li key={entry.key} style={bullets.item}>
          {entry.lead !== undefined && <>{entry.lead} </>}
          {entry.text}
          {entry.after !== undefined && <> {entry.after}</>}
          {entry.note !== undefined && entry.note !== null && <div>{entry.note}</div>}
        </li>
      ))}
    </ul>
  )
}
