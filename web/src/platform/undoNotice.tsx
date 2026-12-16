import type { MessageInstance } from 'antd/es/message/interface'
import { AxisButton } from './AxisButton'

/** How long an Undo notice stays, in seconds, see docs/reference/actions-and-controls.md#undo-rather-than-confirm. */
export const undoNoticeSeconds = 10

/**
 * Shows a notice with `message` and an Undo button for ten seconds, for a change that can be taken back, see
 * docs/reference/actions-and-controls.md#undo-rather-than-confirm. Undo closes the notice and calls `onUndo`. A notice
 * with the same `key` replaces the one shown.
 */
export function openUndoNotice(
  api: MessageInstance,
  o: { key: string; message: string; undoName: string; undoText: string; onUndo: () => void },
): void {
  void api.open({
    key: o.key,
    duration: undoNoticeSeconds,
    content: (
      <>
        {o.message}{' '}
        <AxisButton
          role="subtle"
          aria-label={o.undoName}
          onClick={() => {
            api.destroy(o.key)
            o.onUndo()
          }}
        >
          {o.undoText}
        </AxisButton>
      </>
    ),
  })
}
