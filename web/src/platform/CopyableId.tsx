import { CheckOutlined, CopyOutlined } from '@ant-design/icons'
import { Flex, Typography } from 'antd'
import type { CSSProperties } from 'react'
import { AxisButton } from './AxisButton'
import { useCopy } from './useCopy'

const shownLength = 8

/**
 * The copy button that copies `value` and says Copied, see docs/reference/shared-widgets.md#which-widget. `CopyableId`
 * and `CopyableValue` both draw it. `nameSuffix` follows the accessible name only, so several buttons are told apart.
 */
export function CopyIconButton({
  value,
  nameSuffix,
  style,
}: {
  value: string
  nameSuffix?: string
  style?: CSSProperties
}) {
  const { copied, copy } = useCopy()
  return (
    <AxisButton
      role="subtle"
      nameKey="shell.copy.copy"
      nameSuffix={nameSuffix}
      style={style}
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
