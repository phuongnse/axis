import type { LegalLinks } from './LegalLine'
import type { AxisAction } from './menuActions'
import type { SiteLegal } from './site'
import { useText } from './texts'

/** The Licences page's path, which stays open while the operator's new terms wait, see docs/reference/shell.md#the-operators-new-terms. */
export const licencesPath = '/licences'

/** Whether `pathname` is the open source licences page, ignoring case and trailing slashes. */
export function isLicencesPath(pathname: string): boolean {
  return pathname.toLowerCase().replace(/\/+$/, '') === licencesPath
}

/**
 * Proposed, #5067 (matching #4934 / #5065): the legal links of the shell as menu actions in the Legal group — Privacy
 * and Terms when `legal` gives their addresses, then Licences always, marked selected while on `/licences`.
 */
export function shellLegalActions(legal: SiteLegal | null | undefined, pathname: string): AxisAction[] {
  const actions: AxisAction[] = []
  if (legal?.privacyUrl) {
    actions.push({
      key: 'privacy',
      labelKey: 'shell.legal.privacy',
      href: legal.privacyUrl,
      groupKey: 'shell.legal.label',
      selected: false,
    })
  }
  if (legal?.termsUrl) {
    actions.push({
      key: 'terms',
      labelKey: 'shell.legal.terms',
      href: legal.termsUrl,
      groupKey: 'shell.legal.label',
      selected: false,
    })
  }
  actions.push({
    key: 'licences',
    labelKey: 'shell.legal.licences',
    href: licencesPath,
    groupKey: 'shell.legal.label',
    selected: isLicencesPath(pathname),
  })
  return actions
}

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
