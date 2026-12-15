import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { FormCanvasContext } from './formCanvas'
import { focusElement, focusFirstBox, focusFirstError } from './focusFirstError'
import type { FormMetadata } from './site'
import { StepsBar } from './StepsBar'
import { useText } from './texts'
import type { Section, useRecordForm } from './useRecordForm'

/**
 * The wizard of a form that declares `steps`: one step's sections at a time, under a progress bar
 * of the step titles. Next asks the server to check the step's shown, editable fields before it
 * moves on, and stays when one has an error. Back never checks. Moving keeps every typed value,
 * because the values live in `recordForm`. A step whose fields the form state answer all hides is
 * skipped and left out of the progress bar. After a move, focus goes to the step's first field in error,
 * or else to its first input, unless an error above the form holds the focus. A form without steps is one page:
 * `fields` holds every section and `last` is always true. `problems` is the count the save bar shows after a refused
 * save, and a click on it opens the first step with a field in error and focuses that field, or else focuses the message
 * above the form, see docs/reference/form-widget.md#saving.
 *
 * Inside the Studio form canvas, the canvas picks the step, and a click on a step of the bar picks it too. Hidden steps are
 * not skipped and focus does not move.
 */
export function useFormSteps(
  form: FormMetadata | null,
  sections: readonly Section[],
  recordForm: ReturnType<typeof useRecordForm>,
) {
  const t = useText()
  const canvas = useContext(FormCanvasContext)
  const steps = form?.steps ?? []
  const active = steps.length > 0
  const [current, setCurrent] = useState(0)
  const [checking, setChecking] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const previous = useRef(current)
  const { formErrorFocused } = recordForm

  const fieldNamesOf = (index: number) =>
    sections
      .filter((section) => section.name !== null && steps[index].sections.includes(section.name))
      .flatMap((section) => section.fields.map(({ field }) => field.name))
  // A step with fields that are all hidden shows nothing, so it is skipped.
  const hiddenStep = (index: number) => {
    const names = fieldNamesOf(index)
    return names.length > 0 && names.every((name) => recordForm.hidden(name))
  }
  const visible = steps.map((_, index) => index).filter((index) => canvas !== null || !hiddenStep(index))
  // A current step that became hidden moves to the next visible one, or to the last visible one.
  const index = canvas
    ? Math.max(0, Math.min(canvas.step, steps.length - 1))
    : visible.includes(current)
      ? current
      : (visible.find((i) => i > current) ?? visible.at(-1) ?? current)
  const position = visible.indexOf(index)
  const last = !active || position === visible.length - 1 || position < 0

  useEffect(() => {
    if (canvas !== null || previous.current === index) {
      return
    }
    previous.current = index
    // An error above the form keeps the focus when it holds it now, as after a refused save, see
    // docs/reference/form-widget.md#saving. Otherwise a step with a field in error takes the focus
    // there, as after a refused Next or save, see docs/reference/form-widget-conditions.md#steps.
    // Else its first input does.
    if (formErrorFocused()) {
      return
    }
    if (focusFirstError(container.current)) {
      return
    }
    focusFirstBox(container.current)
  }, [index, canvas, formErrorFocused])

  const next = async () => {
    if (last || checking) {
      return
    }
    setChecking(true)
    try {
      const names = fieldNamesOf(index).filter((name) => !recordForm.hidden(name) && !recordForm.locked(name))
      if (await recordForm.check(names)) {
        setCurrent(visible[position + 1])
      }
    } finally {
      setChecking(false)
    }
  }

  const back = () => {
    if (position > 0) {
      setCurrent(visible[position - 1])
    }
  }

  // Opens the first step that holds one of the fields, so a failed save shows its message.
  const openFirstWith = (names: readonly string[]) => {
    const first = visible.find((step) => fieldNamesOf(step).some((name) => names.includes(name)))
    if (first !== undefined) {
      setCurrent(first)
    }
  }

  // A click on the count opens the first step with a field in error. The step move focuses that field, see the effect
  // above. Without such a field, it focuses the first field in error drawn now, or else the message above the form.
  const showProblems = () => {
    const first = visible.find((step) => fieldNamesOf(step).some((name) => recordForm.inError.includes(name)))
    if (active && first !== undefined && first !== index) {
      setCurrent(first)
      return
    }
    if (!recordForm.focusFieldError()) {
      focusElement(recordForm.formErrorRef.current)
    }
  }
  const problems = recordForm.problemCount > 0 ? { count: recordForm.problemCount, onShow: showProblems } : undefined

  const progress: ReactNode = active && (
    <StepsBar
      titles={visible.map((step) => t(steps[step].titleKey))}
      current={Math.max(position, 0)}
      onPick={canvas?.pickStep}
      entry={canvas?.stepEntry}
    />
  )

  const fields: ReactNode = active ? (
    <div ref={container}>{recordForm.fieldsFor(steps[index].sections)}</div>
  ) : (
    recordForm.fields
  )

  return { active, last, first: position <= 0, progress, fields, next, back, openFirstWith, checking, problems }
}
