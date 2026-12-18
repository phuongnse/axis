import { Flex, Typography } from 'antd'
import { Children, createContext, Fragment, isValidElement, useContext, useId, useState, type ReactNode } from 'react'
import { TitleRowActions } from './AxisButton'
import { ContentInsetContext } from './contentInsetContext'
import { FoldButton } from './FoldButton'
import { fillText } from './fillText'
import { HeadingActionSlot } from './headingActionSlot'
import { SectionHeadingLevel } from './sectionHeadingLevel'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'

/** A closed part's summary, drawn beside its heading in `textMuted`, see docs/reference/shell.md#layout ('A part's fold'). */
function FoldSummary({ summary }: { summary: string }) {
  const t = useText()
  const { colour } = useDesignTokens()
  return (
    <Typography.Text style={{ color: colour.textMuted }}>
      {fillText(t('shell.part.foldSummary'), { summary })}
    </Typography.Text>
  )
}

/** Whether the part that reads it draws a `borderSubtle` rule above itself. */
const RuleAbove = createContext(false)

/**
 * A boundary that a part draws no rule across, such as a tile or a drawer's or a dialog's body: a part inside it draws no
 * rule above itself. It gives no page inset either, so what is inside reads 0 from `ContentInsetContext`, see
 * docs/reference/shell.md#layout. It resets `HeadingActionSlot` too, so a `HeadingAction` inside it never reaches a heading
 * outside it.
 */
export function PartBoundary({ children }: { children: ReactNode }) {
  return (
    <RuleAbove.Provider value={false}>
      <ContentInsetContext.Provider value={0}>
        <HeadingActionSlot.Provider value={null}>{children}</HeadingActionSlot.Provider>
      </ContentInsetContext.Provider>
    </RuleAbove.Provider>
  )
}

/**
 * The column of a page's parts or a Studio section's parts, one above another, see docs/reference/shell.md#layout and
 * docs/reference/studio-resource-form.md#sections. Each part draws the `borderSubtle` rule above itself, so a child that renders
 * nothing leaves no rule, and a column nested after another part still draws a rule above its first part.
 */
export function SectionParts({ children }: { children: ReactNode }) {
  const { spacing } = useDesignTokens()
  const outer = useContext(RuleAbove)
  return (
    <Flex vertical gap={spacing.md}>
      {Children.toArray(children).map((part, index) => (
        <RuleAbove.Provider
          key={isValidElement(part) && part.key != null ? part.key : index}
          value={index > 0 || outer}
        >
          {part}
        </RuleAbove.Provider>
      ))}
    </Flex>
  )
}

/**
 * Whether a node draws anything. `false`, `null` and a fragment of nothing but those draw nothing, so `cond && <AxisAlert/>`
 * with a false `cond` leaves no gap.
 */
function hasContent(node: ReactNode): boolean {
  return Children.toArray(node).some((child) =>
    isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment
      ? hasContent(child.props.children)
      : true,
  )
}

/**
 * A part's or a form's message: several messages `spacing-sm` apart, `spacing-md` above the content, see
 * docs/reference/actions-and-controls.md#messages. Nothing when it has no content.
 */
export function MessageBlock({ children }: { children: ReactNode }) {
  const { spacing } = useDesignTokens()
  if (!hasContent(children)) return null
  return (
    <Flex vertical gap={spacing.sm} style={{ marginBottom: spacing.md }}>
      {children}
    </Flex>
  )
}

/**
 * The test id of a part, either the `testName` of `studio-section-<testName>` or a whole `testId` for a part that keeps
 * the test id it had as a card. One of the two is required.
 */
type SectionPartName = { testName: string; testId?: undefined } | { testId: string; testName?: undefined }

/** What a click on a part's heading row leaves alone: a control keeps its own behaviour. */
const controls =
  'button, a, input, select, textarea, label, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="combobox"], [role="tab"]'

/** The fold of a part: a fold button named by `title`, and the `summary` that shows beside the heading while closed. */
type SectionPartFold = { open: boolean; onToggle: () => void; title: string; summary?: string }

/**
 * The heading of a part and its line. The line is `''` when the part's title comes from an application's configuration,
 * which gives no description, so no line node is drawn, see docs/reference/shell.md#layout ('Every part has its line').
 */
type SectionPartHeading = { title: ReactNode; line: string; tags?: ReactNode }

/** A part folds only with a heading, so TypeScript rejects `fold` without `heading`. */
type HeadingAndFold =
  | {
      /**
       * The heading and its line, see docs/reference/shell.md#layout ('Every part has its line'). None for the last section
       * of unnamed properties. `tags` are drawn beside the heading at regular weight, as `PageHeading` draws its tags, and
       * stay outside the heading's accessible name, see
       * docs/reference/shell.md#layout ('A part's heading row').
       */
      heading: SectionPartHeading
      /**
       * Makes the part fold, for a section marked `collapsed`, see docs/reference/container-widgets.md#sections: a fold button
       * at the end of the heading row, named by `title`, and a body that is drawn only while `open`. While closed, `summary`
       * shows as its summary text beside the heading, see docs/reference/shell.md#layout ('A part's fold').
       */
      fold?: SectionPartFold
    }
  | { heading?: undefined; fold?: undefined }

/**
 * A part of a page or a Studio section, see docs/reference/shell.md#layout and docs/reference/studio-resource-form.md#sections:
 * an optional heading, its line and an action on the right of the heading, with no panel. A part with no
 * heading is its fields alone. Its `message`, if it has one, is drawn first in its body, under the heading and above the
 * content, see docs/reference/actions-and-controls.md#messages. It draws the `borderSubtle` rule above itself when
 * `SectionParts` says a part comes before it.
 * A part with a heading and no `action` gives a `HeadingAction` inside it that heading row to draw on. A part with an `action`
 * of its own, or with no heading, gives none, and neither does a `PartBoundary` inside it.
 * Its action is drawn through `TitleRowActions`, so each button keeps its role: a section's Add is a secondary button with its
 * border, and a `main` action keeps its border too, see docs/reference/actions-and-controls.md#buttons. Its rule reaches past the shell's content inset to the
 * page area's edges, and stays inside where the inset is 0, see docs/reference/shell.md#layout ('Parts a rule apart').
 * The heading row keeps the heading block and the action `spacing-lg` apart. A long heading line wraps inside its block, and
 * the action keeps its width, see docs/reference/shell.md#layout ('A part's heading row'). The title is a level-two heading on
 * a page and a level-three one in a side panel, see `SectionHeadingLevel`. A part that folds draws its fold button at the end
 * of the row, after the action. It stays on in a read-only page, and a click on the row outside a control toggles it, see
 * docs/reference/shell.md#layout ('A part's fold'). A closed part leaves no gap under its heading row.
 */
export function SectionPart({
  testName,
  testId,
  heading,
  fold,
  action,
  busy,
  message,
  children,
}: SectionPartName &
  HeadingAndFold & {
    /**
     * On the right of the heading, such as a list's Add, drawn through `TitleRowActions`. Without it, a `HeadingAction` inside
     * the part draws on the heading row.
     */
    action?: ReactNode
    /** Sets `aria-busy` on the part while its body loads. */
    busy?: boolean
    /** A message about the whole part, of any kind, drawn first in its body, see docs/reference/actions-and-controls.md#messages. */
    message?: ReactNode
    children?: ReactNode
  }) {
  const { colour, spacing, type } = useDesignTokens()
  const ruled = useContext(RuleAbove)
  const inset = useContext(ContentInsetContext)
  const level = useContext(SectionHeadingLevel)
  const headingId = useId()
  const bodyId = useId()
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const dataTestId = testId ?? `studio-section-${testName}`
  const hasAction = action !== null && action !== undefined
  const drawn = (
    <RuleAbove.Provider value={false}>
      {/* The part's own heading row only, and only while its caller passes no `action`. */}
      <HeadingActionSlot.Provider value={heading !== undefined && !hasAction ? slot : null}>
        <MessageBlock>{message}</MessageBlock>
        {children}
      </HeadingActionSlot.Provider>
    </RuleAbove.Provider>
  )
  // A closed fold draws none of its body, so what is inside it loads nothing.
  const body = fold ? <div id={bodyId}>{fold.open && drawn}</div> : drawn
  // Level two on a page and level three in a side panel for the outline, at 16px and 24px, see docs/reference/shell.md#layout.
  const title = (
    <Typography.Title
      id={headingId}
      level={level}
      style={{
        margin: 0,
        fontSize: type.scale.sectionHeading.fontSize,
        lineHeight: `${type.scale.sectionHeading.lineHeight}px`,
        fontWeight: 600,
      }}
    >
      {heading?.title}
    </Typography.Title>
  )
  const summary = fold && !fold.open && fold.summary ? <FoldSummary summary={fold.summary} /> : null
  // The tags and the folded summary sit beside the heading, outside it, so the region's name is the title alone, as
  // `PageHeading` does.
  const hasTags = heading?.tags !== undefined && heading.tags !== null
  const titleRow =
    hasTags || summary ? (
      <Flex align="center" gap="small">
        {title}
        {hasTags ? heading.tags : null}
        {summary}
      </Flex>
    ) : (
      title
    )
  // `minWidth: 0` lets a long heading line wrap inside its block instead of pushing the action out.
  const headingBlock = (
    <div style={{ minWidth: 0 }}>
      {titleRow}
      {heading !== undefined && heading.line !== '' && (
        <Typography.Text style={{ color: colour.textMuted }}>{heading.line}</Typography.Text>
      )}
    </div>
  )
  const actionSlot = hasAction ? (
    <TitleRowActions>{action}</TitleRowActions>
  ) : (
    <div ref={setSlot} style={{ flexShrink: 0 }} />
  )
  // Negative side margins reach the edges of the content area, see docs/reference/shell.md#layout. Inside a boundary the
  // inset is 0, so no margin is set.
  const rule = ruled && (
    <div
      role="separator"
      style={{ borderTop: `1px solid ${colour.borderSubtle}`, margin: inset ? `0 -${inset}px` : undefined }}
    />
  )
  if (heading === undefined) {
    return (
      <>
        {rule}
        <div data-testid={dataTestId} aria-busy={busy}>
          {body}
        </div>
      </>
    )
  }
  return (
    <>
      {rule}
      <section aria-labelledby={headingId} data-testid={dataTestId} aria-busy={busy}>
        <Flex
          justify="space-between"
          align="flex-start"
          gap={spacing.lg}
          style={{ marginBottom: fold && !fold.open ? 0 : spacing.sm, cursor: fold ? 'pointer' : undefined }}
          onClick={
            fold
              ? (event) => {
                  // A click on the row outside a control toggles the fold, see docs/reference/shell.md#layout ('A part's fold').
                  // React passes a click from a portal, such as a dialog the action opened, up to here, so it counts only
                  // inside the row's own DOM.
                  const target = event.target as Element
                  if (!event.currentTarget.contains(target)) return
                  const control = target.closest(controls)
                  if (control && event.currentTarget.contains(control)) return
                  fold.onToggle()
                }
              : undefined
          }
        >
          {headingBlock}
          {fold ? (
            <Flex align="center" gap="small" style={{ flexShrink: 0 }}>
              {actionSlot}
              {/* Outside the heading, so the region's name from the heading holds no button name. It stays on in a read-only page. */}
              <FoldButton
                open={fold.open}
                onToggle={fold.onToggle}
                names={{ show: 'shell.section.show', hide: 'shell.section.hide' }}
                values={{ title: fold.title }}
                controls={bodyId}
                disabled={false}
              />
            </Flex>
          ) : (
            actionSlot
          )}
        </Flex>
        {body}
      </section>
    </>
  )
}
