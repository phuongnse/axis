import { CheckOutlined } from '@ant-design/icons'
import { Tooltip, Typography } from 'antd'
import type { CSSProperties, ReactElement, ReactNode } from 'react'
import { FocusRingStyle } from './FocusRingStyle'
import { useDesignTokens } from './themeMode'
import { visuallyHidden } from './visuallyHidden'

const numbersFrom = 7
const titleWidth = 160
const circleSize = 24

/**
 * The steps of a wizard in a row, or in a column with `vertical`: a numbered circle and a title for each, with a line to
 * the next. A finished step shows a check mark in place of its number. From seven steps, only the current title shows,
 * and the other steps show their number, or a check mark when finished, with the title on hover, on focus and to
 * assistive technology. The current step is marked with `aria-current`, and a row wraps when it does not fit. The bar
 * keeps no space around itself, see docs/reference/shared-widgets.md#the-rule.
 *
 * With `onPick`, each step is a button with no fill that calls `onPick` with the step's index, and the focus ring shows
 * for the keyboard. The button adds no `aria-current`, so the bar keeps the one it has. `entry` wraps each step's button,
 * or its plain title, inside the step's item, so a caller can add a drop target or a mark around it.
 */
export function StepsBar({
  titles,
  current = -1,
  vertical = false,
  onPick,
  entry,
}: {
  titles: string[]
  /** The index of the step that stands now, and the steps before it are finished. */
  current?: number
  vertical?: boolean
  /** Makes each step a button that calls this with the step's index. */
  onPick?: (index: number) => void
  /** Wraps the content of the step at `index`, its button or its plain title, inside the step's item. */
  entry?: (index: number, content: ReactNode) => ReactNode
}) {
  const { colour, spacing, type } = useDesignTokens()
  const numbered = titles.length >= numbersFrom
  const connector: CSSProperties = vertical
    ? {
        display: 'block',
        flex: 'none',
        width: 1,
        height: spacing.sm,
        marginBlock: spacing.xs,
        marginInlineStart: (circleSize - 1) / 2,
        background: colour.border,
      }
    : {
        display: 'inline-block',
        flex: 'none',
        width: 48,
        height: 1,
        marginInline: spacing.xs,
        background: colour.border,
      }
  return (
    <>
      {onPick && <FocusRingStyle selector="[data-step-pick]:focus-visible" />}
      <ol
        data-testid="steps-bar"
        style={{
          display: 'flex',
          flexDirection: vertical ? 'column' : 'row',
          flexWrap: vertical ? 'nowrap' : 'wrap',
          alignItems: vertical ? 'flex-start' : 'center',
          maxWidth: '100%',
          listStyle: 'none',
          margin: 0,
          padding: 0,
        }}
      >
        {titles.map((title, index) => {
          const isCurrent = index === current
          const finished = index < current
          const outline = finished ? colour.primaryText : colour.textMuted
          const mark = finished ? <CheckOutlined aria-hidden /> : index + 1
          const circle: CSSProperties = {
            position: 'relative',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flex: 'none',
            width: circleSize,
            height: circleSize,
            borderRadius: '50%',
            border: isCurrent ? 'none' : `1px solid ${outline}`,
            background: isCurrent ? colour.primary : 'transparent',
            color: isCurrent ? colour.onPrimary : outline,
            fontSize: type.scale.caption.fontSize,
            lineHeight: 1,
          }
          const numberOnly = numbered && !isCurrent
          // A step with a button is focused on the button, so its number is not a Tab stop of its own.
          const badge = numberOnly ? (
            <span style={circle} tabIndex={onPick ? undefined : 0}>
              <span aria-hidden>{mark}</span>
              <span style={visuallyHidden}>{title}</span>
            </span>
          ) : (
            <span aria-hidden style={circle}>
              {mark}
            </span>
          )
          const tooltip = (node: ReactElement) =>
            numberOnly ? (
              <Tooltip title={title} trigger={['hover', 'focus']}>
                {node}
              </Tooltip>
            ) : (
              node
            )
          const label = (
            <span style={{ display: 'flex', alignItems: 'center' }}>
              {onPick ? badge : tooltip(badge)}
              {!numberOnly && (
                <Typography.Text
                  ellipsis={{ tooltip: title }}
                  style={{
                    maxWidth: titleWidth,
                    marginInlineStart: spacing.xs,
                    color: isCurrent ? colour.primaryText : colour.textMuted,
                    fontWeight: isCurrent ? 500 : 400,
                  }}
                >
                  {title}
                </Typography.Text>
              )}
            </span>
          )
          const pickable = onPick
            ? tooltip(
                <button
                  type="button"
                  data-step-pick
                  onClick={() => onPick(index)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    padding: 0,
                    border: 0,
                    background: 'none',
                    font: 'inherit',
                    color: 'inherit',
                    cursor: 'pointer',
                  }}
                >
                  {label}
                </button>,
              )
            : label
          return (
            <li
              key={index}
              aria-current={isCurrent ? 'step' : undefined}
              style={{
                display: 'flex',
                flexDirection: vertical ? 'column' : 'row',
                alignItems: vertical ? 'flex-start' : 'center',
                flex: 'none',
              }}
            >
              {entry ? entry(index, pickable) : pickable}
              {index < titles.length - 1 && <span aria-hidden style={connector} />}
            </li>
          )
        })}
      </ol>
    </>
  )
}
