import { Flex } from 'antd'
import { CopyIconButton } from './CopyableId'
import { useDesignTokens } from './themeMode'

/**
 * A whole value a person must copy, such as a runner's client ID or its one-time secret, see
 * docs/reference/shared-widgets.md#which-widget. It shows the full value as selectable text in the code font on a
 * subtle fill, with the copy button that `CopyableId` shares. `name` follows the button's accessible name, such as
 * "Copy Client ID".
 */
export function CopyableValue({ value, name }: { value: string; name: string }) {
  const { colour, radius, size, spacing, type } = useDesignTokens()
  return (
    <Flex
      align="flex-start"
      gap={spacing.sm}
      style={{
        padding: `${spacing.xs}px ${spacing.sm}px`,
        background: colour.fillSubtle,
        border: `1px solid ${colour.borderSubtle}`,
        borderRadius: radius.base,
      }}
    >
      <span
        style={{
          flex: 1,
          fontFamily: type.codeFontFamily,
          wordBreak: 'break-all',
          lineHeight: `${size.smallControl}px`,
        }}
      >
        {value}
      </span>
      <CopyIconButton value={value} nameSuffix={name} style={{ flexShrink: 0 }} />
    </Flex>
  )
}
