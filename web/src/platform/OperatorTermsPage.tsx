import { Typography } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { AcceptTermsField, DocumentLink } from './AcceptTermsField'
import { AxisAlert } from './AxisAlert'
import { AxisButton } from './AxisButton'
import { AxisForm } from './AxisForm'
import { CardPage } from './CardPage'
import { apiFetch } from './api'
import { signOut, type OperatorTerms } from './currentUser'
import { FilledText } from './FilledText'
import { reloadLocation } from './navigation'
import { useShellLegalLinks } from './shellLegalLinks'
import type { SiteLegal } from './site'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'

/**
 * Proposed: the page a tenant administrator in a cell sees in place of every other page while a new version of the
 * operator's terms of service or data processing agreement waits for acceptance, see docs/reference/shell.md#layout.
 * It is the centred card of the sign-in Terms step, with no header and no navigation, as no other page opens until
 * someone accepts. The shared terms box names only the documents that wait, the Privacy policy is told in the text above it, as at
 * sign-up, and the gear and the legal line stay. Continue records the acceptance and opens the page the person asked
 * for, and the form's message says so when it fails. Sign out ends the session.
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
  const legalLinks = useShellLegalLinks(legal)
  const { colour } = useDesignTokens()
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  // The page replaces the one the person was on, so the focus moves to its title, as a page does when its next step opens.
  const titleRef = useRef<HTMLElement>(null)
  useEffect(() => titleRef.current?.focus(), [])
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
    setFailed(false)
    onAccept(terms).then(reloadLocation, (error: unknown) => {
      console.warn('Accepting the terms failed', error)
      setSending(false)
      setFailed(true)
    })
  }

  return (
    <CardPage
      title={t('shell.operatorTerms.title')}
      titleRef={titleRef}
      preferences={{ locales, locale, onLocaleChange }}
      legal={legalLinks}
    >
      <Typography.Paragraph style={{ margin: 0, color: colour.textMuted }}>
        <FilledText
          text={t('shell.operatorTerms.message')}
          parts={{
            privacy: <DocumentLink label={t('shell.operatorTerms.privacyPolicy')} href={terms.privacyUrl} />,
          }}
        />
      </Typography.Paragraph>
      <AxisForm
        name="operator-terms"
        unmarked
        onFinish={accept}
        // Proposed: a failed acceptance is the form's message, drawn first, see
        // docs/reference/actions-and-controls.md#messages.
        message={failed && <AxisAlert kind="error" message={t('shell.operatorTerms.failed')} />}
      >
        <AcceptTermsField
          name="accept"
          text={t(sentence)}
          documents={documents}
          requiredMessage={t('shell.operatorTerms.required')}
        />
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
