import { AuthoringRequestStateTag } from './AuthoringRequestStateTag'
import { Flex, Modal, Spin, Typography } from 'antd'
import { type ReactNode, useCallback, useContext, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ActionBar } from '../platform/ActionBar'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import type { AxisAction } from '../platform/menuActions'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import { DialogFooter } from '../platform/DialogFooter'
import { FilledText } from '../platform/FilledText'
import { fillText } from '../platform/fillText'
import { PersonName } from '../platform/PersonName'
import { formatDuration, formatValue } from '../platform/formatValue'
import { PageLayout } from '../platform/PageLayout'
import { ReasonDialog } from '../platform/ReasonDialog'
import { ShellBarSlot } from '../platform/shellBarSlot'
import { studioRequestAddress, studioResourceAddress } from '../platform/studioAddress'
import { TermList, type Term } from '../platform/TermList'
import { useStudioConnection } from '../platform/studioConnection'
import {
  acceptAuthoringRequest,
  approveAuthoringRequest,
  type AuthoringRequest,
  type AuthoringRequestLink,
  type AuthoringRequestState,
  changeAuthoringRequestPlan,
  dropAuthoringRequest,
  fetchAuthoringRequest,
  fetchStudioRequest,
  requestAuthoringRequestChanges,
  retryAuthoringRequest,
  sendAuthoringRequest,
  ServerUnreachableError,
  type StudioDiagnostic,
  type StudioRequest,
  type StudioResourceItem,
} from '../platform/studio'
import { useText } from '../platform/texts'
import { Timeline, type TimelineEntry } from '../platform/Timeline'
import { useDesignTokens } from '../platform/themeMode'
import { useBulletList } from '../platform/useBulletList'
import { useFollowJob } from '../platform/useFollowJob'
import { PlatformContext } from './context'
import { changeAnchorOf, type DraftResources, DraftResourcesContext } from './draftResourcesContext'
import { ResourceReference } from './ResourceReference'
import {
  type HistoryRow,
  endedAuthoringRequestStates,
  partsDone,
  planChanges,
  requestFeed,
  requestHistory,
  requestResult,
  requestTitle,
  stoppedPart,
} from './studioAuthoringRequest'
import { StudioAuthoringRequestResult } from './StudioAuthoringRequestResult'
import { StudioRequestStatus } from './StudioRequestStatus'
import { useRequestDiff } from './useRequestDiff'

const workingStates: ReadonlySet<AuthoringRequestState> = new Set<AuthoringRequestState>([
  'working',
  'fixing',
  'checking',
  'reviewing',
])

/**
 * The code of an accept's diagnostic that says a resource changed since AI read it, see
 * docs/reference/ai-authoring-in-studio.md#accepting.
 */
const acceptConflict = 'AXC0377'

/**
 * The words of the guide bar for a state, see docs/reference/ai-authoring-in-studio.md#the-guide. `accepting` is true while
 * the author's accept is queued or running, or has succeeded and the request still reads ready. `conflicted` is true when
 * the accept the page follows met a conflict. `questions` is how many questions the plan has, which the author's words
 * count while the plan waits. `split` is true when the plan proposes parts. Proposed (#4012): a split plan without
 * questions says so to its author and counts its parts, and a split request counts its parts that are done. Gives the
 * words' text key and the values that fill it.
 */
function guideWords(
  request: AuthoringRequest,
  isAuthor: boolean,
  accepting: boolean,
  conflicted: boolean,
  questions: number,
  split: boolean,
): { key: string; values: Record<string, number> } {
  const key = guideKey(request.state, isAuthor, accepting, conflicted, questions, split)
  if (request.state === 'split') return { key, values: partsDone(request) }
  return { key, values: { count: questions > 0 ? questions : (request.plan?.parts?.length ?? 0) } }
}

/** The text key of the guide bar's words for a state, as `guideWords` gives it. */
function guideKey(
  state: AuthoringRequestState,
  isAuthor: boolean,
  accepting: boolean,
  conflicted: boolean,
  questions: number,
  split: boolean,
): string {
  if (state === 'planning') return 'shell.studio.aiRequest.guide.planning'
  if (state === 'awaitingApproval') {
    if (!isAuthor) return 'shell.studio.aiRequest.guide.awaitingApprovalOther'
    if (questions === 0 && split) return 'shell.studio.aiRequest.guide.awaitingSplit'
    if (questions === 0) return 'shell.studio.aiRequest.guide.awaitingApproval'
    return questions === 1 ? 'shell.studio.aiRequest.guide.questionsOne' : 'shell.studio.aiRequest.guide.questions'
  }
  if (workingStates.has(state)) return 'shell.studio.aiRequest.guide.working'
  if (state === 'ready') {
    if (accepting) return 'shell.studio.aiRequest.guide.accepting'
    if (!isAuthor) return 'shell.studio.aiRequest.guide.readyOther'
    return conflicted ? 'shell.studio.aiRequest.guide.conflict' : 'shell.studio.aiRequest.guide.ready'
  }
  // Proposed (#4012): a split request counts its parts that are done, and a part that waits says what it waits for.
  if (state === 'split') return 'shell.studio.aiRequest.guide.parts'
  if (state === 'blocked') return 'shell.studio.aiRequest.guide.blocked'
  if (state === 'accepted') return 'shell.studio.aiRequest.guide.accepted'
  if (state === 'dropped') return 'shell.studio.aiRequest.guide.dropped'
  return 'shell.studio.aiRequest.guide.failed'
}

/**
 * One authoring request, from its name to its state. The heading shows the name, the state as a status tag and the words
 * in full, then the sender's line and the alert of an action that failed. Under them comes the feed, one `Timeline` of
 * the request, then the Plan, Work or Parts, Result and Dropped parts that the request has. A failed request shows its failure
 * in the item where it stopped, and the Result item of a ready, failed or accepted request ends with the status of the
 * accept that the page follows. The Work item's Show the steps folds open the request's History, a table of its steps. The
 * guide bar at the foot of the window gives the request's author Approve plan, Change the plan… and Drop…, or, while the plan
 * has questions, Answer… and Drop…, where Answer… opens a dialog for the author's answers that sends them as a change of
 * plan, and Accept,
 * Ask for other changes… and Drop… on a ready request, where Ask for other changes… opens a dialog for a comment that
 * sends the request back to work. Accept sends the accept route and follows its publish request with
 * `fetchStudioRequest`, kept in memory for this visit, and reads the request again when the accept ends. An accept that
 * met conflicts shows a warning in place of its status, which names each changed resource with who changed it and when,
 * and the bar offers Make the change again and Drop…. Make the change again sends the retry route, which clears the
 * draft and sends the request back to work, and the page forgets that accept. A failed request's bar gives its author Send
 * again and Drop…, and gives every other reader the words "AI could not finish" with no actions. Send again posts the
 * request's words and its auto-accept choice as a new request, and opens that request's address.
 * Until the request waits for its author or ends, the page asks for it every second and keeps the last answer when a read
 * fails. A request that does not exist shows its line and, when `onAskAi` is given, an Ask AI link that opens the request
 * panel. `resources` is the application's resource list, which names the resources of a conflict and holds the sites that Preview the
 * draft links to on `previewHost`, see `StudioAuthoringRequestResult`. See
 * docs/reference/ai-authoring-in-studio.md#the-heading, #the-feed, #the-work-item, #the-plan, #the-plans-groups, #the-diff, #accepting and
 * #the-guide, #replies and #the-history.
 */
export function StudioAuthoringRequestPage({
  application,
  requestId,
  userId,
  onAskAi,
  resources = [],
  previewHost,
}: {
  application: string
  requestId: string
  userId: string | null
  onAskAi?: () => void
  resources?: StudioResourceItem[]
  previewHost: string | null
}) {
  const t = useText()
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const { size, spacing } = useDesignTokens()
  const { generation, lost } = useStudioConnection()
  const navigate = useNavigate()
  const [loaded, setLoaded] = useState<{ requestId: string; value: AuthoringRequest | null }>()
  // Counts the actions that changed the request, so the page follows the request again after each one.
  const [round, setRound] = useState(0)
  const [actionError, setActionError] = useState(false)
  const [changePlanOpen, setChangePlanOpen] = useState(false)
  const [answerOpen, setAnswerOpen] = useState(false)
  const [requestChangesOpen, setRequestChangesOpen] = useState(false)
  const [dropOpen, setDropOpen] = useState(false)
  const [acting, setActing] = useState(false)
  // The accept that the author sent in this visit, which the page follows to its end. It is never read back from the server.
  const [accept, setAccept] = useState<{ requestId: string; value: StudioRequest }>()
  const followed = accept?.requestId === requestId ? accept.value : null
  const pending = followed !== null && (followed.status === 'queued' || followed.status === 'running')

  useFollowJob(`${application}/${requestId}/${generation}/${round}`, {
    read: (signal) => fetchAuthoringRequest(application, requestId, signal),
    ends: (answer) => answer === null || endedAuthoringRequestStates.has(answer.state),
    interval: 1000,
    onAnswer: (value) => setLoaded({ requestId, value }),
    onEnd: (value) => setLoaded({ requestId, value }),
    onError: (error) => {
      if (error instanceof ServerUnreachableError) {
        lost()
        return 'stop'
      }
      console.warn(`Reading the authoring request '${requestId}' of '${application}' failed`, error)
      return 'retry'
    },
  })

  useFollowJob(pending ? `${application}/${followed.id}/${generation}` : null, {
    read: (signal) => fetchStudioRequest(application, followed!.id, signal),
    ends: (answer) => answer.status !== 'queued' && answer.status !== 'running',
    interval: 1000,
    waitFirst: true,
    onAnswer: (value) => setAccept({ requestId, value }),
    onEnd: (value) => {
      setAccept({ requestId, value })
      setRound((current) => current + 1)
    },
    onError: (error) => {
      if (error instanceof ServerUnreachableError) {
        lost()
        return 'stop'
      }
      console.warn(`Reading the accept '${followed?.id}' of the authoring request '${requestId}' failed`, error)
      return 'retry'
    },
  })

  // The diff of a request that has a Result, read here so the pointers of the Work item and of the checks, which the
  // Result shows, can name a resource only the draft adds and open its block.
  const current = loaded?.requestId === requestId ? loaded.value : null
  const hasResult = current !== null && requestFeed(current).some((key) => key === 'result')
  const files = useRequestDiff(application, hasResult ? current : null)
  const [opened, setOpened] = useState<DraftResources['opened']>(null)
  const open = useCallback((file: string) => setOpened((previous) => ({ file, count: (previous?.count ?? 0) + 1 })), [])
  // An accepted request has its resources in the application, so its pointers link to them as every other page's do.
  const accepted = current?.state === 'accepted'
  const draftResources = useMemo<DraftResources | null>(() => {
    const added = files.filter((file) => file.change === 'added' && file.id !== null)
    return accepted || added.length === 0 ? null : { added, anchorOf: changeAnchorOf, open, opened }
  }, [accepted, files, open, opened])

  if (loaded?.requestId !== requestId) {
    return <Spin />
  }
  const request = loaded.value
  if (request === null) {
    return (
      <Flex vertical gap="small" data-testid="studio-ai-request-not-found">
        <Typography.Text>{t('shell.studio.aiRequest.notFound')}</Typography.Text>
        {onAskAi !== undefined && (
          <AxisButton role="secondary" onClick={onAskAi}>
            {t('shell.studio.aiRequest.askAi')}
          </AxisButton>
        )}
      </Flex>
    )
  }

  const isAuthor = request.author === userId
  const accepting =
    isAuthor && request.state === 'ready' && followed !== null && (pending || followed.status === 'succeeded')
  // The conflicts of the accept the page follows, which only the author sees. The bar then offers Make the change again
  // and Drop… and no Accept, see docs/reference/ai-authoring-in-studio.md#accepting.
  const conflicts =
    isAuthor && request.state === 'ready' && followed?.status === 'failed'
      ? followed.diagnostics.filter((diagnostic) => diagnostic.code === acceptConflict)
      : []
  const conflicted = conflicts.length > 0
  // While the plan has questions its author answers them in place of approving it, see
  // docs/reference/ai-authoring-in-studio.md#the-plans-groups.
  const questions = request.plan?.questions.length ?? 0
  const asking = isAuthor && request.state === 'awaitingApproval' && questions > 0
  // Proposed (#4012): a plan that proposes parts is approved as a split, see #4012.
  const split = (request.plan?.parts?.length ?? 0) > 0
  const words = guideWords(request, isAuthor, accepting, conflicted, questions, split)
  const result = requestResult(request, isAuthor)
  const author = <PersonName id={request.author} name={request.authorName ?? request.author} />
  const formatTime = (value: string) => formatValue({ name: 'time', type: 'date-time' }, value, {}, { locale, text: t })
  /**
   * Proposed (#4012): the line of what the request's author did, one sentence that ends with when and then who, such as
   * "Approved on <time> by Alex Morgan". What AI did has no such line.
   */
  const did = (key: string, time: string) => (
    <FilledText text={t(key)} parts={{ name: author, time: formatTime(time) }} />
  )
  const feed = requestFeed(request)
  const failure =
    result.failureKey === null ? null : (
      <AxisAlert
        kind="error"
        data-testid="studio-ai-request-failure"
        message={fillText(t('shell.studio.aiRequest.failure.line'), { reason: t(result.failureKey) })}
      />
    )
  const stopped = stoppedPart(request)
  /** Proposed (#4012): the heading of a part of the timeline and its line, one sentence that says what the part holds. */
  const heading = (name: 'request' | 'planChange' | 'plan' | 'work' | 'parts' | 'result') => ({
    title: t(`shell.studio.aiRequest.part.${name}`),
    line: t(`shell.studio.aiRequest.part.${name}.line`),
  })
  const paragraph = (text: string) => (
    <Typography.Paragraph style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{text}</Typography.Paragraph>
  )
  // Proposed (#4012): the page reads as an issue: the request as its first part, under the page's heading and with no
  // heading of its own, then each part and event that followed, oldest first, with no marks.
  const timeline: TimelineEntry[] = [
    // Proposed (#4012): a part's facts come first, as a page's first part, see docs/reference/shell.md#page-header ('Facts
    // as the first part'): the split request it belongs to, the parts it needs and the parts that need it, each a link to
    // its request with its state.
    ...(request.partOf === undefined
      ? []
      : [
          {
            key: 'facts',
            testName: 'studio-ai-request-facts',
            body: <PartFacts application={application} request={request} partOf={request.partOf} />,
          },
        ]),
    // Proposed (#4012): the request's words have a heading once they are no longer the first part, as every part after
    // the first has, see the Timeline's heading.
    {
      key: 'request',
      testName: 'studio-ai-request-words',
      heading: request.partOf === undefined ? undefined : heading('request'),
      line: did('shell.studio.aiRequest.sentBy', request.sentAt),
      body: paragraph(request.text),
    },
    ...planChanges(request).map((step, index): TimelineEntry => ({
      key: `planChange-${index}`,
      heading: heading('planChange'),
      line: did('shell.studio.aiRequest.timeline.askedForPlan', step.startedAt),
      body: paragraph(step.summary),
    })),
  ]
  for (const key of feed) {
    if (key === 'plan') {
      timeline.push({
        key: 'plan',
        heading: heading('plan'),
        testName: 'studio-ai-request-plan-entry',
        body: <PlanBody key={request.id} request={request} failure={stopped === 'plan' ? failure : null} />,
      })
      if (request.approvedAt !== null) {
        timeline.push({
          key: 'approved',
          line: did(
            split ? 'shell.studio.aiRequest.timeline.approvedSplit' : 'shell.studio.aiRequest.timeline.approved',
            request.approvedAt,
          ),
        })
      }
    } else if (key === 'work') {
      timeline.push({
        key: 'work',
        heading: heading('work'),
        body: (
          <WorkBody
            key={request.id}
            application={application}
            request={request}
            resources={resources}
            failure={stopped === 'work' ? failure : null}
          />
        ),
      })
    } else if (key === 'parts') {
      timeline.push({
        key: 'parts',
        heading: heading('parts'),
        body: <PartsBody application={application} parts={request.parts ?? []} />,
      })
    } else if (key === 'result') {
      timeline.push({
        key: 'result',
        heading: heading('result'),
        body: (
          <Flex vertical gap={spacing.sm}>
            {/* The accept's status or its conflict comes first, above the checks, the review and the changes. */}
            {followed !== null &&
              (conflicted ? (
                <AcceptConflict application={application} conflicts={conflicts} resources={resources} />
              ) : (
                <StudioRequestStatus request={followed} releaseNumber={null} />
              ))}
            <StudioAuthoringRequestResult
              application={application}
              request={request}
              files={files}
              isAuthor={isAuthor}
              previewHost={previewHost}
              sites={resources.filter((item) => item.kind === 'site')}
            />
          </Flex>
        ),
      })
      if (request.state === 'accepted' && request.finishedAt !== null) {
        timeline.push({ key: 'accepted', line: did('shell.studio.aiRequest.timeline.accepted', request.finishedAt) })
      }
    } else if (request.finishedAt !== null) {
      timeline.push({ key: 'dropped', line: did('shell.studio.aiRequest.timeline.dropped', request.finishedAt) })
    }
  }

  /** Keeps the request that an action answered and follows it again. */
  const adopt = (answered: AuthoringRequest) => {
    setLoaded({ requestId, value: answered })
    setRound((current) => current + 1)
  }
  /** Runs an action of the request's author and keeps its answer. A failure shows the page's alert above the plan. */
  const act = async <T,>(action: () => Promise<T>, then: (answer: T) => void) => {
    setActionError(false)
    setActing(true)
    try {
      then(await action())
    } catch (failure) {
      console.warn(`An action on the authoring request '${requestId}' of '${application}' failed`, failure)
      setActionError(true)
    } finally {
      setActing(false)
    }
  }
  const fold: AxisAction[] = []
  if (isAuthor && request.state === 'awaitingApproval' && !asking) {
    fold.push({
      key: 'changePlan',
      labelKey: 'shell.studio.aiRequest.changePlan',
      disabled: acting,
      onClick: () => setChangePlanOpen(true),
    })
  }
  if (isAuthor && request.state === 'ready' && !accepting && !conflicted) {
    fold.push({
      key: 'requestChanges',
      labelKey: 'shell.studio.aiRequest.requestChanges',
      disabled: acting,
      onClick: () => setRequestChangesOpen(true),
    })
  }
  if (
    isAuthor &&
    (request.state === 'planning' ||
      request.state === 'awaitingApproval' ||
      workingStates.has(request.state) ||
      request.state === 'failed' ||
      request.state === 'split' ||
      request.state === 'blocked' ||
      (request.state === 'ready' && !accepting))
  ) {
    fold.push({
      key: 'drop',
      labelKey: 'shell.studio.aiRequest.drop',
      disabled: acting,
      onClick: () => setDropOpen(true),
    })
  }

  return (
    <div data-testid="studio-ai-request">
      <PageLayout
        title={requestTitle(request)}
        line={t('shell.studio.aiRequest.kind')}
        tags={<AuthoringRequestStateTag state={request.state} testId="studio-ai-request-state" />}
      >
        {actionError && (
          <AxisAlert data-testid="studio-ai-request-error" kind="error" message={t('shell.studio.aiRequest.failed')} />
        )}
        <div data-testid="studio-ai-request-feed">
          <DraftResourcesContext.Provider value={draftResources}>
            <Timeline entries={timeline} />
          </DraftResourcesContext.Provider>
        </div>
        <ShellBarSlot>
          <ActionBar
            data-testid="studio-ai-request-guide"
            start={<span>{fillText(t(words.key), words.values)}</span>}
            fold={fold}
            end={
              asking ? (
                <AxisButton
                  role="finish"
                  data-testid="studio-ai-request-answer"
                  disabled={acting}
                  onClick={() => setAnswerOpen(true)}
                >
                  {t('shell.studio.aiRequest.answer')}
                </AxisButton>
              ) : isAuthor && request.state === 'awaitingApproval' ? (
                <AxisButton
                  role="finish"
                  data-testid="studio-ai-request-approve"
                  disabled={acting}
                  onClick={() => void act(() => approveAuthoringRequest(application, requestId), adopt)}
                >
                  {t(split ? 'shell.studio.aiRequest.approveSplit' : 'shell.studio.aiRequest.approve')}
                </AxisButton>
              ) : isAuthor && request.state === 'ready' && !accepting && !conflicted ? (
                <AxisButton
                  role="finish"
                  data-testid="studio-ai-request-accept"
                  disabled={acting}
                  onClick={() =>
                    void act(
                      () => acceptAuthoringRequest(application, requestId),
                      (sent) => setAccept({ requestId, value: sent }),
                    )
                  }
                >
                  {t('shell.studio.aiRequest.accept')}
                </AxisButton>
              ) : isAuthor && request.state === 'ready' && conflicted ? (
                <AxisButton
                  role="finish"
                  data-testid="studio-ai-request-retry"
                  disabled={acting}
                  onClick={() =>
                    void act(
                      () => retryAuthoringRequest(application, requestId),
                      (answered) => {
                        setAccept(undefined)
                        adopt(answered)
                      },
                    )
                  }
                >
                  {t('shell.studio.aiRequest.retry')}
                </AxisButton>
              ) : isAuthor && request.state === 'failed' ? (
                <AxisButton
                  role="finish"
                  data-testid="studio-ai-request-send-again"
                  disabled={acting}
                  onClick={() =>
                    void act(
                      () => sendAuthoringRequest(application, { text: request.text, autoAccept: request.autoAccept }),
                      (sent) => navigate(studioRequestAddress(application, sent.id)),
                    )
                  }
                >
                  {t('shell.studio.aiRequest.sendAgain')}
                </AxisButton>
              ) : undefined
            }
          />
        </ShellBarSlot>
        {changePlanOpen && (
          <ReasonDialog
            title={t('shell.studio.aiRequest.changePlan.title')}
            label={t('shell.studio.aiRequest.changePlan.label')}
            help=""
            finishText={t('shell.studio.aiRequest.changePlan.send')}
            cancelText={t('shell.studio.cancel')}
            requiredMessage={t('shell.studio.aiRequest.changePlan.required')}
            tooLongMessage={t('shell.studio.aiRequest.changePlan.tooLong')}
            maxLength={2000}
            failedText={t('shell.studio.aiRequest.failed')}
            onSend={async (comment) => {
              adopt(await changeAuthoringRequestPlan(application, requestId, comment))
              return { ok: true }
            }}
            onClose={() => setChangePlanOpen(false)}
            onChanged={() => setActionError(false)}
          />
        )}
        {answerOpen && (
          <ReasonDialog
            title={t('shell.studio.aiRequest.answer.title')}
            label={t('shell.studio.aiRequest.answer.label')}
            help={t('shell.studio.aiRequest.answer.help')}
            finishText={t('shell.studio.aiRequest.changePlan.send')}
            cancelText={t('shell.studio.cancel')}
            requiredMessage={t('shell.studio.aiRequest.answer.required')}
            tooLongMessage={t('shell.studio.aiRequest.changePlan.tooLong')}
            maxLength={2000}
            failedText={t('shell.studio.aiRequest.failed')}
            onSend={async (answers) => {
              adopt(await changeAuthoringRequestPlan(application, requestId, answers))
              return { ok: true }
            }}
            onClose={() => setAnswerOpen(false)}
            onChanged={() => setActionError(false)}
          />
        )}
        {requestChangesOpen && (
          <ReasonDialog
            title={t('shell.studio.aiRequest.requestChanges.title')}
            label={t('shell.studio.aiRequest.requestChanges.label')}
            help={t('shell.studio.aiRequest.requestChanges.help')}
            finishText={t('shell.studio.aiRequest.requestChanges.send')}
            cancelText={t('shell.studio.cancel')}
            requiredMessage={t('shell.studio.aiRequest.requestChanges.required')}
            tooLongMessage={t('shell.studio.aiRequest.requestChanges.tooLong')}
            maxLength={2000}
            failedText={t('shell.studio.aiRequest.failed')}
            onSend={async (comment) => {
              adopt(await requestAuthoringRequestChanges(application, requestId, comment))
              return { ok: true }
            }}
            onClose={() => setRequestChangesOpen(false)}
            onChanged={() => setActionError(false)}
          />
        )}
        <Modal
          open={dropOpen}
          width={size.dialog.small}
          title={t('shell.studio.aiRequest.drop.title')}
          footer={
            <DialogFooter
              destructive
              finishText={t('shell.studio.aiRequest.drop.confirm')}
              cancelText={t('shell.studio.cancel')}
              onFinish={() => {
                setDropOpen(false)
                void act(() => dropAuthoringRequest(application, requestId), adopt)
              }}
              onCancel={() => setDropOpen(false)}
            />
          }
          onCancel={() => setDropOpen(false)}
        >
          {t('shell.studio.aiRequest.drop.body')}
        </Modal>
      </PageLayout>
    </div>
  )
}

/**
 * The body of the Work item, see docs/reference/ai-authoring-in-studio.md#the-work-item: the failure of a request that stopped
 * here, then, once it has steps, the History. Proposed (#4012): the History always shows, with no line of the steps'
 * count and time and no fold, a table of every step with no paging, newest first, see
 * docs/reference/ai-authoring-in-studio.md#the-history. A
 * run of writes is one row that opens to each write, and a write names its resource, a link when `resources`, the
 * application's resource list, holds it, or, for a resource only the draft adds, a link to its block in the Result's
 * diff, see `ResourceReference`.
 */
function WorkBody({
  application,
  request,
  resources,
  failure,
}: {
  application: string
  request: AuthoringRequest
  resources: StudioResourceItem[]
  failure: ReactNode
}) {
  const t = useText()
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const { spacing } = useDesignTokens()
  const hasSteps = (request.steps ?? []).length > 0
  const columns: AxisColumn<HistoryRow>[] = [
    {
      key: 'step',
      title: t('shell.studio.aiRequest.history.step'),
      kind: 'freeText',
      render: (_, row) => {
        if (row.step === null) {
          return null
        }
        const words = fillText(t(row.step.key), row.step.values)
        if (row.resource === null) {
          return words
        }
        const { kind, id, name } = row.resource
        const found = resources.find((item) => item.id === id)
        return (
          <>
            {words}{' '}
            <ResourceReference
              file={found?.file ?? id ?? ''}
              resource={found ?? (kind && name ? { kind, name } : undefined)}
              id={id}
              href={found ? studioResourceAddress(application, found.id) : undefined}
            />
          </>
        )
      },
    },
    {
      key: 'result',
      title: t('shell.studio.aiRequest.history.result'),
      kind: 'freeText',
      render: (_, row) => (row.result === null ? null : fillText(t(row.result.key), row.result.values)),
    },
    {
      key: 'startedAt',
      title: t('shell.studio.aiRequest.history.started'),
      kind: 'fixed',
      render: (_, row) => formatValue({ name: 'startedAt', type: 'date-time' }, row.startedAt, {}, { locale, text: t }),
    },
    {
      key: 'duration',
      title: t('shell.studio.aiRequest.history.duration'),
      kind: 'fixed',
      render: (_, row) => (row.ms === null ? null : formatDuration(row.ms, locale, t)),
    },
  ]
  return (
    <Flex vertical gap={spacing.xs}>
      {failure}
      {/* Proposed (#4012): the steps show in full, with no line of their count and time and no Show the steps. */}
      {hasSteps && (
        <AxisTable<HistoryRow>
          testId="studio-ai-request-history"
          pagination={false}
          rowKey={(row) => row.key}
          dataSource={requestHistory(request)}
          rowsIn={(row) => row.rows}
          columns={columns}
        />
      )}
    </Flex>
  )
}

/**
 * The body of the Plan item, see docs/reference/ai-authoring-in-studio.md#the-plan: the failure of a request that stopped
 * here, then what AI is doing while it writes the plan, or the plan's summary and, under it, the reason of a plan that
 * finds no change, under the heading Why no change is needed. Proposed (#4012): the rest of the plan always shows in full,
 * with no fold: the plan's groups in the order of docs/reference/ai-authoring-in-studio.md#the-plans-groups, each only
 * when it has something: the questions with their options and the recommended one marked, what changes, the decisions,
 * the risks, the acceptance criteria, the checklist, the suggested split and the implementation notes.
 */
function PlanBody({ request, failure }: { request: AuthoringRequest; failure: ReactNode }) {
  const t = useText()
  const { spacing } = useDesignTokens()
  const bullets = useBulletList()
  const summary = request.plan?.summary ?? ''
  const plan = request.plan
  const changes = plan?.changes ?? []
  const group = (key: string, heading: string, content: ReactNode) => (
    <Flex vertical gap={spacing.xs} key={key} data-testid="studio-ai-request-plan-group">
      <Typography.Text strong>{t(heading)}</Typography.Text>
      {content}
    </Flex>
  )
  const list = (items: ReactNode[], testId?: string) => (
    <ul style={bullets.list} data-testid={testId}>
      {items.map((item, index) => (
        <li key={index} style={bullets.item}>
          {item}
        </li>
      ))}
    </ul>
  )
  /** Proposed (#4012): an entry of two sentences, such as a decision then why, reads as one line that wraps. */
  const lines = (first: string, second: string) => `${first} ${second}`
  return (
    <Flex vertical gap={spacing.md} data-testid="studio-ai-request-plan">
      {failure}
      {request.state === 'planning' ? (
        <Typography.Text>{t('shell.studio.aiRequest.plan.writing')}</Typography.Text>
      ) : (
        request.plan !== null && (
          <>
            <Flex wrap gap="small" align="center">
              <Typography.Text style={{ whiteSpace: 'pre-wrap' }}>{summary}</Typography.Text>
            </Flex>
            {plan !== null &&
              plan.noChange?.trim() &&
              group(
                'noChange',
                'shell.studio.aiRequest.plan.noChange',
                <Typography.Text style={{ whiteSpace: 'pre-wrap' }}>{plan.noChange}</Typography.Text>,
              )}
            {/* Proposed (#4012): the plan shows in full, with no Show the plan. */}
            {plan !== null && changes.length > 0 && (
              <Flex vertical gap={spacing.md}>
                {plan.questions.length > 0 &&
                  group(
                    'questions',
                    'shell.studio.aiRequest.plan.questions',
                    <ul style={bullets.list}>
                      {plan.questions.map((question, index) => (
                        <li key={index} style={bullets.item}>
                          {question.question}
                          <ul style={bullets.list}>
                            {question.options.map((option, position) => (
                              <li key={position} style={bullets.item}>
                                {question.recommended === position + 1
                                  ? fillText(t('shell.studio.aiRequest.plan.recommended'), { option })
                                  : option}
                              </li>
                            ))}
                          </ul>
                        </li>
                      ))}
                    </ul>,
                  )}
                {group('changes', 'shell.studio.aiRequest.plan.changes', list(changes))}
                {plan.decisions.length > 0 &&
                  group(
                    'decisions',
                    'shell.studio.aiRequest.plan.decisions',
                    list(plan.decisions.map((entry) => lines(entry.decision, entry.reason))),
                  )}
                {plan.risks.length > 0 && group('risks', 'shell.studio.aiRequest.plan.risks', list(plan.risks))}
                {plan.checks.length > 0 && group('checks', 'shell.studio.aiRequest.plan.checks', list(plan.checks))}
                {plan.checklist.length > 0 &&
                  group(
                    'checklist',
                    'shell.studio.aiRequest.plan.checklist',
                    list(plan.checklist.map((entry) => lines(entry.item, entry.how))),
                  )}
                {/* Proposed (#4012): the Suggested split, a bulleted list of the parts' titles with no numbers, shows until the
                    split is approved, when the request's Parts show the parts. */}
                {request.parts === undefined &&
                  plan.parts !== undefined &&
                  plan.parts.length > 0 &&
                  group(
                    'parts',
                    'shell.studio.aiRequest.plan.parts',
                    list(
                      plan.parts.map((part) => part.title),
                      'studio-ai-request-plan-parts',
                    ),
                  )}
                {plan.details.length > 0 && group('notes', 'shell.studio.aiRequest.plan.notes', list(plan.details))}
              </Flex>
            )}
          </>
        )
      )}
    </Flex>
  )
}

/**
 * Proposed (#4012): the Parts of a split request, see docs/reference/ai-authoring-in-studio.md#a-split-request, as an issue
 * lists its sub-issues: a `headless` table of one column, its parts in the plan's order, each row the part's title as a
 * link to its own request with its state's status tag right after it, as a page's heading has its title then its tag. No
 * number and no header. A part that waits for earlier parts reads Blocked, and its tag alone says so.
 */
function PartsBody({ application, parts }: { application: string; parts: AuthoringRequestLink[] }) {
  const t = useText()
  const columns: AxisColumn<AuthoringRequestLink>[] = [
    {
      key: 'title',
      title: t('shell.studio.aiRequests.request'),
      kind: 'freeText',
      render: (_, row) => <RequestLink application={application} target={row} testId="studio-ai-request-part-link" />,
    },
  ]
  return (
    <AxisTable<AuthoringRequestLink>
      testId="studio-ai-request-parts"
      headless
      pagination={false}
      rowKey={(row) => row.id}
      dataSource={parts}
      columns={columns}
    />
  )
}

/**
 * Proposed (#4012): a link to another authoring request with its state, as the Parts list and a part's facts show each
 * request they name: its title, which opens its page, then its state's tag.
 */
function RequestLink({
  application,
  target,
  testId,
}: {
  application: string
  target: AuthoringRequestLink
  testId?: string
}) {
  const { spacing } = useDesignTokens()
  return (
    <Flex align="center" gap={spacing.xs} wrap>
      <Link data-testid={testId} to={studioRequestAddress(application, target.id)}>
        {target.title}
      </Link>
      <AuthoringRequestStateTag state={target.state} />
    </Flex>
  )
}

/**
 * Proposed (#4012): the facts of a part of a split request, as a strip of `TermList`, see
 * docs/reference/actions-and-controls.md#facts: Parent request, the split request it belongs to; Blocked by, the parts it
 * needs; and Blocking, the parts that need it. The split's plan fixes them, so each shows for as long as it has a part,
 * whatever the part's state, and the bar says what the part waits for. Several links sit in a row, as a references field
 * shows its links.
 */
function PartFacts({
  application,
  request,
  partOf,
}: {
  application: string
  request: AuthoringRequest
  partOf: AuthoringRequestLink
}) {
  const t = useText()
  const { spacing } = useDesignTokens()
  const links = (targets: AuthoringRequestLink[]) => (
    <Flex wrap gap={spacing.md}>
      {targets.map((target) => (
        <RequestLink key={target.id} application={application} target={target} />
      ))}
    </Flex>
  )
  const related = (key: 'blockedBy' | 'blocking', targets: AuthoringRequestLink[] | undefined): Term[] =>
    targets === undefined || targets.length === 0
      ? []
      : [{ key, term: t(`shell.studio.aiRequest.facts.${key}`), value: links(targets) }]
  const terms: Term[] = [
    { key: 'partOf', term: t('shell.studio.aiRequest.facts.partOf'), value: links([partOf]) },
    ...related('blockedBy', request.blockedBy),
    ...related('blocking', request.blocking),
  ]
  return <TermList row terms={terms} />
}

/**
 * The warning that stands in place of "Not accepted" when the accept the page follows met conflicts, see
 * docs/reference/ai-authoring-in-studio.md#accepting. Each conflict is one bullet: the resource's title, then who changed
 * it and when, or only the title when no change is found. The title is a `ResourceReference` link to the resource in
 * Studio, and a resource the list does not hold yet is named by its file, as plain muted text.
 */
function AcceptConflict({
  application,
  conflicts,
  resources,
}: {
  application: string
  conflicts: StudioDiagnostic[]
  resources: StudioResourceItem[]
}) {
  const t = useText()
  const bullets = useBulletList()
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  return (
    <AxisAlert
      kind="warning"
      data-testid="studio-ai-request-conflict"
      message={t('shell.studio.aiRequest.conflict')}
      description={
        <ul style={bullets.list}>
          {conflicts.map((conflict) => {
            const resource = resources.find((item) => item.id === conflict.resourceId)
            const name = (
              <ResourceReference
                file={conflict.file || conflict.resourceId || ''}
                resource={resource}
                href={
                  resource !== undefined && conflict.resourceId
                    ? studioResourceAddress(application, conflict.resourceId)
                    : undefined
                }
              />
            )
            const time = formatValue(
              { name: 'changedAt', type: 'date-time' },
              conflict.changedAt ?? null,
              {},
              { locale, text: t },
            )
            return (
              <li
                key={`${conflict.resourceId ?? ''}|${conflict.file}`}
                data-testid="studio-ai-request-conflict-item"
                style={bullets.item}
              >
                {conflict.changedBy ? (
                  <FilledText
                    text={t('shell.studio.aiRequest.conflict.item')}
                    parts={{
                      name,
                      author: conflict.changedBy,
                      time: <time dateTime={conflict.changedAt ?? undefined}>{time}</time>,
                    }}
                  />
                ) : (
                  name
                )}
              </li>
            )
          })}
        </ul>
      }
    />
  )
}
