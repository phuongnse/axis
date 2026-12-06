import { CloseOutlined } from '@ant-design/icons'
import { Flex, Typography } from 'antd'
import { useRef, type ReactNode } from 'react'
import { AxisButton } from './AxisButton'
import { PaneHeader } from './PaneHeader'
import { ResizeHandle } from './ResizeHandle'
import { ShellAside } from './shellAside'
import { scrollArea } from './scrollArea'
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
 * rule under it, and `children` scroll under it. A `status`, such as a `StatusTag`, shows beside the title, and a `line`
 * shows under it in `textMuted`. `testId` marks the panel. With `onClose` the panel has a close button named by
 * `closeNameKey` and marked by `closeTestId`, and it counts as opened by the person, so it shows over a panel with no
 * close button.
 */
export function SidePanel({
  id,
  title,
  status,
  line,
  testId,
  onClose,
  closeNameKey,
  closeTestId,
  children,
}: {
  id: string
  title: string
  status?: ReactNode
  line?: ReactNode
  testId: string
  children: ReactNode
} & Closing) {
  const { colour, spacing } = useDesignTokens()
  const { width, min, max, set } = useSidePanelWidth()
  const narrow = useNarrowWidth()
  const panel = useRef<HTMLElement>(null)

  return (
    <ShellAside closable={onClose !== undefined}>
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
                  <Typography.Title level={5} style={{ margin: 0 }}>
                    {title}
                  </Typography.Title>
                  {status}
                </Flex>
                {line !== undefined && <span style={{ color: colour.textMuted }}>{line}</span>}
              </Flex>
              {onClose !== undefined && (
                <AxisButton
                  role="subtle"
                  nameKey={closeNameKey}
                  icon={<CloseOutlined />}
                  data-testid={closeTestId}
                  onClick={onClose}
                />
              )}
            </Flex>
          </PaneHeader>
          <div style={{ padding: spacing.sm }}>{children}</div>
        </aside>
      </div>
    </ShellAside>
  )
}
