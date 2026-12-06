import { Flex } from 'antd'
import type { CSSProperties, ReactNode } from 'react'
import { useDesignTokens } from './themeMode'
import { workspaceRowHeight } from './workspaceTabRow'

/**
 * What the row shows. With a `title` it is the title row of a pane of a workspace, such as the explorer's Files, or of a
 * block inside a pane, such as a process step: the title is a heading at the body size, a level-two heading by default and
 * a level-three one for a block inside a section, with an optional status `tag` beside it, and the pane's light `actions`
 * sit on the right. `id` names the heading, so that a section can point at it. With `children` instead, the children take
 * the title's place, such as a side panel's head or Studio's band, whose content the title mode does not draw.
 */
type Content =
  | {
      title: string
      tag?: ReactNode
      actions?: ReactNode
      level?: 2 | 3
      id?: string
      children?: undefined
    }
  | {
      children: ReactNode
      title?: undefined
      tag?: undefined
      actions?: undefined
      level?: undefined
      id?: undefined
    }

/**
 * The shared head of a region, see docs/reference/shared-widgets.md#which-widget. It takes the `inset` it is given,
 * `spacing-md` by default, as its side padding, and a `borderSubtle` rule under it, and it has no box of its own. Its
 * `height` is the workspace row's by default. `'auto'` makes the row as tall as its content, with the `inset` as padding
 * on every side. `sticky` holds the row at the top of the scroll it sits in, on `surface`. `bleed` takes the row out past
 * the padding of the region it sits in, by the `inset` it is given, see docs/reference/shell.md#layout.
 */
export function PaneHeader(
  props: Content & {
    inset?: number
    height?: number | 'auto'
    sticky?: boolean
    bleed?: boolean
    testId?: string
  },
) {
  const { inset, height, sticky = false, bleed = false, testId } = props
  const tokens = useDesignTokens()
  const { colour, spacing } = tokens
  const padding = inset ?? spacing.md
  const auto = height === 'auto'
  // A head or a band takes the physical shorthand, as jsdom drops logical properties, see workspaceTabRow. A title row
  // keeps its inline padding.
  const padded = sticky || bleed || auto
  const style: CSSProperties = {
    boxSizing: 'border-box',
    height: auto ? undefined : (height ?? workspaceRowHeight(tokens)),
    ...(padded ? { padding: auto ? `${padding}px` : `0 ${padding}px` } : { paddingInline: padding }),
    borderBottom: `1px solid ${colour.borderSubtle}`,
    ...(sticky ? { position: 'sticky', top: 0, zIndex: 5, background: colour.surface, flex: 'none' } : {}),
    ...(bleed ? { margin: `-${padding}px -${padding}px 0` } : {}),
  }
  return (
    <Flex align="center" justify="space-between" gap={spacing.xs} data-testid={testId} style={style}>
      {props.children ?? (
        <>
          <Flex align="center" gap={spacing.xs}>
            <Heading level={props.level} id={props.id}>
              {props.title}
            </Heading>
            {props.tag}
          </Flex>
          {props.actions}
        </>
      )}
    </Flex>
  )
}

function Heading({ level = 2, id, children }: { level?: 2 | 3; id?: string; children: ReactNode }) {
  const Tag = level === 2 ? 'h2' : 'h3'
  return (
    <Tag id={id} style={{ margin: 0, fontSize: 'inherit', fontWeight: 600, lineHeight: 'inherit' }}>
      {children}
    </Tag>
  )
}
