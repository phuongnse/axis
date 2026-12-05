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
