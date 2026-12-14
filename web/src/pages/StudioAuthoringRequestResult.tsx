import { Flex, Typography } from 'antd'
import type { HTMLAttributes, ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import { EntryList } from '../platform/EntryList'
import { ReviewMark } from '../platform/ReviewMark'
import { StatusTag } from '../platform/StatusTag'
import {
  type AuthoringRequest,
  type AuthoringRequestDiffEntry,
  fetchStudioRequest,
  findPreviewLinks,
  type PreviewLink,
  previewStudioDraft,
  type ReviewFinding,
  ServerUnreachableError,
  type StudioRequest,
  type StudioResourceItem,
} from '../platform/studio'
import { studioFileAddress, studioResourceAddress } from '../platform/studioAddress'
import { useStudioConnection } from '../platform/studioConnection'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { useFollowJob } from '../platform/useFollowJob'
import { ResourceReference } from './ResourceReference'
import {
  gateNameKeys,
  hasDetails,
  opensAtFirst,
  type RequestResult,
  type ResultGate,
  verdictKeys,
} from './studioAuthoringRequest'
import { StudioChanges } from './StudioChanges'
import { StudioProblemList } from './StudioProblems'
import { StudioRequestStatus } from './StudioRequestStatus'
import { StudioTestResults } from './StudioTestResults'

/**
 * The body of the Result part of a ready, failed or accepted request: two groups, Checks and Review, each a bold name over a
 * table of rows, then the request's changes, `files`, which the page reads with `useRequestDiff`, folded resource by resource.
 * `result` is the page's `requestResult`, computed once by the page. A row is its name with its verdict, and it folds open to
 * its details, see docs/reference/ai-authoring-in-studio.md#the-results-groups. A finding's resource links to Studio, or to
 * its block in the changes when the draft adds it, and the scenario results link to their scenarios. A ready request's author
 * sees Preview the draft after the changes when `previewHost` is set. It sends the draft's preview route and follows the
 * request with `fetchStudioRequest`, kept in memory for this visit, and is off while it runs. Its status line ends with a
 * link to each site in `resources` on the preview host, as the band's Preview does. See docs/reference/ai-authoring-in-studio.md#the-diff
 * and #preview-the-draft.
 */
export function StudioAuthoringRequestResult({
  application,
  request,
  files,
  isAuthor,
  previewHost,
  result,
  resources,
}: {
  application: string
  request: AuthoringRequest
  files: AuthoringRequestDiffEntry[]
  isAuthor: boolean
  previewHost: string | null
  result: RequestResult
  resources: StudioResourceItem[]
}) {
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
  const sites = resources.filter((item) => item.kind === 'site')
  const sitesRef = useRef(sites)
  useEffect(() => {
    sitesRef.current = sites
  })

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

  /** The details a row folds open to, by its key, see docs/reference/ai-authoring-in-studio.md#the-results-groups. */
  const detailsOf = (gate: ResultGate): ReactNode => {
    switch (gate.key) {
      case 'compile':
        return <StudioProblemList diagnostics={gate.diagnostics} />
      case 'packages':
        return (
          <Flex vertical gap={spacing.sm}>
            {gate.items.map((item) => (
              <Flex vertical gap={spacing.xs} key={item.package}>
                {gate.items.length > 1 && <Typography.Text strong>{item.package}</Typography.Text>}
                <StudioTestResults
                  titled={false}
                  request={{
                    kind: 'test',
                    status: item.status,
                    package: item.package,
                    packageTests: item.tests,
                    scenarios: null,
                  }}
                  fileAddressOf={(file, line) => studioFileAddress(application, file, line)}
                />
              </Flex>
            ))}
          </Flex>
        )
      case 'scenarios':
        return (
          <StudioTestResults
            titled={false}
            request={{
              kind: 'test',
              status: gate.outcome === 'passed' ? 'succeeded' : 'failed',
              scenarios: gate.items,
            }}
            scenarioAddressOf={(id, path) => studioResourceAddress(application, id, path)}
          />
        )
      case 'outcome':
        return (
          <Flex vertical gap={spacing.xs}>
            {gate.summary !== null && (
              <Typography.Paragraph style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{gate.summary}</Typography.Paragraph>
            )}
            {gate.reasonKey !== null && <Typography.Text>{t(gate.reasonKey)}</Typography.Text>}
            {gate.findings.length > 0 && (
              <EntryList
                entries={gate.findings.map((finding, index) => ({
                  key: `${index}`,
                  lead: <ReviewMark kind={finding.severity} />,
                  text: finding.text,
                  end: finding.file === null ? undefined : findingReference(finding),
                }))}
              />
            )}
          </Flex>
        )
      case 'criteria':
      case 'checklist':
        return (
          <EntryList
            entries={gate.entries.map((entry, index) => ({
              key: `${index}`,
              lead: <ReviewMark kind={entry.outcome} />,
              text: entry.check ?? entry.item ?? '',
              reason: entry.note,
            }))}
          />
        )
    }
  }

  /** A finding's resource: a link to it in Studio, or to its block in the changes when the draft adds it. */
  function findingReference(finding: ReviewFinding): ReactNode {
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
    <Flex vertical gap={spacing.sm} data-testid="studio-ai-request-result">
      <ResultGroup
        name={t('shell.studio.aiRequest.checks')}
        testId="studio-ai-request-checks"
        gates={result.checkGates}
        detailsOf={detailsOf}
      />
      <ResultGroup
        name={t('shell.studio.aiRequest.review')}
        testId="studio-ai-request-review"
        gates={result.reviewGates}
        detailsOf={detailsOf}
      />
      {files.length > 0 && (
        <Flex vertical gap={spacing.xs}>
          <Typography.Text strong>{t('shell.studio.aiRequest.changes')}</Typography.Text>
          <StudioChanges files={files} resources={resources} />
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

/**
 * One group of the Result: its bold name over a headless, compact, one-column table of its rows, each row its name with its
 * verdict. A row folds open only when it has details, and the rows that failed or ask for a look open at first. The room
 * for folds is kept in both groups, so their names start in one line, see docs/reference/ai-authoring-in-studio.md#the-results-groups.
 */
function ResultGroup({
  name,
  testId,
  gates,
  detailsOf,
}: {
  name: string
  testId: string
  gates: ResultGate[]
  detailsOf: (gate: ResultGate) => ReactNode
}) {
  const t = useText()
  const { spacing } = useDesignTokens()
  const columns: AxisColumn<ResultGate>[] = [
    {
      key: 'gate',
      kind: 'freeText',
      render: (_, gate) => (
        <Flex align="center" gap={spacing.xs} wrap>
          <Typography.Text>{t(gateNameKeys[gate.key])}</Typography.Text>
          <StatusTag tone={gate.tone}>{t(verdictKeys[gate.verdict])}</StatusTag>
        </Flex>
      ),
    },
  ]
  return (
    <Flex vertical gap={spacing.xs}>
      <Typography.Text strong>{name}</Typography.Text>
      <AxisTable<ResultGate>
        headless
        compact
        foldRoom
        pagination={false}
        columns={columns}
        rowKey={(gate) => gate.key}
        dataSource={gates}
        openAtFirst={opensAtFirst}
        details={(gate) => (hasDetails(gate) ? detailsOf(gate) : null)}
        rowAttributes={(gate) =>
          ({
            'data-testid': 'studio-ai-request-gate',
            'data-gate': gate.key,
            'data-verdict': gate.verdict,
          }) as HTMLAttributes<HTMLElement>
        }
        testId={testId}
      />
    </Flex>
  )
}
