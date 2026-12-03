/** Answers a request in the browser. See {@link setApiGuard}. */
export type ApiGuard = (input: string, init?: RequestInit) => Response | Promise<Response>

/**
 * The guard that answers `/api/apps/` requests. Kept apart from `api.ts`, which loads the navigation, so the test setup can
 * reset the guard without loading it, see docs/testing.md#rules-for-tests.
 */
let guard: ApiGuard | null = null

/**
 * While set, answers every `/api/apps/` request in the browser and never sends it. Other requests
 * still go to the server. `null` clears the guard.
 */
export function setApiGuard(next: ApiGuard | null): void {
  guard = next
}

/** The guard set by {@link setApiGuard}, or `null` when none is set. */
export function apiGuard(): ApiGuard | null {
  return guard
}
