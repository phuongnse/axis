import { apiFetch } from './api'

/**
 * What reading a tenant administration route came to: its value, `unavailable` for a `403` or `404`, or `failed` for any
 * other status and for a network error.
 */
export type TenantRead<T> = { kind: 'ok'; value: T } | { kind: 'unavailable' } | { kind: 'failed' }

/** The answer a section is mounted with. The users page leaves out a section whose route is `unavailable`. */
export type TenantAnswer<T> = Exclude<TenantRead<T>, { kind: 'unavailable' }>

/**
 * Reads a tenant administration route with `GET`. A `403` or `404` is `unavailable` and logs nothing, because the part stays
 * out for a person who is not an administrator, in a preview tenant and for a tenant with no directory row. Any other
 * status, a network error or a `body` that throws is `failed` and logged as `what`. An aborted read throws again, so the
 * caller can ignore it. See docs/reference/platform-pages.md#users-page.
 */
export async function readTenantRoute<T>(
  path: string,
  signal: AbortSignal | undefined,
  body: (response: Response) => Promise<T>,
  what: string,
): Promise<TenantRead<T>> {
  try {
    const response = await apiFetch(path, { signal }, { promptSignInOnUnauthorized: false })
    if (response.status === 403 || response.status === 404) {
      return { kind: 'unavailable' }
    }
    if (!response.ok) {
      console.warn(`${what} failed with status ${response.status}.`)
      return { kind: 'failed' }
    }
    return { kind: 'ok', value: await body(response) }
  } catch (error: unknown) {
    if (signal?.aborted) {
      throw error
    }
    console.warn(`${what} failed`, error)
    return { kind: 'failed' }
  }
}
