import { useDndContext, useDroppable } from '@dnd-kit/core'
import { Flex } from 'antd'
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
  type SyntheticEvent,
} from 'react'
import { useLocation } from 'react-router'
import { fillText } from '../platform/fillText'
import { StatusTag } from '../platform/StatusTag'
import { FormCanvasContext, type FormCanvas } from '../platform/formCanvas'
import { FormWidget } from '../platform/FormWidget'
import { getAt } from '../platform/jsonPatch'
import { placeholderApi, placeholderId } from '../platform/placeholderApi'
import { setApiGuard } from '../platform/apiGuard'
import {
  fetchStudioFormMetadata,
  fetchStudioModuleFormMetadata,
  ServerUnreachableError,
  type StudioDiagnostic,
  type StudioFormMetadataAnswer,
} from '../platform/studio'
import { useStudioConnection } from '../platform/studioConnection'
import { StudioNamesContext } from '../platform/studioNames'
import { useText, useTextCatalogs } from '../platform/texts'
import { TextProvider } from '../platform/TextProvider'
import { useDesignTokens } from '../platform/themeMode'
import { PlatformContext } from './context'
import { CanvasAlert } from './CanvasAlert'
import { FormProperties } from './FormProperties'
import type { ChangeHandler } from './SchemaForm'
import { canvasTexts, cancel, debounceMs, diagnosticsAt } from './studioCanvas'

/** The route's latest answer, or `'failed'`. `undefined` before the first. */
type Answer = StudioFormMetadataAnswer | 'failed' | undefined

type ConditionKey = 'visibleWhen' | 'requiredWhen' | 'readOnlyWhen'

/** A wizard with more steps than this gets a warning on the canvas. Saving is not blocked. */
const maxSteps = 6

const sectionConditions: ConditionKey[] = ['visibleWhen']
const fieldConditions: ConditionKey[] = ['visibleWhen', 'requiredWhen', 'readOnlyWhen']

/**
 * Draws the unsaved draft of a form with the site's own form widget. It posts the draft to the draft page metadata
 * route 300 ms after the last edit or after a save, or of its module with `module`, and redraws from the answer. While it is mounted, the widget's `/api/apps/` calls
 * get placeholder data in the browser and none goes to the server, and the form opens the placeholder record, so every
 * field holds a placeholder value. A submit on the canvas does nothing, and a click only selects. A form with steps shows
 * its steps bar on the canvas, and a click on a step of the bar selects it and shows its sections. A selected step is
 * always the one shown. No condition is evaluated, so every field and section shows. An element with
 * `visibleWhen`, `requiredWhen` or `readOnlyWhen` has a mark for each condition with its text from the draft. A
 * section, field or step that a diagnostic names is marked. A click, Enter or Space on a field or a section selects it,
 * and a click on a step selects it too. While a section moves, a step of the bar takes the section on a drop.
 * The selected element has an outline and `aria-current`, and a panel beside the canvas shows its properties. An edit
 * there changes the draft, and so does the Move to step picker of a section. An `aside` goes in the panel above the
 * properties.
 */
export function StudioFormCanvas({
  application,
  module,
  resourceId,
  draft,
  version,
  selected,
  onSelect,
  onChange,
  onAnnounce,
  aside,
}: {
  application: string
  /** The module whose form this is. The draft then goes to the module's draft route, which applies the layer. */
  module?: string
  resourceId: string
  draft: Record<string, unknown>
  /** The version of the saved file. A save changes it, and the canvas then posts the draft again. */
  version?: string
  /** The pointer of the selected field, section or step, or null. */
  selected: string | null
  onSelect: (path: string | null) => void
  onChange: ChangeHandler
  /** Says a move aloud in the live region. */
  onAnnounce: (text: string) => void
  /** Shown in the panel column above the properties. */
  aside?: ReactNode
}) {
  const outer = useTextCatalogs()
  const { spacing } = useDesignTokens()
  const names = useContext(StudioNamesContext)
  const platformLocale = useContext(PlatformContext)?.current.locale
  const { pathname } = useLocation()
  const { generation, lost } = useStudioConnection()
  const [answer, setAnswer] = useState<Answer>()
  const [step, setStep] = useState(0)
  const drawn = answer === undefined || answer === 'failed' ? undefined : answer
  const widget = drawn?.widget ?? null
  const diagnostics = useMemo(() => drawn?.diagnostics ?? [], [drawn])
  const steps = widget?.form?.steps ?? []
  // The step that holds the selection is shown, so a step picked in the outline or added shows on the canvas too.
  const picked = steps.findIndex((entry) => entry.path === selected)
  if (picked >= 0 && picked !== step) {
    setStep(picked)
  }
  // The draft is counted, not the drawn form, so the warning shows at once and whatever is selected.
  const draftSteps = Array.isArray(draft.steps) ? draft.steps.length : 0
  const shownStep = Math.min(step, Math.max(steps.length - 1, 0))

  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => {
      const drawing =
        module === undefined
          ? fetchStudioFormMetadata(application, resourceId, draft, controller.signal)
          : fetchStudioModuleFormMetadata(application, module, resourceId, draft, controller.signal)
      drawing.then(
        (result) => setAnswer(result),
        (error: unknown) => {
          if (controller.signal.aborted) {
            return
          }
          if (error instanceof ServerUnreachableError) {
            lost()
            return
          }
          console.warn(`Drawing the form '${resourceId}' failed`, error)
          setAnswer('failed')
        },
      )
    }, debounceMs)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [application, module, resourceId, draft, version, generation, lost])

  // A layout effect, because the widget fetches in passive effects. A child's effect runs before its parent's, so a
  // passive effect here would let the widget's first requests reach the server. Layout effects run before any of them.
  useLayoutEffect(() => {
    if (widget) {
      setApiGuard(placeholderApi({ widgets: [widget] }))
      return () => setApiGuard(null)
    }
  }, [widget])

  const texts = useMemo(() => canvasTexts(names, platformLocale), [names, platformLocale])
  const catalogs = useMemo(() => (texts ? [texts.catalog, ...outer.catalogs] : outer.catalogs), [texts, outer.catalogs])
  const pages = useMemo(() => names?.pages.map((entry) => entry.name) ?? [], [names])

  const canvas = useMemo<FormCanvas | null>(() => {
    if (!widget?.form) {
      return null
    }
    const form = widget.form
    const fields = form.sections.flatMap((section) => section.fields)
    return {
      step: shownStep,
      pickStep: (index) => {
        const path = form.steps[index]?.path
        if (path !== undefined) {
          onSelect(path)
        }
      },
      stepEntry: (index, content) => {
        const entry = form.steps[index]
        return (
          <StepEntry
            index={index}
            titleKey={entry.titleKey}
            path={entry.path}
            marked={entry.path !== undefined && diagnosticsAt(diagnostics, entry.path).length > 0}
          >
            {content}
          </StepEntry>
        )
      },
      section: (index, content) => {
        const section = form.sections[index]
        return (
          <FormElementFrame
            kind="section"
            label={section.titleKey}
            translate
            path={section.path}
            selected={section.path !== undefined && section.path === selected}
            onSelect={onSelect}
            draft={draft}
            diagnostics={diagnostics}
            conditions={sectionConditions}
          >
            {content}
          </FormElementFrame>
        )
      },
      field: (name, content) => {
        const path = fields.find((field) => field.name === name)?.path
        return (
          <FormElementFrame
            kind="field"
            label={name}
            path={path}
            selected={path !== undefined && path === selected}
            onSelect={onSelect}
            draft={draft}
            diagnostics={diagnostics}
            conditions={fieldConditions}
          >
            {content}
          </FormElementFrame>
        )
      },
    }
  }, [widget, shownStep, draft, diagnostics, selected, onSelect])

  // The innermost frame under the click, so a click in a field selects the field and one on a section's title the section.
  function click(event: SyntheticEvent) {
    cancel(event)
    const frame = (event.target as HTMLElement).closest<HTMLElement>('[data-form-frame]')
    const path = frame?.dataset.path
    if (path !== undefined) {
      onSelect(path)
    }
  }

  return (
    <Flex gap="middle" align="flex-start">
      <div style={{ flex: 1, minWidth: 0 }}>
        {draftSteps > maxSteps && (
          <div style={{ marginBottom: spacing.sm }}>
            <CanvasAlert testId="studio-form-many-steps" textKey="shell.studio.design.manySteps" />
          </div>
        )}
        <TextProvider catalogs={catalogs} development={outer.development}>
          <div data-testid="studio-form-canvas" onClickCapture={click} onSubmitCapture={cancel}>
            {drawn?.widget === null && (
              <CanvasAlert testId="studio-canvas-cannot-draw" textKey="shell.studio.design.formCannotDraw" />
            )}
            {answer === 'failed' && (
              <CanvasAlert testId="studio-canvas-failed" textKey="shell.studio.design.formLoadFailed" />
            )}
            {widget && (
              <FormCanvasContext.Provider value={canvas}>
                <FormWidget
                  widget={widget}
                  sitePath={application}
                  pages={pages}
                  recordId={placeholderId(1)}
                  returnTo={pathname}
                  locale={texts?.locale ?? platformLocale ?? 'en'}
                />
              </FormCanvasContext.Provider>
            )}
          </div>
        </TextProvider>
      </div>
      <div data-testid="studio-design-panel" style={{ width: 400, flexShrink: 0 }}>
        {aside}
        <FormProperties
          draft={draft}
          selected={selected}
          entityFields={widget?.entity.fields ?? []}
          onSelect={onSelect}
          onAnnounce={onAnnounce}
          onChange={onChange}
        />
      </div>
    </Flex>
  )
}

/**
 * A step of the canvas's steps bar, wrapped around the step's button. A click on it selects the step, as a click on a
 * section or a field does, and it is a drop target while a section moves, so a section dropped on it joins the step. It
 * is marked as a section or a field is when a diagnostic names it.
 */
function StepEntry({
  index,
  titleKey,
  path,
  marked,
  children,
}: {
  index: number
  titleKey: string
  path: string | undefined
  marked: boolean
  children: ReactNode
}) {
  const t = useText()
  const tokens = useDesignTokens()
  const { active } = useDndContext()
  const sectionMoving = typeof (active?.data.current as { section?: unknown } | undefined)?.section === 'number'
  const pointer = path ?? `/steps/${index}`
  const { setNodeRef, isOver } = useDroppable({
    id: `step:${pointer}`,
    data: { pointer },
    disabled: !sectionMoving,
  })
  const mark = markedFrame(t, tokens, t(titleKey), marked)
  return (
    <span
      ref={setNodeRef}
      role="group"
      data-testid="studio-form-step"
      data-form-frame=""
      data-path={path}
      data-marked={marked ? 'true' : undefined}
      aria-label={mark.label}
      style={{
        ...mark.style,
        display: 'inline-flex',
        outline: isOver ? `2px solid ${tokens.colour.primary}` : undefined,
        outlineOffset: 2,
      }}
    >
      {children}
    </span>
  )
}

/**
 * The name and the border of a frame on the canvas, which a diagnostic marks as it marks a step, a section or a field.
 * The name of a marked frame reads "has problems".
 */
function markedFrame(
  t: ReturnType<typeof useText>,
  tokens: Pick<ReturnType<typeof useDesignTokens>, 'colour' | 'radius'>,
  name: string,
  marked: boolean,
): { label: string; style: CSSProperties } {
  return {
    label: marked ? fillText(t('shell.studio.design.hasDiagnostics'), { name }) : name,
    style: {
      border: `1px solid ${marked ? tokens.colour.danger : 'transparent'}`,
      borderRadius: tokens.radius.base,
    },
  }
}

/**
 * A section or a field of the canvas. It has a border in the error colour when a diagnostic names it, and
 * `data-marked` then. One with a path is a Tab stop that Enter or Space selects. The selected one has an outline in the
 * primary colour and `aria-current`. Its name is its title or field name, and "has problems" when marked. It shows a mark for each
 * condition the draft has on it.
 */
function FormElementFrame({
  kind,
  label,
  translate,
  path,
  selected,
  onSelect,
  draft,
  diagnostics,
  conditions,
  children,
}: {
  kind: 'section' | 'field'
  /** The field name, or the text key of the section's title with `translate`. */
  label: string
  translate?: boolean
  path: string | undefined
  selected: boolean
  onSelect: (path: string) => void
  draft: Record<string, unknown>
  diagnostics: StudioDiagnostic[]
  conditions: ConditionKey[]
  children: ReactNode
}) {
  const t = useText()
  const tokens = useDesignTokens()
  const { colour } = tokens
  const marked = diagnosticsAt(diagnostics, path).length > 0
  const name = translate ? t(label) : label
  const mark = markedFrame(t, tokens, name, marked)
  const texts = conditions.flatMap((key) => {
    const text = path === undefined ? undefined : getAt(draft, `${path}/${key}`)
    return typeof text === 'string' && text !== '' ? [{ key, text }] : []
  })
  return (
    <div
      role="group"
      data-testid={`studio-form-${kind}`}
      data-form-frame=""
      data-path={path}
      data-marked={marked ? 'true' : undefined}
      aria-label={mark.label}
      aria-current={selected ? 'true' : undefined}
      tabIndex={path === undefined ? undefined : 0}
      onKeyDown={(event) => {
        if (
          path !== undefined &&
          event.target === event.currentTarget &&
          (event.key === 'Enter' || event.key === ' ')
        ) {
          event.preventDefault()
          onSelect(path)
        }
      }}
      style={{
        ...mark.style,
        outline: selected ? `2px solid ${colour.primary}` : undefined,
        outlineOffset: 2,
      }}
    >
      {texts.map(({ key, text }) => (
        <StatusTag key={key} tone="neutral" data-testid="studio-condition-mark" data-condition={key}>
          {fillText(t('shell.studio.design.conditionMark'), { condition: t(`shell.studio.design.${key}`), text })}
        </StatusTag>
      ))}
      {children}
    </div>
  )
}
