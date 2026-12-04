import { AxisAlert } from './AxisAlert'
import { useCurrentUser } from './currentUser'
import { fillText } from './fillText'
import { formatValue } from './formatValue'
import { useText } from './texts'
import { nextDay } from './tenantUsage'

/**
 * The banner at the top of the shell's content, a warning with the alert role, see docs/reference/shell.md. While the
 * tenant is read-only it says the workspace is read-only and why. While the tenant is active and the user has a
 * `pastDueUntil`, which only an administrator of a past-due tenant has, it says payment is overdue and the date the tenant
 * becomes read-only, see docs/reference/subscriptions.md#states. When the user has a billing address, which only an
 * administrator in a cell has, either one links to the operator's billing page. It renders nothing while the user loads,
 * when loading fails, with nobody signed in and while the tenant is active and not past due. `locale` formats the date.
 */
export function ReadOnlyBanner({ locale }: { locale: string }) {
  const t = useText()
  const user = useCurrentUser()

  if (!user) {
    return null
  }

  const action = user.billingUrl ? <a href={user.billingUrl}>{t('shell.readOnly.billing')}</a> : undefined

  if (user.tenantStatus === 'readOnly') {
    return (
      <AxisAlert
        banner
        kind="warning"
        data-testid="read-only-banner"
        message={t('shell.readOnly.title')}
        description={t('shell.readOnly.description')}
        action={action}
      />
    )
  }

  if (!user.pastDueUntil) {
    return null
  }

  const date = formatValue({ name: 'pastDueUntil', type: 'date' }, nextDay(user.pastDueUntil), {}, { locale, text: t })
  return (
    <AxisAlert
      banner
      kind="warning"
      data-testid="past-due-banner"
      message={t('shell.pastDue.title')}
      description={fillText(t('shell.pastDue.description'), { date })}
      action={action}
    />
  )
}
