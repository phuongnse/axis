import { useState } from 'react'
import { Announcement } from '../platform/Announcement'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisCheckboxField } from '../platform/AxisCheckboxField'
import { SectionPart } from '../platform/SectionParts'
import { setTenantAiAuthoring, type TenantAiAuthoring } from '../platform/tenantAiAuthoring'
import type { TenantAnswer } from '../platform/tenantRead'
import { useText } from '../platform/texts'

/**
 * The "AI authoring" section of the users page, where an administrator turns AI authoring on or off for the tenant, see
 * docs/reference/platform-pages.md#ai-authoring. The page reads `GET /api/tenant/ai-authoring` once and mounts the section
 * with that answer, for `200` or a failure and not for a `403` or `404`, see docs/reference/platform-pages.md#users-page.
 * A failed answer shows an alert in the section. Turning the switch saves at once with no Save button: the switch is busy
 * while it saves, a `204` is announced, and any other answer puts the last value back and shows an alert.
 */
export function TenantAiAuthoringSection({
  initial,
  onSaved,
}: {
  initial: TenantAnswer<TenantAiAuthoring>
  onSaved?: (stored: TenantAiAuthoring) => void
}) {
  const t = useText()
  const [on, setOn] = useState(initial.kind === 'ok' && initial.value.on)
  const [saving, setSaving] = useState(false)
  const [refused, setRefused] = useState(false)
  const [saved, setSaved] = useState<string>()

  const change = (next: boolean) => {
    const previous = on
    setOn(next)
    setRefused(false)
    setSaved(undefined)
    setSaving(true)
    const putBack = () => {
      setOn(previous)
      setRefused(true)
    }
    setTenantAiAuthoring(next)
      .then(
        (status) => {
          if (status === 204) {
            setSaved(t('shell.users.aiAuthoring.saved'))
            onSaved?.({ on: next })
          } else {
            putBack()
          }
        },
        (error: unknown) => {
          console.warn('Saving the AI authoring setting failed', error)
          putBack()
        },
      )
      .finally(() => setSaving(false))
  }

  return (
    <SectionPart
      testName="tenant-ai-authoring"
      heading={{ title: t('shell.users.aiAuthoring.title'), line: t('shell.users.aiAuthoring.line') }}
      message={
        refused ? (
          <AxisAlert
            data-testid="tenant-ai-authoring-refused"
            kind="error"
            message={t('shell.users.aiAuthoring.saveFailed')}
          />
        ) : undefined
      }
    >
      <Announcement>{saved}</Announcement>
      {initial.kind === 'failed' ? (
        <AxisAlert
          data-testid="tenant-ai-authoring-error"
          kind="error"
          message={t('shell.users.aiAuthoring.loadFailed')}
        />
      ) : (
        <AxisCheckboxField
          kind="switch"
          label={t('shell.users.aiAuthoring.switch')}
          help={t('shell.users.aiAuthoring.help')}
          checked={on}
          loading={saving}
          onChange={change}
        />
      )}
    </SectionPart>
  )
}
