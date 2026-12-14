import { Flex, Modal, Spin, Typography } from 'antd'
import { type ReactNode, useCallback, useContext, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ActionBar } from '../platform/ActionBar'
import { AuthoringRequestStateTag } from '../platform/AuthoringRequestStateTag'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { AxisChoiceField } from '../platform/AxisChoiceField'
import type { AxisAction } from '../platform/menuActions'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import { DialogFooter } from '../platform/DialogFooter'
import { EntryList } from '../platform/EntryList'
import { FilledText } from '../platform/FilledText'
import { fillText } from '../platform/fillText'
import { formatDuration, formatValue } from '../platform/formatValue'
import { LinkList } from '../platform/LinkList'
import { PageLayout } from '../platform/PageLayout'
import { ReasonDialog } from '../platform/ReasonDialog'
import { SectionPart, SectionParts } from '../platform/SectionParts'
import { ShellBarSlot } from '../platform/shellBarSlot'
import { studioRequestAddress, studioResourceAddress } from '../platform/studioAddress'
import { useStudioConnection } from '../platform/studioConnection'
import {
  acceptAuthoringRequest,
  answerAuthoringRequest,
  approveAuthoringRequest,
  type AuthoringPlan,
  type AuthoringRequest,
  type AuthoringRequestLink,
  changeAuthoringRequestPlan,
  dropAuthoringRequest,
  fetchAuthoringRequest,
  fetchStudioRequest,
  requestAuthoringRequestChanges,
  retryAuthoringRequest,
  type ReviewFinding,
  sendAuthoringRequest,
  ServerUnreachableError,
  type StudioDiagnostic,
  type StudioRequest,
  type StudioResourceItem,
} from '../platform/studio'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { type Term, TermList } from '../platform/TermList'
import { useBulletList } from '../platform/useBulletList'
import { useFollowJob } from '../platform/useFollowJob'
import { PlatformContext } from './context'
import { changeAnchorOf, type DraftResources, DraftResourcesContext } from './draftResourcesContext'
import { FindingList } from './FindingList'
import { ResourceReference } from './ResourceReference'
import {
  appHolds,
  appName,
  canDrop,
  type FeedEntry,
  type HistoryRow,
  endedAuthoringRequestStates,
  openBlockingFindings,
  openQuestions,
  partsDone,
  proposedParts,
  requestFeed,
  requestHistory,
  requestResult,
  requestTitle,
  stoppedAt,
} from './studioAuthoringRequest'
import { StudioAuthoringRequestResult } from './StudioAuthoringRequestResult'
import { StudioRequestStatus } from './StudioRequestStatus'
import { useRequestDiff } from './useRequestDiff'

/**
 * The code of an accept's diagnostic that says a resource changed since AI read it, see
 * docs/reference/ai-authoring-in-studio.md#accepting.
 */
const acceptConflict = 'AXC0377'

/** The longest comment the request-changes route takes, see docs/reference/authoring-requests.md#routes. */
const commentLimit = 2000

/**
 * The comment of Ask AI to fix it: the `lead` line, then one line "- <text>" for each blocking finding, cut to the longest
 * comment the route takes, see docs/reference/ai-authoring-in-studio.md#the-guide.
 */
function fixComment(lead: string, findings: ReviewFinding[]): string {
  return [lead, ...findings.map((finding) => `- ${finding.text}`)].join('\n').slice(0, commentLimit)
}

/** The state the guide bar's words depend on, see `guideWords`. */
interface GuideState {
  /** The author's plan waits with its questions, and `questions` counts them. */
  asking: boolean
  questions: number
  /** How many open blocking findings `blocking` counts. */
  count: number
  /** AI waits for the author's answer to a question of the work. */
  answering: boolean
  /** The plan proposes a split, which its author approves. */
  split: boolean
  /** The author's split request, whose parts show how many are done. */
  parts: boolean
  /** The request waits for the parts it is blocked by, for its author. */
  blocked: boolean
  /** The request paused at the usage limit, for its author. */
  paused: boolean
  /** An accept met conflicts, for its author. */
  conflicted: boolean
  /** The newest review left open blocking findings on a ready request, for its author, and `count` counts them. */
  blocking: boolean
  /** An outside app holds the request, for its author. */
  app: boolean
}

/**
 * The words of the guide bar, see docs/reference/ai-authoring-in-studio.md#the-guide. They say only what the state tag
 * cannot: the questions the author's plan waits for, while `asking` is true, the question AI asks during the work, while
 * `answering` is true, the split the plan proposes, while `split` is true, how many parts are done, while `parts` is true,
 * the parts a blocked part waits for, while `blocked` is true, the pause at the usage limit, while `paused` is true, the
 * conflict of an accept, while `conflicted` is true, the open blocking findings, while `blocking` is true, or the app's line, while `app` is true, see
 * docs/reference/ai-authoring-in-studio.md#an-outside-apps-request. Otherwise the bar has no words, so the result is null.
 * The pause's words take its time as `{time}`, and the parts' words take `{done}` and `{count}`.
 */
function guideWords(state: GuideState): string | null {
  if (state.asking)
    return state.questions === 1
      ? 'shell.studio.aiRequest.guide.questionsOne'
      : 'shell.studio.aiRequest.guide.questions'
  if (state.answering) return 'shell.studio.aiRequest.guide.question'
  if (state.split) return 'shell.studio.aiRequest.guide.split'
  if (state.parts) return 'shell.studio.aiRequest.guide.parts'
  if (state.blocked) return 'shell.studio.aiRequest.guide.blocked'
  if (state.paused) return 'shell.studio.aiRequest.guide.paused'
  if (state.conflicted) return 'shell.studio.aiRequest.guide.conflict'
  if (state.blocking)
    return state.count === 1 ? 'shell.studio.aiRequest.guide.blockingOne' : 'shell.studio.aiRequest.guide.blocking'
  if (state.app) return 'shell.studio.aiRequest.guide.app'
  return null
}

/**
 * One authoring request, from its name to its state. The heading shows the name, the state as a status tag and the line
 * "AI request". The request's words come first with no heading, then the story of the request as `SectionParts`: one
 * Change of plan part for each comment that asked for another plan, then Plan, Work and Result, each a part a rule apart
 * with one line under its heading, with no marks, no who-did-what-when lines and no folds. A failed request shows its
 * failure in the part where it stopped, and an action's alert sits under the words. The Work part's body is its History,
 * a table of its steps, always shown. The guide bar at the foot of the window gives the request's author Approve plan, Change the plan… and Drop…, or, while the plan
 * has questions, Answer… and Drop…, where Answer… opens a dialog for the author's answers that sends them as a change of
 * plan. While the plan proposes a split, the bar offers Approve the split, Change the plan… and Drop…, with Suggested split
 * in the Plan part. On a ready request the bar offers Accept,
 * Ask for other changes… and Drop… on a ready request, where Ask for other changes… opens a dialog for a comment that
 * sends the request back to work. Accept sends the accept route and follows its publish request with
 * `fetchStudioRequest`, kept in memory for this visit, and reads the request again when the accept ends. An accept that
 * met conflicts shows a warning in place of its status, which names each changed resource with who changed it and when,
 * and the bar offers Make the change again and Drop…. Make the change again sends the retry route, which clears the
 * draft and sends the request back to work, and the page forgets that accept. A failed request's bar gives its author Send
 * again and Drop…. Send again posts the request's words and its auto-accept choice as a new request, and opens that
 * request's address. The bar shows only to the author, and only while they have an action: no reader who is not the
 * author sees it, and no accepting, accepted, dropped or no-change request shows it. While AI waits on a question of the work,
 * every reader sees the question in the Work part, and its author's bar offers Answer… and Drop…, where Answer… opens
 * "Answer AI's question" and sends the answer route. A request paused at the usage limit shows its pause in the bar, with
 * Drop… and no other action. A split request shows Parts in place of Work, a table of its parts with their state tags, and its
 * bar reads "<n> of <m> parts are done" beside Drop…, see docs/reference/ai-authoring-in-studio.md#a-split-request. A part's
 * page starts with its facts, Parent request, Blocked by and Blocking, and its words get the heading Request. A blocked
 * part's bar reads "Starts once the parts it is blocked by are done" beside Drop….
 * While the newest review of a ready request left a blocking finding open, its author's bar reads "<n> blocking findings"
 * and its main action is Ask AI to fix it, which asks for changes with each blocking finding, in place of Accept. Accept
 * anyway… beside Drop… opens a dialog that lists only the blocking findings through `FindingList` and sends the same accept
 * route as Accept, see docs/reference/ai-authoring-in-studio.md#the-guide and #accepting.
 * While an outside app holds the request, the Plan or Work part shows the app's line to every reader, and the bar gives its
 * author the same words without the full stop, see docs/reference/ai-authoring-in-studio.md#an-outside-apps-request.
 * Until the request waits for its author or ends, the page asks for it every second and keeps the last answer when a read
 * fails. A request that does not exist shows its line and, when `onAskAi` is given, an Ask AI link that opens the request
 * panel. `resources` is the application's resource list, which names the resources of a conflict, the findings and the changes,
 * and holds the sites that Preview the draft links to on `previewHost`, see `StudioAuthoringRequestResult`. The Result's rows
 * come from `requestResult`, which runs once here with the diff's files, see
 * docs/reference/ai-authoring-in-studio.md#the-heading, #the-feed, #the-work-item, #the-plan, #the-plans-groups, #the-diff, #accepting and
 * #the-guide, #replies, #the-history and #an-outside-apps-request.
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
  const [questionOpen, setQuestionOpen] = useState(false)
  const [requestChangesOpen, setRequestChangesOpen] = useState(false)
  const [dropOpen, setDropOpen] = useState(false)
  const [acceptAnywayOpen, setAcceptAnywayOpen] = useState(false)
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
  const hasResult = current !== null && requestFeed(current).some((entry) => entry.key === 'result')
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
  // The questions AI asks during the work, which every reader sees in the Work part and only the author answers, see
  // docs/reference/ai-authoring-in-studio.md#the-work-item. While they wait, the author's bar offers Answer… in place of the plan's.
  const workQuestions = openQuestions(request)
  const answering = isAuthor && workQuestions !== null
  const asking = isAuthor && request.state === 'awaitingApproval' && questions > 0 && !answering
  // A request paused at the usage limit says when it carries on, see docs/reference/ai-authoring-in-studio.md#the-guide.
  const pausedAt = request.pausedUntil ?? null
  const paused = isAuthor && pausedAt !== null
  const pausedTime =
    pausedAt === null ? '' : formatValue({ name: 'pausedUntil', type: 'date-time' }, pausedAt, {}, { locale, text: t })
  // The parts a waiting plan proposes, which its author approves as a split in place of the plan, see
  // docs/reference/ai-authoring-in-studio.md#when-a-plan-counts-as-too-large. A plan with questions proposes none.
  const split = request.state === 'awaitingApproval' ? proposedParts(request.plan) : null
  // How many parts of a split request are done, which its author's bar says, see docs/reference/ai-authoring-in-studio.md#the-guide.
  const progress = partsDone(request)
  // An outside app holds the request while it is planned, worked or fixed, so its line says so, see
  // docs/reference/ai-authoring-in-studio.md#an-outside-apps-request. The bar's words say it to the author only.
  const holds = appHolds(request)
  const appLine = holds
    ? fillText(t(isAuthor ? 'shell.studio.aiRequest.app.author' : 'shell.studio.aiRequest.app.other'), {
        app: appName(request),
      })
    : null
  // The blocking findings the newest review left open on a ready request, which only its author sees. The bar then asks AI to
  // fix them and offers Accept anyway…, see docs/reference/ai-authoring-in-studio.md#the-guide.
  const blocking =
    isAuthor && request.state === 'ready' && !accepting && !conflicted ? openBlockingFindings(request) : []
  const mustFix = blocking.length > 0
  const words = guideWords({
    asking,
    questions,
    count: blocking.length,
    answering,
    split: isAuthor && split !== null,
    parts: isAuthor && progress !== null,
    blocked: isAuthor && request.state === 'blocked',
    paused,
    conflicted,
    blocking: mustFix,
    app: isAuthor && holds,
  })
  // The Result's rows are computed once per render, from the request's steps and the files of its diff, see
  // docs/reference/ai-authoring-in-studio.md#the-results-groups.
  const result = requestResult(request, isAuthor, files)
  const feed = requestFeed(request)
  const stopped = stoppedAt(request)
  const failure =
    result.failureKey === null ? null : (
      <AxisAlert
        kind="error"
        data-testid="studio-ai-request-failure"
        message={fillText(t('shell.studio.aiRequest.failure.line'), { reason: t(result.failureKey) })}
      />
    )
  /** One part of the story after the words, see docs/reference/ai-authoring-in-studio.md#the-feed. */
  const feedPart = (entry: FeedEntry, index: number) => {
    if (entry.key === 'changeOfPlan') {
      return (
        <SectionPart
          key={`changeOfPlan-${index}`}
          testId="studio-ai-request-change-of-plan"
          heading={{
            title: t('shell.studio.aiRequest.part.changeOfPlan'),
            line: t('shell.studio.aiRequest.part.changeOfPlan.line'),
          }}
        >
          <Typography.Text style={{ whiteSpace: 'pre-wrap' }}>{entry.comment}</Typography.Text>
        </SectionPart>
      )
    }
    if (entry.key === 'plan') {
      return (
        <SectionPart
          key="plan"
          testId="studio-ai-request-plan-part"
          heading={{ title: t('shell.studio.aiRequest.part.plan'), line: t('shell.studio.aiRequest.part.plan.line') }}
        >
          <PlanBody
            key={request.id}
            request={request}
            appLine={appLine}
            failure={stopped === 'plan' ? failure : null}
          />
        </SectionPart>
      )
    }
    if (entry.key === 'parts') {
      return (
        <SectionPart
          key="parts"
          testId="studio-ai-request-parts-part"
          heading={{ title: t('shell.studio.aiRequest.part.parts'), line: t('shell.studio.aiRequest.part.parts.line') }}
        >
          <SplitParts application={application} parts={request.parts ?? []} />
        </SectionPart>
      )
    }
    if (entry.key === 'work') {
      return (
        <SectionPart
          key="work"
          testId="studio-ai-request-work-part"
          heading={{ title: t('shell.studio.aiRequest.part.work'), line: t('shell.studio.aiRequest.part.work.line') }}
        >
          <WorkBody
            key={request.id}
            application={application}
            request={request}
            resources={resources}
            appLine={appLine}
            questions={workQuestions}
            failure={stopped === 'work' ? failure : null}
          />
        </SectionPart>
      )
    }
    return (
      <SectionPart
        key="result"
        testId="studio-ai-request-result-part"
        heading={{ title: t('shell.studio.aiRequest.part.result'), line: t('shell.studio.aiRequest.part.result.line') }}
      >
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
            result={result}
            resources={resources}
          />
        </Flex>
      </SectionPart>
    )
  }

  /** Keeps the request that an action answered and follows it again. */
  const adopt = (answered: AuthoringRequest) => {
    setLoaded({ requestId, value: answered })
    setRound((current) => current + 1)
  }
  /**
   * Runs an action of the request's author and keeps its answer. A failure shows the page's alert under the request's words,
   * in the first part.
   */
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
  /** Sends the accept route and follows its publish request, for Accept and for Accept anyway. */
  const sendAccept = () =>
    void act(
      () => acceptAuthoringRequest(application, requestId),
      (sent) => setAccept({ requestId, value: sent }),
    )
  const fold: AxisAction[] = []
  if (isAuthor && request.state === 'awaitingApproval' && !asking && !answering) {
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
  if (mustFix) {
    fold.push({
      key: 'acceptAnyway',
      labelKey: 'shell.studio.aiRequest.acceptAnyway',
      disabled: acting,
      onClick: () => setAcceptAnywayOpen(true),
    })
  }
  if (isAuthor && canDrop(request, accepting)) {
    fold.push({
      key: 'drop',
      labelKey: 'shell.studio.aiRequest.drop',
      disabled: acting,
      onClick: () => setDropOpen(true),
    })
  }

  // The answer to AI's question of the work replaces Approve plan, which the engine would refuse, see
  // docs/reference/ai-authoring-in-studio.md#replies. A paused request has no main action.
  const main: ReactNode | undefined = answering ? (
    <AxisButton
      role="finish"
      data-testid="studio-ai-request-answer-question"
      disabled={acting}
      onClick={() => setQuestionOpen(true)}
    >
      {t('shell.studio.aiRequest.answer')}
    </AxisButton>
  ) : asking ? (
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
      data-testid={split === null ? 'studio-ai-request-approve' : 'studio-ai-request-approve-split'}
      disabled={acting}
      onClick={() => void act(() => approveAuthoringRequest(application, requestId), adopt)}
    >
      {t(split === null ? 'shell.studio.aiRequest.approve' : 'shell.studio.aiRequest.approveSplit')}
    </AxisButton>
  ) : mustFix ? (
    <AxisButton
      role="finish"
      data-testid="studio-ai-request-fix"
      disabled={acting}
      onClick={() =>
        void act(
          () =>
            requestAuthoringRequestChanges(
              application,
              requestId,
              fixComment(t('shell.studio.aiRequest.fix.comment'), blocking),
            ),
          adopt,
        )
      }
    >
      {t('shell.studio.aiRequest.fix')}
    </AxisButton>
  ) : isAuthor && request.state === 'ready' && !accepting && !conflicted ? (
    <AxisButton role="finish" data-testid="studio-ai-request-accept" disabled={acting} onClick={sendAccept}>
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

  // The line under the name names the AIs that co-authored the request, see docs/reference/ai-authoring-in-studio.md#the-heading.
  const coAuthors = request.coAuthors ?? []
  const kindLine =
    coAuthors.length === 0
      ? t('shell.studio.aiRequest.kind')
      : fillText(t('shell.studio.aiRequest.kind.coAuthored'), {
          names: new Intl.ListFormat(locale, { type: 'conjunction' }).format(coAuthors),
        })

  return (
    <div data-testid="studio-ai-request">
      <PageLayout
        title={requestTitle(request)}
        line={kindLine}
        tags={<AuthoringRequestStateTag state={request.state} testId="studio-ai-request-state" />}
      >
        <div data-testid="studio-ai-request-feed">
          <DraftResourcesContext.Provider value={draftResources}>
            <SectionParts>
              {request.partOf !== undefined && (
                <PartFacts
                  key="facts"
                  application={application}
                  partOf={request.partOf}
                  blockedBy={request.blockedBy ?? []}
                  blocking={request.blocking ?? []}
                />
              )}
              <SectionPart
                testId="studio-ai-request-words"
                heading={
                  request.partOf === undefined
                    ? undefined
                    : {
                        title: t('shell.studio.aiRequest.part.request'),
                        line: t('shell.studio.aiRequest.part.request.line'),
                      }
                }
              >
                <Flex vertical gap={spacing.sm}>
                  <Typography.Paragraph style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
                    {request.text}
                  </Typography.Paragraph>
                  {actionError && (
                    <AxisAlert
                      data-testid="studio-ai-request-error"
                      kind="error"
                      message={t('shell.studio.aiRequest.failed')}
                    />
                  )}
                </Flex>
              </SectionPart>
              {feed.map(feedPart)}
            </SectionParts>
          </DraftResourcesContext.Provider>
        </div>
        {isAuthor && (main !== undefined || fold.length > 0) && (
          <ShellBarSlot>
            <ActionBar
              data-testid="studio-ai-request-guide"
              start={
                words === null ? undefined : (
                  <span>
                    {fillText(t(words), {
                      count: split?.length ?? progress?.count ?? (mustFix ? blocking.length : questions),
                      done: progress?.done ?? 0,
                      app: appName(request),
                      time: pausedTime,
                    })}
                  </span>
                )
              }
              fold={fold}
              end={main}
            />
          </ShellBarSlot>
        )}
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
        {questionOpen && workQuestions !== null && (
          <ReasonDialog
            optional
            title={t('shell.studio.aiRequest.question.title')}
            label={t('shell.studio.aiRequest.question.note')}
            help={t('shell.studio.aiRequest.question.noteHelp')}
            finishText={t('shell.studio.aiRequest.question.send')}
            cancelText={t('shell.studio.cancel')}
            tooLongMessage={t('shell.studio.aiRequest.changePlan.tooLong')}
            maxLength={2000}
            failedText={t('shell.studio.aiRequest.failed')}
            onSend={async (note, values) => {
              const answers = (values.answers as string[]).map((option, index) => ({
                question: index + 1,
                option: Number(option),
              }))
              adopt(
                await answerAuthoringRequest(application, requestId, {
                  answers,
                  ...(note.trim() === '' ? {} : { note }),
                }),
              )
              return { ok: true }
            }}
            onClose={() => setQuestionOpen(false)}
            onChanged={() => setActionError(false)}
          >
            {workQuestions.map((question, index) => (
              <AxisChoiceField
                key={index}
                name={['answers', index]}
                label={question.question}
                help=""
                options={question.options.map((option, position) => ({
                  value: String(position + 1),
                  label:
                    position + 1 === question.recommended
                      ? fillText(t('shell.studio.aiRequest.plan.recommended'), { option })
                      : option,
                  help: '',
                }))}
                initialValue={question.recommended > 0 ? String(question.recommended) : undefined}
                requiredMessage={t('shell.studio.aiRequest.question.pick')}
              />
            ))}
          </ReasonDialog>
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
          open={acceptAnywayOpen && mustFix}
          width={size.dialog.medium}
          title={t('shell.studio.aiRequest.acceptAnyway.title')}
          footer={
            <DialogFooter
              finishText={t('shell.studio.aiRequest.acceptAnyway.confirm')}
              cancelText={t('shell.studio.cancel')}
              onFinish={() => {
                setAcceptAnywayOpen(false)
                sendAccept()
              }}
              onCancel={() => setAcceptAnywayOpen(false)}
            />
          }
          onCancel={() => setAcceptAnywayOpen(false)}
        >
          <Flex vertical gap={spacing.sm}>
            <Typography.Paragraph style={{ margin: 0 }}>
              {t('shell.studio.aiRequest.acceptAnyway.body')}
            </Typography.Paragraph>
            <FindingList application={application} findings={blocking} resources={resources} files={files} />
          </Flex>
        </Modal>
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
 * The facts a part's page starts with, see docs/reference/ai-authoring-in-studio.md#a-split-request: the Parent request, and
 * Blocked by and Blocking when the split's plan gives them. Each request is a link with no state tag, and a fact with no
 * request does not show.
 */
function PartFacts({
  application,
  partOf,
  blockedBy,
  blocking,
}: {
  application: string
  partOf: AuthoringRequestLink
  blockedBy: AuthoringRequestLink[]
  blocking: AuthoringRequestLink[]
}) {
  const t = useText()
  const link = (item: AuthoringRequestLink) => (
    <Link key={item.id} to={studioRequestAddress(application, item.id)}>
      {item.title ?? item.id}
    </Link>
  )
  const terms: Term[] = [
    {
      key: 'partOf',
      term: t('shell.studio.aiRequest.fact.partOf'),
      value: <LinkList data-testid="studio-ai-request-part-of" links={[link(partOf)]} />,
    },
    ...(blockedBy.length === 0
      ? []
      : [
          {
            key: 'blockedBy',
            term: t('shell.studio.aiRequest.fact.blockedBy'),
            value: <LinkList data-testid="studio-ai-request-blocked-by" links={blockedBy.map(link)} />,
          },
        ]),
    ...(blocking.length === 0
      ? []
      : [
          {
            key: 'blocking',
            term: t('shell.studio.aiRequest.fact.blocking'),
            value: <LinkList data-testid="studio-ai-request-blocking" links={blocking.map(link)} />,
          },
        ]),
  ]
  return (
    <SectionPart testId="studio-ai-request-facts">
      <TermList row terms={terms} />
    </SectionPart>
  )
}

/**
 * The table of a split request's parts, in plan order, see docs/reference/ai-authoring-in-studio.md#a-split-request: a
 * headless table of one column, each row a link to the part's page with its state tag. It has no paging and no header.
 */
function SplitParts({ application, parts }: { application: string; parts: AuthoringRequestLink[] }) {
  const t = useText()
  const { spacing } = useDesignTokens()
  const columns: AxisColumn<AuthoringRequestLink>[] = [
    {
      key: 'part',
      title: t('shell.studio.aiRequest.part.parts'),
      kind: 'freeText',
      render: (_, row) => (
        <Flex align="center" gap={spacing.sm}>
          <Link data-testid="studio-ai-request-parts-link" to={studioRequestAddress(application, row.id)}>
            {row.title ?? row.id}
          </Link>
          <AuthoringRequestStateTag state={row.state} />
        </Flex>
      ),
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
 * The body of the Work part, see docs/reference/ai-authoring-in-studio.md#the-work-item: the app's line first, while an outside
 * app holds the request, see docs/reference/ai-authoring-in-studio.md#an-outside-apps-request, then the questions AI asks,
 * with their options, while they wait for the author, see docs/reference/ai-authoring-in-studio.md#replies, then the line
 * "Finding out what failed" while a fix round diagnoses, then the failure of a request that stopped here, then the History
 * alone, a table of every step with no paging, newest first, once the request has steps,
 * see docs/reference/ai-authoring-in-studio.md#the-history. A run of writes is one row that opens to each write, and a write
 * names its resource, a link when `resources`, the application's resource list, holds it, or, for a resource only the draft
 * adds, a link to its block in the Result's diff, see `ResourceReference`.
 */
function WorkBody({
  application,
  request,
  resources,
  appLine,
  questions,
  failure,
}: {
  application: string
  request: AuthoringRequest
  resources: StudioResourceItem[]
  appLine: string | null
  /** The questions AI waits for the author to answer, or null. */
  questions: AuthoringPlan['questions'] | null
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
      {appLine !== null && <Typography.Text data-testid="studio-ai-request-app-line">{appLine}</Typography.Text>}
      {questions !== null && (
        <>
          <Typography.Text data-testid="studio-ai-request-question">
            {t('shell.studio.aiRequest.work.question')}
          </Typography.Text>
          <QuestionList questions={questions} />
        </>
      )}
      {request.diagnosing === true && (
        <Typography.Text data-testid="studio-ai-request-diagnosing">
          {t('shell.studio.aiRequest.work.diagnosing')}
        </Typography.Text>
      )}
      {failure}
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
 * The body of the Plan part, see docs/reference/ai-authoring-in-studio.md#the-plan: the failure of a request that stopped
 * here, then what AI is doing while it writes the plan, or the plan's summary. While it writes the plan, an outside app's
 * line stands in place of that, see docs/reference/ai-authoring-in-studio.md#an-outside-apps-request. Under the summary comes
 * the reason of a plan that finds no change, under the heading Why no change is needed. Its groups follow, in the order of
 * docs/reference/ai-authoring-in-studio.md#the-plans-groups, each only when it has something to show. They always show,
 * with no button, and the implementation notes come last, one bullet each. Every bulleted group draws through `EntryList`,
 * so a decision's reason reads on in the same line. A waiting plan that proposes a split shows Suggested split, the titles
 * of its parts, right before the notes, until the split is approved, see
 * docs/reference/ai-authoring-in-studio.md#when-a-plan-counts-as-too-large.
 */
function PlanBody({
  request,
  appLine,
  failure,
}: {
  request: AuthoringRequest
  appLine: string | null
  failure: ReactNode
}) {
  const t = useText()
  const { spacing } = useDesignTokens()
  const plan = request.plan
  const changes = plan?.changes ?? []
  // The parts of a split the plan proposes, which show only until the split is approved and while no Parts show.
  const split = request.approvedAt === null && request.parts === undefined ? proposedParts(plan) : null
  const group = (key: string, heading: string, content: ReactNode) => (
    <Flex vertical gap={spacing.xs} key={key} data-testid="studio-ai-request-plan-group">
      <Typography.Text strong>{t(heading)}</Typography.Text>
      {content}
    </Flex>
  )
  const plain = (items: string[]) => <EntryList entries={items.map((text) => ({ text }))} />
  return (
    <Flex vertical gap={spacing.md} data-testid="studio-ai-request-plan">
      {failure}
      {request.state === 'planning' ? (
        appLine === null ? (
          <Typography.Text>{t('shell.studio.aiRequest.plan.writing')}</Typography.Text>
        ) : (
          <Typography.Text data-testid="studio-ai-request-app-line">{appLine}</Typography.Text>
        )
      ) : (
        plan !== null && (
          <>
            <Typography.Text style={{ whiteSpace: 'pre-wrap' }}>{plan.summary}</Typography.Text>
            {plan.noChange?.trim() &&
              group(
                'noChange',
                'shell.studio.aiRequest.plan.noChange',
                <Typography.Text style={{ whiteSpace: 'pre-wrap' }}>{plan.noChange}</Typography.Text>,
              )}
            {changes.length > 0 && (
              <Flex vertical gap={spacing.md}>
                {plan.questions.length > 0 &&
                  group(
                    'questions',
                    'shell.studio.aiRequest.plan.questions',
                    <QuestionList questions={plan.questions} />,
                  )}
                {group('changes', 'shell.studio.aiRequest.plan.changes', plain(changes))}
                {plan.decisions.length > 0 &&
                  group(
                    'decisions',
                    'shell.studio.aiRequest.plan.decisions',
                    <EntryList
                      entries={plan.decisions.map((entry) => ({ text: entry.decision, reason: entry.reason }))}
                    />,
                  )}
                {plan.risks.length > 0 && group('risks', 'shell.studio.aiRequest.plan.risks', plain(plan.risks))}
                {plan.checks.length > 0 && group('checks', 'shell.studio.aiRequest.plan.checks', plain(plan.checks))}
                {split !== null &&
                  group('split', 'shell.studio.aiRequest.plan.split', plain(split.map((part) => part.title)))}
                {plan.details.length > 0 && group('notes', 'shell.studio.aiRequest.plan.notes', plain(plan.details))}
              </Flex>
            )}
          </>
        )
      )}
    </Flex>
  )
}

/**
 * The questions of a request, each with its options as a nested list, and the recommended option marked, see
 * docs/reference/ai-authoring-in-studio.md#the-plans-groups. The plan's questions and the questions of the work share it.
 */
function QuestionList({ questions }: { questions: AuthoringPlan['questions'] }) {
  const t = useText()
  return (
    <EntryList
      entries={questions.map((question, index) => ({
        key: String(index),
        text: (
          <>
            {question.question}
            <EntryList
              entries={question.options.map((option, position) => ({
                key: String(position),
                text:
                  question.recommended === position + 1
                    ? fillText(t('shell.studio.aiRequest.plan.recommended'), { option })
                    : option,
              }))}
            />
          </>
        ),
      }))}
    />
  )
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
