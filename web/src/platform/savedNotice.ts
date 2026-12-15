import { createElement } from 'react'
import type { Notice } from './noticeContext'

/** The key of the "Saved." notice on screen, or `undefined` when none was opened. */
let shownKey: string | undefined
/** Counts the saves, so each notice gets a key of its own. */
let saves = 0

/**
 * Confirms a save the person asked for with "Saved." for three seconds, see
 * docs/reference/actions-and-controls.md#messages. A new save closes the notice on screen and opens its own, so only
 * one shows. A notice that keeps its key keeps its first timer, so a save within three seconds of an earlier one would
 * lose its notice at once, which is why each save gets a new key. Without a holder, outside a `NoticeProvider`, it
 * draws nothing.
 */
export function openSavedNotice(notice: Notice | null, t: (key: string) => string): void {
  if (notice === null) {
    return
  }
  if (shownKey !== undefined) {
    notice.destroy(shownKey)
  }
  saves += 1
  shownKey = `saved-${saves}`
  void notice.open({
    key: shownKey,
    type: 'success',
    duration: 3,
    content: createElement('span', { 'data-testid': 'studio-saved' }, t('shell.studio.saved')),
  })
}
