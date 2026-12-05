import { apiFetch } from './api'
import { loadAgentHostKey, sealForAgentHost, toBase64Url } from './agentHostKey'

/** One secret of the signed-in person, as served by `GET /api/me/secrets`. It never holds any part of the value. */
export interface OwnSecret {
  name: string
  /** When the value was last set, as an ISO 8601 time. */
  updatedAt: string
  /** When the agent host last used the secret, as an ISO 8601 time, or `null` when it never did. */
  lastUsedAt: string | null
}

const info = new TextEncoder().encode('axis person secret v1')
const jsonHeaders = { 'Content-Type': 'application/json' }

/**
 * Seals the value for the agent host and answers it as base64url without padding. The info is `axis person secret v1`
 * and the associated data is the person's id, a zero byte and the name in upper case, so a sealed value opens only for
 * its owner and its name, see docs/reference/user-administration.md#a-persons-secrets-and-ai-connections. It throws, and
 * so nothing is sent, when no agent host key is published or the key fails the browser's check.
 */
async function sealOwnSecret(personId: string, name: string, value: string): Promise<string> {
  const key = await loadAgentHostKey()
  if (key === null) {
    throw new Error('No agent host key is published, so the secret cannot be sealed.')
  }
  const aad = new TextEncoder().encode(`${personId}\0${name.toUpperCase()}`)
  return toBase64Url(await sealForAgentHost(key, new TextEncoder().encode(value), info, aad))
}

function secretPath(name: string): string {
  return `/api/me/secrets/${encodeURIComponent(name)}`
}

/** Loads the signed-in person's secrets, sorted by name. A 401 shows the sign-in prompt. */
export async function fetchOwnSecrets(signal?: AbortSignal): Promise<OwnSecret[]> {
  const response = await apiFetch('/api/me/secrets', { signal })
  if (!response.ok) {
    throw new Error(`Loading the secrets failed with status ${response.status}.`)
  }
  return ((await response.json()) as { secrets: OwnSecret[] }).secrets
}

/** Adds a secret. Answers the status: 201 when added, 409 when the person already has a secret of that name. */
export async function addOwnSecret(personId: string, name: string, value: string): Promise<number> {
  const sealedValue = await sealOwnSecret(personId, name, value)
  const response = await apiFetch('/api/me/secrets', {
    method: 'POST',
    headers: jsonHeaders,
    body: JSON.stringify({ name, sealedValue }),
  })
  return response.status
}

/** Replaces a secret's value. Answers the status: 204 when replaced. */
export async function changeOwnSecret(personId: string, name: string, value: string): Promise<number> {
  const sealedValue = await sealOwnSecret(personId, name, value)
  const response = await apiFetch(secretPath(name), {
    method: 'PUT',
    headers: jsonHeaders,
    body: JSON.stringify({ sealedValue }),
  })
  return response.status
}

/** Removes a secret. Answers the status: 204 when removed. */
export async function removeOwnSecret(name: string): Promise<number> {
  const response = await apiFetch(secretPath(name), { method: 'DELETE' })
  return response.status
}
