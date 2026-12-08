import { apiFetch } from './api'
import { readTenantRoute, type TenantRead } from './tenantRead'

/** Whether the tenant has its own model key, and the last four characters of it, as `GET /api/tenant/model-key` serves it. */
export interface TenantModelKey {
  set: boolean
  ending: string | null
}

/**
 * Reads the model key through {@link readTenantRoute}. A `404` or `403` is `unavailable`: the part does not apply or is not
 * allowed. Any other failure is `failed`.
 */
export function fetchTenantModelKey(signal?: AbortSignal): Promise<TenantRead<TenantModelKey>> {
  return readTenantRoute(
    '/api/tenant/model-key',
    signal,
    async (response) => (await response.json()) as TenantModelKey,
    'Reading the model key',
  )
}

/** Sets or changes the model key. `true` when the server answers `204`. */
export async function setTenantModelKey(key: string): Promise<boolean> {
  const response = await apiFetch('/api/tenant/model-key', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key }),
  })
  return response.status === 204
}

/** Removes the model key. `true` when the server answers `204`. */
export async function removeTenantModelKey(): Promise<boolean> {
  const response = await apiFetch('/api/tenant/model-key', { method: 'DELETE' })
  return response.status === 204
}
