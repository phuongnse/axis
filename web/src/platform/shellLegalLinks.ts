import type { LegalLinks } from './LegalLine'
import type { AxisAction } from './menuActions'
import type { SiteLegal } from './site'
import { useText } from './texts'

/** The Licences page's path, which stays open while the operator's new terms wait, see docs/reference/shell.md#the-operators-new-terms. */
export const licencesPath = '/licences'

/** Whether `pathname` is the Licences page, ignoring letter case and a trailing slash, as the server matches site paths. */
export function isLicencesPath(pathname: string): boolean {
  return pathname.toLowerCase().replace(/\/+$/, '') === licencesPath
}

/**
 * The Legal group of the account menu: Privacy and Terms when `legal` gives their addresses, then Licences, which is
 * marked while `pathname` is the Licences page. The cell console's operator menu and a tenant user's account menu share
 * it, see docs/reference/shell.md#account-button and docs/reference/legal.md#legal-line.
 */
export function shellLegalActions(legal: SiteLegal | null | undefined, pathname: string): AxisAction[] {
  const groupKey = 'shell.legal.label'
  const actions: AxisAction[] = []
  if (legal?.privacyUrl) {
    actions.push({ key: 'privacy', labelKey: 'shell.legal.privacy', href: legal.privacyUrl, selected: false, groupKey })
  }
  if (legal?.termsUrl) {
    actions.push({ key: 'terms', labelKey: 'shell.legal.terms', href: legal.termsUrl, selected: false, groupKey })
  }
  actions.push({
    key: 'licences',
    labelKey: 'shell.legal.licences',
    href: licencesPath,
    selected: isLicencesPath(pathname),
    groupKey,
  })
  return actions
}

/**
 * The legal line of a page that signs a person in or up: Privacy and Terms when `legal` gives their addresses, and Licences always. The sign-in card and the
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
