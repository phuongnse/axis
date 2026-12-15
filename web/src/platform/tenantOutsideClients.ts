import { apiFetch } from './api'
import { readTenantRoute, type TenantRead } from './tenantRead'

/**
 * Which outside MCP clients may connect, the client ids that may under `allowList` and the domains trusted for client metadata
 * documents, as `GET /api/tenant/outside-clients` serves them.
 */
export interface TenantOutsideClients {
  outsideClients: 'all' | 'allowList' | 'none'
  allowedClients: string[]
  clientDocumentDomains: string[]
}

/** Reads the setting through {@link readTenantRoute}, so a `403` or `404` is `unavailable` and any other failure is `failed`. */
export function fetchTenantOutsideClients(signal?: AbortSignal): Promise<TenantRead<TenantOutsideClients>> {
  return readTenantRoute(
    '/api/tenant/outside-clients',
    signal,
    async (response) => (await response.json()) as TenantOutsideClients,
    'Reading the outside clients setting',
  )
}

/**
 * Replaces the three values. `ok` when the server answers `204`, and `notApplied` on `502`, where the server stored the
 * change but the identity provider did not apply it, so saving again applies it. Any other answer is `failed`.
 */
export async function setTenantOutsideClients(value: TenantOutsideClients): Promise<'ok' | 'notApplied' | 'failed'> {
  const response = await apiFetch('/api/tenant/outside-clients', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  })
  if (response.status === 204) {
    return 'ok'
  }
  return response.status === 502 ? 'notApplied' : 'failed'
}

/** A person who consented to an outside MCP client, as `GET /api/tenant/connected-apps` serves them. */
export interface TenantConnectedAppPerson {
  userId: string
  displayName: string
  email: string | null
  consentedAt: string
}

/** An outside MCP client that at least one person consented to, as `GET /api/tenant/connected-apps` serves it. */
export interface TenantConnectedApp {
  clientId: string
  name: string | null
  lastUsedAt: string | null
  people: TenantConnectedAppPerson[]
  /** Proposed (#5820): when and by whom access or consent for this connected app was last changed. */
  updatedAt?: string | null
  updatedBy?: { id: string; name: string } | string | null
}

/** Reads the clients with consent. Any status but `200` gives `null`, and a status other than `404` or `403` is logged. */
export async function fetchConnectedApps(signal?: AbortSignal): Promise<TenantConnectedApp[] | null> {
  const response = await apiFetch('/api/tenant/connected-apps', { signal }, { promptSignInOnUnauthorized: false })
  if (!response.ok) {
    if (response.status !== 404 && response.status !== 403) {
      console.warn(`Reading the connected apps failed with status ${response.status}.`)
    }
    return null
  }
  return ((await response.json()) as { items: TenantConnectedApp[] }).items
}

/**
 * Removes every person's consent to the client. `ok` when the server answers `204`, and `notFinished` on `502`, where
 * the server stored the revoke but the identity provider did not finish removing the consents, so revoking again
 * finishes it. Any other answer is `failed`.
 */
export async function revokeConnectedApp(clientId: string): Promise<'ok' | 'notFinished' | 'failed'> {
  const response = await apiFetch(`/api/tenant/connected-apps/${encodeURIComponent(clientId)}/revoke`, {
    method: 'POST',
  })
  if (response.status === 204) {
    return 'ok'
  }
  return response.status === 502 ? 'notFinished' : 'failed'
}
