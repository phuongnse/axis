import { Flex, Select, Tabs } from 'antd'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { AxisTable, type AxisColumn } from './AxisTable'
import { BlockPaths } from './BlockPaths'
import { CopyableId } from './CopyableId'
import { EventTime } from './EventTime'
import { NotSet } from './EmptyValue'
import { fillText } from './fillText'
import { formatDuration, formatValue } from './formatValue'
import { DueTime } from './DueTime'
import {
  adjacentRuns,
  authoredText,
  blockRunPaths,
  completionText,
  errorPathKind,
  errorPathText,
  eventText,
  outcomeLabel,
  parallelProgress,
  pathCommandKey,
  pathChain,
  pathLabel,
  processTitle,
  repeatProgress,
  repeatTotalPasses,
  runParts,
  runProblem,
  runStateText,
  runStateTone,
  stateText,
  stateTone,
  takenTransition,
  taskStateText,
  taskCommandKey,
  taskStateTone,
  type InstanceDetail,
  type InstanceTask,
  type StepRun,
} from './inspection'
import { inspectorPath } from './inspectorPages'
import { PersonName } from './PersonName'
import { SidePanel } from './SidePanel'
import { runHasInput, runHasOutput, runKindText } from './runPanelParts'
import { RunAttempts, RunInput, RunOutput } from './StepRunParts'
import { StatusTag } from './StatusTag'
import { TermList, type Term } from './TermList'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'
import { useAddressTab } from './useAddressTab'
import { useEmptyStyle } from './useEmptyStyle'
import { usePartCommands } from './usePartCommands'

interface StepRunPanelProps {
  instance: InstanceDetail
  /** Every run of the instance, in the order they began. */
  runs: readonly StepRun[]
  /** The step whose run the panel shows. */
  step: string
  /** The run the panel shows, or `undefined` for a step the instance has not reached. */
  run: StepRun | undefined
  /** The words of a step: its label, or its name where the page has no release texts. */
  stepLabel: (name: string) => string
  /** The inspector page of each process, once loaded. Without it, a sub-process shows without a link. */
  inspectors: ReadonlyMap<string, string> | undefined
  sitePath: string
  locale: string
  /** The address of a step's run, for the links to the runs before and after, see `useStepRunAddress`. */
  search: (step: string, number: number) => string
  /** The instances' API path, for Cancel branch and Cancel pass. */
  instancesPath: string
  /** Called after a command was accepted, so the page reads the instance again. */
  onChanged: () => void
  /** Called with the number of the run that the run chooser picks. */
  onChooseRun: (number: number) => void
  onClose: () => void
}

/**
 * The tabs of the panel for a run, in their order: Overview, Input for a run with a call or a decision's read values,
 * Output for a run that made something, and Attempts for a run with a call. Proposed (#4408): a failed run's error is a
 * fact of its Overview, not a tab of its own.
 */
function runTabs(instance: InstanceDetail, runs: readonly StepRun[], run: StepRun): string[] {
  return [
    'overview',
    ...(runHasInput(instance, runs, run) ? ['input'] : []),
    ...(runHasOutput(instance, runs, run) ? ['output'] : []),
    ...(runParts(instance, runs, run).calls.length > 0 ? ['attempts'] : []),
  ]
}

/** Who a task is assigned to: the person by `PersonName`, or the role's name. */
function assignedTo(task: InstanceTask): ReactNode {
  return task.assigneeKind === 'user' && task.assigneeId !== null ? (
    <PersonName id={task.assigneeId} name={task.assignee} />
  ) : (
    task.assignee
  )
}

/** Who completed a task, by `PersonName`, or Not set. */
function completedBy(task: InstanceTask): ReactNode {
  return task.completedById !== null && task.completedBy !== null ? (
    <PersonName id={task.completedById} name={task.completedBy} />
  ) : (
    <NotSet />
  )
}

/**
 * Proposed (#4408, D155): label of one run in `StepRunPanel`'s run/pass chooser, naming its branch or repeat pass and
 * state when the run sits on a child path, and keeping `Run {number}` on the root path.
 */
function runOptionLabel(
  instance: InstanceDetail,
  own: readonly StepRun[],
  candidate: StepRun,
  t: (key: string) => string,
): string {
  const path = pathLabel(instance, candidate.pathId, t)
  if (path === null) {
    return fillText(t('shell.inspector.run.option'), { number: candidate.number })
  }
  const samePathRuns = own.filter((item) => (item.pathId ?? null) === (candidate.pathId ?? null)).length
  const state = runStateText(t, candidate.state)
  return samePathRuns > 1
    ? fillText(t('shell.inspector.run.runPathOption'), { number: candidate.number, path, state })
    : fillText(t('shell.inspector.run.pathOption'), { path, state })
}

/**
 * The side panel of a step's run on a process instance's page, shared by the site's page and the operator console's,
 * see docs/reference/process-inspector-widget.md#instance-page. Its title is the step's label with the run's state as a
 * `StatusTag`, and its line is the step's kind, or what its operation does. A step run more than once has a run chooser
 * on top. The tabs are Overview, Input, Output and Attempts, those that apply to the run, kept in the address as
 * `stepTab`, and a run with one tab has no tab bar. A step the instance has not reached shows "This step has not run." Overview is a `TermList` of the run's
 * facts. A sub-process names its child by its process title, as a link where `inspectors` knows its process.
 */
export function StepRunPanel({
  instance,
  runs,
  step,
  run,
  stepLabel,
  inspectors,
  sitePath,
  locale,
  search,
  instancesPath,
  onChanged,
  onChooseRun,
  onClose,
}: StepRunPanelProps) {
  const t = useText()
  const { spacing } = useDesignTokens()
  const empty = useEmptyStyle()
  const keys = run ? runTabs(instance, runs, run) : ['overview']
  const [tab, selectTab] = useAddressTab('stepTab', keys)

  const type = instance.graph.steps.find((candidate) => candidate.name === step)?.type ?? ''
  const own = runs.filter((candidate) => candidate.step === step)

  let body: ReactNode
  if (run === undefined) {
    body = <span style={empty}>{t('shell.inspector.run.notRun')}</span>
  } else {
    const overview = (
      <RunOverview
        instance={instance}
        runs={runs}
        run={run}
        stepLabel={stepLabel}
        inspectors={inspectors}
        sitePath={sitePath}
        locale={locale}
        search={search}
        instancesPath={instancesPath}
        onChanged={onChanged}
      />
    )
    const pane = { instance, runs, run, locale }
    const panes: Record<string, ReactNode> = {
      overview,
      input: <RunInput {...pane} />,
      output: <RunOutput {...pane} />,
      attempts: <RunAttempts {...pane} />,
    }
    body =
      keys.length === 1 ? (
        overview
      ) : (
        <Tabs
          activeKey={tab}
          onChange={selectTab}
          items={keys.map((key) => ({
            key,
            label: t(`shell.inspector.run.tabs.${key}`),
            children: key === tab ? panes[key] : null,
          }))}
        />
      )
  }

  return (
    <SidePanel
      id="inspector-step-run"
      testId="inspector-step-run"
      title={stepLabel(step)}
      status={run && <StatusTag tone={runStateTone(run.state)}>{runStateText(t, run.state)}</StatusTag>}
      line={runKindText(t, instance, runs, run, type)}
      onClose={onClose}
      closeNameKey="shell.inspector.run.close"
      closeTestId="inspector-step-run-close"
    >
      <Flex vertical gap={spacing.sm}>
        {run !== undefined && own.length > 1 && (
          <Select
            showSearch
            optionFilterProp="label"
            popupMatchSelectWidth={false}
            style={{ alignSelf: 'flex-start', minWidth: 140 }}
            aria-label={t('shell.inspector.run.choose')}
            value={run.number}
            options={own.map((candidate) => ({
              value: candidate.number,
              label: runOptionLabel(instance, own, candidate, t),
            }))}
            onChange={onChooseRun}
          />
        )}
        {body}
      </Flex>
    </SidePanel>
  )
}

interface RunOverviewProps {
  instance: InstanceDetail
  runs: readonly StepRun[]
  run: StepRun
  stepLabel: (name: string) => string
  inspectors: ReadonlyMap<string, string> | undefined
  sitePath: string
  locale: string
  search: (step: string, number: number) => string
  instancesPath: string
  onChanged: () => void
}

/** The Overview tab: the run's facts as the Overview rule gives them, each a term above its value. */
function RunOverview({
  instance,
  runs,
  run,
  stepLabel,
  inspectors,
  sitePath,
  locale,
  search,
  instancesPath,
  onChanged,
}: RunOverviewProps) {
  const t = useText()
  // When the panel opened, to tell an open task that is past its due time.
  const [now] = useState(() => Date.now())
  const graphStep = instance.graph.steps.find((candidate) => candidate.name === run.step)
  const { tasks, calls, subProcesses } = runParts(instance, runs, run)
  // Proposed (#4408, D155): Cancel branch, Cancel pass and Cancel task, on the rows of the run's tables.
  const commands = usePartCommands(instance.id, instancesPath, onChanged)
  const time = (value: string) => formatValue({ name: 'time', type: 'date-time' }, value, {}, { locale, text: t })
  // A task's Due, with Overdue while it is open past its due time, see docs/reference/process-inspector-widget.md.
  const overdue = (task: InstanceTask) => task.state === 'open' && task.dueAt !== null && Date.parse(task.dueAt) < now
  const chain = pathChain(instance, run.pathId)
  const branches = chain.flatMap((path) => (path.branch !== null ? [path.branch] : []))
  const passes = chain.flatMap((path) => {
    if (path.pass === null) return []
    const total = repeatTotalPasses(
      runs.findLast((candidate) => candidate.step === path.block && (candidate.pathId ?? null) === path.parentPathId),
    )
    return [total !== null ? fillText(t('shell.inspector.run.passOf'), { pass: path.pass, total }) : String(path.pass)]
  })
  const hasBothContext = branches.length > 0 && passes.length > 0

  // A step the instance reached is a link to its run, with its number where it ran more than once.
  // Proposed (#4408, D155): "(run 2)" follows a step that ran more than once on the target run's own path, as the run
  // chooser names a run, so a pass or a branch never reads a run number counted across the other paths.
  const stepLink = (name: string, number?: number): ReactNode => {
    const own = runs.filter((candidate) => candidate.step === name)
    const target = number === undefined ? own.at(-1) : own.find((candidate) => candidate.number === number)
    if (target === undefined) {
      return stepLabel(name)
    }
    const onPath = own.filter((candidate) => (candidate.pathId ?? null) === (target.pathId ?? null))
    return (
      <>
        <Link to={search(name, target.number)}>{stepLabel(name)}</Link>
        {onPath.length > 1 && ` ${fillText(t('shell.inspector.run.number'), { number: target.number })}`}
      </>
    )
  }

  const terms: Term[] = [
    ...(branches.length > 0
      ? [
          {
            key: 'pathBranch',
            term: t('shell.inspector.run.branch'),
            value: branches.join(' / '),
            ...(hasBothContext && { width: 6 }),
          },
        ]
      : []),
    ...(passes.length > 0
      ? [
          {
            key: 'pathPass',
            term: t('shell.inspector.run.pass'),
            value: passes.join(' / '),
            ...(hasBothContext && { width: 6 }),
          },
        ]
      : []),
    {
      key: 'startedAt',
      term: t('shell.inspector.startedAt'),
      value: run.startedAt === null ? <NotSet /> : <EventTime value={run.startedAt} />,
      width: 6,
    },
    {
      key: 'endedAt',
      term: t('shell.inspector.endedAt'),
      value: run.finishedAt === null ? <NotSet /> : <EventTime value={run.finishedAt} />,
      width: 6,
    },
    {
      key: 'duration',
      term: t('shell.inspector.duration'),
      value:
        run.startedAt === null || run.finishedAt === null ? (
          <NotSet />
        ) : (
          formatDuration(Date.parse(run.finishedAt) - Date.parse(run.startedAt), locale, t)
        ),
    },
  ]

  if (tasks.length === 1) {
    const task = tasks[0]!
    terms.push({ key: `assignedTo-${task.id}`, term: t('shell.inspector.run.assignedTo'), value: assignedTo(task) })
    if (task.dueAt !== null) {
      terms.push({
        key: `due-${task.id}`,
        term: t('shell.tasks.dueAt'),
        value: <DueTime value={task.dueAt} overdue={overdue(task)} locale={locale} />,
      })
    }
    terms.push({ key: `completedBy-${task.id}`, term: t('shell.inspector.completedBy'), value: completedBy(task) })
  } else if (tasks.length > 1) {
    // Proposed (#4408, D155): multi-person tasks show their completion rule with progress beside the group's one Due,
    // then a compact table of each person's task row with one state tag, expanding for completed-by and completion
    // timestamp. Every task of the group shares its due time, see docs/reference/task-deadlines.md#add-a-person.
    const groupDue = tasks.find((task) => task.dueAt !== null)?.dueAt ?? null
    const taskColumns: AxisColumn<InstanceTask>[] = [
      {
        key: 'assignee',
        title: t('shell.inspector.run.assignedTo'),
        kind: 'freeText',
        render: (_value, task) => assignedTo(task),
      },
      {
        key: 'state',
        title: t('shell.inspector.state'),
        kind: 'fixed',
        priority: 'high',
        render: (_value, task) => (
          <StatusTag tone={taskStateTone(task.state)}>{taskStateText(t, task.state)}</StatusTag>
        ),
      },
      {
        key: 'outcome',
        title: t('shell.inspector.outcome'),
        kind: 'fixed',
        priority: 'low',
        render: (_value, task) => outcomeLabel(graphStep, task.outcome, t),
      },
    ]
    terms.push(
      {
        key: 'taskCompletion',
        term: t('shell.inspector.run.completion'),
        value: completionText(
          t,
          graphStep?.completion,
          tasks.filter((task) => task.state === 'completed').length,
          tasks.length,
          (rule) => `shell.inspector.run.taskCompletion${rule}`,
        ),
        ...(groupDue !== null && { width: 6 }),
      },
      ...(groupDue === null
        ? []
        : [
            {
              key: 'taskDue',
              term: t('shell.tasks.dueAt'),
              value: <DueTime value={groupDue} overdue={tasks.some(overdue)} locale={locale} />,
              width: 6,
            },
          ]),
      {
        key: 'tasks',
        term: t('shell.inspector.run.tasks'),
        value: (
          <AxisTable<InstanceTask>
            compact
            testId="inspector-run-tasks"
            columns={taskColumns}
            rowKey={(task) => task.id}
            dataSource={tasks}
            rowActions={{
              configured: 1,
              actions: (task) => commands.actions({ kind: 'tasks', id: task.id }, task.commands ?? [], taskCommandKey),
            }}
            details={(task) => {
              const detailTerms: Term[] = [
                { key: 'completedBy', term: t('shell.inspector.completedBy'), value: completedBy(task) },
                {
                  key: 'completedAt',
                  term: t('shell.inspector.endedAt'),
                  value: task.completedAt === null ? <NotSet /> : <EventTime value={task.completedAt} />,
                },
              ]
              return <TermList terms={detailTerms} />
            }}
          />
        ),
      },
    )
  }

  if (graphStep?.type === 'parallel' || graphStep?.type === 'repeat') {
    // Proposed (#4408, D155): a block's run shows its Completion, worded as the block's header in the diagram words it,
    // then its branches or passes in a compact table, in view at once as a task for several people shows its tasks.
    const paths = blockRunPaths(instance, run)
    const parallel = graphStep.type === 'parallel'
    terms.push(
      {
        key: 'blockCompletion',
        term: t('shell.inspector.run.completion'),
        value: parallel
          ? parallelProgress(graphStep.completion, paths, t)
          : (repeatProgress(paths, repeatTotalPasses(run), run.state, t) ?? <NotSet />),
      },
      {
        key: 'blockPaths',
        term: t(parallel ? 'shell.inspector.run.branches' : 'shell.inspector.run.passes'),
        value: (
          <BlockPaths
            runs={runs}
            paths={paths}
            parallel={parallel}
            stepLink={stepLink}
            actions={(path) => commands.actions({ kind: 'paths', id: path.id }, path.commands, pathCommandKey(path))}
          />
        ),
      },
    )
  }

  for (const call of calls) {
    terms.push(
      {
        key: `callTarget-${call.id}`,
        term: call.kind === 'package' ? t('shell.inspector.run.package') : t('shell.inspector.run.connector'),
        value: call.kind === 'package' ? `${call.package ?? ''} ${call.version ?? ''}`.trim() : call.connector,
        width: 6,
      },
      { key: `operation-${call.id}`, term: t('shell.inspector.operation'), value: call.operation, width: 6 },
      {
        key: `attempts-${call.id}`,
        term: t('shell.inspector.attempts'),
        value: call.attempts.filter((attempt) => attempt.kind === 'attempt').length,
      },
    )
  }

  for (const child of subProcesses) {
    const page = inspectors?.get(child.process)
    const title = processTitle(t, child.processTitleKey, child.process)
    terms.push({
      key: `subProcess-${child.id}`,
      term: t('shell.inspector.process'),
      value: (
        <Flex gap="small" align="center">
          {page === undefined ? (
            title
          ) : (
            <Link to={inspectorPath(sitePath, page, child.id)} data-testid={`inspector-run-subprocess-${child.id}`}>
              {title}
            </Link>
          )}
          <StatusTag tone={stateTone(child.state)}>{stateText(t, child.state)}</StatusTag>
        </Flex>
      ),
    })
  }

  // The run that still waits: the instance's open run at the step it waits on.
  const waiting = instance.state === 'waiting' && run.finishedAt === null && run.step === instance.step
  if (graphStep?.type === 'waitEvent') {
    terms.push({
      key: 'waitsFor',
      term: t('shell.inspector.run.waitsFor'),
      value: eventText(t, graphStep) ?? <NotSet />,
    })
    const timeout = graphStep.transitions.find((transition) => transition.on === 'timeout')
    if (waiting && instance.timerDueAt !== null && timeout !== undefined) {
      terms.push(
        {
          key: 'givesUpAt',
          term: t('shell.inspector.run.givesUpAt'),
          value: time(instance.timerDueAt),
          width: 6,
        },
        { key: 'thenGoesTo', term: t('shell.inspector.run.thenGoesTo'), value: stepLink(timeout.next), width: 6 },
      )
    }
  }
  if (graphStep?.type === 'timer' && waiting && instance.timerDueAt !== null) {
    terms.push({ key: 'goesOnAt', term: t('shell.inspector.run.goesOnAt'), value: time(instance.timerDueAt) })
  }

  // Proposed (#4408): how the run left reads first, each fact on a row of its own: a failed run's Error, worded as the
  // Error part was, then the Error path, Branch or Outcome it took. Came from always sits beside Went to under them.
  if (run.state === 'failed') {
    terms.push({
      key: 'error',
      term: t('shell.inspector.run.error'),
      value: runProblem(t, locale, instance, runs, run) ?? <NotSet />,
    })
  }

  // Came from and Went to follow the runs on the same path, via the shared path-adjacency helper.
  const { before, after } = adjacentRuns(instance, runs, run)
  const transition = after === undefined ? undefined : takenTransition(instance, run, after.step)
  const errorKind = errorPathKind(transition?.on)
  // A decision's branch shows only where its author labelled it.
  const branch = graphStep?.type === 'decision' ? authoredText(t, transition?.labelKey) : undefined
  const rawOutcome =
    graphStep?.type === 'task'
      ? (run.entries.at(-1)?.decision ?? (tasks.length === 1 ? tasks[0]!.outcome : null))
      : null
  const outcome = outcomeLabel(graphStep, rawOutcome, t) ?? undefined
  const betweenTerm =
    errorKind !== null
      ? t('shell.inspector.run.errorPath')
      : branch !== undefined
        ? t('shell.inspector.run.branch')
        : t('shell.inspector.outcome')
  const between = errorKind !== null ? errorPathText(t, errorKind) : (branch ?? outcome)
  if (between !== undefined) {
    terms.push({ key: 'between', term: betweenTerm, value: between })
  }
  terms.push({
    key: 'cameFrom',
    term: t('shell.inspector.run.cameFrom'),
    value: before === undefined ? <NotSet /> : stepLink(before.step, before.number),
    width: 6,
  })
  terms.push({
    key: 'wentTo',
    term: t('shell.inspector.run.wentTo'),
    value: after === undefined ? <NotSet /> : stepLink(after.step, after.number),
    width: 6,
  })

  const traceId = run.entries.at(-1)?.traceId
  if (traceId !== undefined && traceId !== null) {
    terms.push({ key: 'traceId', term: t('shell.inspector.traceId'), value: <CopyableId id={traceId} /> })
  }

  return (
    <>
      <TermList terms={terms} />
      {commands.dialog}
    </>
  )
}
