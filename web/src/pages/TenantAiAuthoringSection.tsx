import { useEffect, useState } from 'react'
import { Announcement } from '../platform/Announcement'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisCheckboxField } from '../platform/AxisCheckboxField'
import { SectionPart } from '../platform/SectionParts'
import { fetchTenantAiAuthoring, setTenantAiAuthoring, type TenantAiAuthoring } from '../platform/tenantAiAuthoring'
import { useText } from '../platform/texts'

/**
 * Proposed, #4624: the "AI authoring" section of the users page, where a tenant administrator turns AI authoring on or
 * off for the tenant (on by default). A `403` or `404` from `GET /api/tenant/ai-authoring` leaves the section out.
 * Toggling the switch takes effect at once through `PUT /api/tenant/ai-authoring`, announces the save, and reverts with
 * an alert if the save fails, see docs/reference/platform-pages.md#model-key and
 * docs/reference/user-administration.md#ai-authoring.
 */
export function TenantAiAuthoringSection() {
  const t = useText()
  const [setting, setSetting] = useState<TenantAiAuthoring | 'failed' | null>()
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [saved, setSaved] = useState<string>()

  useEffect(() => {
    const controller = new AbortController()
    fetchTenantAiAuthoring(controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) {
          setSetting(answer)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the AI authoring setting failed', error)
          setSetting('failed')
        }
      },
    )
    return () => controller.abort()
  }, [])

  if (setting === undefined || setting === null) {
    return null
  }

  if (setting === 'failed') {
    return (
      <SectionPart testName="tenant-ai-authoring" heading={{ title: t('shell.users.aiAuthoring.title') }}>
        <AxisAlert
          data-testid="tenant-ai-authoring-load-failed"
          kind="error"
          message={t('shell.users.aiAuthoring.loadFailed')}
        />
      </SectionPart>
    )
  }

  async function toggle(next: boolean) {
    const previous = setting
    if (previous === undefined || previous === null || previous === 'failed') {
      return
    }
    setSetting({ on: next })
    setSaving(true)
    setSaveFailed(false)
    setSaved(undefined)
    try {
      if (await setTenantAiAuthoring(next)) {
        setSaved(t('shell.users.aiAuthoring.saved'))
      } else {
        setSetting(previous)
        setSaveFailed(true)
      }
    } catch (error: unknown) {
      console.warn('Saving the AI authoring setting failed', error)
      setSetting(previous)
      setSaveFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <SectionPart
      testName="tenant-ai-authoring"
      heading={{ title: t('shell.users.aiAuthoring.title') }}
      message={
        saveFailed && (
          <AxisAlert
            data-testid="tenant-ai-authoring-notice"
            kind="error"
            message={t('shell.users.aiAuthoring.saveFailed')}
          />
        )
      }
    >
      <Announcement>{saved}</Announcement>
      <AxisCheckboxField
        kind="switch"
        label={t('shell.users.aiAuthoring.switch')}
        help={t('shell.users.aiAuthoring.help')}
        checked={setting.on}
        loading={saving}
        onChange={(next) => void toggle(next)}
      />
    </SectionPart>
  )
}
