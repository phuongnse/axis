import { Modal, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { SectionPart } from '../platform/SectionParts'
import { StatusTag } from '../platform/StatusTag'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import {
  fetchTenantApplicationPackages,
  setTenantApplicationPackages,
  type TenantApplicationPackages,
} from '../platform/tenantApplicationPackages'
import { DialogFooter } from '../platform/DialogFooter'

/**
 * The "Application packages" section of the users page. It renders nothing unless
 * `GET /api/tenant/application-packages` answers `200`, so it stays hidden from a non-administrator and for a tenant with no
 * directory row or a preview tenant. Its heading shows an On or Off tag beside the title, and a line that says what the
 * feature does. Its one button sits on the heading row and opens a confirmation, and only the confirmation's button sends
 * the `PUT`. After a change the section reads the switch again, so it shows what the server stored. A refusal past the
 * quota shows the problem's title. See docs/reference/platform-pages.md#application-packages.
 */
export function TenantApplicationPackagesSection() {
  const t = useText()
  const { size } = useDesignTokens()
  const [packages, setPackages] = useState<TenantApplicationPackages | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string>()

  useEffect(() => {
    const controller = new AbortController()
    fetchTenantApplicationPackages(controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) {
          setPackages(answer)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the application packages switch failed', error)
        }
      },
    )
    return () => controller.abort()
  }, [])

  if (!packages) {
    return null
  }

  const next = packages.on ? 'turnOff' : 'turnOn'

  async function change(on: boolean) {
    setBusy(true)
    setFailure(undefined)
    try {
      const result = await setTenantApplicationPackages(on)
      if (result.ok) {
        setPackages(await fetchTenantApplicationPackages())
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
