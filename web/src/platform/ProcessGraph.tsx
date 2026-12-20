import {
  BellOutlined,
  BranchesOutlined,
  FieldTimeOutlined,
  FlagOutlined,
  ForkOutlined,
  PartitionOutlined,
  QuestionOutlined,
  RetweetOutlined,
  ThunderboltOutlined,
  UserOutlined,
} from '@ant-design/icons'
import {
  BaseEdge,
  type Edge,
  EdgeLabelRenderer,
  type EdgeProps,
  Handle,
  MarkerType,
  type Node,
  type NodeProps,
  type OnConnectEnd,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { ConfigProvider, Tooltip } from 'antd'
import {
  type ComponentType,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { AxisAlert } from './AxisAlert'
import { designTokensFor, type DesignTokens } from './designTokens'
import { saveFile } from './exports'
import { graphSvg, svgToPng } from './graphImage'
import { type RunState, stepTypeText } from './inspection'
import { choosableItems, type ResolvedFrame, resolveFrames, sharedBlock } from './processFrames'
import { ProcessGraphControls } from './ProcessGraphControls'
import {
  commonContainer,
  frameAncestors,
  type GraphBounds,
  type GraphInput,
  type GraphLayout,
  type GraphPoint,
  labelPoint,
  layoutBounds,
  type LayoutFrame,
  parentMap,
  roundedPath,
  routeBetween,
  useGraphLayout,
} from './processLayout'
import { StateBadge } from './StateBadge'
import { StatusTag, type StatusTone } from './StatusTag'
import { useText } from './texts'
import { ThemeModeContext, useDesignTokens, useThemeMode } from './themeMode'
import { useGraphMoves } from './useGraphMoves'

/** The width of every card, in px. */
export const cardWidth = 200

/** The height of every card, in px: its icon tile, or two lines of its label. */
export const cardHeight = 64

/** The step type icons, outlined. A type this build does not know has the question mark. */
const typeIcons: Record<string, ComponentType> = {
  decision: BranchesOutlined,
  task: UserOutlined,
  operation: ThunderboltOutlined,
  subProcess: PartitionOutlined,
  timer: FieldTimeOutlined,
  waitEvent: BellOutlined,
  parallel: ForkOutlined,
  repeat: RetweetOutlined,
  end: FlagOutlined,
}

/** The size of a card's connect handle, in px. */
const handleSize = 10

/**
 * A step of a process, as the canvas draws it. A marked step has a diagnostic. `name` is the card's accessible name, the
 * label by default, and `mark` is a small line under the label. A `connectable` step has a connect handle when the
 * canvas has `onConnect`.
 */
export interface GraphStep {
  id: string
  label: string
  type: string
  marked?: boolean
  name?: string
  mark?: string
  connectable?: boolean
  /** The id of the frame that holds the step, when the canvas has frames. */
  parent?: string
}

/**
 * A frame the canvas draws around steps, see docs/reference/process-inspector-widget.md#process-graph. A `block` frame
 * stands for a block step: its `id` is that step's id, the canvas draws the step as the frame and not as a card, and the
 * label and type icon are the step's. A `lane` frame holds one branch's steps inside a block, and has its own `id` and
 * `label`. `note` is on the right of a block's header, and `headerControl` after it. A download leaves the control out.
 * A lane's `tag` is its state, a `StatusTag` after its name, and `muted` draws the name in `textMuted`, for a branch that
 * was cancelled or never reached. The caller works both out, as a lane's state is a path's and not a run's.
 */
export interface GraphFrame {
  id: string
  kind: 'block' | 'lane'
  parent?: string
  label?: string
  note?: string
  headerControl?: ReactNode
  tag?: { text: string; tone: StatusTone }
  muted?: boolean
}

/** A transition from one step to another. Its name is the accessible name of its route, and `label` is drawn on it. */
export interface GraphTransition {
  id: string
  source: string
  target: string
  name: string
  label?: string
  /**
   * Whether an `onError` entry makes the transition. A taken one is drawn in `dangerText`, see
   * docs/reference/process-inspector-widget.md#process-graph (Error paths).
   */
  error?: boolean
}

type StepCardData = {
  step: GraphStep
  chosen: boolean
  connectable: boolean
  testIdPrefix: string
  onChoose?: (id: string) => void
  /** The step's run state, in instance mode. `undefined` is a step not reached. */
  runState?: RunState
  instance: boolean
}

type StepNode = Node<StepCardData, 'step'>

type RouteData = { route?: GraphPoint[]; extra?: ReactNode }

type RouteEdge = Edge<RouteData, 'route'>

const anchorStyle: CSSProperties = { display: 'none' }

/**
 * A step type's icon on its tile, see docs/reference/process-inspector-widget.md#process-graph. A card and a block's
 * header draw it one way. Its accessible name and tooltip are the type's words.
 */
function StepTypeIcon({ type, iconColour }: { type: string; iconColour: string }) {
  const t = useText()
  const { colour, radius, spacing } = useDesignTokens()
  const Icon = typeIcons[type] ?? QuestionOutlined
  const typeWords = stepTypeText(t, type)
  return (
    <Tooltip title={typeWords}>
      <span
        role="img"
        aria-label={typeWords}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          flex: 'none',
          width: spacing.xl + spacing.xs,
          height: spacing.xl + spacing.xs,
          borderRadius: radius.base,
          background: colour.fillSubtle,
          color: iconColour,
          fontSize: spacing.md + 2,
        }}
      >
        <Icon />
      </span>
    </Tooltip>
  )
}

/** A run state's badge on the top-right corner of the card or frame that holds it. */
function CornerStateBadge({ state }: { state: RunState | undefined }) {
  return (
    <span style={{ position: 'absolute', top: 0, right: 0, transform: 'translate(50%, -50%)', display: 'flex' }}>
      <StateBadge state={state} />
    </span>
  )
}

/**
 * The colours of a card's or a block header's icon and title, see docs/reference/process-inspector-widget.md#process-graph.
 * On an instance, a step or block that was not reached or was cancelled is muted, so a cancelled branch never looks
 * done, and any other one has its icon in `successText`. Off an instance, both are `text`.
 */
function stateColours(
  colour: DesignTokens['colour'],
  instance: boolean,
  runState: RunState | undefined,
): { icon: string; text: string } {
  if (!instance) {
    return { icon: colour.text, text: colour.text }
  }
  if (runState === undefined || runState === 'cancelled') {
    return { icon: colour.textMuted, text: colour.textMuted }
  }
  return { icon: colour.successText, text: colour.text }
}

/**
 * A step as a card, see docs/reference/process-inspector-widget.md#process-graph. It is a button when the graph
 * chooses a step, and a group otherwise. The state badge is a sibling of the card, not inside the button, so the
 * button's name stays the step's label.
 */
function StepCard({ data }: NodeProps<StepNode>) {
  const { colour, radius, spacing, type } = useDesignTokens()
  const { step, chosen, connectable, testIdPrefix, onChoose, runState, instance } = data
  const colours = stateColours(colour, instance, runState)
  const style: CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    width: cardWidth,
    height: cardHeight,
    boxSizing: 'border-box',
    padding: `0 ${spacing.sm}px`,
    textAlign: 'start',
    font: 'inherit',
    color: colours.text,
    background: colour.surface,
    border: `1px solid ${step.marked ? colour.danger : colour.borderSubtle}`,
    borderRadius: radius.base,
    boxShadow: chosen ? `inset 0 0 0 2px ${colour.primary}` : undefined,
  }
  const content = (
    <>
      <StepTypeIcon type={step.type} iconColour={colours.icon} />
      <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <Tooltip title={step.label}>
          <strong
            style={{
              display: '-webkit-box',
              WebkitLineClamp: step.mark === undefined ? 2 : 1,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              minWidth: 0,
              overflowWrap: 'anywhere',
            }}
          >
            {step.label}
          </strong>
        </Tooltip>
        {step.mark !== undefined && (
          <span
            style={{
              color: colour.textMuted,
              fontSize: type.scale.caption.fontSize,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {step.mark}
          </span>
        )}
      </span>
    </>
  )
  const testId = `${testIdPrefix}-node-${step.id}`
  const name = step.name ?? step.label
  return (
    // React Flow gives a node no pointer events when it has no click handler of its own, and the card is the target of a
    // click and of the end of a drag from a handle, so it takes them itself.
    <div style={{ position: 'relative', width: cardWidth, height: cardHeight, pointerEvents: 'all' }}>
      <Handle type="target" position={Position.Left} isConnectable={false} style={anchorStyle} aria-hidden />
      {onChoose ? (
        <button
          type="button"
          data-testid={testId}
          data-marked={step.marked ? 'true' : undefined}
          aria-label={name}
          aria-current={chosen ? 'true' : undefined}
          onClick={() => onChoose(step.id)}
          style={{ ...style, cursor: 'pointer' }}
        >
          {content}
        </button>
      ) : (
        <div
          role="group"
          data-testid={testId}
          data-marked={step.marked ? 'true' : undefined}
          aria-label={name}
          aria-current={chosen ? 'true' : undefined}
          style={style}
        >
          {content}
        </div>
      )}
      {instance && <CornerStateBadge state={runState} />}
      {connectable ? (
        <Handle
          type="source"
          position={Position.Right}
          isConnectable
          data-testid={`${testIdPrefix}-handle-${step.id}`}
          aria-hidden
          style={{
            width: handleSize,
            height: handleSize,
            background: colour.primary,
            border: `1px solid ${colour.surface}`,
            cursor: 'crosshair',
          }}
        />
      ) : (
        <Handle type="source" position={Position.Right} isConnectable={false} style={anchorStyle} aria-hidden />
      )}
    </div>
  )
}

type FrameCardData = {
  frame: GraphFrame
  /** The block step's label, or the lane's. */
  label: string
  /** The block step's type, which gives the icon of its header. */
  type: string
  width: number
  height: number
  chosen: boolean
  testIdPrefix: string
  onChoose?: (id: string) => void
  runState?: RunState
  instance: boolean
}

type FrameNode = Node<FrameCardData, 'frame'>

/** The room a block frame leaves at its top for its header, and a lane frame for its own, in px. */
const frameHeaderHeight = { block: 52, lane: 36 }

/**
 * A block or a lane as a frame behind its steps, see docs/reference/process-inspector-widget.md#process-graph. The frame
 * takes no pointer events, so the cards inside stay clickable. A block's header is a button when the graph chooses a
 * step, and a group otherwise, named by the label. Its control is a sibling of that button, so no control holds another.
 */
function FrameCard({ data }: NodeProps<FrameNode>) {
  // The frame's own `type` is its step type, so the type tokens come in as `typeTokens`.
  const { colour, radius, spacing, type: typeTokens } = useDesignTokens()
  const { frame, label, type, width, height, chosen, testIdPrefix, onChoose, runState, instance } = data
  const testId = `${testIdPrefix}-frame-${frame.id}`
  const colours = stateColours(colour, instance, runState)
  const outer: CSSProperties = {
    position: 'relative',
    width,
    height,
    boxSizing: 'border-box',
    pointerEvents: 'none',
    borderRadius: radius.base,
    ...(frame.kind === 'block'
      ? { background: colour.surface, border: `1px solid ${colour.borderSubtle}` }
      : { background: colour.fillSubtle, border: `1px dashed ${colour.borderSubtle}` }),
  }
  const handles = (
    <>
      <Handle type="target" position={Position.Left} isConnectable={false} style={anchorStyle} aria-hidden />
      <Handle type="source" position={Position.Right} isConnectable={false} style={anchorStyle} aria-hidden />
    </>
  )
  if (frame.kind === 'lane') {
    return (
      <div style={outer}>
        {handles}
        <div
          role="group"
          data-testid={testId}
          aria-label={label}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: spacing.sm,
            padding: `${spacing.xs}px ${spacing.md}px`,
            color: frame.muted ? colour.textMuted : colour.text,
            fontSize: typeTokens.scale.caption.fontSize,
            fontWeight: 600,
          }}
        >
          <span style={{ minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {label}
          </span>
          {frame.tag !== undefined && <StatusTag tone={frame.tag.tone}>{frame.tag.text}</StatusTag>}
        </div>
      </div>
    )
  }
  const headerStyle: CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    flex: 1,
    minWidth: 0,
    height: spacing.xl + spacing.xs + spacing.xs,
    boxSizing: 'border-box',
    padding: `0 ${spacing.xs}px`,
    border: 'none',
    borderRadius: radius.base,
    background: 'transparent',
    textAlign: 'start',
    font: 'inherit',
    color: colours.text,
    pointerEvents: 'all',
    boxShadow: chosen ? `inset 0 0 0 2px ${colour.primary}` : undefined,
  }
  const content = (
    <>
      <StepTypeIcon type={type} iconColour={colours.icon} />
      <strong
        style={{
          fontSize: typeTokens.fontSize,
          minWidth: 0,
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {label}
      </strong>
      {frame.note !== undefined && (
        <span
          style={{
            marginInlineStart: 'auto',
            color: colour.textMuted,
            fontSize: typeTokens.scale.caption.fontSize,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {frame.note}
        </span>
      )}
    </>
  )
  return (
    <div style={outer}>
      {handles}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: spacing.sm,
          padding: `0 ${spacing.lg}px 0 ${spacing.sm}px`,
          height: frameHeaderHeight.block,
          boxSizing: 'border-box',
        }}
      >
        {onChoose ? (
          <button
            type="button"
            data-testid={testId}
            aria-label={label}
            aria-current={chosen ? 'true' : undefined}
            onClick={() => onChoose(frame.id)}
            style={{ ...headerStyle, cursor: 'pointer' }}
          >
            {content}
          </button>
        ) : (
          <div
            role="group"
            data-testid={testId}
            aria-label={label}
            aria-current={chosen ? 'true' : undefined}
            style={headerStyle}
          >
            {content}
          </div>
        )}
        {frame.headerControl !== undefined && (
          <div className="nodrag nopan" style={{ pointerEvents: 'all' }}>
            {frame.headerControl}
          </div>
        )}
      </div>
      {instance && <CornerStateBadge state={runState} />}
    </div>
  )
}

const nodeTypes = { step: StepCard, frame: FrameCard }

/** The padding of each kind of frame, in px: the room at the top is the header's. */
const framePadding: Record<GraphFrame['kind'], LayoutFrame['padding']> = {
  block: { top: frameHeaderHeight.block, right: 16, bottom: 16, left: 16 },
  lane: { top: frameHeaderHeight.lane, right: 16, bottom: 16, left: 16 },
}

/** The narrowest a block's frame is, in px, so its header never overflows: with a control, with a note, and without. */
function blockMinWidth(frame: GraphFrame): number | undefined {
  return frame.headerControl !== undefined ? 420 : frame.note !== undefined ? 300 : undefined
}

/**
 * What ELK lays out: the steps that are drawn as cards, and the frames. A block step is not a node, because its frame
 * has its id. Without `frames`, the graph is flat.
 */
function layoutInput(
  steps: GraphStep[],
  transitions: GraphTransition[],
  frames: ResolvedFrame[] | undefined,
): GraphInput {
  const edges = transitions.map(({ id, source, target }) => ({ id, source, target }))
  if (frames === undefined) {
    return { nodes: steps.map((step) => ({ id: step.id, width: cardWidth, height: cardHeight })), edges }
  }
  const blocks = new Set(frames.filter(({ frame }) => frame.kind === 'block').map(({ frame }) => frame.id))
  // A step and a block frame keep the place of their step, and a lane the place it was given.
  const orders = new Map(steps.map((step, index) => [step.id, index]))
  return {
    nodes: steps
      .filter((step) => !blocks.has(step.id))
      .map((step) => ({
        id: step.id,
        width: cardWidth,
        height: cardHeight,
        parent: step.parent,
        order: orders.get(step.id),
      })),
    edges,
    frames: frames.map(({ frame, parent }, index) => ({
      id: frame.id,
      parent,
      order: orders.get(frame.id) ?? index,
      kind: frame.kind,
      minWidth: frame.kind === 'block' ? blockMinWidth(frame) : undefined,
      padding: framePadding[frame.kind],
    })),
  }
}

/**
 * A transition's route in right angles with rounded corners, from the points ELK found, see
 * docs/reference/process-inspector-widget.md#process-graph. Its label sits at the midpoint of the longest straight
 * segment, see {@link labelPoint}, and so does the extra content of its data, which takes no pointer events, so a click
 * still reaches the route. Without a route, it is a straight line between its ends.
 */
export function ProcessRouteEdge({
  sourceX,
  sourceY,
  targetX,
  targetY,
  data,
  markerEnd,
  style,
  label,
  labelStyle,
  labelBgStyle,
}: EdgeProps<RouteEdge>) {
  const route = data?.route ?? [
    { x: sourceX, y: sourceY },
    { x: targetX, y: targetY },
  ]
  const { x, y } = labelPoint(route)
  return (
    <>
      <BaseEdge
        path={roundedPath(route)}
        markerEnd={markerEnd}
        style={style}
        label={label}
        labelX={x}
        labelY={y}
        labelStyle={labelStyle}
        labelBgStyle={labelBgStyle}
      />
      {data?.extra !== undefined && (
        <EdgeLabelRenderer>
          <div style={{ position: 'absolute', transform: `translate(${x}px, ${y}px)`, pointerEvents: 'none' }}>
            {data.extra}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

const edgeTypes = { route: ProcessRouteEdge }

const edgeTestIdPrefix = 'rf__edge-'

/** What `flowElements` draws: the props of the canvas that decide its cards and routes. */
interface FlowOptions {
  steps: GraphStep[]
  transitions: GraphTransition[]
  chosen?: string
  onChoose?: (id: string) => void
  runStates?: ReadonlyMap<string, RunState>
  taken?: ReadonlySet<string>
  chosenTransition?: string
  onChooseTransition?: (id: string) => void
  onConnect?: (source: string, target: string, point: GraphPoint) => void
  transitionExtra?: (id: string) => ReactNode
  frames?: GraphFrame[]
  testIdPrefix: string
}

/**
 * The cards and routes of a laid-out process, in `colour`. The live canvas and the image of it both draw from these, so
 * a card and a route are drawn one way.
 */
function flowElements(layout: GraphLayout, options: FlowOptions, colour: DesignTokens['colour']) {
  const { steps, transitions, chosen, onChoose, runStates, taken, chosenTransition, onChooseTransition } = options
  const { onConnect, transitionExtra, testIdPrefix } = options
  const instance = runStates !== undefined
  const resolved = resolveFrames(steps, options.frames ?? [])
  const blocks = new Set(resolved.filter(({ frame }) => frame.kind === 'block').map(({ frame }) => frame.id))
  const placed = steps.filter((step) => layout.positions.has(step.id) && !blocks.has(step.id))
  const parentOf = parentMap({
    nodes: placed,
    frames: resolved.map(({ frame, parent }) => ({ id: frame.id, parent })),
  })
  // Frames come parent before child and below the cards, so a frame inside another paints above it.
  const frameNodes = resolved
    .filter(({ frame }) => layout.frames?.has(frame.id))
    .map(({ frame, label, type }) => ({
      frame,
      label,
      type,
      box: layout.frames!.get(frame.id)!,
      depth: frameAncestors(frame.id, parentOf).length,
    }))
    .sort((a, b) => a.depth - b.depth)
    .map(({ frame, label, type, box, depth }): FrameNode => {
      const handle = { y: box.height / 2, width: 1, height: 1 }
      return {
        id: frame.id,
        type: 'frame',
        position: { x: box.x, y: box.y },
        width: box.width,
        height: box.height,
        zIndex: -100 + depth,
        handles: [
          { type: 'target', position: Position.Left, x: 0, ...handle },
          { type: 'source', position: Position.Right, x: box.width, ...handle },
        ],
        data: {
          frame,
          label,
          type,
          width: box.width,
          height: box.height,
          chosen: frame.id === chosen,
          testIdPrefix,
          onChoose,
          runState: runStates?.get(frame.id),
          instance,
        },
      }
    })
  const cards = placed.map((step): StepNode => {
    const connectable = onConnect !== undefined && step.connectable === true
    return {
      id: step.id,
      type: 'step',
      position: layout.positions.get(step.id)!,
      width: cardWidth,
      height: cardHeight,
      handles: [
        { type: 'target', position: Position.Left, x: 0, y: cardHeight / 2, width: 1, height: 1 },
        connectable
          ? {
              type: 'source',
              position: Position.Right,
              x: cardWidth - handleSize / 2,
              y: cardHeight / 2 - handleSize / 2,
              width: handleSize,
              height: handleSize,
            }
          : { type: 'source', position: Position.Right, x: cardWidth, y: cardHeight / 2, width: 1, height: 1 },
      ],
      data: {
        step,
        chosen: step.id === chosen,
        connectable,
        testIdPrefix,
        onChoose,
        runState: runStates?.get(step.id),
        instance,
      },
    }
  })
  const drawn = (id: string) => (layout.positions.has(id) && !blocks.has(id)) || layout.frames?.has(id) === true
  const kindOf = new Map(resolved.map(({ frame }) => [frame.id, frame.kind]))
  const nodes: (FrameNode | StepNode)[] = [...frameNodes, ...cards]
  const edges = transitions
    .filter((transition) => drawn(transition.source) && drawn(transition.target))
    .map((transition): RouteEdge => {
      const current = transition.id === chosenTransition
      const dimmed = instance && !taken?.has(transition.id)
      const stroke = current
        ? colour.primary
        : instance && !dimmed
          ? transition.error
            ? colour.dangerText
            : colour.successText
          : colour.textMuted
      // A label takes the surface of the block that holds both its steps, see
      // docs/reference/process-inspector-widget.md#process-graph.
      const holder = commonContainer(transition.source, transition.target, parentOf)
      const labelFill = holder !== undefined && kindOf.get(holder) === 'block' ? colour.surface : colour.fillSubtle
      return {
        id: transition.id,
        source: transition.source,
        target: transition.target,
        type: 'route',
        data: {
          route: routeBetween(layout, transition.id, transition.source, transition.target),
          extra: transitionExtra?.(transition.id),
        },
        ariaLabel: transition.name,
        ariaRole: onChooseTransition ? 'button' : undefined,
        domAttributes: current ? { 'aria-current': 'true' } : undefined,
        ...(transition.label !== undefined && {
          label: transition.label,
          labelStyle: { fill: colour.text },
          labelBgStyle: { fill: labelFill },
        }),
        style: {
          stroke,
          strokeWidth: current ? 2 : instance ? (dimmed ? 1 : 2) : 1.5,
          strokeDasharray: dimmed && !current ? '4 4' : undefined,
        },
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke },
      }
    })
  return { nodes, edges }
}

/**
 * A process drawn as cards laid out from left to right by ELK, see
 * docs/reference/process-inspector-widget.md#process-graph. `label` names the graph. A chosen step has a `primary`
 * border, and `onChoose` makes each card a button that chooses its step. Given the run state of each step reached, the
 * graph is an instance's: a reached step has its state badge, the steps run and the `taken` transitions are in
 * `successText`, a taken error transition in `dangerText`, and the rest are muted, with dashed and thinner transitions. The graph shows while its layout is
 * computed again, with the previous one. A transition is drawn along its route only while its ends are those the layout
 * was computed for, and as a straight line otherwise.
 *
 * An editor adds more. With `onChooseTransition`, each transition can be focused and is a button: a click, or Enter or
 * Space on it, calls it with the transition's id, and the `chosenTransition` is drawn in `primary`, 2 px wide, with
 * `aria-current`. With `onConnect`, a `connectable` step has a connect handle on its card's right edge, and a drag from
 * it onto another step calls `onConnect` with the two ids and the release point, relative to the canvas. No other step
 * has a handle. `transitionExtra` gives the content at the middle of a transition's route. A card is named by the test
 * id `{testIdPrefix}-node-{id}` and its handle by `{testIdPrefix}-handle-{id}`.
 *
 * With `frames`, the canvas draws blocks and lanes around their steps. A step is in a frame by its `parent`. A block
 * frame has the id of the block step, which is drawn as the frame and not as a card, so a transition to it meets the
 * frame as a whole and `onChoose` and `chosen` name the block by that id. ELK lays the frames out with their steps
 * inside, the lanes of a block stack in the order given, and a frame is never narrower than its header needs. The
 * designer passes none.
 *
 * `ProcessGraphControls` draws the graph's controls, Find a step and overview, see its own doc. Find a step and Go to the
 * current step both offer the `choosableItems` of the steps and frames. `current` is the step, or the steps, an instance
 * is at. With one, Go to the current step is a button that moves the view to it. With several, it is a menu of them, each
 * as "{label} ({branch})", and the view opens framed on their nearest shared block, or on all of them when no block holds
 * them all, see docs/reference/process-inspector-widget.md#process-graph. A graph without `current` opens on the whole
 * process.
 * While the focus is inside the graph, + and - zoom, 0 shows the whole process and F goes full screen, unless the focus
 * is in a text field. The graph takes the focus when clicked, and is no Tab stop.
 *
 * With `imageName`, the controls also hold Download, a menu of SVG and PNG, see
 * docs/reference/process-designer.md#download. Each saves the whole graph as one image, `{imageName}.svg` or
 * `{imageName}.png`, drawn from a hidden copy in the light theme with no selection, no marks and no header control of
 * a frame. A graph without `imageName` has no Download.
 */
export function ProcessGraphCanvas(props: ProcessGraphProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  )
}

interface ProcessGraphProps {
  steps: GraphStep[]
  transitions: GraphTransition[]
  frames?: GraphFrame[]
  label: string
  chosen?: string
  onChoose?: (id: string) => void
  /** The step the instance is at, or each step it is at, in any order. */
  current?: string | readonly string[]
  runStates?: ReadonlyMap<string, RunState>
  taken?: ReadonlySet<string>
  chosenTransition?: string
  onChooseTransition?: (id: string) => void
  onConnect?: (source: string, target: string, point: GraphPoint) => void
  transitionExtra?: (id: string) => ReactNode
  testIdPrefix?: string
  imageName?: string
}

/** The text field a key is typed into, where the graph's keys do nothing. */
function isTextField(target: EventTarget): boolean {
  return target instanceof Element && target.closest('input, textarea, [contenteditable]') !== null
}

type KeyMove = 'zoomIn' | 'zoomOut' | 'showAll' | 'fullScreen'

/** The move a key makes: + and - zoom, 0 shows the whole process and F goes full screen. */
function keyMove(key: string): KeyMove | undefined {
  switch (key) {
    case '+':
    case '=':
      return 'zoomIn'
    case '-':
    case '\u2212':
      return 'zoomOut'
    case '0':
      return 'showAll'
    case 'f':
    case 'F':
      return 'fullScreen'
    default:
      return undefined
  }
}

/** Calls `onReady` once, a frame after React Flow holds every card, so what it draws is whole. */
function ImageReady({ container, onReady }: { container: RefObject<HTMLDivElement | null>; onReady: () => void }) {
  const initialized = useNodesInitialized()
  const ready = useRef(onReady)
  const called = useRef(false)
  useEffect(() => {
    ready.current = onReady
  })
  useEffect(() => {
    if (!initialized || called.current) {
      return
    }
    const frame = requestAnimationFrame(() => {
      if (container.current && !called.current) {
        called.current = true
        ready.current()
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [initialized, container])
  return null
}

/**
 * A copy of the graph that is drawn off screen only to be saved as an image, see
 * docs/reference/process-designer.md#download. It is in the light theme on `surface`, with nothing chosen and no marks,
 * no controls, overview or grid, and it reuses the layout of the live canvas. It calls `onDrawn` once with React Flow's
 * viewport element and the box of the whole graph, padded by `spacing.lg`.
 */
function GraphImage({
  layout,
  steps,
  transitions,
  frames,
  testIdPrefix,
  onDrawn,
}: {
  layout: GraphLayout
  steps: GraphStep[]
  transitions: GraphTransition[]
  frames?: GraphFrame[]
  testIdPrefix: string
  onDrawn: (viewport: HTMLElement, box: GraphBounds) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const theme = useThemeMode()
  const light = useMemo(() => ({ ...theme, mode: 'light' as const, tokens: undefined }), [theme])
  const { colour, spacing } = designTokensFor('light')
  const box = useMemo(() => {
    const bounds = layoutBounds(layout, cardWidth, cardHeight)
    return {
      x: bounds.x - spacing.lg,
      y: bounds.y - spacing.lg,
      width: bounds.width + 2 * spacing.lg,
      height: bounds.height + 2 * spacing.lg,
    }
  }, [layout, spacing.lg])
  const plain = useMemo(
    () => steps.map((step): GraphStep => ({ ...step, marked: false, mark: undefined, name: undefined })),
    [steps],
  )
  // The image has no control, so a frame's header control is left out.
  const plainFrames = useMemo(() => frames?.map(({ headerControl: _control, ...rest }) => rest), [frames])
  // The cards and frames have the size the layout gave them, so the nodes count as measured as soon as React Flow has
  // them, in a browser as in jsdom, which measures nothing.
  const flow = useMemo(() => {
    const { nodes, edges } = flowElements(
      layout,
      { steps: plain, transitions, frames: plainFrames, testIdPrefix: `${testIdPrefix}-image` },
      colour,
    )
    return {
      nodes: nodes.map((node) => ({
        ...node,
        measured: { width: node.width ?? cardWidth, height: node.height ?? cardHeight },
      })),
      edges,
    }
  }, [layout, plain, transitions, plainFrames, testIdPrefix, colour])
  return (
    <ThemeModeContext.Provider value={light}>
      <ReactFlowProvider>
        <div
          ref={container}
          aria-hidden
          inert
          style={{ position: 'fixed', left: -100000, top: 0, width: box.width, height: box.height }}
        >
          <ReactFlow
            nodes={flow.nodes}
            edges={flow.edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            colorMode="light"
            defaultViewport={{ x: 0, y: 0, zoom: 1 }}
            proOptions={{ hideAttribution: true }}
            style={{ background: colour.surface }}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={false}
            edgesFocusable={false}
            elementsSelectable={false}
          >
            <ImageReady
              container={container}
              onReady={() => {
                const viewport = container.current?.querySelector<HTMLElement>('.react-flow__viewport')
                if (viewport) {
                  onDrawn(viewport, box)
                }
              }}
            />
          </ReactFlow>
        </div>
      </ReactFlowProvider>
    </ThemeModeContext.Provider>
  )
}

function Canvas({
  steps,
  transitions,
  frames,
  label,
  chosen,
  onChoose,
  current,
  runStates,
  taken,
  chosenTransition,
  onChooseTransition,
  onConnect,
  transitionExtra,
  testIdPrefix = 'process-graph',
  imageName,
}: ProcessGraphProps) {
  const t = useText()
  const { mode } = useThemeMode()
  const section = useRef<HTMLElement>(null)
  const { colour } = useDesignTokens()
  const layout = useGraphLayout(
    layoutInput(steps, transitions, frames === undefined ? undefined : resolveFrames(steps, frames)),
  )
  const items = useMemo(() => choosableItems(steps, frames), [steps, frames])
  // The distinct steps the instance is at, in the order of the steps.
  const currents = useMemo(() => {
    const wanted = new Set(current === undefined ? [] : typeof current === 'string' ? [current] : current)
    return items.filter((item) => wanted.has(item.id))
  }, [current, items])
  const moves = useGraphMoves()
  // An instance's graph opens framed on the block that holds its steps, or on the steps themselves. Any other graph
  // opens whole.
  const fitViewOptions = useMemo(() => {
    const ids = currents.map(({ id }) => id)
    const block = sharedBlock(ids, steps, frames)
    const nodes = block !== undefined ? [{ id: block }] : ids.map((id) => ({ id }))
    return { maxZoom: 1, ...(nodes.length > 0 && { nodes }) }
  }, [currents, steps, frames])
  const [fullScreen, setFullScreen] = useState(false)
  const [imaging, setImaging] = useState<'svg' | 'png' | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const sync = () => setFullScreen(document.fullscreenElement === section.current)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])

  const toggleFullScreen = () => {
    // A browser may refuse full screen, which leaves the graph as it is.
    const request =
      document.fullscreenElement === section.current
        ? document.exitFullscreen?.()
        : section.current?.requestFullscreen?.()
    Promise.resolve(request).catch(() => {})
  }

  const download = (format: 'svg' | 'png') => {
    if (imaging === null && layout !== null) {
      setFailed(false)
      setImaging(format)
    }
  }

  const saveImage = async (format: 'svg' | 'png', viewport: HTMLElement, box: GraphBounds) => {
    try {
      const svg = await graphSvg(viewport, box, designTokensFor('light').colour.surface)
      if (format === 'svg') {
        saveFile(new Blob([svg], { type: 'image/svg+xml' }), `${imageName}.svg`)
      } else {
        saveFile(await svgToPng(svg, box.width, box.height), `${imageName}.png`)
      }
    } catch (error) {
      console.warn('The graph image could not be made.', error)
      setFailed(true)
    } finally {
      setImaging(null)
    }
  }

  const flow = useMemo(
    () =>
      layout === null
        ? null
        : flowElements(
            layout,
            {
              steps,
              transitions,
              frames,
              chosen,
              onChoose,
              runStates,
              taken,
              chosenTransition,
              onChooseTransition,
              onConnect,
              transitionExtra,
              testIdPrefix,
            },
            colour,
          ),
    [
      layout,
      steps,
      transitions,
      frames,
      chosen,
      onChoose,
      runStates,
      taken,
      colour,
      chosenTransition,
      onChooseTransition,
      onConnect,
      transitionExtra,
      testIdPrefix,
    ],
  )

  // A drag ends on a node when React Flow snaps to its handle, and anywhere else on the node otherwise, so the node
  // under the pointer is the target. `onConnect` is not set on React Flow, or it would report a snapped drag twice.
  const connectEnd: OnConnectEnd = (event, state) => {
    const source = state.fromNode?.id
    if (source === undefined || onConnect === undefined) {
      return
    }
    const touch = 'changedTouches' in event ? event.changedTouches[0] : undefined
    const x = touch?.clientX ?? (event as MouseEvent).clientX
    const y = touch?.clientY ?? (event as MouseEvent).clientY
    const target =
      state.toNode?.id ??
      document.elementFromPoint(x, y)?.closest('.react-flow__node')?.getAttribute('data-id') ??
      undefined
    if (target === undefined) {
      return
    }
    const box = section.current?.getBoundingClientRect()
    onConnect(source, target, { x: x - (box?.left ?? 0), y: y - (box?.top ?? 0) })
  }

  // React Flow does not act on a key pressed on an edge while its elements are not selectable, so Enter and Space on a
  // focused transition choose it here.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (onChooseTransition !== undefined && (event.key === 'Enter' || event.key === ' ')) {
      const element =
        event.target instanceof Element ? event.target.closest(`[data-testid^="${edgeTestIdPrefix}"]`) : null
      const id = element?.getAttribute('data-testid')?.slice(edgeTestIdPrefix.length)
      if (id !== undefined && transitions.some((transition) => transition.id === id)) {
        event.preventDefault()
        onChooseTransition(id)
      }
      return
    }
    if (event.ctrlKey || event.metaKey || event.altKey || isTextField(event.target)) {
      return
    }
    const move = keyMove(event.key)
    if (move !== undefined) {
      event.preventDefault()
      if (move === 'fullScreen') {
        toggleFullScreen()
      } else {
        moves[move]()
      }
    }
  }

  return (
    <section
      ref={section}
      aria-label={label}
      tabIndex={-1}
      style={{ width: '100%', height: '100%', position: 'relative', outline: 'none' }}
      onKeyDown={onKeyDown}
    >
      {/* Pop-ups open inside the section, because only it is shown in full screen. */}
      <ConfigProvider getPopupContainer={() => section.current ?? document.body}>
        {flow && (
          <ReactFlow
            nodes={flow.nodes}
            edges={flow.edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            colorMode={mode}
            fitView
            fitViewOptions={fitViewOptions}
            minZoom={0.1}
            maxZoom={1}
            proOptions={{ hideAttribution: true }}
            style={{ background: colour.fillSubtle }}
            nodesDraggable={false}
            nodesConnectable={onConnect !== undefined}
            nodesFocusable={false}
            elementsSelectable={false}
            edgesFocusable={onChooseTransition !== undefined}
            zoomOnScroll={false}
            onConnectEnd={onConnect ? connectEnd : undefined}
            onEdgeClick={onChooseTransition ? (_, edge) => onChooseTransition(edge.id) : undefined}
          >
            <ProcessGraphControls
              items={items}
              cardWidth={cardWidth}
              chosen={chosen}
              onChoose={onChoose}
              currents={currents}
              runStates={runStates}
              fullScreen={fullScreen}
              onFullScreen={toggleFullScreen}
              onDownload={imageName === undefined ? undefined : download}
              downloading={imaging !== null}
            />
            {failed && (
              <Panel position="top-right">
                <AxisAlert kind="error" message={t('shell.inspector.graph.downloadFailed')} />
              </Panel>
            )}
          </ReactFlow>
        )}
      </ConfigProvider>
      {imaging !== null && layout !== null && (
        <GraphImage
          layout={layout}
          steps={steps}
          transitions={transitions}
          frames={frames}
          testIdPrefix={testIdPrefix}
          onDrawn={(viewport, box) => saveImage(imaging, viewport, box)}
        />
      )}
    </section>
  )
}
