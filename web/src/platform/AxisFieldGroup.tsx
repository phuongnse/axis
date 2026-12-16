import { useId, useState, type ReactNode } from 'react'
import { TitleRowActions } from './AxisButton'
import { FieldHelp } from './AxisField'
import { HeadingActionSlot } from './headingActionSlot'
import { requiredMark } from './requiredMark'
import { useDesignTokens } from './themeMode'

/**
 * A titled group of fields inside a part, with its help: a `fieldset` that screen readers announce as a group named by its
 * title and described by its help, see docs/reference/actions-and-controls.md#fields. It holds fields that have no one input
 * to label, such as an object's fields, rows or a table. An empty help draws no help line. The title lines up with the labels
 * of its fields, its help sits under the title, and an `action` sits on the right of the title and help together, drawn
 * through `TitleRowActions` in its own role. Without an `action`, a `HeadingAction` inside the group draws there instead.
 * The group is still named by its title alone.
 *
 * A group of fields has no fold or heading of its own. What folds is the part that holds it, see
 * docs/reference/actions-and-controls.md#fields.
 *
 * - `required` draws the shared required mark after the title, for a group that needs a value.
 *
 * An `error` draws the screen's refusal under the fields, in `dangerText`, and the group's description starts with it.
 * The group has no one input to mark, so the caller marks the inputs inside it, such as through `LabelTexts`' `invalid`.
 */
export function AxisFieldGroup({
  title,
  help,
  action,
  error,
  required,
  children,
}: {
  title: string
  help: string
  action?: ReactNode
  /** The message under the fields, once the screen refuses their value. */
  error?: string
  /** Marks the group required, with the shared required mark after its title. */
  required?: boolean
  children: ReactNode
}) {
  const { spacing, colour } = useDesignTokens()
  const helpId = `${useId()}-help`
  const errorId = `${useId()}-error`
  const titleId = useId()
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const hasAction = action !== null && action !== undefined
  const legendStyle = { fontWeight: 500, color: colour.textMuted, padding: 0 }
  const described = [error === undefined ? undefined : errorId, help === '' ? undefined : helpId].filter(
    (id) => id !== undefined,
  )
  return (
    <fieldset
      // The group is named by its title alone, not by its help.
      aria-labelledby={titleId}
      aria-describedby={described.length === 0 ? undefined : described.join(' ')}
      style={{ margin: 0, padding: 0, border: 0, minWidth: 0 }}
    >
      <legend
        style={{
          ...legendStyle,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          width: '100%',
        }}
      >
        <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap' }}>
            {requiredMark(<span id={titleId}>{title}</span>, { required: required === true })}
          </span>
          {help !== '' && (
            <FieldHelp id={helpId} style={{ marginBottom: spacing.xs }}>
              {help}
            </FieldHelp>
          )}
        </span>
        {hasAction ? <TitleRowActions>{action}</TitleRowActions> : <span ref={setSlot} />}
      </legend>
      <HeadingActionSlot.Provider value={hasAction ? null : slot}>{children}</HeadingActionSlot.Provider>
      {error !== undefined && (
        <div id={errorId} style={{ color: colour.dangerText }}>
          {error}
        </div>
      )}
    </fieldset>
  )
}
