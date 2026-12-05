import { apiFetch } from './api'

/** The providers of an AI connection, which `Axis.Tenancy.Platform.AiProviders` names on the server. */
export const aiProviderKinds = ['anthropic', 'openai-compatible'] as const

export type AiProviderKind = (typeof aiProviderKinds)[number]

/** One AI connection of the signed-in person, as served by `GET /api/me/ai-connections`. It never holds a secret value. */
export interface OwnAiConnection {
  id: string
  name: string
  provider: AiProviderKind
  /** The custom base URL, or `null` to use the provider's own API. */
  endpoint: string | null
  /** The name of the secret that holds the API key, in upper case, or `null` when the endpoint needs no key. It need not name a secret that exists. */
  secretName: string | null
  /** When the connection was last saved, as an ISO 8601 time. */
  updatedAt: string
  /** When the agent host last used the connection, as an ISO 8601 time, or `null` when it never did. */
  lastUsedAt: string | null
}

/** What a person gives when they add or change a connection. */
export interface OwnAiConnectionBody {
  name: string
  provider: AiProviderKind
  endpoint: string | null
  secretName: string | null
}

const jsonHeaders = { 'Content-Type': 'application/json' }

/** Loads the signed-in person's AI connections, sorted by name. A 401 shows the sign-in prompt. */
export async function fetchOwnAiConnections(signal?: AbortSignal): Promise<OwnAiConnection[]> {
  const response = await apiFetch('/api/me/ai-connections', { signal })
  if (!response.ok) {
    throw new Error(`Loading the AI connections failed with status ${response.status}.`)
  }
  return ((await response.json()) as { connections: OwnAiConnection[] }).connections
}

/** Adds a connection. Answers the status: 201 when added, 409 when the person already has a connection of that name. */
export async function addOwnAiConnection(body: OwnAiConnectionBody): Promise<number> {
  const response = await apiFetch('/api/me/ai-connections', {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify(body),
  })
  return response.status
}

/** Replaces a connection. Answers the status: 204 when changed, 409 when the name is another connection's. */
export async function changeOwnAiConnection(id: string, body: OwnAiConnectionBody): Promise<number> {
  const response = await apiFetch(`/api/me/ai-connections/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: jsonHeaders,
    body: JSON.stringify(body),
  })
  return response.status
}

/** Removes a connection and leaves its secret. Answers the status: 204 when removed. */
export async function removeOwnAiConnection(id: string): Promise<number> {
  const response = await apiFetch(`/api/me/ai-connections/${encodeURIComponent(id)}`, { method: 'DELETE' })
  return response.status
}
