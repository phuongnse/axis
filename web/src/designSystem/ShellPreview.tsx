import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import platformEnglish from '../../../src/Axis.Presentation/Texts/en.json'
import { PlatformContext, type Platform } from '../pages/context'
import { PlatformRoutes } from '../pages/PlatformRoutes'
import { NoticeProvider } from '../platform/NoticeProvider'
import type { SiteMetadata } from '../platform/site'
import { locale, platformSite } from './fixtures'

/**
 * The platform's own routes over the fixtures, so the preview draws the pages as the app does. `site` is the site the host
 * serves, the platform site unless a state shows another host, such as the cell console's.
 */
export function ShellPreview({ site = platformSite }: { site?: SiteMetadata }) {
  const platform: Platform = {
    site,
    fallbackTexts: platformEnglish,
    current: { locale, texts: platformEnglish },
    setCurrent: () => {},
    development: true,
  }
  return (
    <PlatformContext.Provider value={platform}>
      <NoticeProvider>
        <PlatformRoutes />
      </NoticeProvider>
    </PlatformContext.Provider>
  )
}

/**
 * Waits until the shell draws an element matching `selector`, then runs `act` on it once, so a state opens, collapses or
 * types into it once. It looks in the whole preview frame, `[data-preview-frame]`, not only in its own children, because
 * a dialog is drawn into the frame, outside them, see docs/reference/widget-previews.md.
 */
function useActOnMount(selector: string, act: (target: HTMLElement) => void) {
  const wrapper = useRef<HTMLDivElement>(null)
  const acted = useRef(false)
  useEffect(() => {
    const element = wrapper.current
    if (!element) {
      return
    }
    const frame = element.closest<HTMLElement>('[data-preview-frame]') ?? element
    const run = () => {
      const target = frame.querySelector<HTMLElement>(selector)
      if (acted.current || !target) {
        return false
      }
      acted.current = true
      act(target)
      return true
    }
    if (run()) {
      return
    }
    const observer = new MutationObserver(() => {
      if (run()) {
        observer.disconnect()
      }
    })
    observer.observe(frame, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [selector, act])
  return wrapper
}

const click = (target: HTMLElement) => target.click()

/** Clicks the first element matching `selector` once the shell draws it, so a state opens or collapses it once. */
export function ClickOnMount({ selector, children }: { selector: string; children: ReactNode }) {
  const wrapper = useActOnMount(selector, click)
  return <div ref={wrapper}>{children}</div>
}

/**
 * Types `text` after the value of the first input or text area matching `selector` once the shell draws it, so a state
 * shows a change. It may be in a dialog, see {@link useActOnMount}.
 */
export function TypedOnMount({ selector, text, children }: { selector: string; text: string; children: ReactNode }) {
  const type = useCallback(
    (target: HTMLElement) => {
      const input = target as HTMLInputElement | HTMLTextAreaElement
      // React tracks an input's value, so the element's own native setter, an input's or a text area's, lets its input
      // event read the change.
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, input.value + text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    },
    [text],
  )
  const wrapper = useActOnMount(selector, type)
  return <div ref={wrapper}>{children}</div>
}
