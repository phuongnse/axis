import { Flex, Typography } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { useEffect, useMemo, useState } from 'react'
import { fetchAboutVersion } from '../platform/about'
import { fillText } from '../platform/fillText'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import {
  axisLicenceUrl,
  fetchLicences,
  licenceUrl,
  sourceUrl,
  type LicencePackage,
  type Licences,
} from '../platform/licences'
import { PageLayout } from '../platform/PageLayout'
import { SectionPart, SectionParts } from '../platform/SectionParts'
import { tablePageSizes } from '../platform/tableQuery'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { useTableView } from '../platform/useTableView'

/**
 * The open source licences page, open without signing in. It names Axis's licence and links its text and Axis's source, which
 * points at the commit when the server's version names one.
 * Proposed: both npm and NuGet package lists are growing tables with full view controls (Search, Filter, Columns, Sort
 * and Paging) kept in the address under `npm.` and `nuget.`, replacing the separate page-level search box, see #5698.
 */
export function LicencesPage() {
  const t = useText()
  const { colour } = useDesignTokens()
  const [licences, setLicences] = useState<Licences>()
  const [version, setVersion] = useState<string | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const aboutVersion = fetchAboutVersion(controller.signal).catch((error: unknown) => {
      console.warn('Loading the server version failed', error)
      return null
    })
    Promise.all([fetchLicences(controller.signal), aboutVersion]).then(
      ([loaded, loadedVersion]) => {
        setLicences(loaded)
        setVersion(loadedVersion)
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the licences failed', error)
          setLoadFailed(true)
        }
      },
    )
    return () => controller.abort()
  }, [])

  return (
    <PageLayout title={t('shell.licences.title')} band>
      <Typography.Paragraph>{t('shell.licences.axis')}</Typography.Paragraph>
      <Flex gap="middle" wrap>
        <a href={axisLicenceUrl} target="_blank" rel="noreferrer">
          {t('shell.licences.licenceText')}
        </a>
        <a href={sourceUrl(version)} target="_blank" rel="noreferrer">
          {t('shell.licences.source')}
        </a>
        {version !== null && (
          <Typography.Text data-testid="licences-server-version" style={{ color: colour.textMuted }}>
            {fillText(t('shell.licences.serverVersion'), { version })}
          </Typography.Text>
        )}
      </Flex>
      {loadFailed && <AxisAlert data-testid="licences-error" kind="error" message={t('shell.licences.loadFailed')} />}
      {licences && (
        <SectionParts>
          <PackageList
            title={t('shell.licences.npm')}
            entries={licences.npm}
            withVersions={hasVersions(licences.npm)}
            prefix="npm."
            testName="licences-npm"
          />
          <PackageList
            title={t('shell.licences.nuget')}
            entries={licences.nuget}
            withVersions={hasVersions(licences.nuget)}
            prefix="nuget."
            testName="licences-nuget"
          />
        </SectionParts>
      )}
    </PageLayout>
  )
}

/** Whether the packages carry versions. It looks at the whole list, so a search with no match keeps the column. */
function hasVersions(packages: LicencePackage[]): boolean {
  return packages.some((entry) => entry.version !== undefined)
}

function PackageList({
  title,
  entries,
  withVersions,
  prefix,
  testName,
}: {
  title: string
  entries: LicencePackage[]
  withVersions: boolean
  prefix: string
  testName: string
}) {
  const t = useText()
  const fields = useMemo(
    () => [
      { name: 'name', type: 'text' as const },
      ...(withVersions ? [{ name: 'version', type: 'text' as const }] : []),
      { name: 'licence', type: 'text' as const },
    ],
    [withVersions],
  )
  const { view, setView } = useTableView(fields, { prefix })
  const columns: AxisColumn<LicencePackage>[] = [
    {
      key: 'name',
      kind: 'freeText',
      title: t('shell.licences.package'),
      dataIndex: 'name',
      searchText: (entry) => entry.name,
      sortValue: (entry) => entry.name,
      filter: { kind: 'text', value: (entry) => entry.name },
    },
    ...(withVersions
      ? [
          {
            key: 'version',
            kind: 'fixed' as const,
            title: t('shell.licences.version'),
            dataIndex: 'version',
            searchText: (entry: LicencePackage) => entry.version ?? '',
            sortValue: (entry: LicencePackage) => entry.version ?? null,
            filter: { kind: 'text' as const, value: (entry: LicencePackage) => entry.version ?? null },
          },
        ]
      : []),
    {
      key: 'licence',
      kind: 'freeText',
      title: t('shell.licences.licence'),
      searchText: (entry) => entry.licence,
      sortValue: (entry) => entry.licence,
      render: (_value, entry) => {
        const url = licenceUrl(entry.licence)
        return url ? (
          <a href={url} target="_blank" rel="noreferrer">
            {entry.licence}
          </a>
        ) : (
          entry.licence
        )
      },
      filter: { kind: 'text', value: (entry) => entry.licence },
    },
  ]
  return (
    <SectionPart testName={testName} heading={{ title }}>
      <AxisTable<LicencePackage>
        rowKey={(entry) => `${entry.name}/${entry.version ?? ''}/${entry.licence}`}
        view={{ query: view, onChange: setView, pageSizes: tablePageSizes() }}
        dataSource={entries}
        emptyText={t('shell.licences.empty')}
        columns={columns}
      />
    </SectionPart>
  )
}
