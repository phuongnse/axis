import {
  AimOutlined,
  DownloadOutlined,
  ExpandOutlined,
  FullscreenExitOutlined,
  FullscreenOutlined,
  ZoomInOutlined,
  ZoomOutOutlined,
} from '@ant-design/icons'
import { MiniMap, Panel } from '@xyflow/react'
import { Flex } from 'antd'
import { type ReactNode, useMemo } from 'react'
import { ReferencePicker } from '../pages/ReferencePicker'
import { AxisButton, AxisMenuButton } from './AxisButton'
import { runStateTone, type RunState } from './inspection'
import type { AxisAction } from './menuActions'
import type { GraphCurrentStep, GraphFrame, GraphStep } from './ProcessGraph'
import { toneIconColours } from './statusTones'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'
import { useGraphMoves } from './useGraphMoves'

/**
 * The controls of a process graph, drawn inside its `ReactFlow`, in place of React Flow's own, see
 * docs/reference/process-inspector-widget.md#process-graph. At the top left, Find a step lists the `steps` in the order
 * given, as wide as a card. Choosing one moves the view to it and calls `onChoose` with its id. At the bottom left, icon
 * buttons zoom in and out, show the whole process, go to the `current` step (or open a menu of active steps when
 * `currents` has more than one), on an instance only, and go full screen.
 * Go to the current step also calls `onChoose` with the chosen step.
 * Each but Go to the current step names its key in `aria-keyshortcuts`. With `onDownload`, the last button is Download, a
 * menu of SVG and PNG with no key, see docs/reference/process-designer.md#download. The overview draws each step in the tone of its run state, and the muted
 * colour for a step not reached. The graph handles the keys.
 */
export function ProcessGraphControls({
  steps,
  frames,
  cardWidth,
  chosen,
  onChoose,
  currents,
  runStates,
  fullScreen,
  onFullScreen,
  onDownload,
  downloading,
}: {
  steps: readonly GraphStep[]
  /** Proposed (#4408, D155): compound frames, so block frames appear in Find a step and stay transparent in MiniMap. */
  frames?: readonly GraphFrame[]
  /** The width of a card, in px, which Find a step is as wide as. */
  cardWidth: number
  chosen?: string
  onChoose?: (id: string) => void
  /** Proposed (#4408, D155): resolved current/active step(s) for Go to the current step (menu when two or more). */
  currents?: readonly GraphCurrentStep[]
  runStates?: ReadonlyMap<string, RunState>
  fullScreen: boolean
  onFullScreen: () => void
  onDownload?: (format: 'svg' | 'png') => void
  downloading?: boolean
}) {
  const t = useText()
  const { colour, spacing } = useDesignTokens()
  const moves = useGraphMoves()
  const options = useMemo(
    () => [
      ...steps.map((step) => ({ name: step.id, label: step.label })),
      ...(frames?.filter((frame) => frame.kind === 'block').map((frame) => ({ name: frame.id, label: frame.label })) ??
        []),
    ],
    [steps, frames],
  )
  const findStep = t('shell.inspector.graph.findStep')
  const button = (nameKey: string, icon: ReactNode, key: string | undefined, onClick: () => void) => (
    <AxisButton role="subtle" nameKey={nameKey} icon={icon} aria-keyshortcuts={key} onClick={onClick} />
  )
  // Proposed (#4408, D155): when an instance is at several steps at once, Go to the current step opens an AxisMenuButton.
  // Qualifying branch names sit in parentheses per docs/reference/actions-and-controls.md#text.
  const activeActions: AxisAction[] =
    currents !== undefined && currents.length > 1
      ? currents.map((item) => ({
          key: item.id,
          label: item.branch ? `${item.label} (${item.branch})` : item.label,
          onClick: () => {
            moves.goTo(item.id)
            onChoose?.(item.id)
          },
        }))
      : []
  const singleCurrent = currents?.length === 1 ? currents[0]!.id : undefined
  return (
    <>
      <Panel position="top-left">
        <ReferencePicker
          name={findStep}
          placeholder={findStep}
          width={cardWidth}
          required
          value={chosen}
          options={options}
          onChange={(id) => {
            if (id) {
              moves.goTo(id)
              onChoose?.(id)
            }
          }}
        />
      </Panel>
      <Panel position="bottom-left">
        <Flex
          vertical
          style={{
            background: colour.surface,
            border: `1px solid ${colour.borderSubtle}`,
            padding: spacing.xs,
          }}
        >
          {button('shell.inspector.graph.zoomIn', <ZoomInOutlined />, 'Plus', moves.zoomIn)}
          {button('shell.inspector.graph.zoomOut', <ZoomOutOutlined />, '-', moves.zoomOut)}
          {button('shell.inspector.graph.showAll', <ExpandOutlined />, '0', moves.showAll)}
          {runStates !== undefined &&
            (activeActions.length > 1 ? (
              <AxisMenuButton
                actions={activeActions}
                nameKey="shell.inspector.graph.current"
                icon={<AimOutlined />}
              />
            ) : (
              singleCurrent !== undefined &&
              button('shell.inspector.graph.current', <AimOutlined />, undefined, () => {
                moves.goTo(singleCurrent)
                onChoose?.(singleCurrent)
              })
            ))}
          {button(
            fullScreen ? 'shell.inspector.graph.exitFullScreen' : 'shell.inspector.graph.fullScreen',
            fullScreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />,
            'F',
            onFullScreen,
          )}
          {onDownload && (
            <AxisMenuButton
              nameKey="shell.inspector.graph.download"
              icon={<DownloadOutlined />}
              loading={downloading}
              actions={[
                { key: 'svg', labelKey: 'shell.inspector.graph.downloadSvg', onClick: () => onDownload('svg') },
                { key: 'png', labelKey: 'shell.inspector.graph.downloadPng', onClick: () => onDownload('png') },
              ]}
            />
          )}
        </Flex>
      </Panel>
      <MiniMap
        pannable
        ariaLabel={t('shell.inspector.graph.overview')}
        onClick={(_, point) => moves.centre(point.x, point.y)}
        style={{ background: colour.surface, border: `1px solid ${colour.borderSubtle}` }}
        nodeColor={(node) => {
          if (node.type === 'frame') {
            return 'rgba(0,0,0,0)'
          }
          const state = runStates?.get(node.id)
          return state === undefined ? colour.textMuted : colour[toneIconColours[runStateTone(state)]]
        }}
        nodeStrokeColor={(node) => (node.type === 'frame' ? colour.borderSubtle : 'transparent')}
        nodeStrokeWidth={2}
      />
    </>
  )
}
