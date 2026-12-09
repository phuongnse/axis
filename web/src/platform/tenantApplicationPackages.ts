import { apiFetch } from './api'
import { quotaRefusalTitle } from './quota'
import { readTenantRoute, type TenantRead } from './tenantRead'

/** Whether the tenant's application packages are on, as `GET /api/tenant/application-packages` serves it. */
export interface TenantApplicationPackages {
  on: boolean
}

/** Reads the switch through {@link readTenantRoute}, so a `403` or `404` is `unavailable` and any other failure is `failed`. */
export function fetchTenantApplicationPackages(signal?: AbortSignal): Promise<TenantRead<TenantApplicationPackages>> {
  return readTenantRoute(
    '/api/tenant/application-packages',
    signal,
    async (response) => (await response.json()) as TenantApplicationPackages,
    'Reading the application packages switch',
  )
}

/** Turns the switch on or off. A refusal past the quota carries the problem's title, any other failure has `null`. */
export async function setTenantApplicationPackages(
  on: boolean,
): Promise<{ ok: true } | { ok: false; title: string | null }> {
  const response = await apiFetch('/api/tenant/application-packages', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ on }),
  })
  return response.status === 204 ? { ok: true } : { ok: false, title: await quotaRefusalTitle(response) }
}
