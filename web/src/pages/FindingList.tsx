import type { ReactNode } from 'react'
import { EntryList } from '../platform/EntryList'
import { ReviewMark } from '../platform/ReviewMark'
import { type AuthoringRequestDiffEntry, type ReviewFinding, type StudioResourceItem } from '../platform/studio'
import { studioResourceAddress } from '../platform/studioAddress'
import { ResourceReference } from './ResourceReference'

/**
 * A review's findings, each led by its {@link ReviewMark} and ended by the resource it is about, as a bulleted
 * {@link EntryList}. The Outcome row of the Review group and the Accept anyway dialog both draw findings through it, see
 * docs/reference/ai-authoring-in-studio.md#what-the-review-found and #accepting. A finding's resource links to Studio, or to
 * its block in the changes when the draft adds it, and a finding about no place has none. It draws nothing for no findings.
 */
export function FindingList({
  application,
  findings,
  resources,
  files,
}: {
  application: string
  findings: ReviewFinding[]
  resources: StudioResourceItem[]
  files: AuthoringRequestDiffEntry[]
}) {
  if (findings.length === 0) {
    return null
  }

  /** A finding's resource: a link to it in Studio, or to its block in the changes when the draft adds it. */
  function reference(finding: ReviewFinding): ReactNode {
    const file = finding.file ?? ''
    const found = resources.find((item) => item.file === file)
    const added = files.find((item) => item.file === file)
    return (
      <ResourceReference
        file={file}
        resource={found ?? (added?.kind && added.name ? { kind: added.kind, name: added.name } : undefined)}
        id={found?.id ?? added?.id}
        href={found ? studioResourceAddress(application, found.id, finding.path ?? undefined) : undefined}
      />
    )
  }

  return (
    <EntryList
      entries={findings.map((finding, index) => ({
        key: `${index}`,
        lead: <ReviewMark kind={finding.severity} />,
        text: finding.text,
        end: finding.file === null ? undefined : reference(finding),
      }))}
    />
  )
}
