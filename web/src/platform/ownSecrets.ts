import { apiFetch } from './api'

/** Proposed (#3926): the authoring request that last used a secret, as D149 asks. */
export interface SecretLastUsedBy {
  application: string
  requestId: string
  title: string
}

/**
 * Proposed (#3926): one of the person's secrets. Its value is never answered, not even in part, as D149 agrees. A setting that needs a person's value, such as the API key of a model binding, reads it by `name`.
 */
export interface OwnSecret {
  /** Letters, digits and underscores, starting with a letter, kept in upper case, such as `ANTHROPIC_API_KEY`. */
  name: string
  /** When the value was added or last changed, as an ISO 8601 time. */
  updatedAt: string
  /** When the secret was last used, as an ISO 8601 time, or `null` when never used, as D149 asks. */
  lastUsedAt: string | null
  /** Which request last used the secret, or `null` when never used, as D149 asks. */
  lastUsedBy: SecretLastUsedBy | null
}

/**
 * Proposed: `GET /api/me/secrets`, which no API answers yet (#3926). The signed-in person's secrets, sorted by name, as
 * a set is, see docs/reference/actions-and-controls.md#list-order.
 */
export interface OwnSecrets {
  secrets: OwnSecret[]
}

/**
 * Proposed (#3926): a secret's name. Letters, digits and underscores, starting with a letter; the server keeps it in
 * upper case, so `anthropic_api_key` and `ANTHROPIC_API_KEY` are one name.
 */
export const secretNamePattern = /^[A-Za-z][A-Za-z0-9_]*$/

/**
 * Proposed (#3926): why an add or a change failed. `taken` when the person already has a secret of that name, from
 * `409`, and `failed` for any other answer.
 */
export type SecretSaveFailure = 'taken' | 'failed'

/** Loads the signed-in person's secrets. A 401 shows the sign-in prompt. */
export async function fetchOwnSecrets(signal?: AbortSignal): Promise<OwnSecrets> {
  const response = await apiFetch('/api/me/secrets', { signal })
  if (!response.ok) {
    throw new Error(`Loading your secrets failed with status ${response.status}.`)
  }
  return (await response.json()) as OwnSecrets
}

/**
 * Proposed: `POST /api/me/secrets` with `{ name, sealedValue }` (#3926), answered `201`, or `409` when the name is
 * taken. The browser seals the value for the agent host, the only host that opens a person's secret today, as
 * docs/reference/keys-and-data-protection.md#key-policy says. The prototype sends the value unsealed.
 */
export async function addOwnSecret(name: string, value: string): Promise<SecretSaveFailure | null> {
  const response = await apiFetch('/api/me/secrets', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, sealedValue: value }),
  })
  if (response.status === 201) {
    return null
  }
  return response.status === 409 ? 'taken' : 'failed'
}

/**
 * Proposed: `PUT /api/me/secrets/{name}` with `{ sealedValue }` (#3926), answered `204`. The new value replaces the old,
 * whose data key is destroyed, as D149 agrees.
 */
export async function changeOwnSecret(name: string, value: string): Promise<SecretSaveFailure | null> {
  const response = await apiFetch(`/api/me/secrets/${encodeURIComponent(name)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sealedValue: value }),
  })
  return response.status === 204 ? null : 'failed'
}

/**
 * Proposed: `DELETE /api/me/secrets/{name}` (#3926), which removes the sealed value and its data key, so no copy opens
 * again, as D149 agrees. `true` when the server answers `204`.
 */
export async function removeOwnSecret(name: string): Promise<boolean> {
  const response = await apiFetch(`/api/me/secrets/${encodeURIComponent(name)}`, { method: 'DELETE' })
  return response.status === 204
}
