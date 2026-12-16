import { theme, type ConfigProviderProps, type ThemeConfig } from 'antd'
import type { CSSProperties } from 'react'
import { colourTokens, designTokensFor, type ColourName, type DesignTokens, type PageTokenValues } from './designTokens'
import type { StatusTone } from './statusTones'
import { scrollArea } from './scrollArea'
import type { ThemeMode } from './themeMode'

// The only file that names Ant Design tokens. It maps the Axis tokens to Ant Design's theme.

// colorLink is a seed too, so the dark algorithm would shade it. A link must be exactly the text token.
const keepLink: typeof theme.darkAlgorithm = (seed, map) => {
  const mapped = map ?? theme.defaultAlgorithm(seed)
  return { ...mapped, colorLink: seed.colorLink }
}

/**
 * The theme for one mode. Ant Design keeps its algorithm and derives hover and active colours from it. Page values
 * replace the token file's values where the theme can use them. Under reduced motion, Ant Design shows and hides
 * its components at once, see D176.
 */
export function antThemeFor(mode: ThemeMode, page?: PageTokenValues, reducedMotion = false): ThemeConfig {
  const { colour, type, spacing, radius, shadow } = designTokensFor(mode, page)
  // Ant Design derives the shade for the mode from a seed. A colour that still equals the token file's value for
  // the mode keeps the light seed, as the dark value is already a shade. Any other colour is the seed itself.
  const seed = (name: ColourName) =>
    colour[name].toLowerCase() === colourTokens[name][mode] ? colourTokens[name].light : colour[name]
  // A field with an error or a warning draws its border in the text colour, which meets 3:1 contrast in both modes.
  const errorBorder = { colorError: colour.dangerText, colorErrorBorderHover: colour.dangerText }
  const warningBorder = { colorWarning: colour.warningText, colorWarningBorderHover: colour.warningText }
  // A focused field draws its border in focusRing, which meets 3:1 in dark mode where primary does not.
  const fieldBorder = { ...errorBorder, ...warningBorder, activeBorderColor: colour.focusRing }
  const algorithm = [mode === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm, keepLink]
  // The tint Ant Design gives a selected item, which `useSelectedItemTint` reads from the theme in use.
  const selectedTint = theme.getDesignToken({ algorithm, token: { colorPrimary: seed('primary') } }).controlItemBgActive
  return {
    algorithm,
    token: {
      // Seed colours: Ant Design derives their shade for the mode from the seed.
      colorPrimary: seed('primary'),
      colorSuccess: seed('success'),
      colorWarning: seed('warning'),
      colorError: seed('danger'),
      colorInfo: seed('info'),
      colorBgLayout: colour.canvas,
      colorBgContainer: colour.surface,
      colorText: colour.text,
      // Ant Design's secondary and tertiary text are the one muted text colour, see docs/reference/shared-widgets.md#which-widget.
      colorTextSecondary: colour.textMuted,
      colorTextTertiary: colour.textMuted,
      // A placeholder is text that a person reads, so it meets 4.5:1 contrast as well.
      colorTextPlaceholder: colour.textMuted,
      // Text colours: Ant Design draws text in these as they are, not as seeds.
      colorPrimaryText: colour.primaryText,
      colorSuccessText: colour.successText,
      colorWarningText: colour.warningText,
      colorErrorText: colour.dangerText,
      colorInfoText: colour.infoText,
      // Text on a solid primary fill, such as a primary button's label.
      colorTextLightSolid: colour.onPrimary,
      colorLink: colour.primaryText,
      colorLinkHover: colour.primaryText,
      colorLinkActive: colour.primaryText,
      // A link is underlined on hover, and running text underlines it always,
      // see docs/reference/actions-and-controls.md#opening-things.
      linkDecoration: 'none',
      linkHoverDecoration: 'underline',
      // Keyboard focus: a solid 2px ring. Ant Design draws input focus as a control outline and other focus as an outline.
      colorPrimaryBorder: colour.focusRing,
      lineWidthFocus: 2,
      controlOutline: colour.focusRing,
      controlOutlineWidth: 2,
      // The overlay shadow is the only shadow.
      boxShadow: shadow.overlay,
      boxShadowSecondary: shadow.overlay,
      boxShadowTertiary: 'none',
      colorBorder: colour.border,
      colorBorderSecondary: colour.borderSubtle,
      colorSplit: colour.divider,
      fontFamily: type.fontFamily,
      fontFamilyCode: type.codeFontFamily,
      fontSize: type.fontSize,
      paddingXS: spacing.xs,
      paddingSM: spacing.sm,
      padding: spacing.md,
      paddingLG: spacing.lg,
      paddingXL: spacing.xl,
      marginXS: spacing.xs,
      marginSM: spacing.sm,
      margin: spacing.md,
      marginLG: spacing.lg,
      marginXL: spacing.xl,
      borderRadius: radius.base,
      // Left unset otherwise, so an outer provider that turns motion off still applies.
      ...(reducedMotion && { motion: false }),
    },
    components: {
      // A form item keeps no space below itself. The form's layout gives the gap, see docs/reference/shared-widgets.md#the-rule.
      Form: { colorError: colour.dangerText, colorWarning: colour.warningText, itemMarginBottom: 0 },
      Input: fieldBorder,
      InputNumber: fieldBorder,
      // The arrow takes the muted text colour: Ant Design's quaternary text misses 3:1 on a field.
      Select: { ...fieldBorder, colorTextQuaternary: colour.textMuted },
      // A checked checkbox or radio takes primaryText: primary misses 3:1 on surface in dark mode.
      Checkbox: {
        colorPrimary: colour.primaryText,
        colorPrimaryHover: colour.primaryText,
        colorPrimaryActive: colour.primaryText,
      },
      Radio: {
        colorPrimary: colour.primaryText,
        colorPrimaryHover: colour.primaryText,
        colorPrimaryActive: colour.primaryText,
      },
      DatePicker: fieldBorder,
      Mentions: fieldBorder,
      Cascader: fieldBorder,
      TreeSelect: fieldBorder,
      // A selected item draws in primaryText on the selected tint, see docs/reference/actions-and-controls.md#menus.
      // A dropdown menu keeps Ant Design's own inset round its items, see docs/reference/shell.md#app-switcher-and-preferences.
      Dropdown: { colorError: colour.dangerText, colorPrimary: colour.primaryText },
      Modal: { contentBg: colour.surface, headerBg: colour.surface, footerBg: colour.surface },
      // A tab's label starts at the top of its bar, so the padding above it is removed and the one below is kept.
      Tabs: {
        itemSelectedColor: colour.primaryText,
        itemHoverColor: colour.primaryText,
        itemActiveColor: colour.primaryText,
        horizontalItemPadding: `0 0 ${spacing.sm}px`,
        horizontalItemPaddingSM: `0 0 ${spacing.xs}px`,
        horizontalItemPaddingLG: `0 0 ${spacing.md}px`,
      },
      // A package's explorer is the only directory tree: each level steps in by 12 px and the open file's row is marked
      // across its whole width, see docs/reference/studio-packages.md#a-packages-files.
      Tree: {
        indentSize: 12,
        directoryNodeSelectedBg: selectedTint,
        directoryNodeSelectedColor: colour.primaryText,
      },
      Menu: {
        itemSelectedColor: colour.primaryText,
        // The title of a submenu that holds the selected entry, see docs/reference/actions-and-controls.md#menus.
        subMenuItemSelectedColor: colour.primaryText,
        horizontalItemSelectedColor: colour.primaryText,
        collapsedWidth: 64,
        dangerItemColor: colour.dangerText,
        dangerItemHoverColor: colour.dangerText,
        dangerItemSelectedColor: colour.dangerText,
      },
      Pagination: {
        itemActiveColor: colour.primaryText,
        itemActiveColorHover: colour.primaryText,
        colorPrimary: colour.primaryText,
        colorPrimaryHover: colour.primaryText,
      },
      // A status tag draws its text in the token's colour, so it takes the text colour that passes contrast.
      Tag: {
        colorSuccess: colour.successText,
        colorWarning: colour.warningText,
        colorError: colour.dangerText,
        colorInfo: colour.infoText,
      },
      // A default button hovered or pressed draws its text in the text colour that passes contrast, not in a shade of the seed.
      Button: {
        defaultShadow: 'none',
        primaryShadow: 'none',
        dangerShadow: 'none',
        defaultHoverColor: colour.primaryText,
        defaultHoverBorderColor: colour.primaryText,
        defaultActiveColor: colour.primaryText,
        defaultActiveBorderColor: colour.primaryText,
      },
    },
  }
}

/**
 * The props every Axis `ConfigProvider` gets, see docs/reference/actions-and-controls.md#dialogs: the theme; every
 * dialog centred, no taller or wider than the window less its `spacing-xl` margins, with a scrolling body and its
 * buttons `spacing-lg` below the body; every form's messages 4px under their control, see
 * docs/reference/actions-and-controls.md#fields; checkboxes and radios that sit at the top of their box, level with
 * the first line of a label that wraps; and every dropdown menu at least `menu` wide, see
 * docs/reference/actions-and-controls.md#menus.
 * See docs/reference/actions-and-controls.md#dialogs.
 */
export function antConfigFor(mode: ThemeMode, page?: PageTokenValues, reducedMotion = false): ConfigProviderProps {
  const config = antThemeFor(mode, page, reducedMotion)
  const token = theme.getDesignToken(config)
  const { spacing, size } = designTokensFor(mode, page)
  // Ant Design centres a box on the label's line. Half the gap between the line and the box puts its top on that line.
  const firstLineOffset = (boxSize: number) => (token.fontSize * token.lineHeight - boxSize) / 2
  const margins = 2 * spacing.xl
  return {
    theme: config,
    // The one place a menu's width is set, so no menu sets its own, see docs/reference/actions-and-controls.md#menus.
    dropdown: { styles: { root: { minWidth: size.menu } } },
    modal: {
      centered: true,
      style: { maxWidth: `calc(100vw - ${margins}px)` },
      // The padding sits in the header, body and footer, not the frame, so the body's scrollbar runs at the dialog's edge.
      // The body keeps spacing-xs under its content, so the footer adds the rest of spacing-lg above the buttons.
      // The body is a scroll area: it stops at its end, so the page under the dialog does not scroll, see
      // docs/reference/actions-and-controls.md#scroll-areas.
      styles: {
        container: { display: 'flex', flexDirection: 'column', maxHeight: `calc(100vh - ${margins}px)`, padding: 0 },
        header: { padding: `${spacing.lg}px ${spacing.lg}px 0` },
        body: {
          flex: '1 1 auto',
          minHeight: 0,
          ...scrollArea,
          padding: `${spacing.xs}px ${spacing.lg}px`,
        },
        footer: { marginTop: spacing.lg - spacing.xs, padding: `0 ${spacing.lg}px ${spacing.lg}px` },
      },
    },
    checkbox: {
      styles: { icon: { alignSelf: 'flex-start', marginTop: firstLineOffset(token.controlInteractiveSize) } },
    },
    radio: { styles: { icon: { alignSelf: 'flex-start', marginTop: firstLineOffset(token.fontSizeLG) } } },
    // A field's message sits 4px under its control in a 14px font on a 20px line, see
    // docs/reference/actions-and-controls.md#fields. The form's `help` part is the box that holds every message.
    form: { styles: { help: { marginTop: 4, fontSize: token.fontSize, lineHeight: '20px' } } },
  }
}

/** The class `AxisField` puts on each field. `fieldRules` sizes the input in its `fieldInputClass` wrapper by it. */
export const fieldClass = 'axis-field'

/**
 * The class `AxisField` puts on the wrapper it draws round an input that fills the field. A checkbox, a switch, an upload
 * and a radio group get no wrapper and keep their own width.
 */
export const fieldInputClass = 'axis-field-input'

/** The class `AxisButton` puts on every text button it draws, which `fieldRules` gives its light fill on keyboard focus. */
export const textButtonClass = 'axis-text-button'

/**
 * The class `FilledText` puts on a sentence with parts in it. Its links are underlined, see
 * docs/reference/actions-and-controls.md#opening-things.
 */
export const runningTextClass = 'axis-running-text'

/**
 * The CSS every Axis form and message shares, rendered once beside each provider's ConfigProvider. The input inside an
 * `AxisField`'s `fieldInputClass` wrapper fills the field's width, and a select joined with its action fills it together
 * with the action, see docs/reference/shell.md#layout. A text button that `AxisButton` draws, such as a subtle button,
 * takes the light fill on keyboard focus that it takes on hover, see docs/reference/actions-and-controls.md#buttons.
 * A link is underlined on hover, underlined always in running text, and never in a menu, see
 * docs/reference/actions-and-controls.md#opening-things. Each later rule has the same or higher specificity than the
 * ones before it, so a browser and the test that reads the rules agree.
 */
export function fieldRules(mode: ThemeMode, page?: PageTokenValues): string {
  const hoverFill = theme.getDesignToken(antThemeFor(mode, page)).colorBgTextHover
  return [
    // The input in a field's wrapper fills the field, and a select joined with its action fills it too,
    // see docs/reference/shell.md#layout.
    `.${fieldClass} .${fieldInputClass} > * { width: 100%; }`,
    `.${textButtonClass}:not(:disabled):focus-visible { background: ${hoverFill}; }`,
    // A link stands alone without an underline, until the pointer is over it. A menu's entries and a button with an
    // address are never underlined, see docs/reference/actions-and-controls.md#opening-things.
    `a[href] { text-decoration: none; }`,
    `a[href]:hover { text-decoration: underline; }`,
    `.${runningTextClass} a[href], .${runningTextClass} a[href]:hover { text-decoration: underline; }`,
    `[role="menu"] a[href]:hover { text-decoration: none; }`,
  ].join('\n')
}

/**
 * The tint Ant Design gives a selected item in the theme in use, which follows the page's token values. Dropdown menus
 * draw their selected item on it.
 */
export function useSelectedItemTint(): string {
  return theme.useToken().token.controlItemBgActive
}

/** A status tag's text, fill and border colours. */
export interface StatusTint {
  text: string
  fill: string
  border: string
}

/**
 * Each tone's tint in the theme in use, which follows the page's seed colours: Ant Design's tint of the tone's seed for a
 * fill and its border, the secondary fill edged with the strongest fill for a neutral tag, and no fill for a muted one.
 * See docs/reference/shared-widgets.md#which-widget.
 */
export function useStatusTints(): Record<StatusTone, StatusTint> {
  const { token } = theme.useToken()
  return {
    neutral: { text: token.colorText, fill: token.colorFillSecondary, border: token.colorFill },
    progress: { text: token.colorInfoText, fill: token.colorInfoBg, border: token.colorInfoBorder },
    attention: { text: token.colorWarningText, fill: token.colorWarningBg, border: token.colorWarningBorder },
    success: { text: token.colorSuccessText, fill: token.colorSuccessBg, border: token.colorSuccessBorder },
    danger: { text: token.colorErrorText, fill: token.colorErrorBg, border: token.colorErrorBorder },
    muted: { text: token.colorTextSecondary, fill: 'transparent', border: token.colorFill },
  }
}

/**
 * The icon of each kind of message in the theme in use, see docs/reference/shared-widgets.md#which-widget: a box one line
 * high, centred on that line, in the kind's text colour. The first line of a message that wraps holds it.
 */
export function useAlertIconStyles(): Record<'info' | 'success' | 'warning' | 'error', CSSProperties> {
  const { token } = theme.useToken()
  const box = { height: token.fontSize * token.lineHeight, display: 'flex', alignItems: 'center' } as const
  return {
    info: { ...box, color: token.colorInfoText },
    success: { ...box, color: token.colorSuccessText },
    warning: { ...box, color: token.colorWarningText },
    error: { ...box, color: token.colorErrorText },
  }
}

/**
 * The border of an unticked checkbox or radio in a field with an error, see docs/reference/actions-and-controls.md#fields:
 * the `styles` of a box, which take `dangerText` from the theme in use. A ticked box, or one in a field without an error,
 * keeps its own look.
 */
export function useErrorBoxStyles(): (error: boolean, ticked: boolean) => { icon: CSSProperties } | undefined {
  const { token } = theme.useToken()
  return (error, ticked) => (error && !ticked ? { icon: { borderColor: token.colorErrorText } } : undefined)
}

/**
 * The look of a select's own actions, see docs/reference/actions-and-controls.md#menus: a menu whose items are as tall
 * and as inset as the select's own options, set apart from the choices by a divider with a small margin.
 * `ChoiceActions` applies it through a nested ConfigProvider.
 */
export function useChoiceActionsTheme(): ThemeConfig {
  const { token } = theme.useToken()
  return {
    components: {
      Divider: { marginLG: token.marginXXS },
      Menu: {
        itemHeight: token.controlHeight,
        itemMarginInline: 0,
        itemMarginBlock: 0,
        itemPaddingInline: token.controlPaddingHorizontal,
        itemBorderRadius: token.borderRadiusSM,
        itemHoverBg: token.controlItemBgHover,
      },
    },
  }
}

/**
 * The cell padding of a table, see docs/reference/tables.md#tables. A row is `spacing-xs` above and below
 * a line of the `smallControl` size, which a line of text and a small icon button both fill, and `spacing-lg` on each
 * side keeps columns apart. A compact table has `spacing-sm` on each side. `AxisTable` applies it through a nested
 * ConfigProvider.
 */
export function tableTheme(tokens: DesignTokens, compact = false): ThemeConfig {
  const inline = compact ? tokens.spacing.sm : tokens.spacing.lg
  return { components: { Table: { cellPaddingBlock: tokens.spacing.xs, cellPaddingInline: inline } } }
}
