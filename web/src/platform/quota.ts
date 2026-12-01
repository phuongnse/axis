/** The problem reasons of the tenant refusals whose title the SPA shows, see docs/reference/subscriptions.md#the-read-only-tenant. */
const tenantRefusalReasons: readonly string[] = ['quota-exceeded', 'tenant-read-only']

/**
 * The title of a `403` that refuses a write for the tenant's sake: past a quota (`quota-exceeded`) or while the tenant is
 * read-only (`tenant-read-only`). It gives `null` for any other answer. It reads a clone of the body. See
 * docs/reference/subscriptions.md#the-read-only-tenant.
 */
export async function quotaRefusalTitle(response: Response): Promise<string | null> {
  if (response.status !== 403 || typeof response.clone !== 'function') {
    return null
  }
  try {
    const problem = (await response.clone().json()) as { reason?: unknown; title?: unknown }
    return typeof problem.reason === 'string' &&
      tenantRefusalReasons.includes(problem.reason) &&
      typeof problem.title === 'string' &&
      problem.title !== ''
      ? problem.title
      : null
  } catch {
    return null
  }
}

/**
 * A write refused for the tenant's sake: past a quota or while the tenant is read-only, see
 * docs/reference/subscriptions.md#the-read-only-tenant. `message` is the problem's title, which the SPA shows as is.
 */
export class QuotaRefusedError extends Error {}
