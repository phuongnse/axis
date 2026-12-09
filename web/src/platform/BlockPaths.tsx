import { useState } from 'react'
import { Link } from 'react-router'
import { AxisTable, type AxisColumn } from './AxisTable'
import { NotSet } from './EmptyValue'
import { EventTime } from './EventTime'
import { fillText } from './fillText'
import {
  instanceStates,
  pathActions,
  sendCommand,
  stateText,
  stateTone,
  type InstanceDetail,
  type InstancePath,
  type StepRun,
} from './inspection'
import { ReasonDialog } from './ReasonDialog'
import { StatusTag } from './StatusTag'
import { recordPageSize, tablePageSizes } from './tableQuery'
import { TermList, type Term } from './TermList'
import { useText } from './texts'
import { useTableView } from './useTableView'

// The filter of a long list of passes works on the state alone. A stable array keeps useTableView from recomputing.
const pathFields = [{ name: 'state', type: 'enum' }] as const

interface BlockPathsProps {
  instance: InstanceDetail
  /** Every run of the instance, in the order they began. */
  runs: readonly StepRun[]
  /** The paths the block's run started, see `blockRunPaths`. */
  paths: readonly InstancePath[]
  /** Whether the block is a `parallel`, whose paths are branches, or a `repeat`, whose paths are passes. */
  parallel: boolean
  /** The words of a step: its label, or its name where the page has no release texts. */
  stepLabel: (name: string) => string
  instancesPath: string
  /** The address of a step's run, see `useStepRunAddress`. */
  search: (step: string, number: number) => string
  /** Called after a cancel was accepted, so the page reads the instance again. */
  onChanged: () => void
}

/**
 * Proposed (#4408, D155): the branches of a `parallel` block's run, or the passes of a `repeat` block's run, as a
 * `compact` table in the run's Overview, as a task for several people shows its tasks. Its columns are Branch or Pass,
 * Step, the step the path is at or ended at, a link to its latest run there, and State, one `StatusTag`. A row folds open
 * to Started and Ended. A path whose `commands` lists `cancel` has a Cancel branch or Cancel pass icon button, which opens
 * the shared reason dialog and posts to `{instancesPath}/{id}/paths/{pathId}/cancel`. A list longer than one page pages
 * and filters by State, with its view in the address under `paths.`.
 */
export function BlockPaths({
  instance,
  runs,
  paths,
  parallel,
  stepLabel,
  instancesPath,
  search,
  onChanged,
}: BlockPathsProps) {
  const t = useText()
  const view = useTableView(pathFields, { prefix: 'paths.' })
  const [cancelling, setCancelling] = useState<InstancePath>()
  const name = (path: InstancePath) =>
    path.branch ?? fillText(t('shell.inspector.graph.passLabel'), { pass: path.pass ?? 0 })
  const lastRun = (path: InstancePath) => runs.findLast((run) => run.step === path.step && run.pathId === path.id)
  const long = paths.length > recordPageSize

  const columns: AxisColumn<InstancePath>[] = [
    {
      key: 'name',
      kind: 'freeText',
      title: t(parallel ? 'shell.inspector.run.branch' : 'shell.inspector.run.pass'),
      render: (_v, path) => name(path),
    },
    {
      key: 'step',
      kind: 'freeText',
      title: t('shell.inspector.step'),
      render: (_v, path) => {
        const run = lastRun(path)
        return run === undefined ? (
          stepLabel(path.step)
        ) : (
          <Link to={search(run.step, run.number)} data-testid={`inspector-path-step-${path.id}`}>
            {stepLabel(path.step)}
          </Link>
        )
      },
    },
    {
      key: 'state',
      kind: 'fixed',
      priority: 'high',
      title: t('shell.inspector.state'),
      render: (_v, path) => <StatusTag tone={stateTone(path.state)}>{stateText(t, path.state)}</StatusTag>,
      filter: {
        kind: 'enum',
        value: (path) => path.state,
        options: instanceStates.map((value) => ({ value, label: stateText(t, value) })),
      },
    },
  ]

  return (
    <>
      <AxisTable<InstancePath>
        compact
        testId="inspector-run-paths"
        rowKey={(path) => path.id}
        columns={columns}
        dataSource={paths}
        emptyText={t(parallel ? 'shell.inspector.run.noBranches' : 'shell.inspector.run.noPasses')}
        {...(long && {
          view: {
            query: view.view,
            onChange: view.setView,
            pageSizes: tablePageSizes(recordPageSize),
            columns: false,
          },
        })}
        details={(path) => {
          const terms: Term[] = [
            { key: 'startedAt', term: t('shell.inspector.startedAt'), value: <EventTime value={path.createdAt} /> },
            {
              key: 'endedAt',
              term: t('shell.inspector.endedAt'),
              value: path.endedAt === null ? <NotSet /> : <EventTime value={path.endedAt} />,
            },
          ]
          return <TermList terms={terms} />
        }}
        rowActions={{
          configured: 1,
          actions: (path) => pathActions(path, () => setCancelling(path), 'inspector'),
        }}
      />
      {cancelling && (
        <ReasonDialog
          title={t(
            cancelling.branch !== null
              ? 'shell.inspector.commands.cancelBranch'
              : 'shell.inspector.commands.cancelPass',
          )}
          onSend={(reason) =>
            sendCommand(instancesPath, instance.id, 'cancel', reason, { kind: 'paths', id: cancelling.id })
          }
          onClose={() => setCancelling(undefined)}
          onChanged={onChanged}
        />
      )}
    </>
  )
}
