import { Modal, Typography } from 'antd'
import { useState } from 'react'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { SectionPart } from '../platform/SectionParts'
import { StatusTag } from '../platform/StatusTag'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import type { TenantAnswer } from '../platform/tenantRead'
import {
  fetchTenantApplicationPackages,
  setTenantApplicationPackages,
  type TenantApplicationPackages,
} from '../platform/tenantApplicationPackages'
import { DialogFooter } from '../platform/DialogFooter'

/**
 * The "Application packages" section of the users page. The page reads `GET /api/tenant/application-packages` once and
 * mounts the section with that answer, for `200` or a failure and not for a `403` or `404`, see
 * docs/reference/platform-pages.md#users-page. A failed answer shows the heading and the load error, with no tag and no
 * button. Its heading shows an On or Off tag beside the title, and a line that says what the feature does. Its one button
 * sits on the heading row and opens a confirmation, and only the confirmation's button sends the `PUT`. After a change the
 * section reads the switch again, so it shows what the server stored, and a failed read keeps what was on screen. A refusal
 * past the quota shows the problem's title. See docs/reference/platform-pages.md#application-packages.
 */
export function TenantApplicationPackagesSection({
  initial,
  onSaved,
}: {
  initial: TenantAnswer<TenantApplicationPackages>
  onSaved?: (stored: TenantApplicationPackages) => void
}) {
  const t = useText()
  const { size } = useDesignTokens()
  const [packages, setPackages] = useState<TenantApplicationPackages | null>(
    initial.kind === 'ok' ? initial.value : null,
  )
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()

  if (!packages) {
    return (
      <SectionPart
        testName="tenant-application-packages"
        heading={{
          title: t('shell.users.applicationPackages.title'),
          line: t('shell.users.applicationPackages.line'),
        }}
        message={
          <AxisAlert
            data-testid="tenant-application-packages-load-failed"
            kind="error"
            message={t('shell.users.applicationPackages.loadFailed')}
          />
        }
      />
    )
  }

  const next = packages.on ? 'turnOff' : 'turnOn'

  async function change(on: boolean) {
    setBusy(true)
    setFailure(undefined)
    try {
      const result = await setTenantApplicationPackages(on)
      if (result.ok) {
        const stored = await fetchTenantApplicationPackages()
        if (stored.kind === 'ok') {
          setPackages(stored.value)
          onSaved?.(stored.value)
        }
      } else {
        setFailure(result.title ?? t('shell.users.applicationPackages.changeFailed'))
      }
    } catch (error: unknown) {
      console.warn('Changing the application packages switch failed', error)
      setFailure(t('shell.users.applicationPackages.changeFailed'))
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  return (
    <SectionPart
      testName="tenant-application-packages"
      heading={{
        title: t('shell.users.applicationPackages.title'),
        line: t('shell.users.applicationPackages.line'),
        tags: (
          <StatusTag tone={packages.on ? 'neutral' : 'muted'}>
            {t(`shell.users.applicationPackages.state.${packages.on ? 'on' : 'off'}`)}
          </StatusTag>
        ),
      }}
      action={
        <AxisButton
          role="secondary"
          onClick={() => {
            setFailure(undefined)
            setConfirming(true)
          }}
        >
          {t(`shell.users.applicationPackages.${next}`)}
        </AxisButton>
      }
      message={failure && <AxisAlert data-testid="tenant-application-packages-notice" kind="error" message={failure} />}
    >
      <Modal
        open={confirming}
        width={size.dialog.small}
        title={t(`shell.users.applicationPackages.${next}Confirm`)}
        footer={
          <DialogFooter
            finishText={t(`shell.users.applicationPackages.${next}.ok`)}
            cancelText={t('shell.users.roles.cancel')}
            finishing={busy}
            onFinish={() => void change(!packages.on)}
            onCancel={() => setConfirming(false)}
          />
        }
        onCancel={() => setConfirming(false)}
      >
        <Typography.Text>{t(`shell.users.applicationPackages.${next}Effect`)}</Typography.Text>
      </Modal>
    </SectionPart>
  )
}
