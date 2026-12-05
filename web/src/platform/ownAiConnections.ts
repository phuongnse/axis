import { apiFetch } from './api'

/**
 * Proposed (#3926): the API wire format an AI connection speaks, matching the installation's model binding kinds,
 * see docs/reference/model-bindings.md#bindings.
 */
export type AiProviderKind = 'anthropic' | 'openai-compatible'

/**
 * Proposed (#3926): one of the signed-in person's AI connections. It names a provider, an optional custom endpoint,
 * and the optional name of a secret from `/api/me/secrets` that holds its API key. Removing a connection leaves its
 * secret untouched.
 */
export interface OwnAiConnection {
  id: string
  name: string
  provider: AiProviderKind
  /** Custom API base URL, or `null` to use the provider's own API. */
  endpoint: string | null
  /** Name of the person's secret holding the API key, or `null` when the endpoint needs no key. */
  secretName: string | null
  /** When the connection was added or last changed, as an ISO 8601 time. */
  updatedAt: string
  /** When the connection was last used, as an ISO 8601 time, or `null` when never used. */
  lastUsedAt: string | null
}

/** Proposed (#3926): `GET /api/me/ai-connections`, sorted by `name`. No API answers it yet. */
export interface OwnAiConnections {
  connections: OwnAiConnection[]
}

/** Proposed (#3926): payload of `POST /api/me/ai-connections` and `PUT /api/me/ai-connections/{id}`. */
export interface OwnAiConnectionInput {
  name: string
  provider: AiProviderKind
  endpoint: string | null
  secretName: string | null
}

/** Proposed (#3926): why an add or edit failed. `taken` on `409` duplicate name, `failed` otherwise. */
export type AiConnectionSaveFailure = 'taken' | 'failed'

/** Proposed (#3926): loads the signed-in person's AI connections. */
export async function fetchOwnAiConnections(signal?: AbortSignal): Promise<OwnAiConnections> {
  const response = await apiFetch('/api/me/ai-connections', { signal })
  if (!response.ok) {
    throw new Error(`Loading your AI connections failed with status ${response.status}.`)
  }
  return (await response.json()) as OwnAiConnections
}

/** Proposed (#3926): adds an AI connection (`201`), or answers `'taken'` on `409`. */
export async function addOwnAiConnection(input: OwnAiConnectionInput): Promise<AiConnectionSaveFailure | null> {
  const response = await apiFetch('/api/me/ai-connections', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (response.status === 201) {
    return null
  }
  return response.status === 409 ? 'taken' : 'failed'
}

/** Proposed (#3926): updates an AI connection (`204`), or answers `'taken'` on `409`. */
export async function updateOwnAiConnection(
  id: string,
  input: OwnAiConnectionInput,
): Promise<AiConnectionSaveFailure | null> {
  const response = await apiFetch(`/api/me/ai-connections/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  if (response.status === 204) {
    return null
  }
  return response.status === 409 ? 'taken' : 'failed'
}

/** Proposed (#3926): removes an AI connection (`204`). Its secret stays in `/api/me/secrets`. */
export async function removeOwnAiConnection(id: string): Promise<boolean> {
  const response = await apiFetch(`/api/me/ai-connections/${encodeURIComponent(id)}`, { method: 'DELETE' })
  return response.status === 204
}
