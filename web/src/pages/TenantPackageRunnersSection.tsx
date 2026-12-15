import { Flex, Form, Input, Modal, Typography } from 'antd'
import { useState } from 'react'
import { AxisAlert } from '../platform/AxisAlert'
import { reauthenticateUrl } from '../platform/api'
import { AxisButton } from '../platform/AxisButton'
import { AxisField } from '../platform/AxisField'
import { AxisForm } from '../platform/AxisForm'
import { AxisTable, type AxisColumn } from '../platform/AxisTable'
import { CopyableValue } from '../platform/CopyableValue'
import { DialogFooter } from '../platform/DialogFooter'
import { EventTime } from '../platform/EventTime'
import { FilledText } from '../platform/FilledText'
import { assignLocation } from '../platform/navigation'
import { MessageBlock, SectionPart } from '../platform/SectionParts'
import { TermList } from '../platform/TermList'
import type { TenantAnswer } from '../platform/tenantRead'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { updatedColumns } from '../platform/updatedColumns'
import {
  createPackageRunner,
  fetchPackageRunners,
  revokePackageRunner,
  type CreatedPackageRunner,
  type PackageRunner,
} from '../platform/tenantPackageRunners'

const nameLength = 100

/**
 * The "Package runners" section of the users page, where an administrator adds a customer-hosted runner, sees the
 * tenant's runners and revokes one, see docs/reference/platform-pages.md#package-runners. The page reads
 * `GET /api/tenant/package-runners` once and mounts the section with that answer, for `200` or a failure and not for a
 * `403` or `404`, see docs/reference/platform-pages.md#users-page. A failed answer shows the heading and the load error,
 * with no Add runner. A failed reload after a write keeps the list it had, so the one-time secret dialog is never
 * unmounted.
 */
export function TenantPackageRunnersSection({
  initial,
  onSaved,
}: {
  initial: TenantAnswer<PackageRunner[]>
  onSaved?: (runners: PackageRunner[]) => void
}) {
  const t = useText()
  const [runners, setRunners] = useState<PackageRunner[] | null>(initial.kind === 'ok' ? initial.value : null)
  const [adding, setAdding] = useState(false)
  const [revoking, setRevoking] = useState<PackageRunner | null>(null)

  /** Reads the list again. Only an answer replaces the list, so a failed read never clears it. */
  async function reload() {
    try {
      const answer = await fetchPackageRunners()
      if (answer.kind === 'ok') {
        setRunners(answer.value)
        onSaved?.(answer.value)
      }
    } catch (error: unknown) {
      console.warn('Reloading the package runners failed', error)
    }
  }

  if (!runners) {
    return (
      <SectionPart
        testName="tenant-package-runners"
        heading={{ title: t('shell.users.packageRunners.title'), line: t('shell.users.packageRunners.line') }}
        message={
          <AxisAlert
            data-testid="tenant-package-runners-load-failed"
            kind="error"
            message={t('shell.users.packageRunners.loadFailed')}
          />
        }
      />
    )
  }

  const columns: AxisColumn<PackageRunner>[] = [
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
          <Flex vertical>
            {runner.packages.map((item) => (
              <span key={`${item.id}@${item.version}`}>
                {item.id} <Typography.Text type="secondary">{item.version}</Typography.Text>
              </span>
            ))}
          </Flex>
        ),
    },
    {
      key: 'lastCall',
      kind: 'fixed',
      title: t('shell.users.packageRunners.lastCall'),
      render: (_value, runner) => (runner.lastCallAt ? <EventTime value={runner.lastCallAt} /> : null),
    },
    ...updatedColumns<PackageRunner>(t, {
      updatedAt: (runner) => runner.updatedAt,
      updatedBy: (runner) => runner.updatedBy,
    }),
  ]

  return (
    <SectionPart
      testName="tenant-package-runners"
      heading={{ title: t('shell.users.packageRunners.title'), line: t('shell.users.packageRunners.line') }}
      action={
        <AxisButton role="main" data-testid="tenant-package-runners-add" onClick={() => setAdding(true)}>
          {t('shell.users.packageRunners.add')}
        </AxisButton>
      }
    >
      <AxisTable<PackageRunner>
        rowKey={(runner) => runner.id}
        dataSource={runners}
        columns={columns}
        emptyText={t('shell.users.packageRunners.empty')}
        rowActions={{
          configured: 1,
          actions: (runner) => [
            {
              key: 'revoke',
              labelKey: 'shell.users.packageRunners.revoke',
              meaning: 'revoke',
              attributes: { 'data-testid': 'tenant-package-runner-revoke' },
              onClick: () => setRevoking(runner),
            },
          ],
        }}
      />
      {adding && <AddPackageRunnerDialog onCreated={() => void reload()} onClose={() => setAdding(false)} />}
      {revoking && (
        <RevokePackageRunnerDialog
          runner={revoking}
          onRevoked={() => {
            setRevoking(null)
            void reload()
          }}
          onCancel={() => setRevoking(null)}
        />
      )}
    </SectionPart>
  )
}

/**
 * The dialog that adds a runner, see docs/reference/platform-pages.md#package-runners. It asks for a name, and on `201`
 * it becomes "Package runner added" in place and shows the client ID and the one-time secret. An outside click cannot
 * close it then. It renders only while open, so closing it removes the secret from the page. A `403` that asks for a
 * fresh sign-in offers Sign in again, and any other refusal shows an error in the form.
 */
function AddPackageRunnerDialog({ onCreated, onClose }: { onCreated: () => void; onClose: () => void }) {
  const t = useText()
  const { size } = useDesignTokens()
  const [form] = Form.useForm<{ name: string }>()
  const [created, setCreated] = useState<CreatedPackageRunner | null>(null)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<'signInAgain' | 'failed' | null>(null)

  async function create(name: string) {
    setSending(true)
    setError(null)
    try {
      const result = await createPackageRunner(name.trim())
      if (result.kind === 'ok') {
        setCreated(result.runner)
        onCreated()
      } else {
        setError(result.kind === 'signInAgain' ? 'signInAgain' : 'failed')
      }
    } catch (failure: unknown) {
      console.warn('Adding a package runner failed', failure)
      setError('failed')
    } finally {
      setSending(false)
    }
  }

  return (
    <Modal
      open
      data-testid="tenant-package-runners-dialog"
      width={size.dialog.medium}
      title={t(created ? 'shell.users.packageRunners.addedTitle' : 'shell.users.packageRunners.addTitle')}
      mask={{ closable: !created }}
      onCancel={onClose}
      footer={
        created ? (
          <AxisButton role="secondary" onClick={onClose}>
            {t('shell.users.packageRunners.close')}
          </AxisButton>
        ) : (
          <DialogFooter
            finishText={t('shell.users.packageRunners.create')}
            cancelText={t('shell.users.roles.cancel')}
            finishing={sending}
            finishTestId="tenant-package-runners-create"
            onFinish={() => form.submit()}
            onCancel={onClose}
          />
        )
      }
    >
      {created ? (
        <Flex vertical gap="middle">
          <AxisAlert kind="warning" message={t('shell.users.packageRunners.copyNow')} />
          <Typography.Text>{t('shell.users.packageRunners.nextStep')}</Typography.Text>
          <TermList
            terms={[
              {
                key: 'clientId',
                term: t('shell.users.packageRunners.clientId'),
                value: <CopyableValue value={created.clientId} name={t('shell.users.packageRunners.clientId')} />,
              },
              {
                key: 'clientSecret',
                term: t('shell.users.packageRunners.clientSecret'),
                value: (
                  <CopyableValue value={created.clientSecret} name={t('shell.users.packageRunners.clientSecret')} />
                ),
              },
            ]}
          />
        </Flex>
      ) : (
        <AxisForm
          form={form}
          name="packageRunner"
          initialValues={{ name: '' }}
          onFinish={({ name }) => void create(name)}
          message={
            error === 'signInAgain' ? (
              <AxisAlert
                data-testid="tenant-package-runners-error"
                kind="error"
                message={t('shell.users.packageRunners.signInAgainNeeded')}
                action={
                  <AxisButton
                    role="secondary"
                    size="small"
                    onClick={() => assignLocation(reauthenticateUrl('/users?section=ai-and-packages'))}
                  >
                    {t('shell.users.packageRunners.signInAgain')}
                  </AxisButton>
                }
              />
            ) : (
              error && (
                <AxisAlert
                  data-testid="tenant-package-runners-error"
                  kind="error"
                  message={t('shell.users.packageRunners.createFailed')}
                />
              )
            )
          }
        >
          <AxisField
            name="name"
            label={t('shell.users.packageRunners.name')}
            help={t('shell.users.packageRunners.nameHelp')}
            requiredMessage={t('shell.users.packageRunners.nameRequired')}
            rules={[{ max: nameLength, message: t('shell.users.packageRunners.nameTooLong') }]}
          >
            <Input
              maxLength={nameLength}
              // The browser also submits a form with one text box on Enter, so this stops it from adding twice.
              onPressEnter={(event) => {
                event.preventDefault()
                form.submit()
              }}
            />
          </AxisField>
        </AxisForm>
      )}
    </Modal>
  )
}

/**
 * The confirmation that revokes a runner, see docs/reference/platform-pages.md#package-runners. Only its Revoke sends
 * the request. On `204` it calls `onRevoked`. On `502` or any other failure it stays open and shows an error, and the
 * list is not read again: the server has stored the revoke on `502`, so Revoke again finishes it.
 */
function RevokePackageRunnerDialog({
  runner,
  onRevoked,
  onCancel,
}: {
  runner: PackageRunner
  onRevoked: () => void
  onCancel: () => void
}) {
  const t = useText()
  const { size } = useDesignTokens()
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<'revokeNotFinished' | 'revokeFailed' | null>(null)

  async function revoke() {
    setBusy(true)
    setNotice(null)
    try {
      const result = await revokePackageRunner(runner.id)
      if (result === 'ok') {
        onRevoked()
      } else {
        setNotice(result === 'notFinished' ? 'revokeNotFinished' : 'revokeFailed')
      }
    } catch (error: unknown) {
      console.warn('Revoking the package runner failed', error)
      setNotice('revokeFailed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      data-testid="tenant-package-runner-revoke-dialog"
      width={size.dialog.small}
      title={t('shell.users.packageRunners.revokeTitle')}
      onCancel={onCancel}
      footer={
        <DialogFooter
          destructive
          finishText={t('shell.users.packageRunners.revoke')}
          cancelText={t('shell.users.roles.cancel')}
          finishing={busy}
          finishTestId="tenant-package-runner-revoke-finish"
          onFinish={() => void revoke()}
          onCancel={onCancel}
        />
      }
    >
      <MessageBlock>
        {notice && (
          <AxisAlert
            data-testid="tenant-package-runner-revoke-error"
            kind="error"
            message={t(`shell.users.packageRunners.${notice}`)}
          />
        )}
      </MessageBlock>
      <FilledText
        text={t('shell.users.packageRunners.revokeEffect')}
        parts={{ name: <strong>{runner.name}</strong> }}
      />
    </Modal>
  )
}
