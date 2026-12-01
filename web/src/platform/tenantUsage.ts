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

/**
 * The states of a subscription that a tenant administrator can see, see docs/reference/subscriptions.md#states. A
 * `deleting` or `deleted` tenant is suspended or gone, so nobody signs in to see it.
 */
export type TenantSubscriptionState = 'trialing' | 'active' | 'pastDue' | 'readOnly' | 'cancelled'

/**
 * Proposed: the cell's copy of the tenant's subscription, which the control plane sends, only to show it: the plan's name
 * by locale, the state and the next date, see docs/reference/subscriptions.md#what-a-tenant-administrator-sees.
 */
export interface TenantSubscription {
  planName: Record<string, string>
  state: TenantSubscriptionState
  /** The instant of the next step: the trial's end, the day after the paid-through date, or the next step of the clock. */
  nextAt: string
}

/** The tenant's quotas by key, and its last 30 days, newest first. */
export interface TenantUsage {
  quotas: Record<string, TenantQuotaUse>
  days: TenantUsageDay[]
  /** Proposed: the cell's copy of the subscription, `null` for a tenant with none in the control plane. */
  subscription?: TenantSubscription | null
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
