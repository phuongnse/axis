import type { LegalLinks } from './LegalLine'
import type { SiteLegal } from './site'
import { useText } from './texts'

/** The Licences page's path, which stays open while the operator's new terms wait, see docs/reference/shell.md#the-operators-new-terms. */
export const licencesPath = '/licences'

/**
 * The legal line of the shell: Privacy and Terms when `legal` gives their addresses, and Licences always. The footer and the
 * acceptance page for the operator's new terms share it, see docs/reference/legal.md#legal-line.
 */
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
