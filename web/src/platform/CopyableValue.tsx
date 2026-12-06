import { Flex, Typography } from 'antd'
import { CopyIconButton } from './CopyableId'
import { useDesignTokens } from './themeMode'

/**
 * Proposed: A full selectable value in the code font, such as a one-time secret or a client ID, with a Copy button
 * beside it that copies the whole value and says Copied, see #3979 and docs/reference/shared-widgets.md#which-widget.
 * Unlike `CopyableId`, it shows the entire value without truncating it.
 */
export function CopyableValue({
  label,
  value,
  testId,
}: {
  /** Names the value for assistive technology on the copy button (appended to Copy as `nameSuffix`). */
  label: string
  value: string
  testId?: string
}) {
  const { colour, radius, size, spacing, type } = useDesignTokens()

  return (
    <Flex
      align="flex-start"
      justify="space-between"
      gap={spacing.xs}
      data-testid={testId}
      style={{
        background: colour.fillSubtle,
        border: `1px solid ${colour.borderSubtle}`,
        borderRadius: radius.base,
        padding: `${spacing.xs}px ${spacing.sm}px`,
      }}
    >
      <Typography.Text
        style={{
          fontFamily: type.codeFontFamily,
          wordBreak: 'break-all',
          lineHeight: `${size.smallControl}px`,
          minWidth: 0,
        }}
      >
        {value}
      </Typography.Text>
      <span style={{ flexShrink: 0 }}>
        <CopyIconButton value={value} nameSuffix={label} size="small" />
      </span>
    </Flex>
  )
}
