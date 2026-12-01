import type { LegalLinks } from './LegalLine'
import type { SiteLegal } from './site'
import { useText } from './texts'

/** The platform's Licences page, which the legal line links to and which stays open while the operator's new terms wait. */
export const licencesPath = '/licences'

/** The legal line's links of a site: its Privacy and Terms addresses when it has them, and Licences always. */
export function useShellLegalLinks(legal?: SiteLegal | null): LegalLinks {
  const t = useText()
  return {
    privacyUrl: legal?.privacyUrl ?? undefined,
    termsUrl: legal?.termsUrl ?? undefined,
    licencesUrl: licencesPath,
    texts: {
      legal: t('shell.legal.label'),
      privacy: t('shell.legal.privacy'),
      terms: t('shell.legal.terms'),
      licences: t('shell.legal.licences'),
    },
  }
}
