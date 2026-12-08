import { apiFetch } from './api'
import { readTenantRoute, type TenantRead } from './tenantRead'
import { cellWriteAnswer, type CellHostRequest, type CellHostRequestState, type CellWriteResult } from './cell'

/**
 * Reads the hosts that the tenant asked for, sorted by host, through {@link readTenantRoute}, so a `403` or `404` is
 * `unavailable` and any other failure is `failed`. See docs/reference/tenant-lifecycle.md#hosts-by-a-tenant-administrator.
 */
export function fetchTenantHosts(signal?: AbortSignal): Promise<TenantRead<CellHostRequestState[]>> {
  return readTenantRoute(
    '/api/tenant/hosts',
    signal,
    async (response) => ((await response.json()) as { items: CellHostRequestState[] }).items,
    'Reading the hosts',
  )
}

/**
 * Requests the host `host` for the tenant and answers the DNS records to add. A 401 or 403 is a refusal and any other
 * 4xx, such as a host that is in use, comes back as the problem. A 5xx and a network error throw.
 */
export async function requestTenantHost(host: string): Promise<CellWriteResult<CellHostRequest>> {
  const response = await apiFetch('/api/tenant/hosts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ host }),
  })
  return cellWriteAnswer<CellHostRequest>(response, 'Requesting the host')
}
