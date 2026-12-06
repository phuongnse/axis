import { Flex, Form, Input, Modal, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { reauthenticateUrl } from '../platform/api'
import { AxisAlert } from '../platform/AxisAlert'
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
import {
  createTenantPackageRunner,
  fetchTenantPackageRunners,
  revokeTenantPackageRunner,
  type CreatedPackageRunner,
  type TenantPackageRunner,
} from '../platform/tenantPackageRunners'
import { TermList } from '../platform/TermList'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'

/** The longest name `POST /api/tenant/package-runners` accepts, see `src/Axis.Server/Cell/TenantPackageRunnersEndpoints.cs`. */
const maxRunnerNameLength = 100

/**
 * The "Package runners" section of the users page, below Application packages, see #3979 and
 * docs/reference/platform-pages.md#package-runners. It renders nothing unless `GET /api/tenant/package-runners`
 * answers `200`, so it stays hidden from a non-administrator and for a tenant with no directory row, no users client
 * or a preview tenant.
 */
export function TenantPackageRunnersSection() {
  const t = useText()
  const [runners, setRunners] = useState<TenantPackageRunner[] | null>(null)
  const [reload, setReload] = useState(0)
  const [adding, setAdding] = useState(false)
  const [revoking, setRevoking] = useState<TenantPackageRunner | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchTenantPackageRunners(controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted && (answer !== null || reload === 0)) {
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
  }, [reload])

  if (!runners) {
    return null
  }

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
          <Flex vertical>
            {runner.packages.map((pkg) => (
              <span key={`${pkg.id}@${pkg.version}`}>
                {pkg.id} <Typography.Text type="secondary">{pkg.version}</Typography.Text>
              </span>
            ))}
          </Flex>
        ),
    },
    {
      key: 'lastCallAt',
      kind: 'fixed',
      title: t('shell.users.packageRunners.lastCall'),
      render: (_value, runner) => (runner.lastCallAt ? <EventTime value={runner.lastCallAt} /> : null),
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
      <AxisTable<TenantPackageRunner>
        testId="tenant-package-runners-list"
        rowKey={(runner) => runner.id}
        dataSource={runners}
        emptyText={t('shell.users.packageRunners.empty')}
        toolbar={{
          main: (
            <AxisButton role="main" data-testid="tenant-package-runners-add" onClick={() => setAdding(true)}>
              {t('shell.users.packageRunners.add')}
            </AxisButton>
          ),
        }}
        columns={columns}
        rowActions={{
          configured: 1,
          actions: (runner) => [
            {
              key: 'revoke',
              labelKey: 'shell.users.packageRunners.revoke',
              meaning: 'revoke',
              attributes: { 'data-testid': 'package-runner-revoke' },
              onClick: () => setRevoking(runner),
            },
          ],
        }}
      />
      {adding && (
        <AddPackageRunnerDialog onAdded={() => setReload((count) => count + 1)} onClose={() => setAdding(false)} />
      )}
      {revoking && (
        <RevokePackageRunnerDialog
          runner={revoking}
          onRevoked={() => {
            setRevoking(null)
            setReload((count) => count + 1)
          }}
          onClose={() => setRevoking(null)}
        />
      )}
    </SectionPart>
  )
}

/**
 * Proposed: The Add runner dialog, see #3979. Step 1 asks for the runner's name in a medium form dialog; only Create
 * sends `POST /api/tenant/package-runners`. On `201`, it switches in place to show the client ID and the one-time
 * client secret with copy buttons and a warning that the secret is not shown again, and `mask.closable` is off so an
 * outside click cannot discard the secret. Closing unmounts the dialog and drops the secret from state.
 */
function AddPackageRunnerDialog({ onAdded, onClose }: { onAdded: () => void; onClose: () => void }) {
  const t = useText()
  const { size, spacing } = useDesignTokens()
  const [form] = Form.useForm<{ name: string }>()
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<'invalid' | 'recentSignIn' | 'failed' | null>(null)
  const [created, setCreated] = useState<CreatedPackageRunner | null>(null)

  async function create(name: string) {
    setSending(true)
    setProblem(null)
    try {
      const result = await createTenantPackageRunner(name.trim())
      if (result.kind === 'ok') {
        setCreated(result.runner)
        onAdded()
      } else {
        setProblem(result.kind)
      }
    } catch (error: unknown) {
      console.warn('Creating the package runner failed', error)
      setProblem('failed')
    } finally {
      setSending(false)
    }
  }

  return (
    <Modal
      open
      data-testid="package-runner-add-dialog"
      width={size.dialog.medium}
      title={t(created ? 'shell.users.packageRunners.createdTitle' : 'shell.users.packageRunners.addTitle')}
      mask={{ closable: created === null }}
      onCancel={onClose}
      footer={
        created ? (
          <AxisButton role="secondary" data-testid="package-runner-close" onClick={onClose}>
            {t('shell.users.packageRunners.close')}
          </AxisButton>
        ) : (
          <DialogFooter
            finishText={t('shell.users.packageRunners.create')}
            cancelText={t('shell.users.roles.cancel')}
            finishing={sending}
            finishTestId="package-runner-create"
            onFinish={() => form.submit()}
            onCancel={onClose}
          />
        )
      }
    >
      {created ? (
        <Flex vertical gap={spacing.md}>
          <AxisAlert
            data-testid="package-runner-secret-once"
            kind="warning"
            message={t('shell.users.packageRunners.secretOnce')}
          />
          <Typography.Text>{t('shell.users.packageRunners.createdIntro')}</Typography.Text>
          <TermList
            terms={[
              {
                key: 'clientId',
                term: t('shell.users.packageRunners.clientId'),
                value: (
                  <CopyableValue
                    label={t('shell.users.packageRunners.clientId')}
                    value={created.clientId}
                    testId="package-runner-client-id"
                  />
                ),
              },
              {
                key: 'clientSecret',
                term: t('shell.users.packageRunners.clientSecret'),
                value: (
                  <CopyableValue
                    label={t('shell.users.packageRunners.clientSecret')}
                    value={created.clientSecret}
                    testId="package-runner-client-secret"
                  />
                ),
              },
            ]}
          />
        </Flex>
      ) : (
        <AxisForm
          form={form}
          initialValues={{ name: '' }}
          onFinish={({ name }) => void create(name)}
          message={
            problem === 'recentSignIn' ? (
              <AxisAlert
                data-testid="package-runner-reauthenticate"
                kind="error"
                message={t('shell.users.packageRunners.reauthenticate')}
                action={
                  <AxisButton role="secondary" size="small" onClick={() => assignLocation(reauthenticateUrl('/users'))}>
                    {t('shell.account.sessions.signInAgain')}
                  </AxisButton>
                }
              />
            ) : problem !== null ? (
              <AxisAlert
                data-testid="package-runner-add-error"
                kind="error"
                message={t(
                  problem === 'invalid'
                    ? 'shell.users.packageRunners.nameRequired'
                    : 'shell.users.packageRunners.createFailed',
                )}
              />
            ) : undefined
          }
        >
          <AxisField
            name="name"
            label={t('shell.users.packageRunners.name')}
            help={t('shell.users.packageRunners.nameHelp')}
            requiredMessage={t('shell.users.packageRunners.nameRequired')}
            rules={[{ max: maxRunnerNameLength, message: t('shell.users.packageRunners.nameTooLong') }]}
          >
            <Input
              maxLength={maxRunnerNameLength}
              autoComplete="off"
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
 * Proposed: The Revoke confirmation dialog, see #3979 and docs/reference/platform-pages.md#package-runners. Only the
 * confirmation's destructive Revoke button sends `POST /api/tenant/package-runners/{id}/revoke`. On `502` or failure,
 * the dialog stays open with an error alert first in its body so repeating Revoke finishes deleting the realm client.
 */
function RevokePackageRunnerDialog({
  runner,
  onRevoked,
  onClose,
}: {
  runner: TenantPackageRunner
  onRevoked: () => void
  onClose: () => void
}) {
  const t = useText()
  const { size } = useDesignTokens()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<'notFinished' | 'failed' | null>(null)

  async function revoke() {
    setBusy(true)
    setProblem(null)
    try {
      const result = await revokeTenantPackageRunner(runner.id)
      if (result === 'ok') {
        onRevoked()
      } else {
        setProblem(result)
      }
    } catch (error: unknown) {
      console.warn('Revoking the package runner failed', error)
      setProblem('failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      data-testid="package-runner-revoke-dialog"
      width={size.dialog.small}
      title={t('shell.users.packageRunners.revokeConfirm')}
      footer={
        <DialogFooter
          destructive
          finishText={t('shell.users.packageRunners.revokeOk')}
          cancelText={t('shell.users.roles.cancel')}
          finishing={busy}
          finishTestId="package-runner-revoke-finish"
          onFinish={() => void revoke()}
          onCancel={onClose}
        />
      }
      onCancel={onClose}
    >
      <MessageBlock>
        {problem !== null && (
          <AxisAlert
            data-testid="package-runner-revoke-error"
            kind="error"
            message={t(
              problem === 'notFinished'
                ? 'shell.users.packageRunners.revokeNotFinished'
                : 'shell.users.packageRunners.revokeFailed',
            )}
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
