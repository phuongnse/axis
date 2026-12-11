import type { ReactNode } from 'react'
import { SectionPart, SectionParts } from './SectionParts'

/** One part of a {@link Timeline}. */
export interface TimelineEntry {
  key: string
  body: ReactNode
  /**
   * A part's heading and the line under it, which says what the part holds for the reader now, as every part of a page
   * has. None for the first part, which sits under the page's own heading.
   */
  heading?: { title: string; line: string }
  testName?: string
}

/**
 * Proposed (#4012): a thing's story as parts, oldest first, as an issue reads: the thing as its first part, then each part
 * that followed. No part has a mark or an icon, and none has a line of who did what and when: the platform's audit will
 * show that for the whole system. Each part is a `SectionPart`, so parts sit a rule apart that reaches the page area's
 * edges, as every page's parts do, see docs/reference/shell.md#layout ('Parts a rule apart').
 */
export function Timeline({ entries }: { entries: TimelineEntry[] }) {
  return (
    <SectionParts>
      {entries.map((entry) => (
        <SectionPart key={entry.key} testId={entry.testName ?? `timeline-${entry.key}`} heading={entry.heading}>
          {entry.body}
        </SectionPart>
      ))}
    </SectionParts>
  )
}
