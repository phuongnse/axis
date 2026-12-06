import { apiGuard } from './apiGuard'
import { assignLocation } from './navigation'
import { requireSignIn } from './signInNeeded'

const unsafeMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** Options of {@link apiFetch}. */
export interface ApiFetchOptions {
  /** Whether a 401 shows the sign-in prompt. Defaults to `true`. */
  promptSignInOnUnauthorized?: boolean
}

const guardedPrefix = '/api/apps/'

/** The server's sign-in address, which brings the browser back to the local path `returnUrl`. */
export function signInUrl(returnUrl: string): string {
  return `/api/auth/sign-in?returnUrl=${encodeURIComponent(returnUrl)}`
}

/** The cell console's sign-in address, which brings the browser back to the local path `returnUrl`. */
export function cellSignInUrl(returnUrl: string): string {
  return `/api/cell/auth/sign-in?returnUrl=${encodeURIComponent(returnUrl)}`
}

/** The server's sign-in address that makes the identity provider ask for credentials again, then returns to `returnUrl`. */
export function reauthenticateUrl(returnUrl: string): string {
  return `${signInUrl(returnUrl)}&reauthenticate=true`
}

/** The identity provider's own steps that the sign-in route starts for the account page. */
export type AccountAction = 'UPDATE_PASSWORD' | 'CONFIGURE_TOTP' | `delete_credential:${string}`

/** The server's sign-in address that runs the identity provider's `action`, then returns to `returnUrl`. */
export function accountActionUrl(returnUrl: string, action: AccountAction): string {
  return `${signInUrl(returnUrl)}&action=${encodeURIComponent(action)}`
}

/** The shell's sign-in card, where the server sends the browser after a refused sign-in. */
export const signInFailedPath = '/?signIn=failed'

/** The shell's sign-in card, where the server sends the browser after the person declined the terms step. */
export const signInDeclinedPath = '/?signIn=declined'

/** The shell's signed-out card, where the identity provider sends the browser after sign-out. */
export const signedOutPath = '/?signedOut'

/** The three cards on `/`: a refused sign-in, a declined terms step and a signed-out person. */
export type SignInCardState = 'refused' | 'declined' | 'signedOut'

/** The card the address asks for, or `null` when it is not the address of one of the three cards on `/`. */
export function signInCardState(pathname: string, search: string): SignInCardState | null {
  if (pathname !== '/') {
    return null
  }
  const params = new URLSearchParams(search)
  const signIn = params.get('signIn')
  if (signIn === 'failed') {
    return 'refused'
  }
  if (signIn === 'declined') {
    return 'declined'
  }
  return params.has('signedOut') ? 'signedOut' : null
}

/** Whether the address is one of the three cards on `/`: a refused sign-in, a declined terms step or a signed-out person. */
export function isSignInCardAddress(pathname: string, search: string): boolean {
  return signInCardState(pathname, search) !== null
}

/**
 * Sends the browser to sign in, and back to the current page with its query string after. On either
 * card of `/` the return address is `/`, so a retry does not land on the card again. `urlOf` gives the
 * sign-in address of the realm, the tenant's by default.
 */
export function startSignIn(urlOf: (returnUrl: string) => string = signInUrl): void {
  const { pathname, search } = window.location
  assignLocation(urlOf(isSignInCardAddress(pathname, search) ? '/' : pathname + search))
}

/**
 * `fetch` for `/api`. Unsafe requests carry the CSRF header from D23, which a page on another site
 * cannot set without a CORS preflight. Other requests pass through unchanged. A 401 means the
 * session is missing or expired, so it shows the sign-in prompt unless `promptSignInOnUnauthorized`
 * is `false`. Only the person's click on the prompt starts sign-in. The response comes back either
 * way. While a guard is set (see `apiGuard.ts`), an `/api/apps/` request gets the guard's answer
 * instead, without the CSRF header or the prompt.
 */
export async function apiFetch(
  input: string,
  init?: RequestInit,
  { promptSignInOnUnauthorized = true }: ApiFetchOptions = {},
): Promise<Response> {
  const guard = apiGuard()
  if (guard && input.startsWith(guardedPrefix)) {
    return guard(input, init)
  }
  const response = await send(input, init)
  if (response.status === 401 && promptSignInOnUnauthorized) {
    requireSignIn()
  }
  return response
}

function send(input: string, init?: RequestInit): Promise<Response> {
  if (!unsafeMethods.has((init?.method ?? 'GET').toUpperCase())) {
    return fetch(input, init)
  }
  const headers = new Headers(init?.headers)
  headers.set('X-Axis-Csrf', '1')
  return fetch(input, { ...init, headers })
}
