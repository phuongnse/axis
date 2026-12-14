import { apiFetch } from './api'
import { siteAddress } from './siteLinks'

/** The page a notification opens, by its declared name, with the raw page parameters. */
export interface NotificationOpen {
  page: string
  parameters: Record<string, unknown>
}

/** One notification as the list route serves it, with its texts rendered. */
export interface NotificationItem {
  id: string
  /** The release that sent the notification, or `null` for a tenant notice. */
  releaseId: string | null
  subject: string
  body: string
  open: NotificationOpen | null
  read: boolean
  createdAt: string
  /** The source that sent the notification, such as `authoringRequest`. */
  source: string
  /** An `action` notification asks the person to do something, see docs/reference/notifications.md#tenant-notices. */
  kind: 'info' | 'warning' | 'action'
  /** Whether an `action` notification is done, which takes it out of Needs action. */
  done: boolean
}

/** Which notifications the bell lists: all of them, the unread ones, or the action ones not yet done. */
export type NotificationFilter = 'all' | 'unread' | 'needsAction'

/** One page of the notifications the signed-in user sees, with the number unread across every page. */
export interface NotificationPage {
  items: NotificationItem[]
  page: number
  pageSize: number
  totalCount: number
  unreadCount: number
}

// The bell sits in the header of every page, so a 401 never shows the sign-in prompt from it.
const quiet = { promptSignInOnUnauthorized: false }

const filterQuery: Record<NotificationFilter, string> = {
  all: '',
  unread: '&unread=true',
  needsAction: '&needsAction=true',
}

/** Loads page `page` of the notifications at `path` that pass `filter`, newest first. */
export async function fetchNotifications(
  path: string,
  page: number,
  pageSize: number,
  filter: NotificationFilter = 'all',
  signal?: AbortSignal,
): Promise<NotificationPage> {
  const response = await apiFetch(`${path}?page=${page}&pageSize=${pageSize}${filterQuery[filter]}`, { signal }, quiet)
  if (!response.ok) {
    throw new Error(`Loading the notifications failed with ${response.status}`)
  }
  return (await response.json()) as NotificationPage
}

/** Marks one notification read for the signed-in user. */
export async function markNotificationRead(path: string, id: string): Promise<void> {
  const response = await apiFetch(`${path}/${encodeURIComponent(id)}/read`, { method: 'POST' }, quiet)
  if (!response.ok) {
    throw new Error(`Marking a notification read failed with ${response.status}`)
  }
}

/** Marks every notification the signed-in user sees read. */
export async function markAllNotificationsRead(path: string): Promise<void> {
  const response = await apiFetch(`${path}/read-all`, { method: 'POST' }, quiet)
  if (!response.ok) {
    throw new Error(`Marking the notifications read failed with ${response.status}`)
  }
}

/** Clears one notification from the signed-in user's list. */
export async function clearNotification(path: string, id: string): Promise<void> {
  const response = await apiFetch(`${path}/${encodeURIComponent(id)}/clear`, { method: 'POST' }, quiet)
  if (!response.ok) {
    throw new Error(`Clearing a notification failed with ${response.status}`)
  }
}

/** Clears every notification from the signed-in user's list, except the action notifications not yet done. */
export async function clearAllNotifications(path: string): Promise<void> {
  const response = await apiFetch(`${path}/clear-all`, { method: 'POST' }, quiet)
  if (!response.ok) {
    throw new Error(`Clearing the notifications failed with ${response.status}`)
  }
}

/**
 * The address of the page a notification opens: the page's path in the site, with one query entry
 * for each parameter that is not null. The platform's own site has the path `/`, and its pages are at `/{page}`.
 */
export function notificationAddress(sitePath: string, open: NotificationOpen): string {
  const page = open.page.toLowerCase()
  const path = sitePath === '/' ? `/${page}` : siteAddress(sitePath, page)
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(open.parameters)) {
    if (value !== null && value !== undefined) {
      query.append(name, String(value))
    }
  }
  const search = query.toString()
  return search ? `${path}?${search}` : path
}
