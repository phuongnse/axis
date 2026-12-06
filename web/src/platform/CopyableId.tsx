import { CheckOutlined, CopyOutlined } from '@ant-design/icons'
import { Flex, Typography } from 'antd'
import { AxisButton } from './AxisButton'
import { useCopy } from './useCopy'

const shownLength = 8

/**
 * The shared copy icon button used by `CopyableId` and `CopyableValue`, wired to `useCopy` with Axis's Copy and
 * Copied tooltips, see docs/reference/shared-widgets.md#which-widget.
 */
export function CopyIconButton({
  value,
  nameSuffix,
  size,
}: {
  value: string
  nameSuffix?: string
  size?: 'small' | 'middle' | 'large'
}) {
  const { copied, copy } = useCopy()
  return (
    <AxisButton
      role="subtle"
      size={size}
      nameKey="shell.copy.copy"
      nameSuffix={nameSuffix}
      doneKey={copied ? 'shell.copy.copied' : undefined}
      icon={copied ? <CheckOutlined /> : <CopyOutlined />}
      onClick={() => void copy(value)}
    />
  )
}

/**
 * An id as its first 8 characters in the code font, with a copy button that copies the whole id and says Copied,
 * see docs/reference/frontend.md#shown-values.
 */
export function CopyableId({ id }: { id: string }) {
  return (
    <Flex component="span" align="center" gap="small" style={{ display: 'inline-flex' }}>
      <Typography.Text code>{id.slice(0, shownLength)}</Typography.Text>
      <CopyIconButton value={id} />
    </Flex>
  )
}
