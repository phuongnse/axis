import { apiFetch } from './api'
import { readTenantRoute, type TenantRead } from './tenantRead'

/** Whether the tenant's AI authoring is on, as `GET /api/tenant/ai-authoring` serves it. */
export interface TenantAiAuthoring {
  on: boolean
}

/** Reads the switch through {@link readTenantRoute}, so a `403` or `404` is `unavailable` and any other failure is `failed`. */
export function fetchTenantAiAuthoring(signal?: AbortSignal): Promise<TenantRead<TenantAiAuthoring>> {
  return readTenantRoute(
    '/api/tenant/ai-authoring',
    signal,
    async (response) => (await response.json()) as TenantAiAuthoring,
    'Reading the AI authoring switch',
  )
}

/** Turns the switch on or off and answers the status, which is `204` when it was saved. */
export async function setTenantAiAuthoring(on: boolean): Promise<number> {
  const response = await apiFetch('/api/tenant/ai-authoring', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ on }),
  })
  return response.status
}
