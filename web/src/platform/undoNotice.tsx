import type { MessageInstance } from 'antd/es/message/interface'
import { AxisButton } from './AxisButton'

/**
 * Proposed (#4253): opens a 10-second notice naming what happened with an inline Undo button, shared by `SaveBar`
 * (undoable discard) and `StudioEditor` (row removal), see docs/reference/actions-and-controls.md#undo-rather-than-confirm.
 */
export function openUndoNotice(
  messageApi: MessageInstance,
  {
    key,
    text,
    undoLabel,
    undoAriaLabel,
    onUndo,
  }: {
    key: string
    text: string
    undoLabel: string
    undoAriaLabel: string
    onUndo: () => void
  },
): void {
  void messageApi.open({
    key,
    duration: 10,
    content: (
      <>
        {text}{' '}
        <AxisButton
          role="subtle"
          aria-label={undoAriaLabel}
          onClick={() => {
            messageApi.destroy(key)
            onUndo()
          }}
        >
          {undoLabel}
        </AxisButton>
      </>
    ),
  })
}
