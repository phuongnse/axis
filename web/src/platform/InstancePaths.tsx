import { useState } from 'react'
import { Link } from 'react-router'
import { AxisTable, type AxisColumn } from './AxisTable'
import { EventTime } from './EventTime'
import {
  instanceStates,
  pathActions,
  pathLabel,
  sendCommand,
  stateText,
  stateTone,
  type InstanceDetail,
  type InstancePath,
  type StepRun,
} from './inspection'
import { ReasonDialog } from './ReasonDialog'
import { StatusTag } from './StatusTag'
import { localDay } from './tableFilterModel'
import { recordPageSize, tablePageSizes } from './tableQuery'
import { useText } from './texts'
import { useTableView } from './useTableView'

// The table filters and sorts the columns that it shows. A stable array keeps useTableView from recomputing on each render.
const pathFields = [
  { name: 'branchOrPass', type: 'text' },
  { name: 'step', type: 'text' },
  { name: 'state', type: 'enum' },
  { name: 'revision', type: 'integer' },
  { name: 'createdAt', type: 'date' },
  { name: 'endedAt', type: 'date' },
] as const

interface InstancePathsProps {
  instance: InstanceDetail
  /** Every run of the instance, in the order they began. */
  runs: readonly StepRun[]
  /** The words of a step: its label, or its name where the page has no release texts. */
  stepLabel: (name: string) => string
  instancesPath: string
  /** The address of a step's run, see `useStepRunAddress`. */
  search: (step: string, number: number) => string
  /** Called after a cancel was accepted, so the page reads the instance again. */
  onChanged: () => void
}

/**
 * Proposed (#4408, D155): the Paths tab, a table of the paths that the instance's blocks started, in the detail's order,
 * see docs/reference/process-inspector-widget.md#instance-page. Its columns are Branch or pass, through the shared
 * `pathLabel` that the run panel and the diagram use, Step, State, Revision, Started and Ended. Step is a link to the
 * step's latest run on that path. A path whose `commands` lists `cancel` has a Cancel branch or Cancel pass icon button,
 * which opens the shared reason dialog and posts to `{instancesPath}/{id}/paths/{pathId}/cancel`. The table holds its
 * rows, and its view lives in the address under `paths.`.
 */
export function InstancePaths({ instance, runs, stepLabel, instancesPath, search, onChanged }: InstancePathsProps) {
  const t = useText()
  const view = useTableView(pathFields, { prefix: 'paths.' })
  const [cancelling, setCancelling] = useState<InstancePath>()
  const branchOrPass = (path: InstancePath) => pathLabel(instance, path.id, t) ?? ''
  const lastRun = (path: InstancePath) => runs.findLast((run) => run.step === path.step && run.pathId === path.id)

  const columns: AxisColumn<InstancePath>[] = [
    {
      key: 'branchOrPass',
      kind: 'freeText',
      title: t('shell.inspector.paths.branchOrPass'),
      render: (_v, path) => branchOrPass(path),
      searchText: branchOrPass,
      sortValue: branchOrPass,
      filter: { kind: 'text', value: branchOrPass },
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
      searchText: (path) => stepLabel(path.step),
      sortValue: (path) => stepLabel(path.step),
      filter: { kind: 'text', value: (path) => stepLabel(path.step) },
    },
    {
      key: 'state',
      kind: 'fixed',
      title: t('shell.inspector.state'),
      render: (_v, path) => <StatusTag tone={stateTone(path.state)}>{stateText(t, path.state)}</StatusTag>,
      sortValue: (path) => stateText(t, path.state),
      filter: {
        kind: 'enum',
        value: (path) => path.state,
        options: instanceStates.map((value) => ({ value, label: stateText(t, value) })),
      },
    },
    {
      key: 'revision',
      kind: 'fixed',
      title: t('shell.inspector.paths.revision'),
      render: (_v, path) => path.revision,
      sortValue: (path) => path.revision,
      filter: { kind: 'number', value: (path) => path.revision },
    },
    {
      key: 'createdAt',
      kind: 'fixed',
      title: t('shell.inspector.startedAt'),
      render: (_v, path) => <EventTime value={path.createdAt} />,
      sortValue: (path) => path.createdAt,
      filter: { kind: 'date', value: (path) => localDay(path.createdAt) },
    },
    {
      key: 'endedAt',
      kind: 'fixed',
      title: t('shell.inspector.endedAt'),
      render: (_v, path) => (path.endedAt === null ? null : <EventTime value={path.endedAt} />),
      sortValue: (path) => path.endedAt,
      filter: { kind: 'date', value: (path) => localDay(path.endedAt) },
    },
  ]

  return (
    <>
      <AxisTable<InstancePath>
        testId="inspector-paths"
        rowKey={(path) => path.id}
        columns={columns}
        dataSource={instance.paths ?? []}
        view={{ query: view.view, onChange: view.setView, pageSizes: tablePageSizes(recordPageSize) }}
        toolbar={{ onRefresh: onChanged }}
        emptyText={t('shell.inspector.paths.empty')}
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
