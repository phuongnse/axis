import { apiFetch } from './api'

/** A quota's `limit`, `null` for no limit, and what the tenant `used` now, `null` when nothing counts it. */
export interface TenantQuotaUse {
  limit: number | null
  used: number | null
}

/** One day of the tenant's usage, as `GET /api/tenant/usage` and `GET /api/cell/tenants/{id}/usage-days` serve it. Sizes are in bytes. */
export interface TenantUsageDay {
  day: string
  databaseBytes: number
  fileBytes: number
  users: number | null
  applications: number | null
  emailsSent: number
  connectorCalls: number
  workItemsRun: number
}

/** The tenant's quotas by key, and its last 30 days, newest first. */
export interface TenantUsage {
  quotas: Record<string, TenantQuotaUse>
  days: TenantUsageDay[]
}

/**
 * How near a quota is to its limit: `primary` below 80%, `warning` from 80%, and `danger` at the limit. The level is the
 * design token whose colour the bar takes, and `null` when the quota has no limit or no counted use, see
 * docs/reference/platform-pages.md#export-data-and-usage.
 */
export type QuotaLevel = 'primary' | 'warning' | 'danger'

/** The level of a quota's bar. A limit of 0 is at its limit, so it is `danger`, and it never divides by zero. */
export function quotaLevel({ limit, used }: TenantQuotaUse): QuotaLevel | null {
  if (limit === null || used === null) {
    return null
  }
  if (used >= limit) {
    return 'danger'
  }
  return used / limit >= 0.8 ? 'warning' : 'primary'
}

const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const

/** A size in the largest unit it fills, such as "1.5 MB", with the locale's number format. */
export function formatBytes(bytes: number, locale: string): string {
  let unitIndex = 0
  let value = bytes
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: units[unitIndex],
    maximumFractionDigits: 1,
  }).format(value)
}

/** A quota's amount: `storage` is a size through {@link formatBytes}, and any other quota is a count, in the locale's number format. */
export function formatQuotaAmount(key: string, value: number, locale: string): string {
  return key === 'storage' ? formatBytes(value, locale) : value.toLocaleString(locale)
}

/** Reads the usage. Any status but `200` gives `null`, and a status other than `404` or `403` is logged. */
export async function fetchTenantUsage(signal?: AbortSignal): Promise<TenantUsage | null> {
  const response = await apiFetch('/api/tenant/usage', { signal }, { promptSignInOnUnauthorized: false })
  if (!response.ok) {
    if (response.status !== 404 && response.status !== 403) {
      console.warn(`Reading the usage failed with status ${response.status}.`)
    }
    return null
  }
  return (await response.json()) as TenantUsage
}
