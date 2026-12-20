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
import { fillText } from './fillText'
import { runStateTone, type RunState } from './inspection'
import type { ChoosableItem } from './processFrames'
import { toneIconColours } from './statusTones'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'
import { useGraphMoves } from './useGraphMoves'

/**
 * The controls of a process graph, drawn inside its `ReactFlow`, in place of React Flow's own, see
 * docs/reference/process-inspector-widget.md#process-graph. At the top left, Find a step lists the `items` in the
 * order given, as wide as a card. Choosing one moves the view to it and calls `onChoose` with its id. At the bottom
 * left, icon buttons zoom in and out, show the whole process, and go to the `currents` steps, on an instance only, and go
 * full screen. With one current step, Go to the current step is an icon button that calls `onChoose` with that step. With
 * several, it is an `AxisMenuButton` of them, each as "{label} ({branch})", or as its label alone, and choosing one moves
 * the view to it and calls `onChoose` with its id. Each but Go to the current step names its key in `aria-keyshortcuts`.
 * With `onDownload`, the last button is Download, an `AxisMenuButton` of SVG and PNG with no key, see
 * docs/reference/process-designer.md#download. The overview draws each step in the tone of its run state, and the muted
 * colour for a step not reached. The graph handles the keys.
 */
export function ProcessGraphControls({
  items,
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
  items: readonly ChoosableItem[]
  /** The width of a card, in px, which Find a step is as wide as. */
  cardWidth: number
  chosen?: string
  onChoose?: (id: string) => void
  /** The steps the instance is at, of the `items`, in their order. */
  currents: readonly ChoosableItem[]
  runStates?: ReadonlyMap<string, RunState>
  fullScreen: boolean
  onFullScreen: () => void
  onDownload?: (format: 'svg' | 'png') => void
  downloading?: boolean
}) {
  const t = useText()
  const { colour, spacing } = useDesignTokens()
  const moves = useGraphMoves()
  const options = useMemo(() => items.map((item) => ({ name: item.id, label: item.label })), [items])
  const onlyCurrent = currents.length === 1 ? currents[0] : undefined
  const findStep = t('shell.inspector.graph.findStep')
  const button = (nameKey: string, icon: ReactNode, key: string | undefined, onClick: () => void) => (
    <AxisButton role="subtle" nameKey={nameKey} icon={icon} aria-keyshortcuts={key} onClick={onClick} />
  )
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
            onlyCurrent !== undefined &&
            button('shell.inspector.graph.current', <AimOutlined />, undefined, () => {
              moves.goTo(onlyCurrent.id)
              onChoose?.(onlyCurrent.id)
            })}
          {runStates !== undefined && currents.length > 1 && (
            <AxisMenuButton
              nameKey="shell.inspector.graph.current"
              icon={<AimOutlined />}
              actions={currents.map((item) => ({
                key: item.id,
                label:
                  item.branch === undefined
                    ? item.label
                    : fillText(t('shell.inspector.graph.currentStep'), { label: item.label, branch: item.branch }),
                onClick: () => {
                  moves.goTo(item.id)
                  onChoose?.(item.id)
                },
              }))}
            />
          )}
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
          const state = runStates?.get(node.id)
          return state === undefined ? colour.textMuted : colour[toneIconColours[runStateTone(state)]]
        }}
      />
    </>
  )
}
