import { useEffect, useState } from 'react'
import { apiFetch } from './api'
import { assignLocation } from './navigation'
import { settledCurrentUser, sharedCurrentUser } from './currentUserCache'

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
   * Proposed: the operator's documents whose new version waits for the tenant's acceptance, for an administrator in a
   * cell, and `null` otherwise or once any administrator has accepted, see docs/reference/shell.md#layout. #4105 gives it.
   */
  operatorTerms?: OperatorTerms | null
}

/** Proposed: a version of one of the operator's documents and its address in the person's language. */
export interface OperatorDocument {
  version: string
  url: string
}

/** Proposed: the operator's documents that wait for acceptance, and the Privacy policy the page tells. */
export interface OperatorTerms {
  /** The terms of service, when its new version waits. */
  terms: OperatorDocument | null
  /** The data processing agreement, when its new version waits. */
  dpa: OperatorDocument | null
  privacyUrl: string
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
 * The signed-in user, `null` when nobody is signed in, and `undefined` while it loads. Every caller shares one
 * `GET /api/me` for the page, see `docs/reference/shared-widgets.md#which-widget`.
 */
export function useCurrentUser(): CurrentUser | null | undefined {
  const [user, setUser] = useState<CurrentUser | null | undefined>(settledCurrentUser)
  useEffect(() => {
    let mounted = true
    sharedCurrentUser(() => fetchCurrentUser()).then(
      (loaded) => {
        if (mounted) {
          setUser(loaded)
        }
      },
      (error: unknown) => console.warn('Loading the current user failed', error),
    )
    return () => {
      mounted = false
    }
  }, [])
  return user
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

/** Ends the session and sends the browser to the identity provider's sign-out page, as every Sign out does. */
export function signOut(): void {
  signOutSession().then(assignLocation, (error: unknown) => console.warn('Signing out failed', error))
}
