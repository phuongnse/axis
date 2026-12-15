import { RedoOutlined, UndoOutlined } from '@ant-design/icons'
import { message, Modal } from 'antd'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ActionBar } from './ActionBar'
import { AxisButton } from './AxisButton'
import { DialogFooter } from './DialogFooter'
import { ProblemsButton } from './ProblemsButton'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'
import { ShellBarSlot } from './shellBarSlot'
import { useUnsavedChanges } from './unsavedChanges'
import { openUndoNotice } from './undoNotice'

/** The key of the notice that a Discard shows, so a later notice replaces it. */
const discardNoticeKey = 'save-bar-discarded'

/**
 * The save bar of an editor, see docs/reference/studio-resource-form.md#save-bar. It holds actions alone, with no status
 * text. It draws through `ActionBar` in `ShellBarSlot`, so it stays at the foot of the page's frame. At a narrow width its
 * actions wrap rather than fold, as Discard is its only action to fold and a menu of one entry is never drawn, see
 * docs/reference/actions-and-controls.md#buttons. It draws Undo and Redo only when the editor gives `history`. It is shown
 * while there is something to save, while a step can be redone, or, with `history`, after a Discard that Undo can take
 * back, until something is unsaved again. Without `history`, Discard asks first, as no Undo brings the changes back. With
 * `history`, Discard acts at once and a notice with Undo shows for ten seconds, see
 * docs/reference/actions-and-controls.md#undo-rather-than-confirm. The notice lives in the bar's own holder, which stays
 * drawn while the bar is hidden, so the notice outlives the bar's hiding. Discard is in the destructive tone, see
 * docs/reference/studio-resource-form.md#save-bar. While it shows, it alone owns Ctrl+S and Cmd+S, which do what Save does,
 * see docs/reference/studio-resource-form.md#save-bar. While there are problems, it also stays shown, even with nothing
 * unsaved, and draws the count after Undo and Redo as a `ProblemsButton`. A click on the count goes to the first problem,
 * which the editor decides. `data-testid` names the bar and `saveTestId` its Save button.
 */
export function SaveBar({
  unsaved,
  history,
  saveable,
  busy,
  onDiscard,
  onSave,
  problems,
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
  /** The problems to count and the click that goes to the first one. Zero, or none, draws no count. */
  problems?: { count: number; onShow: () => void }
  'data-testid'?: string
  saveTestId?: string
}): ReactNode {
  const t = useText()
  const { size } = useDesignTokens()
  const [messageApi, messageHolder] = message.useMessage()
  const [discardOpen, setDiscardOpen] = useState(false)
  // A Discard with `history` leaves the bar drawn with Undo, until something is unsaved again.
  const [discarded, setDiscarded] = useState(false)
  const problemCount = problems?.count ?? 0
  const shown =
    unsaved || (history?.redoable ?? false) || (discarded && (history?.undoable ?? false)) || problemCount > 0
  useUnsavedChanges(unsaved)

  // Something unsaved again, such as an edit or Undo, ends the bar's stay after a Discard and closes its notice. The
  // previous value is kept in state, so the reset happens while drawing, not in an effect.
  const [wasUnsaved, setWasUnsaved] = useState(unsaved)
  if (wasUnsaved !== unsaved) {
    setWasUnsaved(unsaved)
    if (unsaved) {
      setDiscarded(false)
    }
  }
  useEffect(() => {
    if (unsaved) {
      messageApi.destroy(discardNoticeKey)
    }
  }, [unsaved, messageApi])

  // The latest props, so the key listener below is set up once for each showing of the bar, and a notice's Undo calls
  // the latest history.
  const latest = useRef({ onSave, saveable, busy, history })
  useEffect(() => {
    latest.current = { onSave, saveable, busy, history }
  })

  /** Discard: at once with an Undo notice when the editor keeps a history, else after the author confirms it. */
  function discard() {
    if (!history) {
      setDiscardOpen(true)
      return
    }
    setDiscarded(true)
    onDiscard()
    openUndoNotice(messageApi, {
      key: discardNoticeKey,
      message: t('shell.studio.discarded'),
      undoName: t('shell.studio.undoDiscard'),
      undoText: t('shell.studio.undo'),
      onUndo: () => latest.current.history?.onUndo(),
    })
  }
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

  // The holder stays in place while the bar is hidden, so a notice that a Discard shows outlives the bar's hiding.
  return (
    <>
      {messageHolder}
      {shown && (
        <>
          <ShellBarSlot>
            <ActionBar
              data-testid={testId}
              start={
                history || problemCount > 0 ? (
                  <>
                    {history && (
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
                    )}
                    <ProblemsButton
                      count={problemCount}
                      onClick={() => problems?.onShow()}
                      data-testid="save-bar-problems"
                    />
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
      )}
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
