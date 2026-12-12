import { Flex, Typography } from 'antd'
import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { StatusTag } from '../platform/StatusTag'
import {
  type AuthoringRequest,
  type AuthoringRequestChecks,
  type AuthoringRequestDiffEntry,
  fetchStudioRequest,
  findPreviewLinks,
  type PreviewLink,
  previewStudioDraft,
  ServerUnreachableError,
  type StudioRequest,
  type StudioResourceItem,
} from '../platform/studio'
import { studioResourceAddress } from '../platform/studioAddress'
import { useStudioConnection } from '../platform/studioConnection'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { useFollowJob } from '../platform/useFollowJob'
import { AxisTable } from '../platform/AxisTable'
import { ReviewMark } from '../platform/ReviewMark'
import { type Entry, EntryList } from '../platform/EntryList'
import { ResourceReference } from './ResourceReference'
import { type RequestReview, type ResultGate, requestResult, reviewFindings } from './studioAuthoringRequest'
import { StudioChanges } from './StudioChanges'
import { StudioProblemList } from './StudioProblems'
import { StudioRequestStatus } from './StudioRequestStatus'
import { StudioTestResults } from './StudioTestResults'

/**
 * The body of the Result item of a ready, failed or accepted request: Checks and review, then the request's changes,
 * `files`, which the page reads with `useRequestDiff`, folded resource by resource. Proposed (#4012): Checks and review are
 * two groups, Checks (Compile, Package tests for a draft that changes a package, Scenarios) and Review (Outcome,
 * Acceptance criteria, Checklist), a row each with its name and its verdict, which folds open to its details when it has
 * some: the compile's problems, each package's tests, the scenario results, whose names link to Studio, or to their block
 * in the changes when the draft adds the scenario, the review's summary and findings, and its outcomes not met or skipped. A row that failed
 * or asks for a look is open at first. `resources` is the application's resource list, which names a finding's resource.
 * A ready request's author sees Preview the draft after the changes when `previewHost` is set. It sends the draft's
 * preview route and follows the request with `fetchStudioRequest`, kept in memory for this visit, and is off while it
 * runs. Its status line ends with a link to each site of `resources` on the preview host, as the band's Preview does. See
 * docs/reference/ai-authoring-in-studio.md#the-diff and #preview-the-draft.
 */
export function StudioAuthoringRequestResult({
  application,
  request,
  files,
  isAuthor,
  previewHost,
  resources,
}: {
  application: string
  request: AuthoringRequest
  files: AuthoringRequestDiffEntry[]
  isAuthor: boolean
  previewHost: string | null
  resources: StudioResourceItem[]
}) {
  const sites = resources.filter((item) => item.kind === 'site')
  const t = useText()
  const { spacing } = useDesignTokens()
  const { generation, lost } = useStudioConnection()
  // The preview that the author sent in this visit and the links it ended with. It is never read back from the server.
  const [previewed, setPreviewed] = useState<{ requestId: string; value: StudioRequest; links: PreviewLink[] }>()
  const [sending, setSending] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const preview = previewed?.requestId === request.id ? previewed : null
  const previewing = preview !== null && (preview.value.status === 'queued' || preview.value.status === 'running')
  const previewId = previewing ? preview.value.id : null
  const sitesRef = useRef(sites)
  useEffect(() => {
    sitesRef.current = sites
  })
  const result = requestResult(request, isAuthor, files)

  useFollowJob(previewId === null ? null : `${application}/${previewId}/${generation}`, {
    read: (signal) => fetchStudioRequest(application, previewId!, signal),
    ends: (answer) => answer.status !== 'queued' && answer.status !== 'running',
    interval: 1000,
    waitFirst: true,
    onAnswer: (value) => setPreviewed({ requestId: request.id, value, links: [] }),
    onEnd: async (value, signal) => {
      const links = await findPreviewLinks(application, previewHost, sitesRef.current, value, signal)
      setPreviewed({ requestId: request.id, value, links })
    },
    onError: (error) => {
      if (error instanceof ServerUnreachableError) {
        lost()
        return 'stop'
      }
      console.warn(`Reading the preview '${previewId}' of the authoring request '${request.id}' failed`, error)
      return 'retry'
    },
  })

  async function previewDraft(draft: string) {
    setSending(true)
    setPreviewFailed(false)
    try {
      setPreviewed({ requestId: request.id, value: await previewStudioDraft(application, draft), links: [] })
    } catch (error) {
      if (error instanceof ServerUnreachableError) {
        lost()
      } else {
        console.warn(`Previewing the draft of the authoring request '${request.id}' of '${application}' failed`, error)
        setPreviewFailed(true)
      }
    } finally {
      setSending(false)
    }
  }

  const { checks, review, checkGates, reviewGates } = result
  const findings = review === null ? [] : reviewFindings(review)
  const details = (gate: ResultGate): ReactNode =>
    gateDetails(gate, { application, checks, review, findings, t, resources, files })
  return (
    <Flex vertical gap={spacing.md} data-testid="studio-ai-request-result">
      {/* Proposed (#4012): what was checked before Accept, in two groups as a pull request's checks and reviews are:
          Checks, what a machine ran, and Review, what a second AI judged, so a judgement never reads as a test that
          ran. A row each, its name with its verdict as a tag. A row that failed or asks for a look shows its details at
          first, as a pull request's failed checks do, and a row with nothing to show does not fold. */}
      <GateTable
        testId="studio-ai-request-checks"
        titleKey="shell.studio.aiRequest.checks"
        gates={checkGates}
        details={details}
      />
      <GateTable
        testId="studio-ai-request-review"
        titleKey="shell.studio.aiRequest.review"
        gates={reviewGates}
        details={details}
      />
      {files.length > 0 && (
        <Flex vertical gap={spacing.xs}>
          <Typography.Text strong>{t('shell.studio.aiRequest.changes')}</Typography.Text>
          <StudioChanges files={files} resources={[]} />
        </Flex>
      )}
      {isAuthor && request.state === 'ready' && previewHost !== null && request.draft !== null && (
        <Flex vertical gap={spacing.xs} align="flex-start">
          <AxisButton
            role="secondary"
            data-testid="studio-ai-request-preview"
            disabled={sending || previewing}
            onClick={() => void previewDraft(request.draft!)}
          >
            {t('shell.studio.aiRequest.previewDraft')}
          </AxisButton>
          {previewFailed && (
            <AxisAlert
              data-testid="studio-ai-request-preview-error"
              kind="error"
              message={t('shell.studio.request.sendFailed')}
            />
          )}
          {preview !== null && (
            <StudioRequestStatus request={preview.value} releaseNumber={null} previewLinks={preview.links} />
          )}
        </Flex>
      )}
    </Flex>
  )
}

/** What a row of Checks and review needs to show its details. */
interface GateSources extends Places {
  checks: AuthoringRequestChecks | null
  review: RequestReview | null
  findings: RequestReview['findings']
  t: (key: string) => string
}

/** What names a finding's resource: the application's resources and the request's diff. */
interface Places {
  application: string
  resources: StudioResourceItem[]
  files: AuthoringRequestDiffEntry[]
}

/**
 * Proposed (#4012): the resource a finding is about, which opens at the finding's path, or the file itself when Studio
 * cannot name it. A resource only the draft adds is named by the diff, so its pointer links to its block in the changes,
 * as `ResourceReference` does under a `DraftResourcesContext`.
 */
function FindingPlace({
  finding,
  application,
  resources,
  files,
}: { finding: RequestReview['findings'][number] } & Places) {
  const file = finding.file!
  const resource = resources.find((item) => item.file === file)
  const id = resource?.id ?? files.find((entry) => entry.file === file)?.id ?? undefined
  return (
    <ResourceReference
      file={file}
      resource={resource}
      id={id}
      href={
        resource === undefined ? undefined : studioResourceAddress(application, resource.id, finding.path ?? undefined)
      }
    />
  )
}

/**
 * Proposed (#4012): what a row of Checks and review folds open to, or null for a row with nothing more to show: the
 * compile's problems, each tested package's tests, the scenario results, the review's outcomes not met or skipped, or its summary and the
 * findings it leaves to look at, blocking ones first.
 */
function gateDetails(gate: ResultGate, sources: GateSources): ReactNode {
  const { checks, review, findings, t, ...places } = sources
  const { application } = places
  // A row with nothing to show has no details, so it does not fold. Not reviewed has the sentence that says why.
  if (gate.noteKey !== null) {
    return <Typography.Text>{t(gate.noteKey)}</Typography.Text>
  }
  switch (gate.key) {
    case 'compile':
      return checks === null || checks.compile.diagnostics.length === 0 ? null : (
        <StudioProblemList diagnostics={checks.compile.diagnostics} />
      )
    case 'packages':
      return checks === null || checks.packages.items.length === 0
        ? null
        : checks.packages.items.map((item) => (
            <StudioTestResults
              key={item.package}
              titled={false}
              request={{
                kind: 'test',
                status: item.status,
                package: item.package,
                packageTests: item.tests,
                scenarios: [],
              }}
            />
          ))
    case 'scenarios':
      return checks === null || checks.scenarios.items.length === 0 ? null : (
        <StudioTestResults
          titled={false}
          request={{
            kind: 'test',
            status: checks.scenarios.outcome === 'passed' ? 'succeeded' : 'failed',
            scenarios: checks.scenarios.items,
          }}
          scenarioAddressOf={(id, path) => studioResourceAddress(application, id, path)}
        />
      )
    case 'criteria':
    case 'checklist': {
      // Proposed (#4012): the plan states the criteria and the Result says whether they hold, so only the ones not met or
      // skipped show again, each led by its outcome with the reviewer's reason after it. A row whose every entry is met
      // has nothing to show and does not fold.
      const entries = (review === null ? [] : gate.key === 'criteria' ? review.criteria : review.checklist).filter(
        (entry) => entry.outcome !== 'met',
      )
      return entries.length === 0 ? null : (
        <EntryList
          entries={entries.map((entry, index) => ({
            key: index,
            lead: <ReviewMark kind={entry.outcome} />,
            text: entry.check ?? entry.item,
            note: entry.note,
          }))}
        />
      )
    }
    case 'review':
      return review === null ? null : review.summary === '' && findings.length === 0 ? null : (
        <ReviewDetails
          review={review}
          findings={findings.map((finding, index) => ({
            key: index,
            lead: <ReviewMark kind={finding.severity} />,
            text: finding.text,
            after: finding.file === null ? undefined : <FindingPlace finding={finding} {...places} />,
          }))}
        />
      )
  }
}

/** Proposed (#4012): the review's own summary, then the findings it leaves to look at. */
function ReviewDetails({ review, findings }: { review: RequestReview; findings: Entry[] }) {
  const { spacing } = useDesignTokens()
  return (
    <Flex vertical gap={spacing.sm}>
      {review.summary !== '' && (
        <Typography.Paragraph style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{review.summary}</Typography.Paragraph>
      )}
      {findings.length > 0 && <EntryList entries={findings} testId="studio-ai-request-findings" />}
    </Flex>
  )
}

/**
 * Proposed (#4012): one group of the Result's rows, Checks or Review, under its bold name: a headless, compact `AxisTable`
 * of one column, a row's name with its verdict as a `StatusTag` right after it, `spacing-xs` apart. Each row folds open to
 * its `details`, at first when it failed or asks for a look, and a row with nothing to show does not fold. Both groups
 * keep the room for folds, so their names start in one line.
 */
function GateTable({
  testId,
  titleKey,
  gates,
  details,
}: {
  testId: string
  titleKey: string
  gates: ResultGate[]
  details: (gate: ResultGate) => ReactNode
}) {
  const t = useText()
  const { spacing } = useDesignTokens()
  return (
    <Flex vertical gap={spacing.xs}>
      <Typography.Text strong>{t(titleKey)}</Typography.Text>
      <AxisTable<ResultGate>
        testId={testId}
        headless
        compact
        pagination={false}
        rowKey={(gate) => gate.key}
        dataSource={gates}
        details={details}
        openAtFirst={(gate) => gate.open}
        foldRoom
        columns={[
          {
            key: 'name',
            title: t(titleKey),
            kind: 'freeText',
            render: (_, gate) => (
              <Flex wrap gap={spacing.xs} align="center">
                {t(gate.nameKey)}
                <StatusTag tone={gate.tone}>{t(gate.verdictKey)}</StatusTag>
              </Flex>
            ),
          },
        ]}
      />
    </Flex>
  )
}
