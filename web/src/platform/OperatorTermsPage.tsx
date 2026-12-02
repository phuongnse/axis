import { useState } from 'react'
import { AcceptTermsField, PrivacyNotice, type AcceptTermsDocument } from './AcceptTermsField'
import { AxisAlert } from './AxisAlert'
import { AxisButton } from './AxisButton'
import { AxisForm } from './AxisForm'
import { CardPage } from './CardPage'
import { acceptOperatorTerms, signOut, type OperatorTerms } from './currentUser'
import { reloadLocation } from './navigation'
import { useShellLegalLinks } from './shellLegalLinks'
import type { SiteLegal } from './site'
import { useText } from './texts'

/**
 * The page that takes the place of every page of a tenant's shell while the operator's new terms wait for a tenant
 * administrator, see docs/reference/shell.md#the-operators-new-terms. Continue records the acceptance and reloads the
 * page. A failed save shows an alert as the form's message, and the box stays ticked. No field takes the focus.
 */
export function OperatorTermsPage({
  operatorTerms,
  legal,
  locales,
  locale,
  onLocaleChange,
}: {
  operatorTerms: OperatorTerms
  legal?: SiteLegal | null
  locales: readonly string[]
  locale: string
  onLocaleChange: (locale: string) => void
}) {
  const t = useText()
  const legalLinks = useShellLegalLinks(legal)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const { terms, dpa, privacy } = operatorTerms

  const documents: Record<string, AcceptTermsDocument> = {}
  if (terms) {
    documents.terms = { label: t('shell.operatorTerms.termsOfService'), href: terms.url ?? undefined }
  }
  if (dpa) {
    documents.dpa = { label: t('shell.operatorTerms.dpa'), href: dpa.url ?? undefined }
  }
  const acceptKey = terms && dpa ? 'both' : terms ? 'terms' : 'dpa'

  async function accept() {
    setFailed(false)
    setSaving(true)
    try {
      await acceptOperatorTerms({
        termsVersion: terms?.version,
        dpaVersion: dpa?.version,
        privacyVersion: privacy.version,
      })
    } catch (error) {
      console.warn("Accepting the operator's terms failed", error)
      setFailed(true)
      setSaving(false)
      return
    }
    // The page stays on Continue's loading state until the reload replaces it.
    reloadLocation()
  }

  return (
    <CardPage
      title={t('shell.operatorTerms.title')}
      preferences={{ locales, locale, onLocaleChange }}
      legal={legalLinks}
    >
      <AxisForm
        unmarked
        onFinish={accept}
        message={failed && <AxisAlert kind="error" message={t('shell.operatorTerms.failed')} />}
      >
        <PrivacyNotice
          text={t('shell.operatorTerms.intro')}
          privacy={{ label: t('shell.operatorTerms.privacyPolicy'), href: privacy.url ?? undefined }}
        />
        <AcceptTermsField
          name="accept"
          text={t(`shell.operatorTerms.accept.${acceptKey}`)}
          documents={documents}
          requiredMessage={t('shell.operatorTerms.required')}
        />
        <AxisButton role="finish" htmlType="submit" block loading={saving}>
          {t('shell.operatorTerms.continue')}
        </AxisButton>
        <AxisButton role="secondary" block onClick={signOut}>
          {t('shell.account.signOut')}
        </AxisButton>
      </AxisForm>
    </CardPage>
  )
}
