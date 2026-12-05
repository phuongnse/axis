import { ConfigProvider, Segmented } from 'antd'
import { StrictMode, useCallback, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { TextProvider } from '../platform/TextProvider'
import { useDesignTokens } from '../platform/themeMode'
import { useFillHeight } from '../pages/jsonViewHeight'
import { PageTheme } from './PageTheme'
import { catalogs, chooseFixtures, stateSlug, type PreviewState } from './previews'

/** The class of the State control, whose options row the style below lets wrap. */
const stateControlClass = 'axis-state-control'

/**
 * The label of the State control. It is the design system's own text, not a platform text, so a test names the control
 * by this constant. See docs/reference/widget-previews.md#the-bundle.
 */
export const stateControlLabel = 'State'

function Canvas({ children }: { children: ReactNode }) {
  const { colour, spacing } = useDesignTokens()
  return (
    <div
      style={{
        padding: spacing.lg,
        background: colour.canvas,
        display: 'grid',
        gap: spacing.md,
        gridTemplateColumns: 'minmax(0, 1fr)',
      }}
    >
      {children}
    </div>
  )
}

/**
 * A screen that fills the window down to the canvas's padding, and is never shorter than its height. The page scrolls
 * inside it, as it scrolls in a window, so a dialog opens in the middle of what shows. The outer box does not scroll.
 * It holds the popups and dialogs, and the transform keeps them inside it. See
 * docs/reference/shell.md#design-system-previews.
 */
function Frame({ height, children }: { height: number; children: ReactNode }) {
  const { colour, spacing } = useDesignTokens()
  const [frame, setFrame] = useState<HTMLDivElement | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const attach = useCallback((element: HTMLDivElement | null) => {
    box.current = element
    setFrame(element)
  }, [])
  // The frame has a 1 px border on each side, so the space under it is the canvas's padding and those two borders.
  const fill = useFillHeight(box, true, { frame: { least: height, below: spacing.lg + 2 } })
  return (
    <div
      ref={attach}
      data-preview-frame=""
      style={
        {
          height: fill,
          boxSizing: 'content-box',
          position: 'relative',
          transform: 'translateZ(0)',
          border: `1px solid ${colour.borderSubtle}`,
          '--shell-min-height': `${fill}px`,
        } as CSSProperties
      }
    >
      <div style={{ height: '100%', overflow: 'auto' }}>
        {frame && <ConfigProvider getPopupContainer={() => frame}>{children}</ConfigProvider>}
      </div>
    </div>
  )
}

/** One state under its caption. It has its own router, as the table keeps its paging in the URL query. */
function Figure({ state }: { state: PreviewState }) {
  const { colour, spacing } = useDesignTokens()
  const body = <MemoryRouter initialEntries={[state.entry ?? '/ds/page']}>{state.draw()}</MemoryRouter>
  return (
    <figure style={{ margin: 0 }}>
      <figcaption style={{ marginBottom: spacing.xs, color: colour.textMuted }}>{state.caption}</figcaption>
      {state.frameHeight === undefined ? body : <Frame height={state.frameHeight}>{body}</Frame>}
    </figure>
  )
}

/**
 * The states of a preview that draws one state at a time under a State control, see
 * docs/reference/widget-previews.md#the-bundle. The `state` query of the page, a state's caption in kebab case, picks
 * the first one shown, else the first state does.
 */
function Chooser({ states }: { states: readonly PreviewState[] }) {
  const { colour, spacing } = useDesignTokens()
  const [state, setState] = useState(() => {
    const slug = new URLSearchParams(window.location.search).get('state')
    const first = states.find((candidate) => stateSlug(candidate.caption) === slug) ?? states[0]
    chooseFixtures(first)
    return first
  })
  return (
    <>
      {/* The options sit in the row under the control, which wraps them, see docs/reference/widget-previews.md#the-bundle. */}
      <style>{`.${stateControlClass} > * { flex-wrap: wrap; }`}</style>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm }}>
        <span style={{ color: colour.textMuted }}>{stateControlLabel}</span>
        <Segmented
          className={stateControlClass}
          data-testid="design-system-state"
          aria-label={stateControlLabel}
          style={{ maxWidth: '100%' }}
          options={states.map(({ caption }) => caption)}
          value={state.caption}
          onChange={(caption) => {
            const next = states.find((candidate) => candidate.caption === caption)!
            chooseFixtures(next)
            setState(next)
          }}
        />
      </div>
      <Figure key={state.caption} state={state} />
    </>
  )
}

/**
 * Whether a preview draws one state at a time: its states share fixture paths, or it has several states and each one is
 * a screen in a frame. A frame is a screen, so a card of several framed states would be long, see
 * docs/reference/widget-previews.md#the-bundle.
 */
function oneAtATime(states: readonly PreviewState[]): boolean {
  return (
    states.some((state) => state.fixtures) ||
    (states.length > 1 && states.every((state) => state.frameHeight !== undefined))
  )
}

/** What the bundle mounts for a preview: each state of the widget under its caption on a canvas, in the mode of the page. */
export function Preview({ states }: { states: readonly PreviewState[] }) {
  return (
    <StrictMode>
      <PageTheme>
        <TextProvider catalogs={catalogs} development>
          <Canvas>
            {oneAtATime(states) ? (
              <Chooser states={states} />
            ) : (
              states.map((state) => <Figure key={state.caption} state={state} />)
            )}
          </Canvas>
        </TextProvider>
      </PageTheme>
    </StrictMode>
  )
}
