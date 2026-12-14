import type { ReactNode } from 'react'
import { useBulletList } from './useBulletList'

/**
 * One bulleted entry: an optional lead, such as a `ReviewMark`, its text, an optional reason that goes on in the same line,
 * and an optional end, such as a resource's link. `key` keeps the entry's place when the list changes.
 */
export type Entry = { key?: string; lead?: ReactNode; text: ReactNode; reason?: ReactNode; end?: ReactNode }

/**
 * A bulleted list of entries, drawn through `useBulletList`, see docs/reference/shared-widgets.md#which-widget and
 * docs/reference/ai-authoring-in-studio.md#the-plans-groups. Each entry reads on one line: the lead, the text, the reason
 * and the end, with one space between them and no punctuation added, as the words already end as the author wrote them.
 * A wrapped line sits under the words. Data attributes pass to the list.
 */
export function EntryList({ entries, ...data }: { entries: Entry[] } & Record<`data-${string}`, string | undefined>) {
  const bullets = useBulletList()
  return (
    <ul style={bullets.list} {...data}>
      {entries.map((entry, index) => (
        <li key={entry.key ?? index} style={bullets.item}>
          {entry.lead != null && <>{entry.lead} </>}
          {entry.text}
          {entry.reason != null && <> {entry.reason}</>}
          {entry.end != null && <> {entry.end}</>}
        </li>
      ))}
    </ul>
  )
}
