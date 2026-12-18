import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { EditorView, tooltips } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import type { DesignTokens } from '../platform/designTokens'
import type { ThemeMode } from '../platform/themeMode'

/** The colour of each kind of token in a code editor, from the design tokens. */
export function codeHighlightStyle(colour: DesignTokens['colour']): HighlightStyle {
  return HighlightStyle.define([
    { tag: [tags.propertyName, tags.variableName, tags.namespace], color: colour.primaryText },
    { tag: tags.string, color: colour.text },
    { tag: tags.number, color: colour.infoText },
    { tag: [tags.bool, tags.null, tags.keyword], color: colour.warningText },
    { tag: [tags.punctuation, tags.operator], color: colour.textMuted },
    // Italics keep a comment apart from punctuation, which is also `textMuted`.
    { tag: tags.comment, color: colour.textMuted, fontStyle: 'italic' },
    { tag: tags.typeName, color: colour.successText },
  ])
}

/**
 * Builds a theme once for a set of tokens, a mode and any extra keys, so every editor shares it. An extra key, such as
 * the selected tint of the theme in use, builds one more theme. Each theme adds its style rules to the page, and the
 * more rules there are, the slower every style lookup is.
 */
export function sharedTheme<Keys extends (string | undefined)[] = []>(
  build: (tokens: DesignTokens, mode: ThemeMode, ...keys: Keys) => Extension,
) {
  const built = new WeakMap<DesignTokens, Map<string, Extension>>()
  return (tokens: DesignTokens, mode: ThemeMode, ...keys: Keys): Extension => {
    const themes = built.get(tokens) ?? new Map<string, Extension>()
    built.set(tokens, themes)
    const key = [mode, ...keys.filter((value): value is string => value !== undefined)].join(' ')
    let theme = themes.get(key)
    if (!theme) {
      theme = build(tokens, mode, ...keys)
      themes.set(key, theme)
    }
    return theme
  }
}

/** The look of a code editor, as a field's border and the token colours, shared by every code editor in Studio. */
export const codeEditorTheme = sharedTheme(buildCodeEditorTheme)

function buildCodeEditorTheme(
  { colour, radius, shadow, size, spacing, type }: DesignTokens,
  mode: ThemeMode,
  state?: 'error',
): Extension {
  const borderColour = state === 'error' ? colour.dangerText : colour.border
  return [
    EditorView.theme(
      {
        '&': {
          color: colour.text,
          backgroundColor: colour.surface,
          border: `1px solid ${borderColour}`,
          borderRadius: `${radius.base}px`,
          fontFamily: type.codeFontFamily,
          fontSize: `${type.fontSize}px`,
        },
        /* Proposed (#5032): thicken the error border instead of layering a primary focusRing outline over dangerText. */
        '&.cm-focused':
          state === 'error'
            ? { outline: `1px solid ${colour.dangerText}` }
            : { outline: `2px solid ${colour.focusRing}` },
        '.cm-content': { caretColor: colour.text },
        '.cm-scroller': { fontFamily: 'inherit' },
        /* Proposed (#5032): style CodeMirror tooltips and autocomplete popups with Axis surface, border, shadow and font tokens, above Ant Design modals (z-index 1000) when mounted on document.body. */
        '.cm-tooltip': {
          backgroundColor: colour.surface,
          color: colour.text,
          border: `1px solid ${colour.borderSubtle}`,
          borderRadius: `${radius.base}px`,
          boxShadow: shadow.overlay,
          fontFamily: type.fontFamily,
          fontSize: `${type.fontSize}px`,
          zIndex: 1070,
        },
        '.cm-tooltip.cm-tooltip-autocomplete': {
          minWidth: `${size.menu}px`,
          overflow: 'hidden',
        },
        '.cm-tooltip-autocomplete > ul': {
          fontFamily: type.fontFamily,
          margin: 0,
          padding: '4px',
          maxHeight: '240px',
        },
        '.cm-tooltip-autocomplete > ul > li': {
          display: 'flex',
          alignItems: 'center',
          gap: `${spacing.xs}px`,
          padding: `5px ${spacing.xs}px`,
          borderRadius: `${Math.max(radius.base - 2, 2)}px`,
          lineHeight: '20px',
          color: colour.text,
        },
        '.cm-tooltip-autocomplete > ul > li:hover': {
          backgroundColor: colour.fillSubtle,
        },
        '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
          backgroundColor: colour.fillSubtle,
          color: colour.primaryText,
        },
        '.cm-completionIcon': {
          opacity: 0.7,
          fontSize: '12px',
          color: colour.textMuted,
          paddingRight: '2px',
        },
        '.cm-completionLabel': {
          fontFamily: type.codeFontFamily,
          fontSize: '13px',
          color: 'inherit',
        },
        '.cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionLabel': {
          fontWeight: 500,
        },
        '.cm-completionMatchedText': {
          textDecoration: 'none',
          fontWeight: 600,
        },
        '.cm-completionDetail': {
          marginLeft: 'auto',
          paddingLeft: `${spacing.sm}px`,
          fontFamily: type.codeFontFamily,
          fontSize: '12px',
          fontStyle: 'normal',
          color: colour.textMuted,
        },
        '.cm-tooltip.cm-completionInfo': {
          padding: `${spacing.xs}px ${spacing.sm}px`,
          fontFamily: type.fontFamily,
          fontSize: '12px',
          lineHeight: '18px',
          maxWidth: '320px',
          marginLeft: '4px',
        },
        '.cm-completionInfo code': {
          fontFamily: type.codeFontFamily,
        },
        '.cm-diagnostic-error': {
          borderLeft: `3px solid ${colour.dangerText}`,
        },
        /* Proposed (#5032): draw lint error underlines with CSS wavy decoration and the dangerText token so every browser and DPI renders them cleanly. */
        '.cm-lintRange-error': {
          backgroundImage: 'none',
          textDecoration: 'underline wavy',
          textDecorationColor: colour.dangerText,
          textDecorationThickness: '1px',
          textUnderlineOffset: '1px',
          textDecorationSkipInk: 'none',
        },
      },
      { dark: mode === 'dark' },
    ),
    /* Proposed (#5032): mount CodeMirror tooltips on document.body so CSS transforms on Ant Design Modals do not force absolute positioning inside a scrolling modal body and clip hover/completion popups. */
    typeof document !== 'undefined' ? tooltips({ parent: document.body }) : [],
    syntaxHighlighting(codeHighlightStyle(colour)),
  ]
}
