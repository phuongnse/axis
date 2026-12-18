import { CloseOutlined } from '@ant-design/icons'
import { Flex, Typography } from 'antd'
import { useRef, type ReactNode } from 'react'
import { ActionBar } from './ActionBar'
import { AxisButton } from './AxisButton'
import { ContentInsetContext } from './contentInsetContext'
import { PaneHeader } from './PaneHeader'
import { ResizeHandle } from './ResizeHandle'
import { ShellAside } from './shellAside'
import { scrollArea } from './scrollArea'
import { SectionHeadingLevel } from './sectionHeadingLevel'
import { useSidePanelWidth } from './sidePanelWidth'
import { useDesignTokens } from './themeMode'
import { useNarrowWidth } from './useNarrowWidth'

/** What a panel the person opens has: a close button named by `closeNameKey`. The process designer's step panel has none. */
type Closing =
  | { onClose?: undefined; closeNameKey?: undefined; closeTestId?: undefined }
  | { onClose: () => void; closeNameKey: string; closeTestId?: string }

/**
 * The one side panel frame of every page, drawn in the shell's right column with `ShellAside`, see
 * docs/reference/shell.md#layout. It is a titled panel that is not modal. Its handle is a `ResizeHandle` on its start
 * edge. It sets the width from `sidePanel` to half the window, and the browser keeps that width for every side panel,
 * see `useSidePanelWidth`. At narrow width the panel takes the window's width and has no handle, and it is as tall as its
 * content, so the page's frame scrolls it, see docs/reference/frontend.md#narrow-width.
 *
 * Above narrow width the panel is as tall as the column under the header and scrolls as one piece from its top, with its
 * scrollbar at its edge. Its head, the title and the close button, is held at the top of that scroll with a `borderSubtle`
 * rule under it, and `children` scroll under it. The title is the level-two heading of the page's outline, and the parts in
 * `children` are level-three headings, see docs/reference/shell.md#layout ('A side panel's title'). A `status`,
 * such as a `StatusTag`, shows beside the title, and a `line` shows under it in `textMuted`. `testId` marks the panel. With
 * `onClose` the panel has a close button named by `closeNameKey` and marked by `closeTestId`, and it counts as opened by the person, so it shows over a panel with no
 * close button, and opening it closes the other panels that have one, through its `onClose`, see
 * docs/reference/shell.md#layout. The close button stays on inside a read-only page's `ConfigProvider componentDisabled`,
 * so a person who may only read can always close the panel.
 *
 * `children` read `spacing-sm` as their content inset, so a section's rules run to the panel's edges, see
 * docs/reference/shell.md#layout, A side panel's parts. With `actions`, a bar of them is drawn after the body at the
 * panel's foot, see docs/reference/shell.md#layout, A side panel's actions. It is sticky at the bottom of the panel's own
 * scroll, so it stays in place while the body scrolls and stops before the scrollbar, as the head does, and its
 * actions end where the body's content ends. At narrow width the panel has no scroll of its own, so the bar sits at
 * the panel's end.
 *
 * `onEnded` is called when another panel that a person opened takes the column, so this panel is closed. It defaults to
 * `onClose`. A caller passes its own when closing by its close button needs to ask first, so that another panel ends this
 * one without asking, see docs/reference/shell.md#layout.
 */
export function SidePanel({
  id,
  title,
  status,
  line,
  testId,
  actions,
  onClose,
  onEnded,
  closeNameKey,
  closeTestId,
  children,
}: {
  id: string
  title: string
  status?: ReactNode
  line?: ReactNode
  testId: string
  /** Actions drawn in a bar at the panel's foot, the main action last. */
  actions?: ReactNode
  /** Called when another panel takes the column, instead of `onClose`. Only with `onClose`. */
  onEnded?: () => void
  children: ReactNode
} & Closing) {
  const { colour, spacing, type } = useDesignTokens()
  const { width, min, max, set } = useSidePanelWidth()
  const narrow = useNarrowWidth()
  const panel = useRef<HTMLElement>(null)

  return (
    <ShellAside closable={onClose !== undefined} onEnded={onEnded ?? onClose}>
      <div style={{ position: 'relative', ...(narrow ? {} : { flex: 1, minHeight: 0 }) }}>
        {!narrow && (
          <ResizeHandle
            nameKey="shell.sidePanel.resize"
            orientation="vertical"
            edge="start"
            value={width}
            min={min}
            max={max}
            onChange={set}
            region={panel}
          />
        )}
        {/* Above narrow width the panel is the scroll area, so its scrollbar stands at its edge, see docs/reference/actions-and-controls.md#scroll-areas. */}
        <aside
          ref={panel}
          id={id}
          data-testid={testId}
          aria-label={title}
          style={
            narrow
              ? { width: '100%' }
              : {
                  width,
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  ...scrollArea,
                  scrollbarGutter: 'stable',
                }
          }
        >
          <PaneHeader sticky inset={spacing.sm} height="auto">
            <Flex justify="space-between" align="center" gap={spacing.sm} style={{ flex: 1, minWidth: 0 }}>
              <Flex vertical style={{ minWidth: 0 }}>
                <Flex align="center" gap={spacing.sm}>
                  {/* Level two for the outline, at 18px and 26px, see docs/reference/shell.md#layout ('A side panel's title'). */}
                  <Typography.Title
                    level={2}
                    style={{
                      margin: 0,
                      fontSize: type.scale.panelTitle.fontSize,
                      lineHeight: `${type.scale.panelTitle.lineHeight}px`,
                      fontWeight: 600,
                    }}
                  >
                    {title}
                  </Typography.Title>
                  {status}
                </Flex>
                {line !== undefined && <Typography.Text style={{ color: colour.textMuted }}>{line}</Typography.Text>}
              </Flex>
              {onClose !== undefined && (
                <AxisButton
                  role="subtle"
                  nameKey={closeNameKey}
                  icon={<CloseOutlined />}
                  // Closing a panel changes nothing, so a read-only page's `componentDisabled` never turns it off.
                  disabled={false}
                  data-testid={closeTestId}
                  onClick={onClose}
                />
              )}
            </Flex>
          </PaneHeader>
          <div style={{ padding: spacing.sm }}>
            <ContentInsetContext.Provider value={spacing.sm}>
              <SectionHeadingLevel.Provider value={3}>{children}</SectionHeadingLevel.Provider>
            </ContentInsetContext.Provider>
          </div>
          {actions !== undefined && (
            <div style={narrow ? {} : { position: 'sticky', bottom: 0, marginTop: 'auto' }}>
              <ActionBar pane inset={spacing.sm} end={actions} data-testid={`${testId}-actions`} />
            </div>
          )}
        </aside>
      </div>
    </ShellAside>
  )
}
