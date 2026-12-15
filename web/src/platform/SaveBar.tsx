import { RedoOutlined, UndoOutlined } from '@ant-design/icons'
import { Modal, Popover, Typography } from 'antd'
import { useState, type ReactNode } from 'react'
import { ActionBar } from './ActionBar'
import { AxisButton } from './AxisButton'
import { DialogFooter } from './DialogFooter'
import { fillText } from './fillText'
import { scrollArea } from './scrollArea'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'
import { ShellBarSlot } from './shellBarSlot'
import { useUnsavedChanges } from './unsavedChanges'
import { visuallyHidden } from './visuallyHidden'

/**
 * Proposed: one unsaved change shown in the save bar's changes list (#4253).
 * `before` and `after` hold how the value looked before and after, as a detail shows a value (no nested links when `onGoTo` is set).
 */
export interface SaveBarChange {
  key: string
  label: string
  before: ReactNode
  after: ReactNode
  onGoTo?: () => void
}

function ChangeRow({ change, onSelect }: { change: SaveBarChange; onSelect: (change: SaveBarChange) => void }) {
  const { colour, spacing, radius } = useDesignTokens()
  const [hovered, setHovered] = useState(false)
  const body = (
    <>
      <div style={{ fontWeight: 500, color: colour.text }}>{change.label}</div>
      <div style={{ color: colour.textMuted, overflowWrap: 'anywhere' }}>
        <span>{change.before}</span> <span aria-hidden>→</span>
        <span style={visuallyHidden}> to </span> <span style={{ color: colour.text }}>{change.after}</span>
      </div>
    </>
  )
  if (!change.onGoTo) {
    return <div style={{ paddingBlock: spacing.xs, paddingInline: spacing.xs }}>{body}</div>
  }
  return (
    <button
      type="button"
      onClick={() => onSelect(change)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'block',
        width: '100%',
        paddingBlock: spacing.xs,
        paddingInline: spacing.xs,
        border: 0,
        borderRadius: radius.base,
        background: hovered ? colour.fillSubtle : 'transparent',
        color: colour.text,
        font: 'inherit',
        textAlign: 'start',
        cursor: 'pointer',
      }}
    >
      {body}
    </button>
  )
}

/**
 * The save bar of an editor, see docs/reference/studio-resource-form.md#save-bar. It draws through `ActionBar` in
 * `ShellBarSlot`, so it stays at the foot of the page's frame. At a narrow width the bar's actions wrap
 * rather than fold, as Discard is its only action to fold and a menu of one entry is never drawn, see
 * docs/reference/actions-and-controls.md#buttons. It draws Undo and Redo only when the editor gives `history`. It is shown while there is something
 * to save or, with `history`, a step can be redone, and it is not drawn otherwise. Discard asks first, because no Undo
 * brings the changes back, see docs/reference/actions-and-controls.md#undo-rather-than-confirm. Discard is in the
 * destructive tone, see docs/reference/studio-resource-form.md#save-bar. `data-testid` names the bar and `saveTestId`
 * its Save button.
 *
 * Proposed (#4253 Step 1): when `changes` is given, replaces "Unsaved changes" with a count trigger ("1 change" /
 * "{count} changes") that opens a popover listing each change in words (`label`, `before` -> `after`) and jumps to the
 * field on click.
 */
export function SaveBar({
  unsaved,
  changes,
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
  /** Proposed (#4253): what changed in words, shown from the change count trigger. */
  changes?: readonly SaveBarChange[]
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
  const { size, colour, spacing } = useDesignTokens()
  const [discardOpen, setDiscardOpen] = useState(false)
  const [changesOpen, setChangesOpen] = useState(false)
  const shown = unsaved || (history?.redoable ?? false)
  useUnsavedChanges(unsaved)

  if (!unsaved && changesOpen) {
    setChangesOpen(false)
  }

  if (!shown) {
    return null
  }

  const changeCount = changes?.length ?? 0
  const changesLabel =
    changeCount === 1
      ? t('shell.studio.saveBar.changeOne')
      : fillText(t('shell.studio.saveBar.changeMany'), { count: changeCount })

  const changesContent = changes && changes.length > 0 && (
    <div style={{ minWidth: 280, maxWidth: 420 }}>
      <div
        style={{
          paddingBottom: spacing.xs,
          marginBottom: spacing.xs,
          borderBottom: `1px solid ${colour.borderSubtle}`,
        }}
      >
        <Typography.Text strong>{t('shell.studio.saveBar.changesHeading')}</Typography.Text>
      </div>
      <ul
        data-testid="save-bar-changes-list"
        style={{
          listStyle: 'none',
          margin: 0,
          padding: 0,
          maxHeight: 300,
          ...scrollArea,
        }}
      >
        {changes.map((change, index) => (
          <li
            key={change.key}
            style={{
              borderBottom: index < changes.length - 1 ? `1px solid ${colour.borderSubtle}` : undefined,
            }}
          >
            <ChangeRow
              change={change}
              onSelect={(selected) => {
                setChangesOpen(false)
                selected.onGoTo?.()
              }}
            />
          </li>
        ))}
      </ul>
    </div>
  )

  return (
    <>
      <ShellBarSlot>
        <ActionBar
          data-testid={testId}
          start={
            <>
              {unsaved ? (
                changes && changes.length > 0 ? (
                  <Popover
                    open={changesOpen}
                    onOpenChange={setChangesOpen}
                    trigger="click"
                    placement="topLeft"
                    arrow={false}
                    destroyOnHidden
                    content={changesContent}
                  >
                    <AxisButton
                      role="subtle"
                      caret
                      data-testid="save-bar-changes"
                      aria-haspopup="dialog"
                      aria-expanded={changesOpen}
                    >
                      {changesLabel}
                    </AxisButton>
                  </Popover>
                ) : (
                  <span style={{ color: colour.text }}>{t('shell.studio.saveBar.unsaved')}</span>
                )
              ) : (
                <span style={{ color: colour.text }}>{t('shell.studio.saveBar.noUnsaved')}</span>
              )}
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
            </>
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
            <AxisButton role="finish" data-testid={saveTestId} disabled={!saveable} onClick={onSave}>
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
