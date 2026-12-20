import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import type { RunState } from './inspection'
import { type GraphFrame, type GraphStep, ProcessGraphCanvas } from './ProcessGraph'
import { TextProvider } from './TextProvider'
import { ThemeModeProvider } from './theme'
import { expectNothingHappened } from '../test/nothingHappened'
import { stubMatchMedia } from '../test/matchMedia'
import { stubResizeObserver } from '../test/resizeObserver'
import { text } from '../test/texts'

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

/** A parallel block with a lane for each branch, and a step in each lane. */
const laneSteps: GraphStep[] = [
  { id: 'p', label: 'Check in parallel', type: 'parallel' },
  { id: 'a1', label: 'Check stock', type: 'operation', parent: 'p/a' },
  { id: 'b1', label: 'Check credit', type: 'operation', parent: 'p/b' },
]
const laneFrames: GraphFrame[] = [
  { id: 'p', kind: 'block' },
  { id: 'p/a', kind: 'lane', parent: 'p', label: 'Stock' },
  { id: 'p/b', kind: 'lane', parent: 'p', label: 'Credit' },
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

/** The scale of the viewport, from its transform. */
function scale(container: HTMLElement): number {
  const transform = container.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform
  const match = /scale\(([\d.]+)\)/.exec(transform)
  expect(match, `the transform of the viewport: ${transform}`).not.toBeNull()
  return Number(match![1])
}

beforeEach(stubResizeObserver)

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('ProcessGraphControls', () => {
  it('gives each control its tooltip and its key', async () => {
    render(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" />
      </Providers>,
    )

    const controls = [
      [text('shell.inspector.graph.zoomIn'), 'Plus'],
      [text('shell.inspector.graph.zoomOut'), '-'],
      [text('shell.inspector.graph.showAll'), '0'],
      [text('shell.inspector.graph.fullScreen'), 'F'],
    ] as const
    for (const [name, key] of controls) {
      const button = await screen.findByRole('button', { name })
      expect(button).toHaveAttribute('aria-keyshortcuts', key)
      await userEvent.hover(button)
      expect(await screen.findByRole('tooltip', { name })).toBeInTheDocument()
      await userEvent.unhover(button)
    }
  })

  it('zooms with + and shows the whole process with 0 while a control has the focus', async () => {
    // This test covers the animated move, so it asks for motion. The other tests run under reduced motion.
    stubMatchMedia(() => false, { reducedMotion: false })
    const { container } = render(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" />
      </Providers>,
    )

    const showAll = await screen.findByRole('button', { name: text('shell.inspector.graph.showAll') })
    await screen.findByTestId('rf__node-a')
    const before = scale(container)
    showAll.focus()

    fireEvent.keyDown(showAll, { key: '+' })
    await waitFor(() => expect(scale(container)).toBeGreaterThan(before))
    const zoomed = scale(container)
    fireEvent.keyDown(showAll, { key: '0' })
    await waitFor(() => expect(scale(container)).toBeLessThan(zoomed))
  })

  it('moves the view at once under reduced motion', async () => {
    const { container } = render(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" />
      </Providers>,
    )

    const showAll = await screen.findByRole('button', { name: text('shell.inspector.graph.showAll') })
    await screen.findByTestId('rf__node-a')
    const fitted = scale(container)

    fireEvent.keyDown(showAll, { key: '+' })

    expect(scale(container)).toBeGreaterThan(fitted)
  })

  it('does nothing to the view for a key typed into Find a step', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { container } = render(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" />
      </Providers>,
    )

    const search = await screen.findByRole('combobox', { name: text('shell.inspector.graph.findStep') })
    await screen.findByTestId('rf__node-a')
    const fitted = scale(container)

    await user.type(search, '+0')

    await expectNothingHappened(() => expect(scale(container)).toBe(fitted))
  })

  it('shows Go to the current step only on an instance with a current step', async () => {
    const runStates = new Map<string, RunState>([['a', 'done']])
    const { rerender } = render(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" runStates={runStates} current="b" />
      </Providers>,
    )

    const goTo = await screen.findByRole('button', { name: text('shell.inspector.graph.current') })
    expect(goTo).not.toHaveAttribute('aria-keyshortcuts')

    rerender(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" current="b" />
      </Providers>,
    )
    expect(screen.queryByRole('button', { name: text('shell.inspector.graph.current') })).not.toBeInTheDocument()

    rerender(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" runStates={runStates} />
      </Providers>,
    )
    expect(screen.queryByRole('button', { name: text('shell.inspector.graph.current') })).not.toBeInTheDocument()
  })

  it('chooses the current step when Go to the current step is clicked', async () => {
    const onChoose = vi.fn()
    const runStates = new Map<string, RunState>([['a', 'done']])
    render(
      <Providers>
        <ProcessGraphCanvas
          steps={steps}
          transitions={transitions}
          label="Flow"
          runStates={runStates}
          current="b"
          onChoose={onChoose}
        />
      </Providers>,
    )

    await userEvent.click(await screen.findByRole('button', { name: text('shell.inspector.graph.current') }))

    expect(onChoose).toHaveBeenCalledWith('b')
  })

  it('offers each current step of an instance at several as a menu named with its branch, and choosing one chooses it', async () => {
    const onChoose = vi.fn()
    render(
      <Providers>
        <ProcessGraphCanvas
          steps={laneSteps}
          transitions={[]}
          frames={laneFrames}
          label="Flow"
          runStates={
            new Map<string, RunState>([
              ['a1', 'running'],
              ['b1', 'waiting'],
            ])
          }
          current={['a1', 'b1']}
          onChoose={onChoose}
        />
      </Providers>,
    )

    await userEvent.click(await screen.findByRole('button', { name: text('shell.inspector.graph.current') }))
    expect(screen.getByRole('menuitem', { name: 'Check stock (Stock)' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Check credit (Credit)' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('menuitem', { name: 'Check credit (Credit)' }))

    expect(onChoose).toHaveBeenCalledWith('b1')
  })

  it('keeps Go to the current step a plain button for one current step, which opens no menu', async () => {
    const onChoose = vi.fn()
    render(
      <Providers>
        <ProcessGraphCanvas
          steps={steps}
          transitions={transitions}
          label="Flow"
          runStates={new Map<string, RunState>([['b', 'waiting']])}
          current={['b']}
          onChoose={onChoose}
        />
      </Providers>,
    )

    await userEvent.click(await screen.findByRole('button', { name: text('shell.inspector.graph.current') }))

    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(onChoose).toHaveBeenCalledWith('b')
  })

  it('opens an instance on the current step at zoom 1, and Show the whole process and Go to the current step move between the views', async () => {
    const { container } = render(
      <Providers>
        <ProcessGraphCanvas
          steps={steps}
          transitions={transitions}
          label="Flow"
          runStates={new Map<string, RunState>([['a', 'done']])}
          current="b"
        />
      </Providers>,
    )

    const goTo = await screen.findByRole('button', { name: text('shell.inspector.graph.current') })
    await screen.findByTestId('rf__node-a')
    expect(scale(container)).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: text('shell.inspector.graph.showAll') }))
    await waitFor(() => expect(scale(container)).toBeLessThan(1))

    fireEvent.click(goTo)

    await waitFor(() => expect(scale(container)).toBe(1))
  })

  it('opens a graph with no current step on the whole process', async () => {
    const { container } = render(
      <Providers>
        <ProcessGraphCanvas steps={steps} transitions={transitions} label="Flow" />
      </Providers>,
    )

    await screen.findByTestId('rf__node-a')

    expect(scale(container)).toBeLessThan(1)
  })

  it('lists the steps in the order given, and choosing one calls onChoose', async () => {
    const onChoose = vi.fn()
    render(
      <Providers>
        <ProcessGraphCanvas
          steps={[steps[2]!, steps[0]!, steps[1]!]}
          transitions={transitions}
          label="Flow"
          onChoose={onChoose}
        />
      </Providers>,
    )

    await userEvent.click(await screen.findByRole('combobox', { name: text('shell.inspector.graph.findStep') }))
    const options = screen.getAllByRole('option').map((option) => option.textContent)
    expect(options).toEqual(['Pay the supplier', 'Submit request', 'Check the amount'])

    await userEvent.click(screen.getByRole('option', { name: 'Check the amount' }))

    expect(onChoose).toHaveBeenCalledWith('b')
  })

  it('draws a done step in the overview in successText, and a step not reached muted', async () => {
    const { container } = render(
      <Providers>
        <ProcessGraphCanvas
          steps={steps}
          transitions={transitions}
          label="Flow"
          runStates={new Map<string, RunState>([['a', 'done']])}
        />
      </Providers>,
    )

    await screen.findByRole('img', { name: text('shell.inspector.graph.overview') })
    // The overview draws the steps in the order they are given.
    const [a, b] = [...container.querySelectorAll<SVGRectElement>('.react-flow__minimap-node')].map(
      (node) => node.style.fill,
    )

    expect(a).toBe('rgb(35, 120, 4)') // successText, light
    expect(b).not.toBe(a)
  })

  it('draws a running step and a step waiting for an event in the overview in infoText, as progress', async () => {
    const { container } = render(
      <Providers>
        <ProcessGraphCanvas
          steps={steps}
          transitions={transitions}
          label="Flow"
          runStates={
            new Map<string, RunState>([
              ['a', 'running'],
              ['b', 'waitingForEvent'],
            ])
          }
        />
      </Providers>,
    )

    await screen.findByRole('img', { name: text('shell.inspector.graph.overview') })
    const [a, b] = [...container.querySelectorAll<SVGRectElement>('.react-flow__minimap-node')].map(
      (node) => node.style.fill,
    )

    expect(a).toBe('rgb(9, 105, 218)') // infoText, light
    expect(b).toBe(a)
  })
})
