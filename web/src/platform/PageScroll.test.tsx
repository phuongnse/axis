import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachPageFrame } from './pageFrame'
import { PageScroll } from './PageScroll'
import { useTableView } from './useTableView'

const noFields: never[] = []

/** The page's frame, as the shell draws it: it registers itself, holds the page and ends in the bar slot. */
function Frame({ children }: { children: ReactNode }) {
  return (
    <div data-shell-scroll ref={attachPageFrame}>
      <main>{children}</main>
      <div data-shell-bar-slot />
    </div>
  )
}

function Table() {
  const { view, setView } = useTableView(noFields)
  return (
    <>
      <output data-testid="page">{view.page}</output>
      <button onClick={() => setView({ ...view, page: 2 })}>Push</button>
      <button onClick={() => setView({ ...view, page: 3 }, { replace: true })}>Replace</button>
    </>
  )
}

function renderAt(entry: string) {
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <>
            <PageScroll />
            <Frame>
              <Table />
            </Frame>
          </>
        ),
      },
    ],
    { initialEntries: [entry] },
  )
  render(<RouterProvider router={router} />)
  return { router, frame: () => document.querySelector<HTMLElement>('[data-shell-scroll]')! }
}

/** Scrolls the frame as a person does, which sets its offset and fires its scroll event. */
function scrollTo(frame: HTMLElement, top: number) {
  fireEvent.scroll(frame, { target: { scrollTop: top } })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('PageScroll', () => {
  it("keeps the frame's scroll position when a table view changes, by a pushed or a replaced entry", async () => {
    const { router, frame } = renderAt('/?page=1')
    scrollTo(frame(), 300)

    await userEvent.click(screen.getByRole('button', { name: 'Push' }))
    expect(screen.getByTestId('page')).toHaveTextContent('2')
    expect(router.state.historyAction).toBe('PUSH')
    expect(frame().scrollTop).toBe(300)

    await userEvent.click(screen.getByRole('button', { name: 'Replace' }))
    expect(screen.getByTestId('page')).toHaveTextContent('3')
    expect(router.state.historyAction).toBe('REPLACE')
    expect(frame().scrollTop).toBe(300)
  })

  it('scrolls the frame to the top at a new address', async () => {
    const { router, frame } = renderAt('/')
    scrollTo(frame(), 300)

    await act(() => router.navigate('/other'))

    expect(frame().scrollTop).toBe(0)
  })

  it('restores the frame at the saved position on Back, and again on Forward', async () => {
    const { router, frame } = renderAt('/')
    scrollTo(frame(), 300)
    await act(() => router.navigate('/other'))
    scrollTo(frame(), 120)

    await act(() => router.navigate(-1))
    expect(frame().scrollTop).toBe(300)

    await act(() => router.navigate(1))
    expect(frame().scrollTop).toBe(120)
  })

  it('goes back to the position that a same-page change kept', async () => {
    const { router, frame } = renderAt('/?page=1')
    scrollTo(frame(), 300)
    await userEvent.click(screen.getByRole('button', { name: 'Push' }))
    await act(() => router.navigate('/other'))

    await act(() => router.navigate(-1))

    expect(frame().scrollTop).toBe(300)
  })

  it('never moves the window', async () => {
    const scrollWindow = vi.fn()
    vi.stubGlobal('scrollTo', scrollWindow)
    const { router, frame } = renderAt('/')
    scrollTo(frame(), 300)

    await act(() => router.navigate('/other'))
    await act(() => router.navigate(-1))

    expect(scrollWindow).not.toHaveBeenCalled()
  })

  describe('after Back, while the rows load', () => {
    let observed: { callback: ResizeObserverCallback }[] = []

    function stubObserver() {
      observed = []
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(callback: ResizeObserverCallback) {
            observed.push({ callback })
          }
          observe() {}
          unobserve() {}
          disconnect() {}
        },
      )
    }

    /** Sets how tall the page's content is, as the layout would: the page's end moves up as the frame scrolls. Tells the observers. */
    function resize(frame: HTMLElement, height: number) {
      vi.spyOn(frame.querySelector('main')!, 'getBoundingClientRect').mockReturnValue({
        bottom: height - frame.scrollTop,
      } as DOMRect)
      observed.forEach(({ callback }) => callback([], {} as ResizeObserver))
    }

    it('holds the content as tall as it was, then lets go when it is that tall again', async () => {
      stubObserver()
      const { router, frame } = renderAt('/')
      resize(frame(), 2000)
      scrollTo(frame(), 900)
      await act(() => router.navigate('/other'))

      await act(() => router.navigate(-1))

      const spacer = frame().querySelector<HTMLElement>('[aria-hidden="true"]')!
      expect(spacer).toHaveStyle({ position: 'absolute', height: '2000px' })
      expect(frame().scrollTop).toBe(900)

      resize(frame(), 1500)
      expect(frame().querySelector('[aria-hidden="true"]')).not.toBeNull()

      resize(frame(), 2000)
      expect(frame().querySelector('[aria-hidden="true"]')).toBeNull()
    })

    it('holds nothing at a new address', async () => {
      stubObserver()
      const { router, frame } = renderAt('/')
      resize(frame(), 2000)

      await act(() => router.navigate('/other'))

      expect(frame().querySelector('[aria-hidden="true"]')).toBeNull()
    })
  })
})
