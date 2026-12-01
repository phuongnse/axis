import type { LegalLinks } from './LegalLine'
import type { SiteLegal } from './site'
import { useText } from './texts'

/** The legal line's links of a site: its Privacy and Terms addresses when it has them, and Licences always. */
export function useShellLegalLinks(legal?: SiteLegal | null): LegalLinks {
  const t = useText()
  return {
    privacyUrl: legal?.privacyUrl ?? undefined,
    termsUrl: legal?.termsUrl ?? undefined,
    licencesUrl: '/licences',
    texts: {
      legal: t('shell.legal.label'),
      privacy: t('shell.legal.privacy'),
      terms: t('shell.legal.terms'),
      licences: t('shell.legal.licences'),
    },
  }
}
