import type { FilterGroup } from './tableFilterModel'

/**
 * The address of a Studio resource, optionally at a path and with a field's drawer open, see
 * docs/reference/studio.md#route-and-address. Every link to a resource is built here.
 */
export function studioResourceAddress(
  application: string,
  resource: string,
  path?: string | null,
  field?: string | null,
): string {
  return `/studio?${new URLSearchParams({
    app: application,
    resource,
    ...(path ? { path } : {}),
    ...(field ? { field } : {}),
  })}`
}

/** The address of an AI request's page, `&view=requests&request=<id>`, see docs/reference/ai-authoring-in-studio.md. */
export function studioRequestAddress(application: string, id: string): string {
  return `/studio?${new URLSearchParams({ app: application, view: 'requests', request: id })}`
}

/** The address of the AI requests table, `&view=requests`, with its filter as `&filter=<json>` when it has one. */
export function studioRequestsAddress(application: string, filter?: FilterGroup): string {
  return `/studio?${new URLSearchParams({
    app: application,
    view: 'requests',
    ...(filter ? { filter: JSON.stringify(filter) } : {}),
  })}`
}

/** The address of an application in Studio, `/studio?app=<name>`, where `application` is its manifest name. */
export function studioApplicationAddress(application: string): string {
  return `/studio?${new URLSearchParams({ app: application })}`
}

/** The address of a release's page in Studio, `&view=release&release=<number>`. */
export function studioReleaseAddress(application: string, number: number): string {
  return `/studio?${new URLSearchParams({ app: application, view: 'release', release: String(number) })}`
}

/** The address of a package's workspace, `&view=packages&package=<id>`, with `&file=<path>&line=<n>` to open a file at a line. */
export function studioPackageAddress(application: string, packageId: string, file?: string, line?: number): string {
  return `/studio?${new URLSearchParams({
    app: application,
    view: 'packages',
    package: packageId,
    ...(file !== undefined ? { file } : {}),
    ...(line !== undefined ? { line: String(line) } : {}),
  })}`
}

/**
 * The package and the path inside it of a folder file, `packages/<id>/<path>`, or null for any other file. A package file
 * is told by its path alone, see docs/reference/studio-packages.md#diffs.
 */
export function packageFileOf(file: string): { packageId: string; path: string } | null {
  const match = /^packages\/([^/]+)\/(.+)$/.exec(file)
  return match ? { packageId: match[1], path: match[2] } : null
}

/** The address of a folder file at its line when it is a package's file, `packages/<id>/<path>`, and undefined otherwise. */
export function studioFileAddress(application: string, file: string, line?: number): string | undefined {
  const owner = packageFileOf(file)
  return owner ? studioPackageAddress(application, owner.packageId, owner.path, line) : undefined
}

/** The views of a Studio application that have an address of their own, besides a resource, a kind and a package. */
export type StudioView = 'releases' | 'history' | 'policies' | 'packages' | 'publish'

/** The address of a view of an application, `&view=<view>`, such as the Releases entry or the publish page. */
export function studioViewAddress(application: string, view: StudioView): string {
  return `/studio?${new URLSearchParams({ app: application, view })}`
}

/** The address of a kind's list in an application, `&kind=<kind>`, such as `kind=entity`. */
export function studioKindAddress(application: string, kind: string): string {
  return `/studio?${new URLSearchParams({ app: application, kind })}`
}

/** The address of an application's History view, or of one revision's page, `&revision=<id>`. */
export function studioHistoryAddress(application: string, revision?: string): string {
  return `/studio?${new URLSearchParams({ app: application, view: 'history', ...(revision ? { revision } : {}) })}`
}

/**
 * The parts of a page that open in a side panel, each named in the address by one parameter: an entity's field,
 * validation and index by name, and an item of a list of objects by its JSON Pointer, such as `item=/modules/0`.
 */
export const studioItemParts = ['field', 'validation', 'index', 'item'] as const
export type StudioItemPart = (typeof studioItemParts)[number]

/**
 * The address's parameters with the side panel of one part of the page open, `&field=<name>`, `&validation=<name>` or
 * `&index=<name>`, or `&item=<pointer>` for an item of a list of objects, or with every such panel closed for `null`, see
 * docs/reference/studio.md#route-and-address. The address names at most one open item, so opening one drops the others. A part opened with a `null` name, a new item, is in the
 * address by no name. Every other parameter stays as it is, so a link and a click on the item's name go to the same address.
 */
export function withStudioItem(
  params: URLSearchParams,
  open: { part: StudioItemPart; name: string | null } | null,
): URLSearchParams {
  const next = new URLSearchParams(params)
  for (const part of studioItemParts) {
    next.delete(part)
  }
  if (open !== null && open.name !== null) {
    next.set(open.part, open.name)
  }
  return next
}
