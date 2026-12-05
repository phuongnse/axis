import { Flex, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { AxisButton } from '../platform/AxisButton'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import { EventTime } from '../platform/EventTime'
import { SectionPart } from '../platform/SectionParts'
import { fetchTenantPackageRunners, type TenantPackageRunner } from '../platform/tenantPackageRunners'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { useEmptyStyle } from '../platform/useEmptyStyle'

/**
 * Proposed: The "Package runners" section of the users page, below Application packages, see #3979 and
 * docs/reference/platform-pages.md#package-runners. It renders nothing unless `GET /api/tenant/package-runners`
 * answers `200`, so it stays hidden from a non-administrator and for a tenant with no directory row, no users client
 * or a preview tenant.
 */
export function TenantPackageRunnersSection() {
  const t = useText()
  const { spacing } = useDesignTokens()
  const emptyStyle = useEmptyStyle()
  const [runners, setRunners] = useState<TenantPackageRunner[] | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchTenantPackageRunners(controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) {
          setRunners(answer)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the package runners failed', error)
        }
      },
    )
    return () => controller.abort()
  }, [])

  if (!runners) {
    return null
  }

  // Proposed: Name, Packages (id in code font with muted version, or EmptyDash when none) and Last call
  // (EventTime, or muted italic Never before the first call), with Revoke as the one icon row action.
  const columns: AxisColumn<TenantPackageRunner>[] = [
    {
      key: 'name',
      kind: 'freeText',
      title: t('shell.users.packageRunners.name'),
      render: (_value, runner) => runner.name,
    },
    {
      key: 'packages',
      kind: 'freeText',
      title: t('shell.users.packageRunners.packages'),
      render: (_value, runner) =>
        runner.packages.length === 0 ? null : (
          <Flex vertical gap={spacing.xs}>
            {runner.packages.map((pkg) => (
              <span key={`${pkg.id}@${pkg.version}`}>
                <Typography.Text code>{pkg.id}</Typography.Text>{' '}
                <Typography.Text type="secondary">{pkg.version}</Typography.Text>
              </span>
            ))}
          </Flex>
        ),
    },
    {
      key: 'lastCallAt',
      kind: 'fixed',
      title: t('shell.users.packageRunners.lastCall'),
      render: (_value, runner) =>
        runner.lastCallAt ? (
          <EventTime value={runner.lastCallAt} />
        ) : (
          <span style={emptyStyle}>{t('shell.users.packageRunners.never')}</span>
        ),
    },
  ]

  return (
    <SectionPart
      testName="tenant-package-runners"
      heading={{
        title: t('shell.users.packageRunners.title'),
        line: t('shell.users.packageRunners.line'),
      }}
    >
      {/* Proposed: small table with no view controls, Add runner… as the table toolbar's main action. */}
      <AxisTable<TenantPackageRunner>
        testId="tenant-package-runners-list"
        rowKey={(runner) => runner.id}
        dataSource={runners}
        emptyText={t('shell.users.packageRunners.empty')}
        toolbar={{
          main: (
            <AxisButton role="main" onClick={() => {}}>
              {t('shell.users.packageRunners.add')}
            </AxisButton>
          ),
        }}
        columns={columns}
        rowActions={{
          configured: 1,
          actions: () => [
            {
              key: 'revoke',
              labelKey: 'shell.users.packageRunners.revoke',
              meaning: 'revoke',
              onClick: () => {},
            },
          ],
        }}
      />
    </SectionPart>
  )
}
