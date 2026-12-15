import { RedoOutlined, UndoOutlined } from '@ant-design/icons'
import { Modal } from 'antd'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ActionBar } from './ActionBar'
import { AxisButton } from './AxisButton'
import { DialogFooter } from './DialogFooter'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'
import { ShellBarSlot } from './shellBarSlot'
import { useUnsavedChanges } from './unsavedChanges'

/**
 * The save bar of an editor, see docs/reference/studio-resource-form.md#save-bar. It holds actions alone, with no status
 * text. It draws through `ActionBar` in `ShellBarSlot`, so it stays at the foot of the page's frame. At a narrow width its
 * actions wrap rather than fold, as Discard is its only action to fold and a menu of one entry is never drawn, see
 * docs/reference/actions-and-controls.md#buttons. It draws Undo and Redo only when the editor gives `history`. It is shown
 * while there is something to save or, with `history`, a step can be redone, and it is not drawn otherwise. Discard asks
 * first, because no Undo brings the changes back, see docs/reference/actions-and-controls.md#undo-rather-than-confirm.
 * Discard is in the destructive tone, see docs/reference/studio-resource-form.md#save-bar. While it shows, it alone owns
 * Ctrl+S and Cmd+S, which do what Save does, see docs/reference/studio-resource-form.md#save-bar. `data-testid` names the
 * bar and `saveTestId` its Save button.
 */
export function SaveBar({
  unsaved,
  history,
  saveable,
  busy,
  onDiscard,
  onSave,
  'data-testid': testId,
  saveTestId,
}: {
  /** There is a change to save, valid or not. */
  unsaved: boolean
  /** Undo and Redo, which the editor gives together. Without it the bar draws neither. */
  history?: { undoable: boolean; redoable: boolean; onUndo: () => void; onRedo: () => void }
  /** Whether Save is on, which the editor decides. */
  saveable: boolean
  /** A save runs. */
  busy: boolean
  onDiscard: () => void
  onSave: () => void
  'data-testid'?: string
  saveTestId?: string
}): ReactNode {
  const t = useText()
  const { size } = useDesignTokens()
  const [discardOpen, setDiscardOpen] = useState(false)
  const shown = unsaved || (history?.redoable ?? false)
  useUnsavedChanges(unsaved)

  // The latest props, so the key listener below is set up once for each showing of the bar.
  const latest = useRef({ onSave, saveable, busy })
  useEffect(() => {
    latest.current = { onSave, saveable, busy }
  })
  // While the bar shows, Ctrl+S or Cmd+S saves, and it always stops the browser's save dialog. A held key's repeats and a
  // key pressed while a dialog is open do nothing else. Save must be on and no save may run, see
  // docs/reference/studio-resource-form.md#save-bar.
  useEffect(() => {
    if (!shown) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 's') {
        return
      }
      event.preventDefault()
      if (event.repeat || dialogOpen()) {
        return
      }
      const current = latest.current
      if (current.saveable && !current.busy) {
        current.onSave()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [shown])

  if (!shown) {
    return null
  }

  return (
    <>
      <ShellBarSlot>
        <ActionBar
          data-testid={testId}
          start={
            history && (
              <>
                <AxisButton
                  role="subtle"
                  nameKey="shell.studio.undo"
                  icon={<UndoOutlined />}
                  aria-keyshortcuts="Control+Z Meta+Z"
                  disabled={!history.undoable || busy}
                  onClick={history.onUndo}
                />
                <AxisButton
                  role="subtle"
                  nameKey="shell.studio.redo"
                  icon={<RedoOutlined />}
                  aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z"
                  disabled={!history.redoable || busy}
                  onClick={history.onRedo}
                />
              </>
            )
          }
          fold={
            unsaved
              ? [
                  {
                    key: 'discard',
                    labelKey: 'shell.studio.discard',
                    destructive: true,
                    disabled: busy,
                    onClick: () => setDiscardOpen(true),
                  },
                ]
              : []
          }
          end={
            <AxisButton
              role="finish"
              data-testid={saveTestId}
              aria-keyshortcuts="Control+S Meta+S"
              disabled={!saveable}
              onClick={onSave}
            >
              {t('shell.studio.save')}
            </AxisButton>
          }
        />
      </ShellBarSlot>
      <Modal
        open={discardOpen}
        width={size.dialog.small}
        title={t('shell.studio.discardConfirm')}
        footer={
          <DialogFooter
            destructive
            finishText={t('shell.studio.discard')}
            cancelText={t('shell.studio.cancel')}
            onFinish={() => {
              setDiscardOpen(false)
              onDiscard()
            }}
            onCancel={() => setDiscardOpen(false)}
          />
        }
        onCancel={() => setDiscardOpen(false)}
      />
    </>
  )
}

/**
 * Whether a dialog is open: some `[role="dialog"]` has no hidden ancestor. Ant Design keeps a closed modal in the page and
 * hides it with an inline `display: none`, so a plain search would find a closed dialog too. A key pressed inside an open
 * dialog is inside one of these, so it counts as well.
 */
function dialogOpen(): boolean {
  return Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).some((dialog) => {
    for (let node: HTMLElement | null = dialog; node; node = node.parentElement) {
      if (node.style.display === 'none') {
        return false
      }
    }
    return true
  })
}
