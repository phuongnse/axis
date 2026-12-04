import { useEffect, useState } from 'react'
import { apiFetch } from './api'
import { settledCurrentUser, sharedCurrentUser } from './currentUserCache'
import { assignLocation } from './navigation'

/** A document of the operator whose new version waits for acceptance: the version and the address that tells it, `null` without one. */
export interface OperatorTermsDocument {
  version: string
  url: string | null
}

/**
 * The documents of the operator that wait for acceptance, see docs/reference/security.md#roles-and-the-current-user.
 * `terms` and `dpa` are `null` while that document does not wait. The Privacy policy is told, never accepted, but its
 * version is sent with the acceptance.
 */
export interface OperatorTerms {
  terms: OperatorTermsDocument | null
  dpa: OperatorTermsDocument | null
  privacy: OperatorTermsDocument
}

/** The signed-in user, as served by `GET /api/me`. */
export interface CurrentUser {
  id: string
  displayName: string
  roles: string[]
  /** Whether the user may use Studio: it is on and the user holds the author role. */
  studio: boolean
  /** Whether the user may publish from Studio: the author and publisher roles, and Studio has folders. */
  studioPublisher: boolean
  /** Whether the user may create applications in Studio: the author role, and Studio has an applications folder. */
  studioCreate: boolean
  /** The host of the tenant's preview tenant, or `null` when the user may not use Studio or the tenant has none. */
  studioPreviewHost: string | null
  /** Whether the user sees the test controls in Studio: true for an author when the server's `Studio:Tests` is on. */
  studioTest: boolean
  /** Whether Studio shows Ask AI: true for an author when the server's `Ai:DefaultBinding` is set. */
  studioAi: boolean
  /** Whether Studio shows New package…: true for a person with the author and developer roles in a tenant with application packages on. */
  studioDeveloper: boolean
  /** Whether the user may use the operator console: the user holds the role that the server's `Console:OperatorRole` names. */
  console: boolean
  /** Whether the user may administer users: the user holds the role that the server's `Users:AdministratorRole` names, and the tenant is not a preview tenant. */
  users: boolean
  /** The tenant's status: `readOnly` while it is read-only, otherwise `active`. A suspended tenant is never served. */
  tenantStatus: 'active' | 'readOnly'
  /** The operator's billing page, or `null` outside a cell, without the cell's billing page setting, for a user without the administrator role and in a preview tenant. */
  billingUrl: string | null
  /** Whether the user may export the tenant's data: an administrator in a cell tenant that is not a preview tenant. */
  tenantExports: boolean
  /**
   * The operator's new terms that wait for the user to accept, or `null` when nothing waits or the user is not a tenant
   * administrator in a cell, see docs/reference/security.md#roles-and-the-current-user.
   */
  operatorTerms: OperatorTerms | null
  /**
   * The end of the 14 days of grace, an instant, for an administrator of a cell tenant whose subscription is past due and
   * that is not read-only, otherwise `null`, see docs/reference/security.md#roles-and-the-current-user.
   */
  pastDueUntil: string | null
}

/**
 * Loads the signed-in user, or returns `null` when nobody is signed in. A 401 here does not start
 * sign-in, because the shell asks before anyone has chosen to sign in.
 */
export async function fetchCurrentUser(signal?: AbortSignal): Promise<CurrentUser | null> {
  const response = await apiFetch('/api/me', { signal }, { promptSignInOnUnauthorized: false })
  if (response.status === 401) {
    return null
  }
  if (!response.ok) {
    throw new Error(`Loading the current user failed with status ${response.status}.`)
  }
  return (await response.json()) as CurrentUser
}

/**
 * The signed-in user as `useCurrentUser` gives it, and whether loading it failed. `enabled` false asks nothing and gives
 * `undefined`, for a shell that has no tenant, see docs/reference/shell.md#the-operators-new-terms.
 */
export function useCurrentUserLoad(enabled = true): { user: CurrentUser | null | undefined; failed: boolean } {
  const [user, setUser] = useState<CurrentUser | null | undefined>(settledCurrentUser)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!enabled) {
      return
    }
    let mounted = true
    sharedCurrentUser(() => fetchCurrentUser()).then(
      (loaded) => {
        if (mounted) {
          setUser(loaded)
          setFailed(false)
        }
      },
      (error: unknown) => {
        if (mounted) {
          setFailed(true)
          console.warn('Loading the current user failed', error)
        }
      },
    )
    return () => {
      mounted = false
    }
  }, [enabled])
  return enabled ? { user, failed } : { user: undefined, failed: false }
}

/**
 * The signed-in user, `null` when nobody is signed in, and `undefined` while it loads or when loading failed. Every
 * caller shares one `GET /api/me` for the page, see `docs/reference/shared-widgets.md#which-widget`.
 */
export function useCurrentUser(enabled = true): CurrentUser | null | undefined {
  return useCurrentUserLoad(enabled).user
}

/** Ends the session and returns the identity provider's sign-out address, for the browser to go to. */
export async function signOutSession(): Promise<string> {
  const response = await apiFetch('/api/auth/sign-out', { method: 'POST' })
  if (!response.ok) {
    throw new Error(`Signing out failed with status ${response.status}.`)
  }
  const body = (await response.json()) as { signOutUrl: string }
  return body.signOutUrl
}

/** Ends the session and sends the browser to the identity provider's sign-out page. */
export function signOut(): void {
  signOutSession().then(assignLocation, (error: unknown) => console.warn('Signing out failed', error))
}

/**
 * Records the acceptance of the operator's new terms, see docs/reference/security.md#roles-and-the-current-user. A
 * document that does not wait leaves out its version.
 */
export async function acceptOperatorTerms(body: {
  termsVersion?: string
  dpaVersion?: string
  privacyVersion: string
}): Promise<void> {
  const response = await apiFetch('/api/me/operator-terms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw new Error(`Accepting the operator's terms failed with status ${response.status}.`)
  }
}
