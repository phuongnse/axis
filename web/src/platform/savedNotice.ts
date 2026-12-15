import { createElement } from 'react'
import type { Notice } from './noticeContext'

/**
 * Confirms a save the person asked for with "Saved." for three seconds, see
 * docs/reference/actions-and-controls.md#messages. The fixed key makes a new save replace the notice on screen, so only
 * one shows. Without a holder, outside a `NoticeProvider`, it draws nothing.
 */
export function openSavedNotice(notice: Notice | null, t: (key: string) => string): void {
  void notice?.open({
    key: 'saved',
    type: 'success',
    duration: 3,
    content: createElement('span', { 'data-testid': 'studio-saved' }, t('shell.studio.saved')),
  })
}
