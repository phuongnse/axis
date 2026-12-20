import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import source from './ProcessGraph.tsx?raw'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { saveFile } from './exports'
import { type GraphFrame, type GraphStep, ProcessGraphCanvas } from './ProcessGraph'
import { labelPoint } from './processLayout'
import { choosableItems, sharedBlock } from './processFrames'
import type { RunState } from './inspection'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { colourTokens } from './designTokens'
import { text } from '../test/texts'

// A download is saved through `saveFile`, which the test reads instead of clicking a link jsdom cannot follow.
vi.mock('./exports', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./exports')>()),
  saveFile: vi.fn(),
}))

const steps = [
  { id: 'a', label: 'Submit request', type: 'task' },
  { id: 'b', label: 'Check the amount', type: 'decision' },
  { id: 'c', label: 'Pay the supplier', type: 'operation' },
  { id: 'd', label: 'Concluded', type: 'end' },
]

const transitions = [
  { id: 'a-b', source: 'a', target: 'b', name: 'Submit request to Check the amount' },
  { id: 'b-c', source: 'b', target: 'c', name: 'Check the amount to Pay the supplier' },
  { id: 'c-d', source: 'c', target: 'd', name: 'Pay the supplier to Concluded' },
]

function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeModeProvider>
      <TextProvider catalogs={[{ texts: platformEnglish, fallbackTexts: platformEnglish }]} development={false}>
        <div style={{ width: 800, height: 600 }}>{children}</div>
      </TextProvider>
    </ThemeModeProvider>
  )
}

/** The x of a node, from the translate of its wrapper. The first layout is computed by ELK, so it is awaited. */
async function nodeX(id: string): Promise<number> {
  const node = await screen.findByTestId(`rf__node-${id}`)
  const match = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(node.style.transform)
  expect(match, `the transform of ${id}: ${node.style.transform}`).not.toBeNull()
  return Number(match![1])
}

describe('labelPoint', () => {
  it('puts the label on the midpoint of the longest segment of a bent route', () => {
    expect(
      labelPoint([
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 100 },
        { x: 60, y: 100 },
      ]),
    ).toEqual({ x: 20, y: 50 })
  })

  it('puts the label on the first of two segments that tie for longest', () => {
    expect(
      labelPoint([
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 40, y: 20 },
        { x: 80, y: 20 },
      ]),
    ).toEqual({ x: 20, y: 0 })
  })
})

describe('ProcessGraphCanvas', () => {
  it('lays the steps of a linear process left to right', async () => {
    render(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" />
      </Providers>,
    )

    const xs = [await nodeX('a'), await nodeX('b'), await nodeX('c'), await nodeX('d')]

    expect(xs[1]).toBeGreaterThan(xs[0]!)
    expect(xs[2]).toBeGreaterThan(xs[1]!)
    expect(xs[3]).toBeGreaterThan(xs[2]!)
    expect(screen.getByRole('region', { name: 'Flow' })).toBeInTheDocument()
  })

  it('names each card by its whole label, with its type as the tooltip of its icon', async () => {
    render(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" />
      </Providers>,
    )

    const card = await screen.findByRole('group', { name: 'Check the amount' })
    expect(card).toHaveStyle({ width: '200px', height: '64px' })
    expect(within(card).getByRole('img', { name: text('shell.inspector.stepTypes.decision') })).toBeInTheDocument()
  })

  it('shows a state badge in its tone on each step reached, and none on a step not reached', async () => {
    const runStates = new Map<string, RunState>([
      ['a', 'done'],
      ['b', 'waitingForPerson'],
    ])
    render(
      <Providers>
        <ProcessGraphCanvas
          steps={steps}
          transitions={transitions}
          label="Flow"
          runStates={runStates}
          taken={new Set(['a-b'])}
        />
      </Providers>,
    )

    const a = await screen.findByTestId('rf__node-a')
    const b = screen.getByTestId('rf__node-b')
    const c = screen.getByTestId('rf__node-c')

    expect(within(a).getByRole('img', { name: text('shell.inspector.runStates.done') })).toHaveAttribute(
      'data-tone',
      'success',
    )
    expect(within(b).getByRole('img', { name: text('shell.inspector.runStates.waitingForPerson') })).toHaveAttribute(
      'data-tone',
      'attention',
    )
    expect(c.querySelector('[data-tone]')).toBeNull()
  })

  it('draws a taken transition in successText and a transition not taken dashed and thinner', async () => {
    const { container } = render(
      <Providers>
        <ProcessGraphCanvas
          steps={steps}
          transitions={transitions}
          label="Flow"
          runStates={new Map<string, RunState>([['a', 'done']])}
          taken={new Set(['a-b'])}
        />
      </Providers>,
    )

    await screen.findByTestId('rf__node-a')
    const taken = container.querySelector<SVGPathElement>('[data-testid="rf__edge-a-b"] .react-flow__edge-path')!
    const notTaken = container.querySelector<SVGPathElement>('[data-testid="rf__edge-b-c"] .react-flow__edge-path')!

    expect(taken.style.stroke).toBe('rgb(35, 120, 4)') // successText, light
    expect(taken.style.strokeDasharray).toBe('')
    expect(notTaken.style.strokeDasharray).toBe('4 4')
    expect(Number(notTaken.style.strokeWidth)).toBeLessThan(Number(taken.style.strokeWidth))
    expect(taken.getAttribute('d')).toMatch(/^M [\d. -]+ L /)
  })

  it('marks the chosen step with aria-current and a button, and calls onChoose', async () => {
    const chosen: string[] = []
    render(
      <Providers>
        <ProcessGraphCanvas
          steps={steps}
          transitions={transitions}
          label="Flow"
          chosen="b"
          onChoose={(id) => chosen.push(id)}
        />
      </Providers>,
    )

    const b = await screen.findByRole('button', { name: 'Check the amount' })
    expect(b).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('button', { name: 'Concluded' })).not.toHaveAttribute('aria-current')
    b.click()
    screen.getByRole('button', { name: 'Concluded' }).click()
    expect(chosen).toEqual(['b', 'd'])
  })

  it('gives a marked step a danger border', async () => {
    render(
      <Providers>
        <ProcessGraphCanvas
          steps={[{ ...steps[0]!, marked: true }, steps[1]!]}
          transitions={[transitions[0]!]}
          label="Flow"
        />
      </Providers>,
    )

    const card = await screen.findByRole('group', { name: 'Submit request' })
    expect(card).toHaveStyle({ border: `1px solid ${colourTokens.danger.light}` })
  })

  it('draws no attribution and no controls', async () => {
    const { container } = render(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" />
      </Providers>,
    )

    await screen.findByTestId('rf__node-a')
    expect(container.querySelector('.react-flow__attribution')).toBeNull()
    expect(container.querySelector('.react-flow__controls')).toBeNull()
  })

  it('calls onChooseTransition with the id on a click and on Enter, and marks the chosen transition', async () => {
    const chosen: string[] = []
    render(
      <Providers>
        <ProcessGraphCanvas
          steps={steps}
          transitions={transitions}
          label="Flow"
          chosenTransition="b-c"
          onChooseTransition={(id) => chosen.push(id)}
        />
      </Providers>,
    )

    const edge = await screen.findByTestId('rf__edge-a-b')
    fireEvent.click(edge)
    act(() => edge.focus())
    fireEvent.keyDown(edge, { key: 'Enter' })
    fireEvent.keyDown(edge, { key: ' ' })

    expect(chosen).toEqual(['a-b', 'a-b', 'a-b'])
    expect(edge).toHaveAttribute('role', 'button')
    expect(screen.getByTestId('rf__edge-b-c')).toHaveAttribute('aria-current', 'true')
    expect(edge).not.toHaveAttribute('aria-current')
  })

  it('draws the chosen transition in primary, 2 px wide', async () => {
    const { container } = render(
      <Providers>
        <ProcessGraphCanvas
          steps={steps}
          transitions={transitions}
          label="Flow"
          chosenTransition="b-c"
          onChooseTransition={() => undefined}
        />
      </Providers>,
    )

    await screen.findByTestId('rf__edge-b-c')
    const path = (id: string) =>
      container.querySelector<SVGPathElement>(`[data-testid="rf__edge-${id}"] .react-flow__edge-path`)!

    expect(path('b-c').style.stroke).toBe('rgb(91, 63, 217)') // primary, light
    expect(path('b-c').style.strokeWidth).toBe('2')
    expect(path('a-b').style.stroke).not.toBe(path('b-c').style.stroke)
  })

  it('makes a transition no button and no tab stop without onChooseTransition', async () => {
    const chosen: string[] = []
    render(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" />
      </Providers>,
    )

    const edge = await screen.findByTestId('rf__edge-a-b')
    fireEvent.click(edge)
    fireEvent.keyDown(edge, { key: 'Enter' })

    expect(chosen).toEqual([])
    expect(edge).not.toHaveAttribute('role', 'button')
    expect(edge).not.toHaveAttribute('tabindex')
  })

  it('shows a connect handle on a connectable step only, and only with onConnect', async () => {
    const connectable = [{ ...steps[0]!, connectable: true }, ...steps.slice(1)]
    const { container, rerender } = render(
      <Providers>
        <ProcessGraphCanvas steps={connectable} transitions={transitions} label="Flow" onConnect={() => undefined} />
      </Providers>,
    )

    const handle = await screen.findByTestId('process-graph-handle-a')
    expect(handle).toHaveClass('react-flow__handle-right')
    expect(handle).toHaveStyle({ width: '10px', height: '10px', background: colourTokens.primary.light })
    expect(screen.queryByTestId('process-graph-handle-b')).toBeNull()
    expect(screen.getByTestId('rf__node-b').querySelector('.react-flow__handle-right.connectable')).toBeNull()
    expect(container.querySelectorAll('.react-flow__handle-right.connectable')).toHaveLength(1)

    rerender(
      <Providers>
        <ProcessGraphCanvas steps={connectable} transitions={transitions} label="Flow" />
      </Providers>,
    )

    await screen.findByTestId('rf__node-a')
    expect(screen.queryByTestId('process-graph-handle-a')).toBeNull()
    expect(container.querySelector('.react-flow__handle-right.connectable')).toBeNull()
  })

  it('names a card and its handle by the test id prefix', async () => {
    render(
      <Providers>
        <ProcessGraphCanvas
          steps={[{ ...steps[0]!, connectable: true }, steps[1]!]}
          transitions={[transitions[0]!]}
          label="Flow"
          testIdPrefix="studio-graph"
          onConnect={() => undefined}
        />
      </Providers>,
    )

    expect(await screen.findByTestId('studio-graph-node-a')).toBeInTheDocument()
    expect(screen.getByTestId('studio-graph-handle-a')).toBeInTheDocument()
    expect(screen.queryByTestId('process-graph-node-a')).toBeNull()
  })

  it('renders the content of transitionExtra once for each transition, taking no pointer events', async () => {
    render(
      <Providers>
        <ProcessGraphCanvas
          steps={steps}
          transitions={transitions}
          label="Flow"
          transitionExtra={(id) => <span data-testid={`extra-${id}`} />}
        />
      </Providers>,
    )

    await screen.findByTestId('rf__edge-a-b')
    for (const { id } of transitions) {
      const extra = await screen.findAllByTestId(`extra-${id}`)
      expect(extra).toHaveLength(1)
      expect(extra[0]!.parentElement).toHaveStyle({ pointerEvents: 'none' })
    }
  })

  it('has Download only when it is given a file name, so an instance has none', async () => {
    const runStates = new Map<string, RunState>([['a', 'done']])
    const { rerender } = render(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" runStates={runStates} />
      </Providers>,
    )

    await screen.findByRole('button', { name: text('shell.inspector.graph.zoomIn') })
    expect(screen.queryByRole('button', { name: text('shell.inspector.graph.download') })).toBeNull()

    rerender(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" imageName="process" />
      </Providers>,
    )
    expect(await screen.findByRole('button', { name: text('shell.inspector.graph.download') })).toBeInTheDocument()
  })

  it('draws an end step with a flag icon, in the designer and on an instance', async () => {
    const { unmount } = render(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" />
      </Providers>,
    )

    const designerCard = await screen.findByTestId('rf__node-d')
    expect(designerCard.querySelector('.anticon-flag')).not.toBeNull()
    expect(designerCard.querySelector('.anticon-stop')).toBeNull()
    expect(within(designerCard).getByRole('img', { name: text('shell.inspector.stepTypes.end') })).toBeInTheDocument()
    unmount()

    const runStates = new Map<string, RunState>([
      ['a', 'done'],
      ['b', 'done'],
      ['c', 'done'],
      ['d', 'done'],
    ])
    render(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" runStates={runStates} />
      </Providers>,
    )

    const instanceCard = await screen.findByTestId('rf__node-d')
    expect(instanceCard.querySelector('.anticon-flag')).not.toBeNull()
    expect(instanceCard.querySelector('.anticon-stop')).toBeNull()
  })

  it('imports nothing from @dnd-kit', () => {
    expect(source).not.toMatch(/from\s+['"]@dnd-kit/)
  })

  it('names a card by name, shows its mark and diagnostic, and shows a transition label', async () => {
    render(
      <Providers>
        <ProcessGraphCanvas
          steps={[{ ...steps[0]!, name: 'Submit request, Task', mark: 'Logged', marked: true }, steps[1]!]}
          transitions={[{ ...transitions[0]!, label: 'Approved' }]}
          label="Flow"
        />
      </Providers>,
    )

    const card = await screen.findByRole('group', { name: 'Submit request, Task' })
    expect(card).toHaveAttribute('data-marked', 'true')
    expect(within(card).getByText('Logged')).toBeInTheDocument()
    expect(screen.getByText('Approved')).toBeInTheDocument()
  })

  describe('with frames', () => {
    const blockSteps: GraphStep[] = [
      { id: 'before', label: 'Receive order', type: 'task' },
      { id: 'p', label: 'Check in parallel', type: 'parallel' },
      { id: 'a1', label: 'Check stock', type: 'operation', parent: 'p/a' },
      { id: 'b1', label: 'Check credit', type: 'operation', parent: 'p/b' },
      { id: 'after', label: 'Ship the order', type: 'end' },
    ]
    const blockTransitions = [
      { id: 'before-p', source: 'before', target: 'p', name: 'Receive order to Check in parallel' },
      { id: 'p-after', source: 'p', target: 'after', name: 'Check in parallel to Ship the order' },
    ]
    const lanes: GraphFrame[] = [
      { id: 'p', kind: 'block', note: 'Two of three done' },
      { id: 'p/a', kind: 'lane', parent: 'p', label: 'Stock' },
      { id: 'p/b', kind: 'lane', parent: 'p', label: 'Credit' },
    ]

    beforeEach(() => {
      vi.mocked(saveFile).mockClear()
      // The image library tests for SVG images, which jsdom does not have.
      vi.stubGlobal('SVGImageElement', class {})
    })

    it("gives each step in a lane that lane's label as its branch, and a step outside any lane none, in the steps' order", () => {
      expect(choosableItems(blockSteps, lanes)).toEqual([
        { id: 'before', label: 'Receive order' },
        { id: 'p', label: 'Check in parallel' },
        { id: 'a1', label: 'Check stock', branch: 'Stock' },
        { id: 'b1', label: 'Check credit', branch: 'Credit' },
        { id: 'after', label: 'Ship the order' },
      ])
    })

    it('finds the block that holds two steps in its lanes, and none when a step is outside it', () => {
      expect(sharedBlock(['a1', 'b1'], blockSteps, lanes)).toBe('p')
      expect(sharedBlock(['a1', 'before'], blockSteps, lanes)).toBeUndefined()
    })

    it('chooses a block by its header, draws a lane for each branch and keeps the cards inside clickable', async () => {
      const onChoose = vi.fn()
      render(
        <Providers>
          <ProcessGraphCanvas
            steps={blockSteps}
            transitions={blockTransitions}
            frames={lanes}
            label="Flow"
            onChoose={onChoose}
          />
        </Providers>,
      )

      fireEvent.click(await screen.findByRole('button', { name: 'Check in parallel' }))
      expect(onChoose).toHaveBeenLastCalledWith('p')
      expect(screen.getByRole('group', { name: 'Stock' })).toBeInTheDocument()
      expect(screen.getByRole('group', { name: 'Credit' })).toBeInTheDocument()
      expect(screen.getByText('Two of three done')).toBeInTheDocument()
      expect(
        within(screen.getByRole('button', { name: 'Check in parallel' })).getByRole('img', {
          name: text('shell.inspector.stepTypes.parallel'),
        }),
      ).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Check credit' }))
      expect(onChoose).toHaveBeenLastCalledWith('b1')
      // The block step is the frame, so it has no card of its own.
      expect(screen.getAllByRole('button', { name: 'Check in parallel' })).toHaveLength(1)
    })

    it('marks the chosen block, draws a group header without onChoose and lays the lanes out inside the block', async () => {
      const { rerender } = render(
        <Providers>
          <ProcessGraphCanvas
            steps={blockSteps}
            transitions={blockTransitions}
            frames={lanes}
            label="Flow"
            chosen="p"
          />
        </Providers>,
      )

      const header = await screen.findByRole('group', { name: 'Check in parallel' })
      expect(header).toHaveAttribute('aria-current', 'true')
      expect(await nodeX('before')).toBeLessThan(await nodeX('p'))
      expect(await nodeX('p')).toBeLessThan(await nodeX('after'))
      expect(await nodeX('p')).toBeLessThanOrEqual(await nodeX('p/a'))

      rerender(
        <Providers>
          <ProcessGraphCanvas steps={blockSteps} transitions={blockTransitions} frames={lanes} label="Flow" />
        </Providers>,
      )
      expect(screen.getByRole('group', { name: 'Check in parallel' })).not.toHaveAttribute('aria-current')
    })

    it('shows the state badge of a block on an instance', async () => {
      render(
        <Providers>
          <ProcessGraphCanvas
            steps={blockSteps}
            transitions={blockTransitions}
            frames={lanes}
            label="Flow"
            runStates={new Map<string, RunState>([['p', 'waiting']])}
          />
        </Providers>,
      )

      const header = await screen.findByTestId('rf__node-p')
      expect(within(header).getByRole('img', { name: text('shell.inspector.runStates.waiting') })).toBeInTheDocument()
    })

    it('shows the header control on the canvas, and the image that Download saves has the label and not the control', async () => {
      const framesWithControl: GraphFrame[] = [
        { id: 'p', kind: 'block', headerControl: <button type="button">Pass control</button> },
        ...lanes.slice(1),
      ]
      render(
        <Providers>
          <ProcessGraphCanvas
            steps={blockSteps}
            transitions={blockTransitions}
            frames={framesWithControl}
            label="Flow"
            imageName="orders"
          />
        </Providers>,
      )

      expect(await screen.findByRole('button', { name: 'Pass control' })).toBeInTheDocument()
      await userEvent.click(await screen.findByRole('button', { name: text('shell.inspector.graph.download') }))
      await userEvent.click(await screen.findByRole('menuitem', { name: text('shell.inspector.graph.downloadSvg') }))
      await waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1))
      const [blob, name] = vi.mocked(saveFile).mock.calls[0]!
      const svg = await blob.text()

      expect(name).toBe('orders.svg')
      expect(svg).toContain('Check in parallel')
      expect(svg).toContain('Credit')
      expect(svg).not.toContain('Pass control')
    })

    it('fills the label of a transition between two steps in one block on surface, and one outside any frame on fillSubtle', async () => {
      const repeatSteps: GraphStep[] = [
        { id: 'before', label: 'Receive order', type: 'task' },
        { id: 'r', label: 'Each line', type: 'repeat' },
        { id: 'r1', label: 'Check stock', type: 'operation', parent: 'r' },
        { id: 'r2', label: 'Reserve stock', type: 'operation', parent: 'r' },
      ]
      render(
        <Providers>
          <ProcessGraphCanvas
            steps={repeatSteps}
            transitions={[
              { id: 'before-r', source: 'before', target: 'r', name: 'Receive order to Each line', label: 'Start' },
              { id: 'r1-r2', source: 'r1', target: 'r2', name: 'Check stock to Reserve stock', label: 'Next' },
            ]}
            frames={[{ id: 'r', kind: 'block' }]}
            label="Flow"
          />
        </Providers>,
      )

      await screen.findByTestId('rf__edge-r1-r2')
      const inside = screen.getByTestId('rf__edge-r1-r2').querySelector('.react-flow__edge-textbg')
      const outside = screen.getByTestId('rf__edge-before-r').querySelector('.react-flow__edge-textbg')
      expect(inside).toHaveStyle({ fill: colourTokens.surface.light })
      expect(outside).toHaveStyle({ fill: colourTokens.fillSubtle.light })
    })
  })
})
