import { useId, useState, type ReactNode } from 'react'
import { TitleRowActions } from './AxisButton'
import { FieldHelp } from './AxisField'
import { FoldButton } from './FoldButton'
import { HeadingActionSlot } from './headingActionSlot'
import { requiredMark } from './requiredMark'
import { useDesignTokens } from './themeMode'
import { visuallyHidden } from './visuallyHidden'

/**
 * A titled group of fields, with its help: a `fieldset` that screen readers announce as a group named by its title
 * and described by its help, see docs/reference/actions-and-controls.md#fields. It holds fields that have no one input to
 * label, such as an object's fields, rows or a table. An empty help draws no help line. The title lines up with the
 * labels of its fields, its help sits under the title, and an `action` sits on the right of the title and help together,
 * drawn through `TitleRowActions` in its own role. The group is still named by its title alone.
 *
 * - `required` draws the shared required mark after the title, for a group that needs a value.
 * - `fold` folds the group as `SectionPart` does: the caller holds whether it is `open`, a fold button sits before the
 *   title, and a closed group draws none of its fields. The fields are not in the document while it is closed.
 * - `heading` is drawn in the title's place, such as "Search and privacy, off". The title stays the group's name, read by
 *   screen readers and hidden from the eye while a heading takes its place.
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
  fold,
  heading,
  children,
}: {
  title: string
  help: string
  action?: ReactNode
  /** The message under the fields, once the screen refuses their value. */
  error?: string
  /** Marks the group required, with the shared required mark after its title. */
  required?: boolean
  /** Folds the group. The caller holds whether it is open and what a toggle does. */
  fold?: { open: boolean; onToggle: () => void }
  /** Drawn in the title's place on the title row. The group is still named by `title` alone. */
  heading?: ReactNode
  children: ReactNode
}) {
  const { spacing, colour } = useDesignTokens()
  const helpId = `${useId()}-help`
  const errorId = `${useId()}-error`
  const titleId = useId()
  const bodyId = useId()
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const hasAction = action !== null && action !== undefined
  const legendStyle = { fontWeight: 500, color: colour.textMuted, padding: 0 }
  const described = [error === undefined ? undefined : errorId, help === '' ? undefined : helpId].filter(
    (id) => id !== undefined,
  )
  return (
    <fieldset
      // The group is named by its title alone, not by its heading, its fold or its help.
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
          gap: spacing.sm,
          width: '100%',
        }}
      >
        <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap' }}>
            {fold !== undefined && (
              <FoldButton
                open={fold.open}
                onToggle={fold.onToggle}
                names={{ show: 'shell.section.show', hide: 'shell.section.hide' }}
                values={{ title }}
                controls={bodyId}
              />
            )}
            {requiredMark(
              heading === undefined || heading === null ? (
                <span id={titleId}>{title}</span>
              ) : (
                <>
                  {/* The name is the title, so it stays for assistive technology, and the heading shows in its place. */}
                  <span id={titleId} style={visuallyHidden}>
                    {title}
                  </span>
                  <span>{heading}</span>
                </>
              ),
              { required: required === true },
            )}
          </span>
          {help !== '' && (
            <FieldHelp id={helpId} style={{ marginBottom: spacing.xs }}>
              {help}
            </FieldHelp>
          )}
        </span>
        {hasAction ? <TitleRowActions>{action}</TitleRowActions> : <span ref={setSlot} style={{ flexShrink: 0 }} />}
      </legend>
      {/* Proposed: provide the same HeadingActionSlot as SectionPart so nested small tables place Add… here, see #5698. */}
      <HeadingActionSlot.Provider value={hasAction ? null : slot}>
        {fold === undefined ? (
          children
        ) : (
          // A closed group draws none of its fields, so they are not in the document until it opens.
          <div id={bodyId}>{fold.open && children}</div>
        )}
      </HeadingActionSlot.Provider>
      {error !== undefined && (
        <div id={errorId} style={{ color: colour.dangerText }}>
          {error}
        </div>
      )}
    </fieldset>
  )
}
