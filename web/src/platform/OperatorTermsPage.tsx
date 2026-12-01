import { Typography } from 'antd'
import { useState } from 'react'
import { AcceptTermsField } from './AcceptTermsField'
import { AxisButton } from './AxisButton'
import { AxisForm } from './AxisForm'
import { CardPage } from './CardPage'
import { apiFetch } from './api'
import { signOutSession, type OperatorTerms } from './currentUser'
import { FilledText } from './FilledText'
import { assignLocation } from './navigation'
import type { SiteLegal } from './site'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'

/**
 * Proposed: the page a tenant administrator in a cell sees in place of every other page while a new version of the
 * operator's terms of service or data processing agreement waits for acceptance, see docs/reference/shell.md#layout.
 * It is the centred card of the sign-in Terms step, with no header and no navigation, as no other page opens until
 * someone accepts. The shared terms box names only the documents that wait, the Privacy policy is told under it, as at
 * sign-up, and the gear and the legal line stay. Continue records the acceptance and opens the page the person asked
 * for. Sign out ends the session.
 */
export function OperatorTermsPage({
  terms,
  locales,
  locale,
  onLocaleChange,
  legal,
  onAccept = acceptOperatorTerms,
}: {
  terms: OperatorTerms
  locales: readonly string[]
  locale: string
  onLocaleChange: (locale: string) => void
  legal?: SiteLegal | null
  onAccept?: (terms: OperatorTerms) => Promise<void>
}) {
  const t = useText()
  const { colour } = useDesignTokens()
  const [sending, setSending] = useState(false)
  const documents = {
    ...(terms.terms && { terms: { label: t('shell.operatorTerms.termsOfService'), href: terms.terms.url } }),
    ...(terms.dpa && { dpa: { label: t('shell.operatorTerms.dpa'), href: terms.dpa.url } }),
  }
  const sentence = terms.terms
    ? terms.dpa
      ? 'shell.operatorTerms.accept'
      : 'shell.operatorTerms.acceptTerms'
    : 'shell.operatorTerms.acceptDpa'

  const accept = () => {
    setSending(true)
    onAccept(terms).then(
      () => window.location.reload(),
      (error: unknown) => {
        console.warn('Accepting the terms failed', error)
        setSending(false)
      },
    )
  }
  const signOut = () => {
    signOutSession().then(assignLocation, (error: unknown) => console.warn('Signing out failed', error))
  }

  return (
    <CardPage
      title={t('shell.operatorTerms.title')}
      preferences={{ locales, locale, onLocaleChange }}
      legal={{
        privacyUrl: legal?.privacyUrl ?? undefined,
        termsUrl: legal?.termsUrl ?? undefined,
        licencesUrl: '/licences',
        texts: {
          legal: t('shell.legal.label'),
          privacy: t('shell.legal.privacy'),
          terms: t('shell.legal.terms'),
          licences: t('shell.legal.licences'),
        },
      }}
    >
      <Typography.Paragraph style={{ margin: 0, color: colour.textMuted }}>
        {t('shell.operatorTerms.message')}
      </Typography.Paragraph>
      <AxisForm name="operator-terms" unmarked onFinish={accept}>
        <AcceptTermsField
          name="accept"
          text={t(sentence)}
          documents={documents}
          requiredMessage={t('shell.operatorTerms.required')}
        />
        <Typography.Paragraph style={{ margin: 0, color: colour.textMuted }}>
          <FilledText
            text={t('shell.operatorTerms.privacyNotice')}
            parts={{
              privacy: (
                <Typography.Link
                  href={terms.privacyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: colour.primaryText }}
                >
                  {t('shell.operatorTerms.privacyPolicy')}
                </Typography.Link>
              ),
            }}
          />
        </Typography.Paragraph>
        <AxisButton role="finish" htmlType="submit" block loading={sending}>
          {t('shell.operatorTerms.continue')}
        </AxisButton>
      </AxisForm>
      <AxisButton role="secondary" block onClick={signOut}>
        {t('shell.account.signOut')}
      </AxisButton>
    </CardPage>
  )
}

/** Proposed: records the acceptance of the versions that wait, as `POST /api/me/operator-terms`. #4105 gives the route. */
async function acceptOperatorTerms(terms: OperatorTerms): Promise<void> {
  const response = await apiFetch('/api/me/operator-terms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ terms: terms.terms?.version ?? null, dpa: terms.dpa?.version ?? null }),
  })
  if (!response.ok) {
    throw new Error(`Accepting the terms failed with status ${response.status}.`)
  }
}
