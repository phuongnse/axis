import { useEffect, useState } from 'react'
import { Announcement } from '../platform/Announcement'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisCheckboxField } from '../platform/AxisCheckboxField'
import { SectionPart } from '../platform/SectionParts'
import { fetchTenantAiAuthoring, setTenantAiAuthoring } from '../platform/tenantAiAuthoring'
import { useText } from '../platform/texts'

/**
 * The "AI authoring" section of the users page, where an administrator turns AI authoring on or off for the tenant, see
 * docs/reference/platform-pages.md#ai-authoring. It renders nothing until `GET /api/tenant/ai-authoring` answers, and
 * nothing for a `403` or `404`, so it stays hidden from a non-administrator, in a preview tenant and for a tenant with no
 * directory row. Any other load failure shows an alert in the section. Turning the switch saves at once with no Save
 * button: the switch is busy while it saves, a `204` is announced, and any other answer puts the last value back and shows
 * an alert.
 */
export function TenantAiAuthoringSection() {
  const t = useText()
  // `undefined` until the load answers, `null` when the section stays out.
  const [on, setOn] = useState<boolean | null>()
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [refused, setRefused] = useState(false)
  const [saved, setSaved] = useState<string>()

  useEffect(() => {
    const controller = new AbortController()
    fetchTenantAiAuthoring(controller.signal).then(
      (answer) => setOn(answer ? answer.on : null),
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the AI authoring setting failed', error)
          setLoadFailed(true)
          setOn(null)
        }
      },
    )
    return () => controller.abort()
  }, [])

  const change = (next: boolean) => {
    const previous = on === true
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

  if (on === undefined || (on === null && !loadFailed)) {
    return null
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
      {loadFailed ? (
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
          checked={on === true}
          loading={saving}
          onChange={change}
        />
      )}
    </SectionPart>
  )
}
