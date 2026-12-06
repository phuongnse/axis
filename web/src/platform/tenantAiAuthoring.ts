import { apiFetch } from './api'

/** Whether the tenant's AI authoring is on, as `GET /api/tenant/ai-authoring` serves it. */
export interface TenantAiAuthoring {
  on: boolean
}

/**
 * Reads the switch. A `403` or `404` gives `null` without a log, because the section stays out for a person who is not an
 * administrator, in a preview tenant and for a tenant with no directory row. Any other status throws.
 */
export async function fetchTenantAiAuthoring(signal?: AbortSignal): Promise<TenantAiAuthoring | null> {
  const response = await apiFetch('/api/tenant/ai-authoring', { signal }, { promptSignInOnUnauthorized: false })
  if (response.status === 403 || response.status === 404) {
    return null
  }
  if (!response.ok) {
    throw new Error(`Reading the AI authoring switch failed with status ${response.status}.`)
  }
  return (await response.json()) as TenantAiAuthoring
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
