import { Link } from 'react-router'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import { updatedColumns } from '../platform/updatedColumns'
import { studioPackageAddress } from '../platform/studioAddress'
import { useText } from '../platform/texts'
import { useStudioPackages, type PackageRow } from './useStudioPackages'

/**
 * The Packages view, `&view=packages`: the standard table of the application's extension packages, one row for each
 * folder under `packages/`, with its label, id, language and version. A package that has no file has no row, because
 * the list route lists files. The Label is a link that opens the package's workspace, `&package=<id>`. A language shows
 * as its name, such as TypeScript, and an unknown one as it is written. The list ends with Updated and Updated by, from the
 * package's newest file write, and a dash when no file has one. The table is a small table: it holds every row
 * and has no view controls, no header sort and no pager, see docs/reference/studio-packages.md#the-packages-entry.
 */
export function StudioPackages({ application, folderRevision }: { application: string; folderRevision: number }) {
  const t = useText()
  const state = useStudioPackages(application, folderRevision)
  const rows = state?.rows ?? []
  const languageText = (language: string | null) => {
    if (language === null) {
      return null
    }
    const key = `shell.studio.packages.language.${language}`
    const text = t(key)
    return text === key ? language : text
  }

  const columns: AxisColumn<PackageRow>[] = [
    {
      key: 'label',
      kind: 'freeText',
      title: t('shell.studio.packages.label'),
      render: (_value, row) => (
        <Link to={studioPackageAddress(application, row.id)} data-testid={`studio-package-${row.id}`}>
          {row.label}
        </Link>
      ),
    },
    {
      key: 'id',
      kind: 'freeText',
      title: t('shell.studio.id'),
      render: (_value, row) => row.id,
    },
    {
      key: 'language',
      kind: 'fixed',
      title: t('shell.studio.packages.language'),
      render: (_value, row) => languageText(row.language),
    },
    {
      key: 'version',
      kind: 'fixed',
      title: t('shell.studio.packages.version'),
      render: (_value, row) => row.version,
    },
    ...updatedColumns<PackageRow>(t, { updatedAt: (row) => row.updatedAt, updatedBy: (row) => row.updatedBy }),
  ]

  return (
    <AxisTable<PackageRow>
      testId="studio-packages"
      columns={columns}
      rowKey={(row) => row.id}
      dataSource={rows}
      loading={state === undefined}
      emptyText={t('shell.studio.packages.empty')}
      failure={
        state?.rows === null ? (
          <AxisAlert
            data-testid="studio-packages-load-error"
            kind="error"
            message={t('shell.studio.packages.failed')}
          />
        ) : undefined
      }
    />
  )
}
