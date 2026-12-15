import { autocompletion, type CompletionContext } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { setDiagnostics, type Diagnostic } from '@codemirror/lint'
import { Annotation, Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { ExpandAltOutlined } from '@ant-design/icons'
import { Flex, Modal, Typography } from 'antd'
import { Fragment, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AxisButton } from '../platform/AxisButton'
import { DialogFooter } from '../platform/DialogFooter'
import {
  checkStudioExpression,
  fetchStudioExpressionScope,
  type ExpressionCheck,
  type ExpressionReading as Reading,
  type ExpressionScope,
  type ExpressionScopeFunction,
  type StudioNames,
} from '../platform/studio'
import { useText } from '../platform/texts'
import { useDesignTokens, useThemeMode } from '../platform/themeMode'
import { codeEditorTheme, sharedTheme } from './codeEditorTheme'
import { PlatformContext } from './context'
import { callAt } from './expressionCall'
import { completeAt, insertAt } from './expressionCompletion'
import { expressionLanguage } from './expressionLanguage'
import { ExpressionPanel } from './ExpressionPanel'
import { ExpressionReading } from './ExpressionReading'
import type { ScopeOption } from './expressionScope'

/** How long the author must stop typing before the expression is checked. */
const checkDelay = 300

/** Marks a change that came from the value, not from the author, so it is not reported as an edit. */
const external = Annotation.define<boolean>()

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
  /** Called with the editor's view when it is made and with `null` when it is destroyed, so the panel of the dialog can insert at its cursor. */
  onView?: (view: EditorView | null) => void
  /** Proposed (#5032): reports the text before the cursor so the expanded panel can filter to what fits there. */
  onBeforeChange?: (before: string) => void
  onChange: (path: string, next: string | undefined) => void
}

interface Result {
  type: string | null
  error: { code: string; message: string } | null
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
  onView,
  onBeforeChange,
  onChange,
}: ExpressionEditorProps) {
  const t = useText()
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const { mode } = useThemeMode()
  const tokens = useDesignTokens()
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  /** The texts the editor reported as edits and the value has not yet come back with, oldest first. */
  const reported = useRef<string[]>([])
  // The editor's outer element, which holds the Expand button inside the box.
  const [frame, setFrame] = useState<HTMLElement | null>(null)
  const dialogView = useRef<EditorView | null>(null)
  const [expanded, setExpanded] = useState(false)
  /** Proposed (#5032): edit a local draft in the dialog so Cancel discards and Apply commits. */
  const [dialogDraft, setDialogDraft] = useState(value)
  /** Proposed (#5032): track cursor text inside the dialog editor once the author interacts with it. */
  const [dialogBefore, setDialogBefore] = useState('')
  const [dialogInteracted, setDialogInteracted] = useState(false)
  const [themeCompartment] = useState(() => new Compartment())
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
  // Proposed (#5032): share the 1-line auto-growing height in both inline and dialog editors.
  const editorTheme = inDialog ? expressionTheme : boxTheme

  const latest = useRef({
    onChange,
    onView,
    onBeforeChange,
    required,
    options,
    scope,
    unanswered,
    names,
    locale,
    t,
    draft,
    value,
    theme: editorTheme(tokens, mode),
    themeCompartment,
  })

  useEffect(() => {
    latest.current = {
      onChange,
      onView,
      onBeforeChange,
      required,
      options,
      scope,
      unanswered,
      names,
      locale,
      t,
      draft,
      value,
      theme: (inDialog ? expressionTheme : boxTheme)(tokens, mode),
      themeCompartment,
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
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap]),
          autocompletion({ override: [complete], compareCompletions: () => 0 }),
          EditorView.lineWrapping,
          initial.themeCompartment.of(initial.theme),
          EditorView.contentAttributes.of({ 'aria-label': name }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged || update.selectionSet) {
              const nextBefore = update.state.sliceDoc(0, update.state.selection.main.head)
              setBefore(nextBefore)
              latest.current.onBeforeChange?.(nextBefore)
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
      effects: themeCompartment.reconfigure((inDialog ? expressionTheme : boxTheme)(tokens, mode)),
    })
  }, [themeCompartment, tokens, mode, inDialog])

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
              setDialogBefore('')
              setDialogInteracted(false)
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
          <Typography.Text type="danger">{result.error.message}</Typography.Text>{' '}
          <Typography.Text type="secondary">
            <small>{result.error.code}</small>
          </Typography.Text>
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
      {expanded && (
        <Modal
          open
          width={tokens.size.dialog.large}
          title={name}
          /* Proposed (#5032): cap tall picker dialogs at 600px so the dialog stays centred with Cancel/Apply in view while its single body scroll handles the 3-column list. */
          styles={{ container: { maxHeight: `min(600px, calc(100vh - ${2 * tokens.spacing.xl}px))` } }}
          footer={
            <DialogFooter
              finishText={locale.startsWith('vi') ? 'Áp dụng' : 'Apply'}
              cancelText={t('shell.studio.cancel')}
              onFinish={() => {
                onChange(path, dialogDraft === '' && !required ? undefined : dialogDraft)
                setExpanded(false)
              }}
              onCancel={() => setExpanded(false)}
            />
          }
          onCancel={() => setExpanded(false)}
          destroyOnHidden
        >
          <Flex vertical gap={tokens.spacing.md}>
            <div onFocusCapture={() => setDialogInteracted(true)}>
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
                onBeforeChange={setDialogBefore}
                onChange={(_, next) => {
                  setDialogInteracted(true)
                  setDialogDraft(next ?? '')
                }}
              />
            </div>
            <div style={{ borderTop: `1px solid ${tokens.colour.borderSubtle}`, paddingTop: tokens.spacing.md }}>
              <ExpressionPanel
                scope={scope}
                rules={options().filter((option) => option.type === 'rule')}
                names={names}
                options={options()}
                beforeCursor={dialogInteracted ? dialogBefore : undefined}
                onPick={(text, cursorInside) => {
                  setDialogInteracted(true)
                  const view = dialogView.current
                  if (view) {
                    const { from, to } = view.state.selection.main
                    insertAt(view, from, to, text, cursorInside)
                    view.focus()
                  }
                }}
              />
            </div>
          </Flex>
        </Modal>
      )}
    </div>
  )

  function show(view: EditorView, answer: ExpressionCheck) {
    const length = view.state.doc.length
    if (answer.diagnostics.length === 0) {
      view.dispatch(setDiagnostics(view.state, []))
      setResult({ type: answer.type, error: null, reading: answer.reading ?? null })
      return
    }
    const diagnostics: Diagnostic[] = answer.diagnostics.map((item) => {
      let from = Math.min(Math.max(item.start, 0), length)
      let to = Math.min(Math.max(item.end, 0), length)
      if (from === to && length > 0) {
        if (to < length) {
          to++
        } else {
          from--
        }
      }
      return { from, to, severity: 'error', message: item.message }
    })
    view.dispatch(setDiagnostics(view.state, diagnostics))
    const first = answer.diagnostics[0]
    setResult({ type: null, error: { code: first.code, message: first.message }, reading: null })
  }
}

/** The parameter to show in bold for an argument: a repeating last parameter, `…`, takes every argument past the list. */
function boldParameter(fn: ExpressionScopeFunction, argument: number): number {
  const last = fn.parameters.length - 1
  return argument <= last ? argument : fn.parameters[last] === '…' ? last : -1
}

const expressionTheme = sharedTheme((tokens, mode) => [
  codeEditorTheme(tokens, mode),
  EditorView.theme({
    '.cm-content': { padding: '4px 0' },
    '.cm-completionInfo code': { fontFamily: tokens.type.codeFontFamily },
  }),
])

// The box in a form leaves room at the end of each line for Expand. In the dialog, it keeps the same 1-line height
// and grows with its text, see docs/reference/studio.md#expression-editor.
const boxTheme = sharedTheme((tokens, mode) => [
  expressionTheme(tokens, mode),
  EditorView.theme({ '.cm-line': { paddingRight: `${tokens.size.smallControl + 6}px` } }),
])
