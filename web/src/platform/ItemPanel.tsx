import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AxisButton } from './AxisButton'
import { focusFirstBox, useFocusFirstError } from './focusFirstError'
import { SidePanel } from './SidePanel'
import { useText } from './texts'

/**
 * The frame of an item of what the page edits, edited in the side panel, see docs/reference/shell.md#layout, A part of the
 * page in the side panel, and A side panel's actions. It is a `SidePanel` whose bar holds Cancel in the secondary
 * role, then Done in the main role. `mainText` puts the item's own words in place of Done, such as Add field for a new
 * item. The panel keeps what is typed until `onDone`, which puts it into the page and returns whether it did. Cancel
 * and the close button both call `onCancel`, which drops the edits.
 *
 * When the panel opens, the focus goes to its first box. When `onDone` returns false, the focus goes to the first
 * box in error, see docs/reference/actions-and-controls.md#fields, so the caller marks the box with `aria-invalid`
 * before it returns. `initialFocus` runs in place of the first box when the panel opens, such as a path's own box, and
 * falls back to the first box when it returns false.
 *
 * With `readOnly`, as for a person who may only read, the panel draws no bar, so there is no Cancel and no Done, and
 * the close button stays on, see docs/reference/entity-designer.md#indexes.
 */
export function ItemPanel({
  id,
  title,
  testId,
  mainText,
  readOnly = false,
  initialFocus,
  onCancel,
  onDone,
  children,
}: {
  id: string
  title: string
  testId: string
  /** The words of the main action, in place of Done. */
  mainText?: string
  /** Draws no action bar. */
  readOnly?: boolean
  /** Focuses a box in the body when the panel opens, and returns whether it did. */
  initialFocus?: (body: HTMLElement) => boolean
  onCancel: () => void
  /** Puts the edits into the page. Returns false when it refuses them, and the panel stays open. */
  onDone: () => boolean
  children: ReactNode
}) {
  const t = useText()
  const body = useRef<HTMLDivElement | null>(null)
  const focusError = useFocusFirstError(body)
  // The body is drawn in the shell's column, which may not be there at the first render, so the focus waits for it.
  const [element, setElement] = useState<HTMLDivElement | null>(null)

  const attach = useCallback((node: HTMLDivElement | null) => {
    body.current = node
    setElement(node)
  }, [])

  // The newest `initialFocus`, read once when the panel opens, so a new function on each render takes no focus again.
  const initial = useRef(initialFocus)
  useLayoutEffect(() => {
    initial.current = initialFocus
  })

  useEffect(() => {
    if (element !== null && !(initial.current?.(element) ?? false)) focusFirstBox(element)
  }, [element])

  return (
    <SidePanel
      id={id}
      title={title}
      testId={testId}
      closeNameKey="shell.sidePanel.close"
      onClose={onCancel}
      actions={
        readOnly ? undefined : (
          <>
            <AxisButton role="secondary" onClick={onCancel}>
              {t('shell.sidePanel.cancel')}
            </AxisButton>
            <AxisButton
              role="main"
              onClick={() => {
                if (!onDone()) focusError()
              }}
            >
              {mainText ?? t('shell.sidePanel.done')}
            </AxisButton>
          </>
        )
      }
    >
      <div ref={attach}>{children}</div>
    </SidePanel>
  )
}
