import { RedoOutlined, UndoOutlined } from '@ant-design/icons'
import { Modal } from 'antd'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ActionBar } from './ActionBar'
import { AxisButton } from './AxisButton'
import { DialogFooter } from './DialogFooter'
import { ProblemsButton } from './ProblemsButton'
import { useNotice } from './savedNotice'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'
import { ShellBarSlot } from './shellBarSlot'
import { openUndoNotice } from './undoNotice'
import { useUnsavedChanges } from './unsavedChanges'

const discardMessageKey = 'save-bar-discarded'

/**
 * The save bar of an editor, see docs/reference/studio-resource-form.md#save-bar. It draws through `ActionBar` in
 * `ShellBarSlot`, so it stays at the foot of the page's frame. At a narrow width the bar's actions wrap
 * rather than fold, as Discard is its only action to fold and a menu of one entry is never drawn, see
 * docs/reference/actions-and-controls.md#buttons. It draws Undo and Redo only when the editor gives `history`.
 *
 * Proposed (#4253): drops "Unsaved changes" and "No unsaved changes" so the bar holds actions alone; stays visible
 * while there is something to save, `history` can undo or redo, or `problems` are shown; when `history` is given,
 * Discard acts at once without a confirmation dialog and offers Undo (both on the bar and in a 10-second notice),
 * confirming only when no `history` can bring the changes back; shows a failed save's or stopped save's problem
 * count in `dangerText` as a button that goes to the first problem; and handles Ctrl+S / Cmd+S anywhere on the page
 * to trigger Save (taking over from `StudioPackageWorkspace` so every editor with a save bar shares one shortcut).
 */
export function SaveBar({
  unsaved,
  history,
  problems,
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
  /** Proposed (#4253): problems stopping or left by a save; clicking goes to the first one. */
  problems?: { count: number; onFirst: () => void }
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
  const { messageApi, messageHolder } = useNotice()
  const problemCount = problems?.count ?? 0
  const shown = unsaved || (history?.undoable ?? false) || (history?.redoable ?? false) || problemCount > 0
  useUnsavedChanges(unsaved)

  const canShortcutSave = shown && saveable && !busy && !discardOpen
  const latestSave = useRef({ canSave: canShortcutSave, onSave })
  useLayoutEffect(() => {
    latestSave.current = { canSave: canShortcutSave, onSave }
  })

  useEffect(() => {
    if (unsaved) {
      messageApi.destroy(discardMessageKey)
    }
  }, [unsaved, messageApi])

  // Proposed (#4253): Ctrl+S / Cmd+S saves anywhere on the page while the bar is mounted, keeping the browser's save dialog shut.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.repeat ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key.toLowerCase() !== 's'
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      const inDialog = event.target instanceof Element && event.target.closest('[role="dialog"]') !== null
      if (latestSave.current.canSave && !inDialog) {
        latestSave.current.onSave()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [])

  if (!shown) {
    return messageHolder
  }

  function discard() {
    if (!history) {
      setDiscardOpen(true)
      return
    }
    const { onUndo } = history
    onDiscard()
    openUndoNotice(messageApi, {
      key: discardMessageKey,
      text: t('shell.studio.discarded'),
      undoLabel: t('shell.studio.undo'),
      undoAriaLabel: t('shell.studio.undoDiscard'),
      onUndo,
    })
  }

  const hasProblems = problems !== undefined && problemCount > 0

  return (
    <>
      {messageHolder}
      <ShellBarSlot>
        <ActionBar
          data-testid={testId}
          start={
            history || hasProblems ? (
              <>
                {history && (
                  <>
                    <AxisButton
                      role="subtle"
                      nameKey="shell.studio.undo"
                      icon={<UndoOutlined />}
                      aria-keyshortcuts="Control+Z Meta+Z"
                      disabled={!history.undoable || busy}
                      onClick={() => {
                        messageApi.destroy(discardMessageKey)
                        history.onUndo()
                      }}
                    />
                    <AxisButton
                      role="subtle"
                      nameKey="shell.studio.redo"
                      icon={<RedoOutlined />}
                      aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z"
                      disabled={!history.redoable || busy}
                      onClick={() => {
                        messageApi.destroy(discardMessageKey)
                        history.onRedo()
                      }}
                    />
                  </>
                )}
                {hasProblems && (
                  <ProblemsButton count={problemCount} data-testid="save-bar-problems" onClick={problems.onFirst} />
                )}
              </>
            ) : undefined
          }
          fold={
            unsaved
              ? [
                  {
                    key: 'discard',
                    labelKey: 'shell.studio.discard',
                    destructive: true,
                    disabled: busy,
                    onClick: discard,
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
