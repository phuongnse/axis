import { autocompletion, type CompletionContext } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { Annotation, Compartment, EditorState, StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, keymap } from '@codemirror/view'
import { CloseOutlined, ExpandAltOutlined } from '@ant-design/icons'
import { Flex, Modal, Typography } from 'antd'
import { Fragment, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { AxisButton } from '../platform/AxisButton'
import { AxisField } from '../platform/AxisField'
import { ContentInsetContext } from '../platform/contentInsetContext'
import { DialogFooter } from '../platform/DialogFooter'
import { FieldHelpContext } from '../platform/fieldHelpContext'
import { FocusRingStyle } from '../platform/FocusRingStyle'
import { useNarrowWidth } from '../platform/useNarrowWidth'
import {
  checkStudioExpression,
  fetchStudioExpressionScope,
  textIn,
  type ExpressionCheck,
  type ExpressionReading as Reading,
  type ExpressionScope,
  type ExpressionScopeFunction,
  type StudioNames,
} from '../platform/studio'
import { labelText } from '../platform/studioNames'
import { useText } from '../platform/texts'
import { useDesignTokens, useThemeMode } from '../platform/themeMode'
import { codeEditorTheme, sharedTheme } from './codeEditorTheme'
import { PlatformContext } from './context'
import { callAt } from './expressionCall'
import { completeAt, insertAt } from './expressionCompletion'
import { expressionLanguage } from './expressionLanguage'
import { ExpressionOperatorStrip, ExpressionPanel } from './ExpressionPanel'
import { ExpressionReading } from './ExpressionReading'
import type { ScopeOption } from './expressionScope'

/** How long the author must stop typing before the expression is checked. */
const checkDelay = 300

/** Marks a change that came from the value, not from the author, so it is not reported as an edit. */
const external = Annotation.define<boolean>()

/* Proposed (#5032): underline the failing expression range without CodeMirror's lint hover tooltip, because the error already shows in plain words below the box. */
const setErrorRange = StateEffect.define<{ from: number; to: number } | null>()
const errorRangeMark = Decoration.mark({ class: 'cm-lintRange cm-lintRange-error' })
const errorUnderline = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    let next = transaction.docChanged ? marks.map(transaction.changes) : marks
    for (const effect of transaction.effects) {
      if (effect.is(setErrorRange)) {
        next = effect.value
          ? Decoration.set([errorRangeMark.range(effect.value.from, effect.value.to)])
          : Decoration.none
      }
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})

export interface ExpressionEditorProps {
  application: string
  resourceId: string
  /** The JSON Pointer of the expression in the resource. */
  path: string
  name: string
  value: string
  required: boolean
  /** Returns the resource as the author has it now. The scope of the place is loaded for it once. */
  draft: () => Record<string, unknown>
  /** Returns the names an author can complete at this place, apart from the functions, which the expression scope lists. */
  options: () => ScopeOption[]
  /** The application's names, for the labels of the fields in the expanded panel. */
  names?: StudioNames | null
  /** Set for the editor inside the expanded dialog, which has no Expand button of its own. */
  inDialog?: boolean
  /** Help text shown above the editor inside its expanded dialog; defaults to the enclosing AxisField's help. */
  help?: string
  id?: string
  'aria-describedby'?: string
  'aria-required'?: boolean
  /** Error state passed from the enclosing form field. */
  'aria-invalid'?: boolean
  status?: 'error'
  /** Called with the editor's view when it is made and with `null` when it is destroyed, so the panel of the dialog can insert at its cursor. */
  onView?: (view: EditorView | null) => void
  onChange: (path: string, next: string | undefined) => void
}

interface Result {
  type: string | null
  error: string | null
  reading: Reading | null
}

/** A code editor for one expression. It checks the text after the author stops typing and shows the newest answer. */
export default function ExpressionEditor({
  application,
  resourceId,
  path,
  name,
  value,
  required,
  draft,
  options,
  names,
  inDialog = false,
  help,
  id,
  'aria-describedby': describedBy,
  'aria-required': ariaRequired,
  'aria-invalid': ariaInvalid,
  status,
  onView,
  onChange,
}: ExpressionEditorProps) {
  const t = useText()
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const fieldHelp = useContext(FieldHelpContext)
  const resolvedHelp = help ?? fieldHelp
  const { mode } = useThemeMode()
  const tokens = useDesignTokens()
  const narrow = useNarrowWidth()
  const fitsLargeAndMediumDrawer = useMinWidth(
    tokens.size.dialog.large + tokens.size.dialog.medium + tokens.spacing.xl * 2,
  )
  const fitsLargeAndSmallDrawer = useMinWidth(
    tokens.size.dialog.large + tokens.size.dialog.small + tokens.spacing.xl * 2,
  )
  const keepsEditorInPlace = useMinWidth(
    tokens.size.dialog.large + tokens.size.dialog.medium * 2 + tokens.spacing.xl * 2,
  )
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  /** The texts the editor reported as edits and the value has not yet come back with, oldest first. */
  const reported = useRef<string[]>([])
  // The editor's outer element, which holds the Expand button inside the box.
  const [frame, setFrame] = useState<HTMLElement | null>(null)
  const dialogView = useRef<EditorView | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [directoryOpen, setDirectoryOpen] = useState(false)
  /** Proposed (#5032): edit a local draft in the dialog so Cancel discards and Apply commits. */
  const [dialogDraft, setDialogDraft] = useState(value)
  const [themeCompartment] = useState(() => new Compartment())
  const [attributesCompartment] = useState(() => new Compartment())
  const [result, setResult] = useState<Result>({ type: null, error: null, reading: null })
  const [checking, setChecking] = useState(true)
  // The text before the cursor, which says whether the cursor is inside a call.
  const [before, setBefore] = useState('')
  const placeKey = JSON.stringify([application, resourceId, path])
  const [loaded, setLoaded] = useState<{ placeKey: string; scope: ExpressionScope | null } | null>(null)
  // An answer for another place is not this place's scope.
  const scope = loaded?.placeKey === placeKey ? loaded.scope : null
  const unanswered = loaded?.placeKey === placeKey && loaded.scope === null
  // Counts the check answers that came while the scope had no answer, so the scope is asked again.
  const [asks, setAsks] = useState(0)
  const invalid = status === 'error' || ariaInvalid === true || result.error !== null
  const editorTheme = inDialog ? expressionTheme : boxTheme

  const latest = useRef({
    onChange,
    onView,
    required,
    options,
    scope,
    unanswered,
    names,
    locale,
    t,
    draft,
    value,
    theme: editorTheme(tokens, mode, invalid ? 'error' : undefined),
    themeCompartment,
    attributes: editorAttributes(name, invalid, id, describedBy, ariaRequired),
    attributesCompartment,
  })

  useEffect(() => {
    latest.current = {
      onChange,
      onView,
      required,
      options,
      scope,
      unanswered,
      names,
      locale,
      t,
      draft,
      value,
      theme: (inDialog ? dialogTheme : boxTheme)(tokens, mode, invalid ? 'error' : undefined),
      themeCompartment,
      attributes: editorAttributes(name, invalid, id, describedBy, ariaRequired),
      attributesCompartment,
    }
  })

  // The scope is loaded once per place, with the draft as it stands then, so a keystroke in the draft loads no more.
  // A scope with no answer, such as one asked for a field that has no name yet, is asked again with the next check answer.
  useEffect(() => {
    const controller = new AbortController()
    fetchStudioExpressionScope(application, resourceId, path, latest.current.draft(), controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) {
          setLoaded({ placeKey, scope: answer })
        }
      },
      () => {},
    )
    return () => controller.abort()
  }, [application, resourceId, path, placeKey, asks])

  useEffect(() => {
    const controller = new AbortController()
    let counter = 0
    let timer: ReturnType<typeof setTimeout> | undefined

    const check = (view: EditorView) => {
      const id = counter
      const text = view.state.doc.toString()
      if (text === '') {
        show(view, { type: null, diagnostics: [], reading: null })
        setChecking(false)
        return
      }
      checkStudioExpression(application, resourceId, path, text, controller.signal).then(
        (answer) => {
          if (id !== counter || controller.signal.aborted) {
            return
          }
          if (answer !== null) {
            show(view, answer)
            if (latest.current.unanswered) {
              setAsks((count) => count + 1)
            }
          }
          setChecking(false)
        },
        () => {
          if (id === counter && !controller.signal.aborted) {
            setChecking(false)
          }
        },
      )
    }

    const initial = latest.current
    const complete = (context: CompletionContext) =>
      completeAt(context, { ...latest.current, options: latest.current.options() })
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({
        doc: initial.value,
        extensions: [
          expressionLanguage,
          errorUnderline,
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          autocompletion({ override: [complete], compareCompletions: () => 0 }),
          EditorView.lineWrapping,
          initial.themeCompartment.of(initial.theme),
          initial.attributesCompartment.of(initial.attributes),
          EditorView.updateListener.of((update) => {
            if (update.docChanged || update.selectionSet) {
              setBefore(update.state.sliceDoc(0, update.state.selection.main.head))
            }
            if (!update.docChanged) {
              return
            }
            counter++
            setChecking(true)
            clearTimeout(timer)
            if (!update.transactions.some((transaction) => transaction.annotation(external))) {
              const text = update.state.doc.toString()
              reported.current.push(text)
              latest.current.onChange(path, text === '' && !latest.current.required ? undefined : text)
            }
            timer = setTimeout(() => check(update.view), checkDelay)
          }),
        ],
      }),
    })
    viewRef.current = view
    setFrame(view.dom)
    latest.current.onView?.(view)
    check(view)

    return () => {
      clearTimeout(timer)
      controller.abort()
      setChecking(true)
      setBefore('')
      view.destroy()
      viewRef.current = null
      setFrame(null)
      latest.current.onView?.(null)
    }
  }, [application, resourceId, path, name])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: [
        themeCompartment.reconfigure((inDialog ? dialogTheme : boxTheme)(tokens, mode, invalid ? 'error' : undefined)),
        attributesCompartment.reconfigure(editorAttributes(name, invalid, id, describedBy, ariaRequired)),
      ],
    })
  }, [themeCompartment, attributesCompartment, tokens, mode, inDialog, name, invalid, id, describedBy, ariaRequired])

  useEffect(() => {
    const view = viewRef.current
    // The value comes back as the text the editor reported, rendered some keystrokes late when the page is busy. Such an
    // echo is not set again, or the keystrokes typed since would be lost. Any other value is the draft's own change.
    const echo = reported.current.indexOf(value)
    if (echo >= 0) {
      reported.current.splice(0, echo + 1)
      return
    }
    reported.current = []
    if (view && view.state.doc.toString() !== value) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        annotations: external.of(true),
      })
    }
  }, [value])

  const words = (type: string) => t(`shell.studio.expression.type.${type}`)
  // What the check gave, or until it answers, what the place needs. A place that takes any type shows no line.
  const line =
    result.type !== null
      ? t('shell.studio.expression.gives').replace('{type}', words(result.type))
      : scope?.type
        ? t('shell.studio.expression.needs').replace('{type}', words(scope.type))
        : null

  const call = scope ? callAt(before, scope.functions) : null

  return (
    <div aria-busy={checking}>
      <div ref={hostRef} />
      {!inDialog &&
        frame &&
        createPortal(
          <AxisButton
            role="subtle"
            size="small"
            data-testid="studio-expression-expand"
            nameKey="shell.studio.expression.expand"
            icon={<ExpandAltOutlined />}
            style={{ position: 'absolute', top: 3, right: 3 }}
            onClick={() => {
              setDialogDraft(value)
              setDirectoryOpen(false)
              setExpanded(true)
            }}
          />,
          frame,
        )}
      {call !== null && (
        <div data-testid="studio-expression-signature" style={{ marginTop: 4 }}>
          <Typography.Text>
            {call.fn.name}(
            {call.fn.parameters.map((parameter, index) => (
              <Fragment key={index}>
                {index > 0 && ', '}
                {index === boldParameter(call.fn, call.argument) ? <strong>{parameter}</strong> : parameter}
              </Fragment>
            ))}
            )
          </Typography.Text>{' '}
          <Typography.Text type="secondary">{call.fn.description}</Typography.Text>
        </div>
      )}
      {result.error !== null ? (
        <div data-testid="studio-expression-error" style={{ marginTop: 4 }}>
          <Typography.Text type="danger">{result.error}</Typography.Text>
        </div>
      ) : (
        <>
          {result.reading !== null && (
            <div data-testid="studio-expression-reading" style={{ marginTop: 4 }}>
              <Typography.Text type="secondary">{t('shell.studio.expression.inWords')}</Typography.Text>{' '}
              <ExpressionReading reading={result.reading} names={names} locale={locale} />
            </div>
          )}
          {/* The reading replaces what the place gives, unless the place takes any type, so the type shows under it. */}
          {line !== null && (result.reading === null || !scope?.type) && (
            <div style={{ marginTop: 4 }}>
              <Typography.Text
                data-testid="studio-expression-type"
                type="secondary"
                style={{ fontSize: 12, lineHeight: '20px' }}
              >
                {line}
              </Typography.Text>
            </div>
          )}
        </>
      )}
      {expanded &&
        (() => {
          const allOptions = options()
          const rules = allOptions.filter((option) => option.type === 'rule')
          const parameterNames = allOptions
            .filter((option) => option.type === 'parameter')
            .map((option) => option.label)
          const dataSources = resolveDataSources(draft(), path, names, locale)
          const modalTitle = textIn({ en: 'Edit expression', vi: 'Chỉnh sửa biểu thức' }, locale)!
          const directoryTitle = textIn({ en: 'Data and functions', vi: 'Dữ liệu và hàm' }, locale)!
          const toggleDirectoryLabel = directoryOpen
            ? textIn({ en: 'Hide data and functions', vi: 'Ẩn dữ liệu và hàm' }, locale)!
            : textIn({ en: 'Show data and functions', vi: 'Hiện dữ liệu và hàm' }, locale)!
          const sideBySide = directoryOpen && !narrow
          const leftPaneWidth =
            sideBySide && !fitsLargeAndSmallDrawer ? tokens.size.dialog.medium : tokens.size.dialog.large
          const drawerWidth = fitsLargeAndMediumDrawer
            ? tokens.size.dialog.medium
            : fitsLargeAndSmallDrawer
              ? tokens.size.dialog.small
              : tokens.size.sidePanel
          const headerHeight = 52
          return (
            <Modal
              open
              width={sideBySide ? leftPaneWidth + drawerWidth : tokens.size.dialog.large}
              title={null}
              footer={null}
              closable={false}
              aria-label={modalTitle}
              /* Proposed (#5032): keep the large dialog stationary on wide viewports when opening the right Data and functions drawer. */
              style={
                sideBySide && fitsLargeAndMediumDrawer && keepsEditorInPlace
                  ? { transform: `translateX(${drawerWidth / 2}px)` }
                  : undefined
              }
              styles={{
                container: { overflow: 'hidden' },
                body: { padding: 0, overflow: narrow ? 'auto' : 'visible' },
              }}
              onCancel={() => setExpanded(false)}
              afterOpenChange={(isOpen) => {
                if (isOpen) {
                  dialogView.current?.focus()
                }
              }}
              destroyOnHidden
            >
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: sideBySide ? `${leftPaneWidth}px minmax(0, 1fr)` : 'minmax(0, 1fr)',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                  <Flex
                    align="center"
                    justify="space-between"
                    gap={tokens.spacing.sm}
                    style={{
                      minHeight: headerHeight,
                      padding: `${tokens.spacing.sm}px ${tokens.spacing.md}px ${tokens.spacing.sm}px ${tokens.spacing.lg}px`,
                      borderBottom: `1px solid ${tokens.colour.borderSubtle}`,
                    }}
                  >
                    <Typography.Title
                      level={4}
                      style={{ margin: 0, fontSize: 16, lineHeight: '24px', fontWeight: 600 }}
                    >
                      {modalTitle}
                    </Typography.Title>
                    <AxisButton
                      role="subtle"
                      size="small"
                      nameKey="shell.studio.close"
                      icon={<CloseOutlined />}
                      onClick={() => setExpanded(false)}
                    />
                  </Flex>
                  <div style={{ flex: '1 1 auto', padding: `${tokens.spacing.md}px ${tokens.spacing.lg}px` }}>
                    {/* Proposed (#5032): render the expanded editor inside AxisField so it keeps its label, required mark, and help text inside the dialog. */}
                    <AxisField label={name} help={resolvedHelp} required={required}>
                      <ExpressionEditor
                        application={application}
                        resourceId={resourceId}
                        path={path}
                        name={name}
                        value={dialogDraft}
                        required={required}
                        draft={draft}
                        options={options}
                        names={names}
                        inDialog
                        onView={(view) => (dialogView.current = view)}
                        onChange={(_, next) => setDialogDraft(next ?? '')}
                      />
                    </AxisField>
                    <div style={{ marginTop: tokens.spacing.md }}>
                      <ExpressionOperatorStrip onPick={insertIntoDialog} />
                    </div>
                    <div style={{ marginTop: tokens.spacing.md }}>
                      {/* Proposed (#5032): inline link trigger for Data and functions in the dialog body (would relax the "No button looks like a link" rule if agreed). */}
                      <DirectoryToggleLink
                        open={directoryOpen}
                        label={toggleDirectoryLabel}
                        onToggle={() => setDirectoryOpen((was) => !was)}
                      />
                    </div>
                  </div>
                  <div
                    style={{
                      padding: `${tokens.spacing.md}px ${tokens.spacing.lg}px`,
                      borderTop: `1px solid ${tokens.colour.borderSubtle}`,
                    }}
                  >
                    <DialogFooter
                      finishText={textIn({ en: 'Apply', vi: 'Áp dụng' }, locale)!}
                      cancelText={t('shell.studio.cancel')}
                      onFinish={() => {
                        onChange(path, dialogDraft === '' && !required ? undefined : dialogDraft)
                        setExpanded(false)
                      }}
                      onCancel={() => setExpanded(false)}
                    />
                  </div>
                </div>
                {directoryOpen && (
                  <div
                    data-testid="studio-expression-directory"
                    style={{
                      position: 'relative',
                      minWidth: 0,
                      ...(narrow
                        ? {
                            borderTop: `1px solid ${tokens.colour.borderSubtle}`,
                            height: 360,
                            display: 'flex',
                            flexDirection: 'column',
                          }
                        : { borderLeft: `1px solid ${tokens.colour.borderSubtle}` }),
                    }}
                  >
                    <div
                      style={
                        narrow
                          ? { display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }
                          : { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column' }
                      }
                    >
                      <Flex
                        align="center"
                        justify="space-between"
                        gap={tokens.spacing.sm}
                        style={{
                          flex: 'none',
                          minHeight: headerHeight,
                          padding: `${tokens.spacing.sm}px ${tokens.spacing.md}px`,
                          borderBottom: `1px solid ${tokens.colour.borderSubtle}`,
                        }}
                      >
                        <Typography.Title
                          level={5}
                          style={{ margin: 0, fontSize: 14, lineHeight: '22px', fontWeight: 600 }}
                        >
                          {directoryTitle}
                        </Typography.Title>
                        <AxisButton
                          role="subtle"
                          size="small"
                          nameKey="shell.studio.close"
                          icon={<CloseOutlined />}
                          onClick={() => setDirectoryOpen(false)}
                        />
                      </Flex>
                      <ContentInsetContext.Provider value={tokens.spacing.md}>
                        <ExpressionPanel
                          scope={scope}
                          rules={rules}
                          names={names}
                          dataSources={dataSources}
                          parameterNames={parameterNames}
                          onPick={insertIntoDialog}
                        />
                      </ContentInsetContext.Provider>
                    </div>
                  </div>
                )}
              </div>
            </Modal>
          )
        })()}
    </div>
  )

  function insertIntoDialog(text: string, cursorInside: boolean) {
    const view = dialogView.current
    if (view) {
      const { from, to } = view.state.selection.main
      insertAt(view, from, to, text, cursorInside)
      view.focus()
    }
  }

  function show(view: EditorView, answer: ExpressionCheck) {
    const length = view.state.doc.length
    if (answer.diagnostics.length === 0) {
      view.dispatch({ effects: setErrorRange.of(null) })
      setResult({ type: answer.type, error: null, reading: answer.reading ?? null })
      return
    }
    const first = answer.diagnostics[0]
    let from = Math.min(Math.max(first.start, 0), length)
    let to = Math.min(Math.max(first.end, 0), length)
    if (from === to && length > 0) {
      if (to < length) {
        to++
      } else {
        from--
      }
    }
    view.dispatch({ effects: setErrorRange.of(from < to ? { from, to } : null) })
    setResult({ type: null, error: first.message, reading: null })
  }
}

/** Resolves human-readable source names for Fields, Parameters and Event sections from the current draft and names. */
function resolveDataSources(
  draft: Record<string, unknown>,
  path: string,
  names: StudioNames | null | undefined,
  locale: string,
): Partial<Record<'field' | 'parameter' | 'payload', string>> {
  const sources: Partial<Record<'field' | 'parameter' | 'payload', string>> = {}
  const resourceLabel = draftLabel(draft, names, locale)

  const grantMatch = /^\/grants\/(\d+)\//.exec(path)
  const grantEntity =
    grantMatch && Array.isArray(draft.grants)
      ? (draft.grants[Number(grantMatch[1])] as Record<string, unknown> | undefined)?.entity
      : undefined
  const entityName =
    typeof grantEntity === 'string' && grantEntity !== ''
      ? grantEntity
      : typeof draft.entity === 'string' && draft.entity !== ''
        ? draft.entity
        : undefined
  if (entityName) {
    const entity = names?.entities.find((item) => item.name.toLowerCase() === entityName.toLowerCase())
    sources.field =
      (entity && names ? labelText(names, entity.labelKey, locale) : undefined) ?? entity?.name ?? entityName
  } else if (Array.isArray(draft.fields) && resourceLabel) {
    sources.field = resourceLabel
  }

  if (Array.isArray(draft.parameters) && resourceLabel) {
    sources.parameter = resourceLabel
  }

  const eventMatch = /^\/steps\/(\d+)\/when$/.exec(path)
  const stepEvent =
    eventMatch && Array.isArray(draft.steps)
      ? (draft.steps[Number(eventMatch[1])] as Record<string, unknown> | undefined)?.event
      : undefined
  const eventName =
    typeof stepEvent === 'string' && stepEvent !== ''
      ? stepEvent
      : typeof draft.event === 'string' && draft.event !== ''
        ? draft.event
        : undefined
  if (eventName) {
    const foundEvent = names?.events.find((item) => item.name.toLowerCase() === eventName.toLowerCase())
    sources.payload =
      (foundEvent && names ? labelText(names, foundEvent.labelKey, locale) : undefined) ?? foundEvent?.name ?? eventName
  }

  return sources
}

function draftLabel(
  draft: Record<string, unknown>,
  names: StudioNames | null | undefined,
  locale: string,
): string | undefined {
  const label = draft.label
  const textKey =
    typeof label === 'object' && label !== null && typeof (label as { textKey?: unknown }).textKey === 'string'
      ? (label as { textKey: string }).textKey
      : undefined
  const resolved = textKey && names ? labelText(names, textKey, locale) : undefined
  if (resolved) {
    return resolved
  }
  return typeof draft.name === 'string' && draft.name !== '' ? draft.name : undefined
}

/** Inline link-styled action in the dialog body that opens or closes the Data and functions drawer. */
function DirectoryToggleLink({ open, label, onToggle }: { open: boolean; label: string; onToggle: () => void }) {
  const { colour, radius, type } = useDesignTokens()
  const [hovered, setHovered] = useState(false)
  return (
    <>
      <FocusRingStyle selector="[data-expression-directory-toggle]:focus-visible" />
      <button
        type="button"
        aria-expanded={open}
        data-expression-directory-toggle=""
        data-testid="studio-expression-directory-toggle"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onClick={onToggle}
        style={{
          padding: 0,
          border: 0,
          borderRadius: radius.base,
          background: 'transparent',
          color: colour.primaryText,
          fontFamily: type.fontFamily,
          fontSize: type.fontSize,
          lineHeight: '22px',
          textDecoration: hovered ? 'underline' : 'none',
          cursor: 'pointer',
        }}
      >
        {label}
      </button>
    </>
  )
}

/** Whether the viewport is at least `minWidth` pixels wide. */
function useMinWidth(minWidth: number): boolean {
  const query = `(min-width: ${minWidth}px)`
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', onChange)
      return () => list.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches,
  )
}

/** The parameter to show in bold for an argument: a repeating last parameter, `…`, takes every argument past the list. */
function boldParameter(fn: ExpressionScopeFunction, argument: number): number {
  const last = fn.parameters.length - 1
  return argument <= last ? argument : fn.parameters[last] === '…' ? last : -1
}

function editorAttributes(name: string, invalid: boolean, id?: string, describedBy?: string, ariaRequired?: boolean) {
  return EditorView.contentAttributes.of({
    ...(id ? { id } : {}),
    'aria-label': name,
    ...(describedBy ? { 'aria-describedby': describedBy } : {}),
    ...(ariaRequired ? { 'aria-required': 'true' } : {}),
    ...(invalid ? { 'aria-invalid': 'true' } : {}),
  })
}

const expressionTheme = sharedTheme((tokens, mode, state?: 'error') => [
  codeEditorTheme(tokens, mode, state),
  EditorView.theme({ '.cm-content': { padding: '4px 0' } }),
])

// In the dialog, the box starts eight lines high, see docs/reference/studio.md#expression-editor.
const dialogTheme = sharedTheme((tokens, mode, state?: 'error') => [
  expressionTheme(tokens, mode, state),
  EditorView.theme({ '.cm-content': { minHeight: '12em' } }),
])

// The box in a form leaves room at the end of each line for Expand, see docs/reference/studio.md#expression-editor.
const boxTheme = sharedTheme((tokens, mode, state?: 'error') => [
  expressionTheme(tokens, mode, state),
  EditorView.theme({ '.cm-line': { paddingRight: `${tokens.size.smallControl + 6}px` } }),
])
