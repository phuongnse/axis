import { apiFetch } from './api'

/**
 * Proposed, #4624: whether authors in the tenant may use AI authoring with their own key, as
 * `GET /api/tenant/ai-authoring` serves it.
 */
export interface TenantAiAuthoring {
  on: boolean
}

/**
 * Proposed, #4624: reads the tenant's AI authoring switch. A `403` or `404` returns `null` without logging, keeping
 * the section hidden from non-administrators and in preview tenants. Any other failure throws so the section shows its
 * load error.
 */
export async function fetchTenantAiAuthoring(signal?: AbortSignal): Promise<TenantAiAuthoring | null> {
  const response = await apiFetch('/api/tenant/ai-authoring', { signal }, { promptSignInOnUnauthorized: false })
  if (response.status === 403 || response.status === 404) {
    return null
  }
  if (!response.ok) {
    throw new Error(`Loading the AI authoring setting failed with status ${response.status}.`)
  }
  return (await response.json()) as TenantAiAuthoring
}

/** Proposed, #4624: turns the tenant's AI authoring switch on or off. */
export async function setTenantAiAuthoring(on: boolean): Promise<boolean> {
  const response = await apiFetch('/api/tenant/ai-authoring', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ on }),
  })
  return response.status === 204
}
