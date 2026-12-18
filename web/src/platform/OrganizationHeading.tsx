import { Flex, Typography } from 'antd'
import { SiteMark } from './SiteMark'
import { useDesignTokens } from './themeMode'

/** The name shown when the realm has no display name. */
export const defaultOrganizationName = 'Axis'

/** The organization's 32 px mark and name, above the card of a sign-in page. No name means Axis. */
export function OrganizationHeading({ name }: { name?: string }) {
  const { spacing, type } = useDesignTokens()
  const shown = name || defaultOrganizationName
  return (
    <Flex align="center" gap={spacing.xs} data-testid="organization-heading">
      <SiteMark title={shown} size={32} />
      <Typography.Text strong style={{ fontSize: type.scale.pageHeading.fontSize }}>
        {shown}
      </Typography.Text>
    </Flex>
  )
}
