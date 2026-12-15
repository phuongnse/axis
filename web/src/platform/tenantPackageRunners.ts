import { apiFetch } from './api'
import { readTenantRoute, type TenantRead } from './tenantRead'
import type { UpdatedActor } from './updatedColumns'

/** A customer-hosted runner as `GET /api/tenant/package-runners` serves it, see docs/reference/user-administration.md#package-runners. */
export interface PackageRunner {
  id: string
  name: string
  clientId: string
  packages: { id: string; version: string }[]
  lastCallAt: string | null
  createdAt: string
  /** When the runner last changed, or `null` for a runner stored before the column existed. */
  updatedAt: string | null
  /** Who changed it: a person as `{ id, name }`, or the runner's own client id with a `null` name after a registration. */
  updatedBy: UpdatedActor
}

/** What `POST /api/tenant/package-runners` answers once: the client id and the secret, which the server keeps no copy of. */
export interface CreatedPackageRunner {
  id: string
  clientId: string
  clientSecret: string
}

const path = '/api/tenant/package-runners'

/** Reads the tenant's active runners through {@link readTenantRoute}, so a `403` or `404` is `unavailable` and any other failure is `failed`. */
export function fetchPackageRunners(signal?: AbortSignal): Promise<TenantRead<PackageRunner[]>> {
  return readTenantRoute(
    path,
    signal,
    async (response) => ((await response.json()) as { items: PackageRunner[] }).items,
    'Reading the package runners',
  )
}

/** What adding a runner came to: the runner, a need to sign in again, or any other failure. */
export type CreatePackageRunnerResult =
  { kind: 'ok'; runner: CreatedPackageRunner } | { kind: 'signInAgain' } | { kind: 'failed' }

/**
 * Adds a runner. Only a `403` whose problem type ends in `#recent-sign-in-required` asks for a fresh sign-in, and every
 * other refusal is a failure, see docs/reference/platform-pages.md#package-runners.
 */
export async function createPackageRunner(name: string): Promise<CreatePackageRunnerResult> {
  const response = await apiFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (response.status === 201) {
    return { kind: 'ok', runner: (await response.json()) as CreatedPackageRunner }
  }
  if (response.status === 403) {
    try {
      const problem = (await response.clone().json()) as { type?: unknown }
      if (typeof problem.type === 'string' && problem.type.endsWith('#recent-sign-in-required')) {
        return { kind: 'signInAgain' }
      }
    } catch {
      // A body that is not a problem is an ordinary refusal.
    }
  }
  return { kind: 'failed' }
}

/**
 * Revokes a runner. `204` is `ok`. `502` is `notFinished`: the server stored the revoke but could not delete the
 * client, and repeating the call finishes it.
 */
export async function revokePackageRunner(id: string): Promise<'ok' | 'notFinished' | 'failed'> {
  const response = await apiFetch(`${path}/${encodeURIComponent(id)}/revoke`, { method: 'POST' })
  if (response.status === 204) {
    return 'ok'
  }
  return response.status === 502 ? 'notFinished' : 'failed'
}
