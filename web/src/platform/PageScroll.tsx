import { useContext, useLayoutEffect, useState } from 'react'
import { UNSAFE_DataRouterStateContext, useLocation, useNavigationType } from 'react-router'
import { currentPageFrame, followPageFrame } from './pageFrame'

/**
 * Going Back or Forward returns the page's frame to where the person left it, and a new address opens at its top, see
 * docs/reference/frontend.md#routing. The window never scrolls, the shell's page frame does, see
 * docs/reference/shell.md#layout. A same-page change that asks `preventScrollReset`, such as a table's search or a tab,
 * keeps the position. Pages load their rows after they open, so after Back the frame's content keeps its earlier height
 * until it is that tall again, and the saved position still fits while the rows load.
 *
 * React Router's `ScrollRestoration` only moves the window, so the frame's positions are kept here, one for each
 * history entry, in memory: a reload opens the page at its top.
 */
export function PageScroll() {
  const location = useLocation()
  const navigationType = useNavigationType()
  // The data router says whether the navigation asked to keep the position, as it does for `ScrollRestoration`.
  const keep = useContext(UNSAFE_DataRouterStateContext)?.preventScrollReset === true
  const [keeper] = useState(createKeeper)

  // The frame appears and goes with the shell, which remounts between some routes, so the keeper follows the register.
  useLayoutEffect(() => {
    const manual = 'scrollRestoration' in history
    const before = manual ? history.scrollRestoration : undefined
    if (manual) {
      history.scrollRestoration = 'manual'
    }
    const unfollow = followPageFrame(keeper.follow)
    keeper.follow(currentPageFrame())
    return () => {
      unfollow()
      keeper.follow(null)
      if (manual && before !== undefined) {
        history.scrollRestoration = before
      }
    }
  }, [keeper])

  useLayoutEffect(() => {
    keeper.navigate({ key: location.key, type: navigationType, keep, hash: location.hash })
  }, [keeper, location.key, location.hash, navigationType, keep])

  return null
}

interface Navigation {
  key: string
  type: string
  keep: boolean
  hash: string
}

/** What to do to the frame once there is one: set a saved position, keep the position, or open at the top. */
interface Target {
  key: string
  top: number | null
  keep: boolean
  hash: string
}

function createKeeper() {
  const positions = new Map<string, number>()
  const heights = new Map<string, number>()
  let frame: HTMLElement | null = null
  let key: string | null = null
  let pending: Target | null = null
  let stopFollowing: (() => void) | null = null
  let hold: { height: number; spacer: HTMLElement } | null = null

  // How tall the frame's content is: the page's end and the bar slot under it, which is no taller than itself.
  function contentHeight(of: HTMLElement) {
    const main = of.querySelector('main')
    if (!main) {
      return 0
    }
    const bar = of.querySelector('[data-shell-bar-slot]')
    return (
      main.getBoundingClientRect().bottom - of.getBoundingClientRect().top + of.scrollTop + (bar?.clientHeight ?? 0)
    )
  }

  function release() {
    hold?.spacer.remove()
    hold = null
  }

  function measure() {
    if (!frame || key === null) {
      return
    }
    const height = contentHeight(frame)
    if (hold) {
      if (height < hold.height) {
        return
      }
      release()
    }
    heights.set(key, height)
  }

  function apply(into: HTMLElement, target: Target) {
    release()
    if (target.top !== null) {
      const height = heights.get(target.key)
      if (height !== undefined) {
        const spacer = document.createElement('div')
        spacer.setAttribute('aria-hidden', 'true')
        spacer.style.cssText = `position:absolute;top:0;left:0;width:1px;height:${height}px;pointer-events:none;visibility:hidden`
        into.prepend(spacer)
        hold = { height, spacer }
      }
      into.scrollTop = target.top
      return
    }
    const element = target.hash ? elementOfHash(target.hash) : null
    if (element) {
      element.scrollIntoView?.()
    } else if (!target.keep) {
      into.scrollTop = 0
    } else {
      positions.set(target.key, into.scrollTop)
    }
  }

  function follow(next: HTMLElement | null) {
    if (next === frame) {
      return
    }
    stopFollowing?.()
    stopFollowing = null
    frame = next
    if (!next) {
      return
    }
    const onScroll = () => {
      if (key !== null) {
        positions.set(key, next.scrollTop)
      }
    }
    next.addEventListener('scroll', onScroll, { passive: true })
    const observer = new ResizeObserver(measure)
    const main = next.querySelector('main')
    if (main) {
      observer.observe(main)
    }
    const bar = next.querySelector('[data-shell-bar-slot]')
    if (bar) {
      observer.observe(bar)
    }
    stopFollowing = () => {
      next.removeEventListener('scroll', onScroll)
      observer.disconnect()
      release()
    }
    if (pending) {
      const target = pending
      pending = null
      apply(next, target)
    }
  }

  function navigate({ key: next, type, keep, hash }: Navigation) {
    if (next === key) {
      return
    }
    key = next
    // Back or Forward restores the saved position, or opens the entry at its top when it has none, as a new address does.
    const saved = type === 'POP' ? (positions.get(next) ?? (hash ? null : 0)) : null
    const target: Target = { key: next, top: saved, keep: type !== 'POP' && keep, hash }
    if (frame) {
      apply(frame, target)
    } else {
      pending = target
    }
  }

  return { follow, navigate }
}

function elementOfHash(hash: string) {
  try {
    return document.getElementById(decodeURIComponent(hash.slice(1)))
  } catch {
    return null
  }
}
