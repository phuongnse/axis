import type { ReactNode } from 'react'
import { AxisTable, type AxisColumn } from './AxisTable'
import { NotSet } from './EmptyValue'
import { EventTime } from './EventTime'
import { instanceStates, pathName, stateText, stateTone, type InstancePath, type StepRun } from './inspection'
import type { AxisAction } from './menuActions'
import { StatusTag } from './StatusTag'
import { recordPageSize, tablePageSizes } from './tableQuery'
import { TermList, type Term } from './TermList'
import { useText } from './texts'
import { useTableView } from './useTableView'

// The filter of a long list of passes works on the state alone. A stable array keeps useTableView from recomputing.
const pathFields = [{ name: 'state', type: 'enum' }] as const

interface BlockPathsProps {
  /** Every run of the instance, in the order they began. */
  runs: readonly StepRun[]
  /** The paths the block's run started, see `blockRunPaths`. */
  paths: readonly InstancePath[]
  /** Whether the block is a `parallel`, whose paths are branches, or a `repeat`, whose paths are passes. */
  parallel: boolean
  /** A step named in the run's Overview: a link to its run numbered `number`, see `RunOverview`. */
  stepLink: (name: string, number?: number) => ReactNode
  /** A path's row actions, Cancel branch or Cancel pass, see `useInstanceCommands`. */
  actions: (path: InstancePath) => AxisAction[]
}

/**
 * Proposed (#4408, D155): the branches of a `parallel` block's run, or the passes of a `repeat` block's run, as a
 * `compact` table in the run's Overview, as a task for several people shows its tasks. Its columns are Branch or Pass,
 * Step, the step the path is at or ended at, named by the Overview's `stepLink` as a link to its latest run there, and State, one `StatusTag`. A row folds open
 * to Started and Ended. A path whose `commands` lists `cancel` has a Cancel branch or Cancel pass icon button, which opens
 * the run's shared reason dialog, see `useInstanceCommands`. A list longer than one page pages
 * and filters by State, with its view in the address under `paths.`.
 */
export function BlockPaths({ runs, paths, parallel, stepLink, actions }: BlockPathsProps) {
  const t = useText()
  const view = useTableView(pathFields, { prefix: 'paths.' })
  // A path's latest run at its step. The run list always holds one for a path's current step.
  const lastRun = (path: InstancePath) => runs.findLast((run) => run.step === path.step && run.pathId === path.id)
  const long = paths.length > recordPageSize

  const columns: AxisColumn<InstancePath>[] = [
    {
      key: 'name',
      kind: 'freeText',
      title: t(parallel ? 'shell.inspector.run.branch' : 'shell.inspector.run.pass'),
      render: (_v, path) => pathName(path, t),
    },
    {
      key: 'step',
      kind: 'freeText',
      title: t('shell.inspector.step'),
      render: (_v, path) => stepLink(path.step, lastRun(path)?.number),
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
        actions,
      }}
    />
  )
}
