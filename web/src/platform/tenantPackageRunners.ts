import { apiFetch } from './api'

/** A package that a customer-hosted runner registered, as `GET /api/tenant/package-runners` serves it. */
export interface PackageRunnerPackage {
  id: string
  version: string
}

/** A customer-hosted package runner that is not revoked, as `GET /api/tenant/package-runners` serves it. */
export interface TenantPackageRunner {
  id: string
  name: string
  clientId: string
  packages: PackageRunnerPackage[]
  lastCallAt: string | null
  createdAt: string
}

/** The credentials returned once by `POST /api/tenant/package-runners`. Axis never serves `clientSecret` again. */
export interface CreatedPackageRunner {
  id: string
  clientId: string
  clientSecret: string
}

export type CreatePackageRunnerResult =
  { kind: 'ok'; runner: CreatedPackageRunner } | { kind: 'invalid' } | { kind: 'recentSignIn' } | { kind: 'failed' }

/** Reads the tenant's active package runners. Any status but `200` gives `null`, and a status other than `404` or `403` is logged. */
export async function fetchTenantPackageRunners(signal?: AbortSignal): Promise<TenantPackageRunner[] | null> {
  const response = await apiFetch('/api/tenant/package-runners', { signal }, { promptSignInOnUnauthorized: false })
  if (!response.ok) {
    if (response.status !== 404 && response.status !== 403) {
      console.warn(`Reading the package runners failed with status ${response.status}.`)
    }
    return null
  }
  const body = (await response.json()) as { items: TenantPackageRunner[] }
  return body.items
}

/** Creates a customer-hosted package runner. Only `201` carries the one-time secret; `403` means a recent sign-in is required. */
export async function createTenantPackageRunner(name: string): Promise<CreatePackageRunnerResult> {
  const response = await apiFetch('/api/tenant/package-runners', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (response.status === 201) {
    return { kind: 'ok', runner: (await response.json()) as CreatedPackageRunner }
  }
  if (response.status === 400) {
    return { kind: 'invalid' }
  }
  if (response.status === 403) {
    return { kind: 'recentSignIn' }
  }
  return { kind: 'failed' }
}

/**
 * Revokes a customer-hosted package runner. `204` means revoked and its realm client deleted; `502` means the revoke
 * is stored but deleting the realm client failed, so repeating the call finishes it.
 */
export async function revokeTenantPackageRunner(id: string): Promise<'ok' | 'notFinished' | 'failed'> {
  const response = await apiFetch(`/api/tenant/package-runners/${encodeURIComponent(id)}/revoke`, { method: 'POST' })
  if (response.status === 204) {
    return 'ok'
  }
  return response.status === 502 ? 'notFinished' : 'failed'
}
