import { useState } from 'react'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import type { CellHostRequestState } from '../platform/cell'
import { HostRequestDialog } from '../platform/HostRequestDialog'
import { HostRequestTable } from '../platform/HostRequestTable'
import { SectionPart } from '../platform/SectionParts'
import { fetchTenantHosts, requestTenantHost } from '../platform/tenantHosts'
import type { TenantAnswer } from '../platform/tenantRead'
import { useText } from '../platform/texts'
import { usePlatform } from './context'

/**
 * The Custom hosts part of the users page for an administrator in a cell tenant, with its line and Add a host… as its main
 * action on the heading row, see docs/reference/platform-pages.md#export-data-and-usage. The page reads
 * `GET /api/tenant/hosts` once and mounts the part with that answer, for `200` or a failure and not for a `403` or `404`,
 * see docs/reference/platform-pages.md#users-page. A failed answer shows the load error under the heading, with no Add a
 * host. A list read again goes to the page through `onSaved`, so the view shows it when the administrator leaves it and comes
 * back. Add a host opens the shared dialog, and once a host is requested the section loads its list again, so the new host
 * shows as pending. A failed reload keeps the list on screen.
 */
export function TenantHostsSection({
  initial,
  onSaved,
}: {
  initial: TenantAnswer<CellHostRequestState[]>
  onSaved?: (hosts: CellHostRequestState[]) => void
}) {
  const t = useText()
  const { locale } = usePlatform().current
  const [hosts, setHosts] = useState<CellHostRequestState[] | null>(initial.kind === 'ok' ? initial.value : null)
  const [adding, setAdding] = useState(false)

  /** Reads the list again. Only an answer replaces the list, so a failed read never clears it. */
  async function reload() {
    try {
      const answer = await fetchTenantHosts()
      if (answer.kind === 'ok') {
        setHosts(answer.value)
        onSaved?.(answer.value)
      }
    } catch (error: unknown) {
      console.warn('Reloading the hosts failed', error)
    }
  }

  if (!hosts) {
    return (
      <SectionPart
        testName="tenant-hosts"
        heading={{ title: t('shell.users.hosts.sectionTitle'), line: t('shell.users.hosts.line') }}
        message={
          <AxisAlert data-testid="tenant-hosts-load-failed" kind="error" message={t('shell.users.hosts.loadFailed')} />
        }
      />
    )
  }

  function refusal({ status }: { status: number }) {
    const key = { 400: 'invalid', 409: 'taken' }[status as 400 | 409] ?? 'refused'
    return t(`shell.users.hosts.${key}`)
  }

  return (
    <SectionPart
      testName="tenant-hosts"
      heading={{ title: t('shell.users.hosts.sectionTitle'), line: t('shell.users.hosts.line') }}
      action={
        <AxisButton role="main" onClick={() => setAdding(true)}>
          {t('shell.users.hosts.addHost')}
        </AxisButton>
      }
    >
      <HostRequestTable requests={hosts} texts="shell.users.hosts" locale={locale} testId="tenant-hosts" />
      {adding && (
        <HostRequestDialog
          texts="shell.users.hosts"
          title={t('shell.users.hosts.addHostTitle')}
          locale={locale}
          testId="tenant-hosts"
          request={requestTenantHost}
          refusal={refusal}
          onAdded={() => void reload()}
          onClose={() => setAdding(false)}
        />
      )}
    </SectionPart>
  )
}
