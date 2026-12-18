import { apiFetch } from './api'
import { forbidden } from './inspection'
import type { JsonPatchOperation } from './jsonPatch'
import { type ModuleKind, moduleKinds } from './moduleKinds'
import { packageFileOf } from './studioAddress'
import { QuotaRefusedError, quotaRefusalTitle } from './quota'
import { sortByName } from './listOrder'
import type { StatusTone } from './statusTones'
import { kindSingular, sidebarRank } from './studioKinds'
import type { EntityWidgetMetadata, PageMetadata } from './site'

/** The server did not answer a Studio request, or answered it with 502, 503 or 504. */
export class ServerUnreachableError extends Error {}

const unavailableStatuses = new Set([502, 503, 504])

/** The waits before each `GET /api/me` while the server is unreachable. The last wait repeats. */
export const reconnectDelays = [500, 1000, 2000, 4000]

/** `apiFetch` for Studio. A request that gets no answer, or an unavailable status, throws {@link ServerUnreachableError}. */
async function studioFetch(path: string, init?: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await apiFetch(path, init)
  } catch (error) {
    if (init?.signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
      throw error
    }
    throw new ServerUnreachableError(`The server did not answer '${path}'.`)
  }
  if (unavailableStatuses.has(response.status)) {
    throw new ServerUnreachableError(`'${path}' answered with status ${response.status}.`)
  }
  return response
}

/**
 * Resolves once `GET /api/me` answers with anything but no answer or 502, 503 or 504. It does not show the sign-in prompt on
 * a 401, because the reloads after the reconnect do. It rejects when `signal` aborts.
 */
export async function waitForServer(signal: AbortSignal, delays: readonly number[] = reconnectDelays): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    await pause(delays[Math.min(attempt, delays.length - 1)], signal)
    try {
      const response = await apiFetch('/api/me', { signal }, { promptSignInOnUnauthorized: false })
      if (!unavailableStatuses.has(response.status)) {
        return
      }
    } catch (error) {
      if (signal.aborted) {
        throw error
      }
    }
  }
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal.reason)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** A diagnostic of an expression check. `start` and `end` are UTF-16 offsets into the expression, and `end` is exclusive. */
export interface ExpressionDiagnostic {
  code: string
  message: string
  start: number
  end: number
}

/**
 * The reading of an expression, see docs/reference/authoring.md#expression-check. A group reads its `items`, a phrase
 * fills the text `shell.studio.expression.reads.{words}` with its `slots`, a name is a field, and a value is a literal.
 */
export type ExpressionReading =
  | { kind: 'all' | 'any' | 'notAll' | 'none'; items: ExpressionReading[] }
  | { kind: 'phrase'; words: string; slots: ExpressionReading[][] }
  | { kind: 'name'; name: string; labelKey: string | null }
  | { kind: 'value'; type: string; value: unknown; labelKey: string | null }

/** The answer of an expression check. `type` and `reading` are `null` when there is a diagnostic. */
export interface ExpressionCheck {
  type: string | null
  diagnostics: ExpressionDiagnostic[]
  reading: ExpressionReading | null
}

/**
 * Checks one expression where it stands, without saving it. Any status other than 200 answers `null`, and the
 * check does not show the sign-in prompt on a 401. It rejects when the server does not answer.
 */
export async function checkStudioExpression(
  application: string,
  resourceId: string,
  path: string,
  expression: string,
  signal?: AbortSignal,
): Promise<ExpressionCheck | null> {
  const response = await apiFetch(
    `/api/studio/apps/${encodeURIComponent(application)}/expressions/check`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resourceId, path, expression }),
      signal,
    },
    { promptSignInOnUnauthorized: false },
  )
  if (!response.ok) {
    return null
  }
  return (await response.json()) as ExpressionCheck
}

/** One function or aggregate that an expression place allows, as the expression scope lists it. */
export interface ExpressionScopeFunction {
  name: string
  parameters: string[]
  result: string
  group: string
  example: string
  description: string
}

/**
 * The answer of an expression scope request: the type the place needs, `null` when any type will do, the fields in
 * scope and the functions the place allows.
 */
export interface ExpressionScope {
  type: string | null
  /** Proposed (#5032): optional `group` (`'field' | 'parameter' | 'payload'`) and `source` so the panel shows where each Data item comes from. */
  fields: {
    name: string
    labelKey: string | null
    type: string | null
    group?: 'field' | 'parameter' | 'payload'
    source?: string
  }[]
  functions: ExpressionScopeFunction[]
}

/**
 * Loads what one expression place offers, for the draft as it stands. Any status other than 200 answers `null`, and
 * the request does not show the sign-in prompt on a 401. It rejects when the server does not answer.
 */
export async function fetchStudioExpressionScope(
  application: string,
  resourceId: string,
  path: string,
  draft: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<ExpressionScope | null> {
  const response = await apiFetch(
    `/api/studio/apps/${encodeURIComponent(application)}/expressions/scope`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resourceId, path, draft }),
      signal,
    },
    { promptSignInOnUnauthorized: false },
  )
  if (!response.ok) {
    return null
  }
  return (await response.json()) as ExpressionScope
}

/**
 * An application in the list of `GET /api/studio/apps`. `id` is the manifest `id`, null when the manifest has none.
 * `titles` and `descriptions` map a locale to a text and are empty when the folder gives none.
 */
export interface StudioApplication {
  name: string
  id?: string | null
  titles: Record<string, string>
  descriptions: Record<string, string>
}

/** The title of an application in `locale`, then in `en`, then its `name`. */
export function studioAppTitle(app: StudioApplication, locale: string): string {
  return textIn(app.titles, locale) ?? app.name
}

/** The description of an application in `locale`, then in `en`, or null when it has none. */
export function studioAppDescription(app: StudioApplication, locale: string): string | null {
  return textIn(app.descriptions, locale) ?? null
}

/**
 * An application template in the list of `GET /api/studio/templates`. `title` and `description` hold `en` and `vi`.
 * `builtIn` is true for a built-in application, and the server lists those first.
 */
export interface StudioTemplate {
  id: string
  version: string
  builtIn: boolean
  title: Record<string, string>
  description: Record<string, string>
}

/** The answer of a create: the new application's name and diagnostics, or why it was refused. */
export type CreateApplicationResult =
  { status: 'created'; name: string; diagnostics: StudioDiagnostic[] } | { status: 'conflict' } | { status: 'invalid' }

/**
 * A resource in the list of `GET /api/studio/apps/{application}/resources`. `name` is `null` when the file has none.
 * `usedBy` counts the references that point at the resource, so one resource that refers twice counts twice.
 */
export interface StudioResourceItem {
  id: string
  kind: string
  name: string | null
  file: string
  version: string
  usedBy: number
  /**
   * The resource's label or title text by locale. It is empty for a kind that has none, and absent on a resource that
   * the client created, since the create route does not answer it.
   */
  titles?: Record<string, string>
  /** The resource's description text by locale. It is empty for a resource with none, and absent on one that the client created. */
  descriptions?: Record<string, string>
  /** The locale of a text resource, else `null`. Absent on a resource that the client created. */
  locale?: string | null
}

/** A resource with its content, as `GET /api/studio/apps/{application}/resources/{id}` answers. */
export interface StudioResource extends StudioResourceItem {
  content: Record<string, unknown>
}

/** What a patch answers: the new version, and the diagnostics of the folder after the write. */
export type PatchResult = { status: 'saved'; version: string; diagnostics: StudioDiagnostic[] } | { status: 'conflict' }

/** What the draft page metadata route answers: the page as the site would serve it, or `null` when it cannot be drawn. */
export interface StudioPageMetadataAnswer {
  page: PageMetadata | null
  diagnostics: StudioDiagnostic[]
}

/** What the draft page metadata route answers for a form: the form widget as the site would serve it, or `null`. */
export interface StudioFormMetadataAnswer {
  widget: EntityWidgetMetadata | null
  diagnostics: StudioDiagnostic[]
}

async function postDraftMetadata(
  application: string,
  id: string,
  draft: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/resources/${encodeURIComponent(id)}/page-metadata`
  const response = await studioFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(draft),
    signal,
  })
  if (response.status !== 200) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  return response.json()
}

/**
 * Asks for the metadata an unsaved page would have, without saving it. Any status other than 200 throws, as does a
 * server that does not answer.
 */
export async function fetchStudioPageMetadata(
  application: string,
  id: string,
  draft: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<StudioPageMetadataAnswer> {
  return (await postDraftMetadata(application, id, draft, signal)) as StudioPageMetadataAnswer
}

/**
 * Loads the metadata of a page of the module version that the application pins, so Studio can draw it on the page
 * designer's canvas. `id` is
 * the id written in the module's file. Any status other than 200 throws, as does a server that does not answer.
 */
export async function fetchStudioModulePageMetadata(
  application: string,
  module: string,
  id: string,
  signal?: AbortSignal,
): Promise<StudioPageMetadataAnswer> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/modules/${encodeURIComponent(module)}/resources/${encodeURIComponent(id)}/page-metadata`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioPageMetadataAnswer
}

/** Asks for the form widget an unsaved form would have, in the same way as {@link fetchStudioPageMetadata}. */
export async function fetchStudioFormMetadata(
  application: string,
  id: string,
  draft: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<StudioFormMetadataAnswer> {
  return (await postDraftMetadata(application, id, draft, signal)) as StudioFormMetadataAnswer
}

/**
 * Asks for the form widget an unsaved form of a module would have, with the application's layer on it. The draft goes to
 * the module's draft page metadata route. Any status other than 200 throws, as does a server that does not answer.
 */
export async function fetchStudioModuleFormMetadata(
  application: string,
  module: string,
  id: string,
  draft: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<StudioFormMetadataAnswer> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/modules/${encodeURIComponent(module)}/resources/${encodeURIComponent(id)}/page-metadata`
  const response = await studioFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(draft),
    signal,
  })
  if (response.status !== 200) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioFormMetadataAnswer
}

/** A compile diagnostic of a Studio folder. `resourceId` is `null` when it belongs to no resource. */
export interface StudioDiagnostic {
  code: string
  severity: 'error' | 'warning'
  message: string
  file: string
  path: string
  resourceId: string | null
  /**
   * Only a build's diagnostics carry them: the place in `file`, counted from 1, see
   * docs/reference/studio-packages.md#the-authoring-api. A package file's problem opens at `line`, or at the top.
   */
  line?: number
  column?: number
  /**
   * Only an accept's `AXC0377` carries these: the author name and the time of the newest revision that changed the
   * resource or file. Both are `null` when none is found, see docs/reference/authoring-requests.md#accepting.
   */
  changedBy?: string | null
  changedAt?: string | null
}

/** The tone of a problem's severity: an error is `danger` and a warning is `attention`. */
export function severityTone(severity: StudioDiagnostic['severity']): StatusTone {
  return severity === 'error' ? 'danger' : 'attention'
}

/** The platform text of a problem's severity, "Error" or "Warning". */
export function severityText(t: (key: string) => string, severity: StudioDiagnostic['severity']): string {
  return t(`shell.studio.problems.severity.${severity}`)
}

/** The other end of a reference. Each type writes only its own fields. */
export type StudioReferenceNode =
  | { type: 'resource'; id: string; kind: string; name: string | null; file: string }
  | { type: 'text'; key: string }
  | { type: 'package'; id: string }
  | { type: 'module'; id: string }

/**
 * One reference. `file` and `path` are always in the resource that holds the reference, and `node` is the other end.
 */
export interface StudioReference {
  relation: string
  file: string
  path: string
  node: StudioReferenceNode
}

/** What a resource refers to (`uses`) and what refers to it (`usedBy`). */
export interface StudioResourceReferences {
  uses: StudioReference[]
  usedBy: StudioReference[]
}

/** The text key of a relation's "How it is used" text, such as `shell.studio.relation.fieldTarget` for `field target`. */
export function relationTextKey(relation: string): string {
  return `shell.studio.relation.${relation.replace(/ (\w)/g, (_, letter: string) => letter.toUpperCase())}`
}

/** A field of an entity in `GET .../names`. `target` and `values` are `null` when the field has none. */
export interface StudioNameField {
  name: string
  /** The key of the field's label in `texts`, or `null` when it has none. */
  labelKey?: string | null
  type: string
  target: string | null
  values: string[] | null
  /** Whether the entity file marks the field `unique`, see docs/reference/authoring.md#names. */
  unique: boolean
}

/** The names of one kind in `GET .../names`. `module` is the module id, or `null` for the application's own. */
export interface StudioNameEntity {
  id: string
  name: string
  labelKey?: string | null
  module: string | null
  fields: StudioNameField[]
}

/**
 * A data source in `GET .../names`. `groupBy` lists the group fields of a grouped data source, and is `null` for a plain
 * one. A grouped data source's `columns` are its group fields, then its measures.
 */
export interface StudioNameDataSource {
  id: string
  name: string
  labelKey?: string | null
  module: string | null
  parameters: { name: string; type: string }[]
  columns: { name: string; type: string | null }[]
  groupBy: string[] | null
}

/** A process step in `GET .../names`. `outcomes` is empty for a step that is not a task. */
export interface StudioNameStep {
  name: string
  labelKey?: string | null
  type: string
  outcomes: string[]
}

/** A named resource in `GET .../names`, such as a role. */
export interface StudioNameResource {
  id: string
  name: string
  labelKey?: string | null
}

/**
 * A resource in `GET .../names` that a module may hold: a sequence, form, seed, trigger, scenario or text resource.
 * `module` is the module id, or `null` for the application's own. A module resource's `name` is `<module>/<name>`.
 */
export interface StudioNameModuleResource {
  id: string
  name: string
  labelKey?: string | null
  module: string | null
}

/** A page in `GET .../names`, with the parameters it declares. `module` is the module id, or `null` for the application's own. */
export interface StudioNamePage {
  id: string
  name: string
  labelKey?: string | null
  module: string | null
  parameters: { name: string; type: string; required: boolean }[]
}

/** A policy in `GET .../names`. `module` is the module id, or `null` for the application's own. */
export interface StudioNamePolicy {
  id: string
  name: string
  labelKey?: string | null
  module: string | null
}

/** A text key in `GET .../names`, with its text in each locale that has it. */
export interface StudioNameText {
  key: string
  texts: Record<string, string>
  usedBy: number
}

/** Every name an application defines, as `GET /api/studio/apps/{application}/names` answers it. */
export interface StudioNames {
  locales: string[]
  entities: StudioNameEntity[]
  dataSources: StudioNameDataSource[]
  processes: {
    id: string
    name: string
    labelKey?: string | null
    module: string | null
    entity: string | null
    parameters: { name: string; type: string }[]
    steps: StudioNameStep[]
  }[]
  rules: {
    id: string
    name: string
    labelKey?: string | null
    module: string | null
    parameters: { name: string; type: string }[]
    resultType: string
  }[]
  connectors: { id: string; name: string; labelKey?: string | null; operations: { name: string }[] }[]
  events: {
    id: string
    name: string
    labelKey?: string | null
    module: string | null
    entity: string
    fields: { name: string; type: string }[]
  }[]
  roles: StudioNameResource[]
  sequences: StudioNameModuleResource[]
  forms: StudioNameModuleResource[]
  pages: StudioNamePage[]
  policies: StudioNamePolicy[]
  contracts: { id: string; name: string; labelKey?: string | null; module: string }[]
  texts: StudioNameText[]
  seeds: StudioNameModuleResource[]
  triggers: StudioNameModuleResource[]
  scenarios: StudioNameModuleResource[]
  textResources: StudioNameModuleResource[]
}

/**
 * The answer to a create: the new resource as the list shows it and the folder's diagnostics after the write, `conflict`
 * when the id or the target file exists, or `invalid` when the name or the locale is refused.
 */
export type CreateResult =
  | { status: 'created'; item: StudioResourceItem; diagnostics: StudioDiagnostic[] }
  | { status: 'conflict' }
  | { status: 'invalid' }

/** The answer to a delete: the folder's diagnostics after it, or `conflict` when the file changed since it was read. */
export type DeleteResult = { status: 'deleted'; diagnostics: StudioDiagnostic[] } | { status: 'conflict' }

/** The resources of one kind, sorted by name, or by file when a resource has no name. */
export interface ResourceGroup {
  kind: string
  items: StudioResourceItem[]
}

/**
 * Loads the applications Studio may edit. A 403 returns {@link forbidden}. A 401 shows the sign-in prompt and
 * throws, as any other failure does.
 */
export async function fetchStudioApps(signal?: AbortSignal): Promise<StudioApplication[] | typeof forbidden> {
  const response = await studioFetch('/api/studio/apps', { signal })
  if (response.status === 403) {
    return forbidden
  }
  if (!response.ok) {
    throw new Error(`Loading the Studio applications failed with status ${response.status}.`)
  }
  return ((await response.json()) as { items: StudioApplication[] }).items
}

/** Loads the newest installed version of each application template. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function fetchStudioTemplates(signal?: AbortSignal): Promise<StudioTemplate[]> {
  const response = await studioFetch('/api/studio/templates', { signal })
  if (!response.ok) {
    throw new Error(`Loading the Studio templates failed with status ${response.status}.`)
  }
  return ((await response.json()) as { items: StudioTemplate[] }).items
}

/**
 * Creates an application, blank without a `template`, and returns its name and diagnostics. A `409` is a name that is
 * taken and a `400` a refused name. Any other failure throws.
 */
export async function createStudioApp(name: string, template?: string): Promise<CreateApplicationResult> {
  const response = await studioFetch('/api/studio/apps', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(template === undefined ? { name } : { name, template }),
  })
  if (response.status === 409) {
    return { status: 'conflict' }
  }
  if (response.status === 400) {
    return { status: 'invalid' }
  }
  if (!response.ok) {
    throw new Error(`Posting '/api/studio/apps' failed with status ${response.status}.`)
  }
  const body = (await response.json()) as { name: string; diagnostics: StudioDiagnostic[] }
  return { status: 'created', name: body.name, diagnostics: body.diagnostics }
}

/** Loads the resources of an application's folder, sorted by file. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function fetchStudioResources(application: string, signal?: AbortSignal): Promise<StudioResourceItem[]> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/resources`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return ((await response.json()) as { items: StudioResourceItem[] }).items
}

/** Loads the compile diagnostics of an application's folder. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function fetchStudioDiagnostics(application: string, signal?: AbortSignal): Promise<StudioDiagnostic[]> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/diagnostics`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return ((await response.json()) as { diagnostics: StudioDiagnostic[] }).diagnostics
}

/** Loads every name the application defines, for the reference pickers and expression completion. */
export async function fetchStudioNames(application: string, signal?: AbortSignal): Promise<StudioNames> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/names`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioNames
}

/**
 * One file of an application's package, as `GET .../package-files` lists it. `version` is the SHA-256 of its bytes.
 * `updatedAt` and `updatedBy` are the file's last Studio write, and `null` unless the file still has the version that the
 * write left, see docs/reference/studio-packages.md#the-authoring-api.
 */
export interface StudioPackageFileItem {
  package: string
  path: string
  version: string
  updatedAt: string | null
  updatedBy: StudioWriter | null
}

/** The path of a package file's route, each segment of the id and the path encoded. */
function packageFilePath(application: string, pkg: string, path: string): string {
  const segments = path.split('/').map(encodeURIComponent).join('/')
  return `/api/studio/apps/${encodeURIComponent(application)}/packages/${encodeURIComponent(pkg)}/files/${segments}`
}

/**
 * Loads the files under `packages/` of an application's working folder, sorted by file, see
 * docs/reference/studio-packages.md#the-authoring-api. A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function fetchStudioPackageFiles(
  application: string,
  signal?: AbortSignal,
): Promise<StudioPackageFileItem[]> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/package-files`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return ((await response.json()) as { items: StudioPackageFileItem[] }).items
}

/**
 * Reads one file of an application's package, as text with its version. It answers `null` for a 404. A 401 shows the
 * sign-in prompt and throws, as any other failure does.
 */
export async function fetchStudioPackageFile(
  application: string,
  pkg: string,
  path: string,
  signal?: AbortSignal,
): Promise<{ content: string; version: string } | null> {
  const route = packageFilePath(application, pkg, path)
  const response = await studioFetch(route, { signal })
  if (response.status === 404) {
    return null
  }
  if (!response.ok) {
    throw new Error(`Loading '${route}' failed with status ${response.status}.`)
  }
  const { content, version } = (await response.json()) as { content: string; version: string }
  return { content, version }
}

/** What creating a package file answers: the new file's version and the folder's diagnostics, or why nothing was written. */
export type CreatePackageFileResult =
  | { status: 'created'; version: string; diagnostics: StudioDiagnostic[] }
  | { status: 'conflict' }
  | { status: 'invalid' }

/**
 * Creates one file of an application's package with `If-None-Match: *`, so it never replaces a file. A 409 means the file
 * exists, and a 400 means the server refuses the package or the path. Nothing is written for either. A quota refusal
 * throws a {@link QuotaRefusedError}. A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function createStudioPackageFile(
  application: string,
  pkg: string,
  path: string,
  content: string,
): Promise<CreatePackageFileResult> {
  const route = packageFilePath(application, pkg, path)
  const response = await studioFetch(route, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' },
    body: JSON.stringify({ content }),
  })
  if (response.status === 409) {
    return { status: 'conflict' }
  }
  const title = await quotaRefusalTitle(response)
  if (title !== null) {
    throw new QuotaRefusedError(title)
  }
  if (response.status === 400) {
    return { status: 'invalid' }
  }
  if (!response.ok) {
    throw new Error(`Creating '${route}' failed with status ${response.status}.`)
  }
  const body = (await response.json()) as { version: string; diagnostics: StudioDiagnostic[] }
  return { status: 'created', version: body.version, diagnostics: body.diagnostics }
}

/** What moving package files answers: the folder's diagnostics, or that a file changed or a new path is taken (`conflict`), or that a path or the body is refused (`invalid`). */
export type MovePackageFilesResult =
  { status: 'moved'; diagnostics: StudioDiagnostic[] } | { status: 'conflict' } | { status: 'invalid' }

/**
 * Moves files of an application's package as one revision, each with the version it was read at, see
 * docs/reference/studio-packages.md#the-authoring-api. A 409 and a 400 write nothing. A 401 shows the sign-in prompt and
 * throws, as any other failure does.
 */
export async function moveStudioPackageFiles(
  application: string,
  pkg: string,
  moves: readonly { from: string; to: string; version: string }[],
): Promise<MovePackageFilesResult> {
  const route = `/api/studio/apps/${encodeURIComponent(application)}/packages/${encodeURIComponent(pkg)}/move`
  const response = await studioFetch(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ moves }),
  })
  if (response.status === 409) {
    return { status: 'conflict' }
  }
  if (response.status === 400) {
    return { status: 'invalid' }
  }
  if (!response.ok) {
    throw new Error(`Posting '${route}' failed with status ${response.status}.`)
  }
  return { status: 'moved', diagnostics: ((await response.json()) as { diagnostics: StudioDiagnostic[] }).diagnostics }
}

/** What deleting a package file answers: the folder's diagnostics, or that the file changed since (`conflict`) or is gone (`missing`). */
export type DeletePackageFileResult =
  { status: 'deleted'; diagnostics: StudioDiagnostic[] } | { status: 'conflict' } | { status: 'missing' }

/**
 * Deletes one file of an application's package, with the version it was read at in `If-Match`, see
 * docs/reference/studio-packages.md#the-authoring-api. A 409 and a 404 write nothing. A 401 shows the sign-in prompt and
 * throws, as any other failure does.
 */
export async function deleteStudioPackageFile(
  application: string,
  pkg: string,
  path: string,
  version: string,
): Promise<DeletePackageFileResult> {
  const route = packageFilePath(application, pkg, path)
  const response = await studioFetch(route, { method: 'DELETE', headers: { 'If-Match': `"${version}"` } })
  if (response.status === 409) {
    return { status: 'conflict' }
  }
  if (response.status === 404) {
    return { status: 'missing' }
  }
  if (!response.ok) {
    throw new Error(`Deleting '${route}' failed with status ${response.status}.`)
  }
  return {
    status: 'deleted',
    diagnostics: ((await response.json()) as { diagnostics: StudioDiagnostic[] }).diagnostics,
  }
}

/** What saving a package file answers: the file's new version and the folder's diagnostics, or that the file changed since. */
export type SavePackageFileResult =
  { status: 'saved'; version: string; diagnostics: StudioDiagnostic[] } | { status: 'conflict' }

/**
 * Replaces one file of an application's package, with the version the file was read at in `If-Match`, see
 * docs/reference/studio-packages.md#a-packages-files. A 409 means the file changed since, and nothing was written. A
 * quota refusal throws a {@link QuotaRefusedError}. A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function saveStudioPackageFile(
  application: string,
  pkg: string,
  path: string,
  version: string,
  content: string,
): Promise<SavePackageFileResult> {
  const route = packageFilePath(application, pkg, path)
  const response = await studioFetch(route, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'If-Match': `"${version}"` },
    body: JSON.stringify({ content }),
  })
  if (response.status === 409) {
    return { status: 'conflict' }
  }
  const title = await quotaRefusalTitle(response)
  if (title !== null) {
    throw new QuotaRefusedError(title)
  }
  if (!response.ok) {
    throw new Error(`Saving '${route}' failed with status ${response.status}.`)
  }
  const body = (await response.json()) as { version: string; diagnostics: StudioDiagnostic[] }
  return { status: 'saved', version: body.version, diagnostics: body.diagnostics }
}

/** One named input of a package's operation, kept with the application, see docs/reference/studio-packages.md#the-authoring-api. */
export interface StudioRunInput {
  name: string
  operation: string
  input: unknown
}

/** A package's saved run inputs with the version they were read at, or `null` before the first save. */
export interface StudioRunInputs {
  items: StudioRunInput[]
  version: string | null
}

function runInputsPath(application: string, pkg: string): string {
  return `/api/studio/apps/${encodeURIComponent(application)}/packages/${encodeURIComponent(pkg)}/run-inputs`
}

/**
 * Reads a package's saved run inputs, see docs/reference/studio-packages.md#the-authoring-api. The version is the `ETag`
 * without its quotes, and `null` before the first save, which has none. A 401 shows the sign-in prompt and throws, as
 * any other failure does.
 */
export async function fetchStudioRunInputs(
  application: string,
  pkg: string,
  signal?: AbortSignal,
): Promise<StudioRunInputs> {
  const path = runInputsPath(application, pkg)
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  const etag = response.headers.get('ETag')
  const { items } = (await response.json()) as { items: StudioRunInput[] }
  return { items, version: etag === null ? null : etag.replace(/^"|"$/g, '') }
}

/** What replacing a package's saved run inputs answers: the new version, or that the inputs changed since. */
export type SaveRunInputsResult = { status: 'saved'; version: string } | { status: 'conflict' }

/**
 * Replaces a package's saved run inputs. With the version they were read at it sends `If-Match`, and with `null`, as
 * before the first save, `If-None-Match: *`, see docs/reference/studio-packages.md#the-authoring-api. A 409 means they
 * changed since, and nothing was written. A quota refusal throws a {@link QuotaRefusedError}. A 401 shows the sign-in
 * prompt and throws, as any other failure does.
 */
export async function saveStudioRunInputs(
  application: string,
  pkg: string,
  items: readonly StudioRunInput[],
  version: string | null,
): Promise<SaveRunInputsResult> {
  const path = runInputsPath(application, pkg)
  const response = await studioFetch(path, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      ...(version === null ? { 'If-None-Match': '*' } : { 'If-Match': `"${version}"` }),
    },
    body: JSON.stringify({ items }),
  })
  if (response.status === 409) {
    return { status: 'conflict' }
  }
  const title = await quotaRefusalTitle(response)
  if (title !== null) {
    throw new QuotaRefusedError(title)
  }
  if (!response.ok) {
    throw new Error(`Saving '${path}' failed with status ${response.status}.`)
  }
  return { status: 'saved', version: ((await response.json()) as { version: string }).version }
}

/** The writer of a Studio write: the user id, and the profile name, else the name stored with the write, see docs/reference/studio-resource-form.md#resource-activity. */
export interface StudioWriter {
  id: string
  name: string
}

/**
 * One resource of the folder or of a module the application uses, as `GET .../resource-activity` answers it. `titles` and
 * `descriptions` are set for a module resource only, see docs/reference/studio-resource-form.md#resource-activity.
 */
export interface StudioResourceActivityItem {
  id: string
  module: string | null
  status: 'new' | 'changed' | 'published' | null
  titles: Record<string, string> | null
  descriptions: Record<string, string> | null
  modifiedBy: StudioWriter | null
  modifiedAt: string | null
}

/** Loads the activity of each resource of the application's folder and of its modules, see docs/reference/studio-resource-form.md#resource-activity. */
export async function fetchStudioResourceActivity(
  application: string,
  signal?: AbortSignal,
): Promise<StudioResourceActivityItem[]> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/resource-activity`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return ((await response.json()) as { items: StudioResourceActivityItem[] }).items
}

/**
 * One row of a kind's list, as `GET .../kinds/{kind}/resources` answers it, see docs/reference/studio-resource-form.md#kind-list.
 * `title` is the text the row shows, and sorts by on the server. `locale` is set for a text resource, which shows the language's name.
 * `module` and `moduleLabel` are set for a module resource.
 */
export interface StudioKindListItem {
  id: string
  title: string
  locale: string | null
  description: string | null
  module: string | null
  moduleLabel: string | null
  status: 'new' | 'changed' | 'published' | null
  modifiedBy: StudioWriter | null
  modifiedAt: string | null
}

/** One page of a kind's list, with how many rows match in all. */
export interface StudioKindList {
  items: StudioKindListItem[]
  totalCount: number
}

/**
 * Loads one page of a kind's list with its titles in `locale`. `query` is the record API's `page`, `pageSize`, `sort`,
 * `search` and `filter` as a query string, see docs/reference/studio-resource-form.md#kind-list. A 401 shows the
 * sign-in prompt and throws, as any other failure does.
 */
export async function fetchStudioKindList(
  application: string,
  kind: string,
  locale: string,
  query: string,
  signal?: AbortSignal,
): Promise<StudioKindList> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/kinds/${encodeURIComponent(kind)}/resources?locale=${encodeURIComponent(locale)}${query ? `&${query}` : ''}`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  const { items, totalCount } = (await response.json()) as StudioKindList
  return { items, totalCount }
}

/** A role or connector slot of an installed module, with its label in each locale that has one. */
export interface StudioCatalogSlot {
  name: string
  titles: Record<string, string>
}

/** An installed module: its versions newest first, and the slots of its newest version. */
export interface StudioCatalogModule {
  id: string
  label: string
  versions: string[]
  roles: StudioCatalogSlot[]
  connectors: StudioCatalogSlot[]
}

/** An installed package, with its versions newest first. */
export interface StudioCatalogPackage {
  id: string
  label: string
  versions: string[]
}

/** What the resource form chooses from, as `GET /api/studio/catalog` answers it. `offset` is minutes from UTC now. */
export interface StudioCatalog {
  modules: StudioCatalogModule[]
  packages: StudioCatalogPackage[]
  timeZones: { id: string; offset: number }[]
}

/** Loads the installed modules, packages and time zones, for the controls that choose them. */
export async function fetchStudioCatalog(signal?: AbortSignal): Promise<StudioCatalog> {
  const path = '/api/studio/catalog'
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioCatalog
}

/** The names of the tenant's deployment bindings by kind, as `GET /api/studio/bindings` answers them. Never a value. */
export interface StudioBindings {
  url: string[]
  secret: string[]
  storage: string[]
}

/** Loads the names of the tenant's bindings, for the controls that choose a binding. */
export async function fetchStudioBindings(signal?: AbortSignal): Promise<StudioBindings> {
  const path = '/api/studio/bindings'
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioBindings
}

/** A relaxed point of the application's folder, with the id of its contract, or `null` when the route cannot find one. */
export interface StudioFolderRelaxedPoint extends StudioRelaxedPoint {
  contractId: string | null
}

/** Loads the relaxed points of the application's saved `application.json`, as `GET .../relaxed` answers them. */
export async function fetchStudioRelaxed(
  application: string,
  signal?: AbortSignal,
): Promise<StudioFolderRelaxedPoint[]> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/relaxed`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return ((await response.json()) as { items: StudioFolderRelaxedPoint[] }).items
}

/** A column of the policy matrix: a root entity, data source, process or endpoint. */
export interface StudioMatrixTarget {
  kind: 'entity' | 'dataSource' | 'process' | 'endpoint'
  id: string
  name: string
  module: string | null
  actions: string[]
  entity: string | null
}

/**
 * One grant behind a matrix cell, as written in its policy. `fields` is null for every field. `module` is the
 * module id when the grant comes from a module's policy, which Studio does not edit.
 */
export interface StudioMatrixGrant {
  policyId: string
  policy: string
  index: number
  actions: string[]
  filter: string | null
  fields: string[] | null
  shared: boolean
  module: string | null
}

/** What one role may do on one target. `missingEntityRead` names the root entity a data source `read` lacks. */
export interface StudioMatrixCell {
  kind: string
  target: string
  actions: string[]
  missingEntityRead: string | null
  grants: StudioMatrixGrant[]
}

/** A row of the policy matrix. `cells[i]` belongs to `targets[i]`. */
export interface StudioMatrixRole {
  id: string
  name: string
  accessPolicy: { name: string; id: string | null }
  editable: boolean
  readOnlyReason: string | null
  cells: StudioMatrixCell[]
}

/** What each role may do on each root entity, data source, process and endpoint. */
export interface StudioPolicyMatrix {
  targets: StudioMatrixTarget[]
  roles: StudioMatrixRole[]
}

/** Loads the policy matrix of an application's folder. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function fetchStudioPolicyMatrix(application: string, signal?: AbortSignal): Promise<StudioPolicyMatrix> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/policy-matrix`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioPolicyMatrix
}

/** Loads one resource with its content. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function fetchStudioResource(
  application: string,
  id: string,
  signal?: AbortSignal,
): Promise<StudioResource> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/resources/${encodeURIComponent(id)}`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioResource
}

/** The customization layer of a module resource: the layer file's resource id, its file and its version. */
export interface StudioModuleLayer {
  id: string
  file: string
  version: string
}

/** A module resource with the application's layer applied, as `GET /api/studio/apps/{application}/modules/{module}/resources/{id}` answers. */
export interface StudioModuleResource extends StudioResource {
  layer: StudioModuleLayer | null
  marks: { path: string; mark: 'added' | 'changed' }[]
  removed: { list: string; key: string; content: unknown }[]
}

/**
 * Loads one file of the module version that the application pins, with the application's layer applied and the layer
 * itself, or `layer: null` when there is none. Its `file` is `modules/<module>/<path>`. A 401 shows the sign-in prompt
 * and throws, as any other failure does.
 */
export async function fetchStudioModuleResource(
  application: string,
  module: string,
  id: string,
  signal?: AbortSignal,
): Promise<StudioModuleResource> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/modules/${encodeURIComponent(module)}/resources/${encodeURIComponent(id)}`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioModuleResource
}

/**
 * What a module resource save answers: the layer's file and version, both `null` when no layer is left, and the folder's
 * diagnostics. `refused` carries the server's reason for an edit that a layer cannot express.
 */
export type ModuleSaveResult =
  | { status: 'saved'; file: string | null; version: string | null; diagnostics: StudioDiagnostic[] }
  | { status: 'conflict' }
  | { status: 'refused'; title: string }

/**
 * Saves the whole edited module resource, which the server writes as a layer holding only the difference. The layer's
 * version goes in `If-Match`, or `If-None-Match: *` when the resource has no layer. A 409 means the layer changed since,
 * and a 400 means the edit cannot be a layer. Nothing is written for either. A quota refusal throws a
 * {@link QuotaRefusedError}. A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function saveStudioModuleResource(
  application: string,
  module: string,
  id: string,
  layerVersion: string | null,
  content: Record<string, unknown>,
): Promise<ModuleSaveResult> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/modules/${encodeURIComponent(module)}/resources/${encodeURIComponent(id)}`
  const response = await studioFetch(path, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      ...(layerVersion === null ? { 'If-None-Match': '*' } : { 'If-Match': `"${layerVersion}"` }),
    },
    body: JSON.stringify(content),
  })
  if (response.status === 409) {
    return { status: 'conflict' }
  }
  const quota = await quotaRefusalTitle(response)
  if (quota !== null) {
    throw new QuotaRefusedError(quota)
  }
  if (response.status === 400) {
    const problem = (await response.json().catch(() => null)) as { title?: unknown } | null
    return { status: 'refused', title: typeof problem?.title === 'string' ? problem.title : '' }
  }
  if (!response.ok) {
    throw new Error(`Saving '${path}' failed with status ${response.status}.`)
  }
  const body = (await response.json()) as {
    file: string | null
    version: string | null
    diagnostics: StudioDiagnostic[]
  }
  return { status: 'saved', file: body.file, version: body.version, diagnostics: body.diagnostics }
}

/**
 * Resets one element of a keyed list of a module resource to the module's version, and keeps the rest of the layer. The
 * layer's version goes in `If-Match`. A 409 means the layer changed since, and a 400 or a 404 means the server refuses the
 * reset. Nothing is written for either. A quota refusal throws a {@link QuotaRefusedError}. A 401 shows the sign-in prompt
 * and throws, as any other failure does.
 */
export async function resetStudioModuleElement(
  application: string,
  module: string,
  id: string,
  layerVersion: string,
  list: string,
  key: string,
): Promise<ModuleSaveResult> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/modules/${encodeURIComponent(module)}/resources/${encodeURIComponent(id)}/reset`
  const response = await studioFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'If-Match': `"${layerVersion}"` },
    body: JSON.stringify({ list, key }),
  })
  if (response.status === 409) {
    return { status: 'conflict' }
  }
  const quota = await quotaRefusalTitle(response)
  if (quota !== null) {
    throw new QuotaRefusedError(quota)
  }
  if (response.status === 400 || response.status === 404) {
    const problem = (await response.json().catch(() => null)) as { title?: unknown } | null
    return { status: 'refused', title: typeof problem?.title === 'string' ? problem.title : '' }
  }
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  const body = (await response.json()) as {
    file: string | null
    version: string | null
    diagnostics: StudioDiagnostic[]
  }
  return { status: 'saved', file: body.file, version: body.version, diagnostics: body.diagnostics }
}

/**
 * Patches a resource, with the version the editor loaded in `If-Match`. A 409 means the file changed since,
 * and nothing was written. A quota refusal throws a {@link QuotaRefusedError}. A 401 shows the sign-in prompt and throws,
 * as any other failure does.
 */
export async function patchStudioResource(
  application: string,
  id: string,
  version: string,
  operations: JsonPatchOperation[],
): Promise<PatchResult> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/resources/${encodeURIComponent(id)}`
  const response = await studioFetch(path, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json-patch+json', 'If-Match': `"${version}"` },
    body: JSON.stringify(operations),
  })
  if (response.status === 409) {
    return { status: 'conflict' }
  }
  const title = await quotaRefusalTitle(response)
  if (title !== null) {
    throw new QuotaRefusedError(title)
  }
  if (!response.ok) {
    throw new Error(`Patching '${path}' failed with status ${response.status}.`)
  }
  const body = (await response.json()) as { version: string; diagnostics: StudioDiagnostic[] }
  return { status: 'saved', version: body.version, diagnostics: body.diagnostics }
}

/** One change of a changes call: a full resource to create, or a patch of a resource with the version it was made from. */
export type StudioChange =
  { create: Record<string, unknown> } | { id: string; version: string; patch: JsonPatchOperation[] }

/** The answer of a changes call: the id and new version of each change in request order, or why nothing was written. */
export type ChangesResult =
  | { status: 'saved'; items: { id: string; version: string }[]; diagnostics: StudioDiagnostic[] }
  | { status: 'conflict' }

/**
 * Writes several changes in one call, in list order. A 409 means a patched version is stale or a created id or file
 * exists, and nothing was written. A quota refusal throws a {@link QuotaRefusedError}. A 401 shows the sign-in prompt and throws,
 * as any other failure does, including a 400.
 */
export async function saveStudioChanges(application: string, changes: StudioChange[]): Promise<ChangesResult> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/changes`
  const response = await studioFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ changes }),
  })
  if (response.status === 409) {
    return { status: 'conflict' }
  }
  const title = await quotaRefusalTitle(response)
  if (title !== null) {
    throw new QuotaRefusedError(title)
  }
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  const body = (await response.json()) as { items: { id: string; version: string }[]; diagnostics: StudioDiagnostic[] }
  return { status: 'saved', items: body.items, diagnostics: body.diagnostics }
}

/**
 * Creates a resource from `content`, which holds its `id`, `kind` and `name`. A 409 means the id or the file exists, and
 * a 400 means the name or the locale is refused. Nothing is written for either. A 401 shows the sign-in prompt and throws, as any
 * other failure does.
 */
export async function createStudioResource(
  application: string,
  content: Record<string, unknown>,
): Promise<CreateResult> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/resources`
  const response = await studioFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(content),
  })
  if (response.status === 409) {
    return { status: 'conflict' }
  }
  if (response.status === 400) {
    return { status: 'invalid' }
  }
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  const body = (await response.json()) as StudioResourceItem & { diagnostics: StudioDiagnostic[] }
  const { diagnostics, ...item } = body
  return {
    status: 'created',
    item: {
      id: item.id,
      kind: item.kind,
      name: item.name,
      file: item.file,
      version: item.version,
      usedBy: 0,
    },
    diagnostics,
  }
}

/** Loads what a resource uses and what uses it. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function fetchResourceReferences(
  application: string,
  id: string,
  signal?: AbortSignal,
): Promise<StudioResourceReferences> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/resources/${encodeURIComponent(id)}/references`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioResourceReferences
}

/** What a text write answers: the new version of every locale's file, or `invalid` for a `400`. */
export type TextKeyWriteResult =
  | { status: 'written'; resources: { id: string; locale: string; version: string }[]; diagnostics: StudioDiagnostic[] }
  | { status: 'invalid' }

/**
 * Writes one text key in every locale at once. `texts` holds the text of each locale. A 400 means the locales or
 * the key are refused, and nothing was written. A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function writeStudioText(
  application: string,
  key: string,
  texts: Record<string, string>,
): Promise<TextKeyWriteResult> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/texts/${encodeURIComponent(key)}`
  const response = await studioFetch(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ texts }),
  })
  if (response.status === 400) {
    return { status: 'invalid' }
  }
  if (!response.ok) {
    throw new Error(`Writing '${path}' failed with status ${response.status}.`)
  }
  const body = (await response.json()) as {
    resources: { id: string; locale: string; version: string }[]
    diagnostics: StudioDiagnostic[]
  }
  return { status: 'written', resources: body.resources, diagnostics: body.diagnostics }
}

/**
 * Deletes a resource, with the version the editor loaded in `If-Match`. A 409 means the file changed since,
 * and nothing was deleted. A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function deleteStudioResource(application: string, id: string, version: string): Promise<DeleteResult> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/resources/${encodeURIComponent(id)}`
  const response = await studioFetch(path, { method: 'DELETE', headers: { 'If-Match': `"${version}"` } })
  if (response.status === 409) {
    return { status: 'conflict' }
  }
  if (!response.ok) {
    throw new Error(`Deleting '${path}' failed with status ${response.status}.`)
  }
  const body = (await response.json()) as { diagnostics: StudioDiagnostic[] }
  return { status: 'deleted', diagnostics: body.diagnostics }
}

/** The answer to a text write: the new version of each text resource that was written, and the folder's diagnostics. */
export interface TextWriteResult {
  resources: { id: string; locale: string; version: string }[]
  diagnostics: StudioDiagnostic[]
}

/**
 * Writes one text key in every locale at once. `texts` holds exactly the folder's locales. It takes no version, so the
 * last write to a key wins. Any status other than 200 throws, so the author's input stays. A 401 shows the sign-in prompt and
 * throws, as any other failure does.
 */
export async function putStudioTexts(
  application: string,
  key: string,
  texts: Record<string, string>,
): Promise<TextWriteResult> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/texts/${encodeURIComponent(key)}`
  const response = await studioFetch(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ texts }),
  })
  if (!response.ok) {
    throw new Error(`Putting '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as TextWriteResult
}

/** The status of a publish request. `succeeded` and `failed` are final. */
export type StudioRequestStatus = 'queued' | 'running' | 'succeeded' | 'failed'

/**
 * One scenario of a `test` request, or a contract scenario of a `publish` or `validate`. `step` is the 0-based index of
 * the failing step and `path` is `/steps/{step}`, both `null` when the scenario passed or failed before any step.
 */
export interface StudioScenarioResult {
  name: string
  resourceId: string
  file: string
  outcome: 'passed' | 'failed'
  durationMs: number
  step: number | null
  path: string | null
  message: string | null
}

/**
 * A contract scenario that a relax entry skipped in a `publish` or `validate`. `point` is the relaxed point it covers.
 */
export interface StudioSkippedScenarioResult {
  name: string
  file: string
  outcome: 'skipped'
  point: string
}

/**
 * What a `run` request ends with, see docs/reference/studio-packages.md#the-authoring-api. `outcome` is `succeeded` or
 * `failed`, and `error` is set for a failed run only.
 */
export interface StudioRunResult {
  operation: string
  outcome: string
  output: unknown
  error: { code: string; message: string } | null
  durationMs: number
}

/**
 * One test of a package's `test` request, see docs/reference/studio-packages.md#the-authoring-api. `outcome` is `passed`
 * or `failed`. `durationMs` is there when the host sent it. `file`, `line` and `column` are there for a failed test with
 * a place, and `file` is a path inside the package.
 */
export interface StudioPackageTestResult {
  name: string
  outcome: 'passed' | 'failed'
  message: string | null
  durationMs?: number
  file?: string
  line?: number
  column?: number
}

/**
 * A request, as `GET /api/studio/apps/{application}/requests/{id}` answers. The diagnostics are empty until it ends.
 * `scenarios` holds the stored results of a `test`, `publish` or `validate`, and is `null` when none were stored. For a
 * `test` it is empty until the request ends. A `build` or a `test` of one package names it in `package`, and its `output` is
 * the lines the host wrote. A package `test` holds its results in `packageTests` and has no `scenarios`, see
 * docs/reference/studio-packages.md#the-authoring-api. A `run` ends with `run` and with `output`, the
 * lines the package host wrote.
 */
export interface StudioRequest {
  id: string
  application: string
  kind: 'validate' | 'publish' | 'activate' | 'test' | 'accept' | 'build' | 'run'
  target: 'tenant' | 'preview'
  status: StudioRequestStatus
  label: string | null
  note: string | null
  releaseId: string | null
  diagnostics: StudioDiagnostic[]
  scenarios: (StudioScenarioResult | StudioSkippedScenarioResult)[] | null
  package?: string | null
  packageTests?: StudioPackageTestResult[] | null
  run?: StudioRunResult | null
  output?: string[] | null
}

/**
 * One contract point that the application relaxed in a release, with the author's reason. `moduleTitle` is the module's
 * label, `part` the kind of point (`transition`, `initial`, `deletable`, `validation`, `effect` or `ceiling`), and
 * `entityTitles` and `titles` the labels of the entity and of the point by locale. Each is `null` when the release has
 * none.
 */
export interface StudioRelaxedPoint {
  module: string
  point: string
  reason: string
  moduleTitle: string | null
  part: string | null
  entityTitles: Record<string, string> | null
  titles: Record<string, string> | null
}

/**
 * One activation in the release history. `actor` is a user id, `startup`, `operator` or `unknown`. `actorName` is the
 * name in the actor's user profile, else the one stored with the activation, else `null`. `offStandard` is set when
 * the release relaxed a contract point, and `relaxed` lists those points.
 */
export interface StudioReleaseItem {
  releaseId: string
  number: number
  contentHash: string
  activatedAt: string
  actor: string
  actorName: string | null
  label: string | null
  note: string | null
  requestId: string | null
  offStandard: boolean
  relaxed: StudioRelaxedPoint[]
}

/**
 * The release history of `GET /api/studio/apps/{application}/releases`. `folderContentHash` is `null` when the folder
 * has errors, so it does not compile. `changes` lists the files that differ from the live release, and is `null` when
 * no release is live.
 */
/**
 * The release history: the active release, the folder's content hash, the files that differ from the live release and
 * the modules and packages that differ from it. `changes` and `partChanges` are `null` when nothing is live.
 */
export interface StudioReleases {
  active: { releaseId: string; number: number; contentHash: string } | null
  folderContentHash: string | null
  items: StudioReleaseItem[]
  changes: StudioReleaseChange[] | null
  partChanges: StudioReleasePartChange[] | null
}

/** A file that differs from the live release. The other fields are set for a removed file only. */
export interface StudioReleaseChange {
  path: string
  change: 'added' | 'changed' | 'removed'
  kind: string | null
  name: string | null
  titles: Record<string, string> | null
  locale: string | null
}

/**
 * A row of the release list: one release. Its `label`, `note`, `publishedAt`, `actor` and `actorName` are those of its
 * first activation, which is the publish (or the startup or operator activation that gave it its number). `live` is set
 * on the release that runs, and `offStandard` and `relaxed` are the release's own.
 */
export interface StudioReleaseListRow {
  releaseId: string
  number: number
  label: string | null
  note: string | null
  publishedAt: string
  actor: string
  actorName: string | null
  live: boolean
  offStandard: boolean
  relaxed: StudioRelaxedPoint[]
}

/** One page of the release list, with how many releases match in all. */
export interface StudioReleasePage {
  items: StudioReleaseListRow[]
  totalCount: number
}

/**
 * Loads one page of the releases of an application, the highest number first unless `query` sorts them. `query` is the
 * record API's `page`, `pageSize`, `sort`, `search` and `filter` as a query string, see docs/reference/authoring-publishing.md#release-list.
 * A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function fetchStudioReleaseList(
  application: string,
  query: string,
  signal?: AbortSignal,
): Promise<StudioReleasePage> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/release-list${query ? `?${query}` : ''}`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  const { items, totalCount } = (await response.json()) as StudioReleasePage
  return { items, totalCount }
}

/** A module or package that a release pins: its id, label and version, and its version in the release it compares with. */
export interface StudioReleasePart {
  id: string
  label: string
  version: string
  previousVersion: string | null
}

/** A module of the live release that a release cannot replace. `version` is `null` when the release lacks the module. */
export interface StudioReleaseBlocker {
  module: string
  label: string
  liveVersion: string
  version: string | null
}

/** A module or package that differs from the release a release compares with. */
export interface StudioReleasePartChange {
  type: 'module' | 'package'
  id: string
  label: string
  change: 'added' | 'removed' | 'upgraded' | 'downgraded'
  version: string | null
  previousVersion: string | null
}

/**
 * One release, as `GET /api/studio/apps/{application}/releases/{number}` answers. `previous` is the number of the release
 * it compares with: the live one when `previousIsLive`, else the one just below it, or `null` for the first.
 * `changes` and `partChanges` are `null` without `previous`. `blockers` lists the modules that stop it from replacing
 * the live release.
 */
export interface StudioRelease {
  number: number
  previous: number | null
  previousIsLive: boolean
  live: boolean
  changes: StudioReleaseChange[] | null
  partChanges: StudioReleasePartChange[] | null
  modules: StudioReleasePart[]
  packages: StudioReleasePart[]
  blockers: StudioReleaseBlocker[]
}

/** The optional label and note of a publish. */
export interface PublishDetails {
  label?: string
  note?: string
}

/** Sends a validate request. It answers at once with the queued request. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function validateStudioApp(application: string): Promise<StudioRequest> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/validate`
  const response = await studioFetch(path, { method: 'POST' })
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioRequest
}

/**
 * Sends a test request, which runs the scenarios named in `scenarios`, or every scenario when it is undefined. It
 * answers at once with the queued request. A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function testStudioApp(application: string, scenarios?: string[]): Promise<StudioRequest> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/test`
  const response = await studioFetch(path, {
    method: 'POST',
    headers: scenarios === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: scenarios === undefined ? undefined : JSON.stringify({ scenarios }),
  })
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioRequest
}

/**
 * Sends a build request, which builds the package `pkg` of the working folder and publishes no release. It answers at
 * once with the queued request. A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export function buildStudioPackage(application: string, pkg: string): Promise<StudioRequest> {
  return postPackageRequest(application, 'build', pkg)
}

/**
 * Sends a test request, which tests the package `pkg` of the working folder. It answers at once with the queued request.
 * A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export function testStudioPackage(application: string, pkg: string): Promise<StudioRequest> {
  return postPackageRequest(application, 'test', pkg)
}

async function postPackageRequest(application: string, route: 'build' | 'test', pkg: string): Promise<StudioRequest> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/${route}`
  const response = await studioFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ package: pkg }),
  })
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioRequest
}

/** Sends a preview request, which publishes the folder to the preview tenant. It answers at once with the queued request. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function previewStudioApp(application: string): Promise<StudioRequest> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/preview`
  const response = await studioFetch(path, { method: 'POST' })
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioRequest
}

/**
 * Sends a preview request of the author's draft, which publishes the folder with the draft's changes to the preview tenant. It
 * answers at once with the queued request. A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function previewStudioDraft(application: string, draft: string): Promise<StudioRequest> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/drafts/${encodeURIComponent(draft)}/preview`
  const response = await studioFetch(path, { method: 'POST' })
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioRequest
}

/**
 * The address of a site on the preview host. It takes the protocol and the port of the page, because the preview host
 * is served on the same ones as the main host.
 */
export function previewSiteUrl(
  host: string,
  sitePath: string,
  location: Pick<Location, 'protocol' | 'port'> = window.location,
): string {
  return `${location.protocol}//${host}${location.port ? `:${location.port}` : ''}/${sitePath}`
}

/** A site of the application with its address on the preview host. */
export interface PreviewLink {
  site: StudioResourceItem
  url: string
}

/**
 * The link to each of `sites` on the preview host, once the preview `ended` has succeeded, else none. A site's path is read from
 * the working folder, so a site that only a draft adds gets no link and a path renamed since the request was sent gives a
 * wrong one. A site that fails to load gets no link, and an aborted or unreachable read throws.
 */
export async function findPreviewLinks(
  application: string,
  previewHost: string | null,
  sites: StudioResourceItem[],
  ended: StudioRequest,
  signal: AbortSignal,
): Promise<PreviewLink[]> {
  if (ended.target !== 'preview' || ended.status !== 'succeeded' || previewHost === null) {
    return []
  }
  const links: PreviewLink[] = []
  for (const site of sites) {
    try {
      const { content } = await fetchStudioResource(application, site.id, signal)
      if (typeof content.path === 'string') {
        links.push({ site, url: previewSiteUrl(previewHost, content.path) })
      }
    } catch (error) {
      if (signal.aborted || error instanceof ServerUnreachableError) {
        throw error
      }
      console.warn(`Loading the site '${site.id}' for the preview links failed`, error)
    }
  }
  return links
}

/** Sends an activate request for a release of the history. It answers at once with the queued request. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function activateStudioRelease(application: string, releaseId: string): Promise<StudioRequest> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/releases/${encodeURIComponent(releaseId)}/activate`
  const response = await studioFetch(path, { method: 'POST' })
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioRequest
}

/** Sends a publish request. Empty strings are left out of the body. A quota refusal throws a {@link QuotaRefusedError}. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function publishStudioApp(application: string, details: PublishDetails = {}): Promise<StudioRequest> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/publish`
  const body: PublishDetails = {}
  if (details.label) {
    body.label = details.label
  }
  if (details.note) {
    body.note = details.note
  }
  const response = await studioFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const title = await quotaRefusalTitle(response)
  if (title !== null) {
    throw new QuotaRefusedError(title)
  }
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioRequest
}

/**
 * Queues a run of one operation of a package's working files, see
 * docs/reference/studio-packages.md#the-authoring-api. A quota refusal throws a {@link QuotaRefusedError}. A 401 shows
 * the sign-in prompt and throws, as any other failure does.
 */
export async function runStudioPackage(
  application: string,
  body: { package: string; operation: string; input: unknown },
): Promise<StudioRequest> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/run`
  const response = await studioFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const title = await quotaRefusalTitle(response)
  if (title !== null) {
    throw new QuotaRefusedError(title)
  }
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioRequest
}

/** Loads a request with its status and diagnostics. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function fetchStudioRequest(
  application: string,
  id: string,
  signal?: AbortSignal,
): Promise<StudioRequest> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/requests/${encodeURIComponent(id)}`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioRequest
}

/** Loads the release history of an application. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function fetchStudioReleases(application: string, signal?: AbortSignal): Promise<StudioReleases> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/releases`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioReleases
}

/**
 * Loads one release of an application's history by its number, or `null` when the history lacks it. A 401 shows the
 * sign-in prompt and throws, as any other failure does.
 */
export async function fetchStudioRelease(
  application: string,
  number: string,
  signal?: AbortSignal,
): Promise<StudioRelease | null> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/releases/${encodeURIComponent(number)}`
  const response = await studioFetch(path, { signal })
  if (response.status === 404) {
    return null
  }
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioRelease
}

/** Loads the settings of an application that the tenant database keeps. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function fetchStudioSettings(application: string, signal?: AbortSignal): Promise<{ autoAccept: boolean }> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/settings`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as { autoAccept: boolean }
}

/** What `GET /api/studio/ai` answers: whether the author is connected to AI, and the address of the MCP server the server builds. */
export type StudioAi = { connected: boolean; mcp: string }

/** Loads the AI status of the signed-in author, see docs/reference/authoring-requests.md#routes. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function fetchStudioAi(signal?: AbortSignal): Promise<StudioAi> {
  const path = '/api/studio/ai'
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioAi
}

/** Sends an authoring request for an application and answers it. A 401 shows the sign-in prompt and throws, as any other failure does. */
export async function sendAuthoringRequest(
  application: string,
  body: { text: string; autoAccept: boolean },
): Promise<AuthoringRequest> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/authoring-requests`
  const response = await studioFetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as AuthoringRequest
}

/** Sets "Let AI accept its own drafts" for an application and answers the saved value. Only a publisher may. */
export async function saveStudioSettings(application: string, autoAccept: boolean): Promise<{ autoAccept: boolean }> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/settings`
  const response = await studioFetch(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ autoAccept }),
  })
  if (!response.ok) {
    throw new Error(`Saving '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as { autoAccept: boolean }
}

/**
 * Who activated a release, in words, in Studio and the operator console: the person's name, "System" for a startup
 * activation, "The platform operator" for an operator activation, and "Someone no longer known" for any other actor, so
 * a raw id is never shown.
 */
export function releasePublisher(row: { actor: string; actorName: string | null }, t: (key: string) => string): string {
  if (row.actorName) {
    return row.actorName
  }
  switch (row.actor) {
    case 'startup':
      return t('shell.studio.releases.system')
    case 'operator':
      return t('shell.studio.releases.operator')
    default:
      return t('shell.studio.releases.unknown')
  }
}

/** A revision of an application's history. `userId` and `client` are null for a revision the server made. */
export interface StudioRevision {
  id: string
  summary: string
  author: string
  userId: string | null
  client: string | null
  request: string | null
  time: string
}

/** A file one revision added, changed or removed. `before` and `after` are the file's JSON text, null where it does not exist. */
export interface StudioRevisionChange {
  file: string
  change: 'added' | 'changed' | 'removed'
  id: string | null
  kind: string | null
  name: string | null
  before: string | null
  after: string | null
}

/** One revision with the files it changed, sorted by file. */
export interface StudioRevisionDiff {
  revision: StudioRevision
  resources: StudioRevisionChange[]
}

/** One page of an application's revisions, with how many match in all and the id of the start of history, null for none. */
export interface StudioRevisionList {
  items: StudioRevision[]
  totalCount: number
  start: string | null
}

/**
 * Loads one page of the revisions of an application, newest first unless `query` sorts them. `query` is the record API's
 * `page`, `pageSize`, `sort`, `search` and `filter` as a query string, see docs/reference/authoring-revisions.md#list.
 * A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function fetchStudioRevisions(
  application: string,
  query: string,
  signal?: AbortSignal,
): Promise<StudioRevisionList> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/revisions${query ? `?${query}` : ''}`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  const { items, totalCount, start } = (await response.json()) as StudioRevisionList
  return { items, totalCount, start }
}

/** Loads one revision with its files. A 404 and any other failure throw, as does a 401 after it shows the sign-in prompt. */
export async function fetchStudioRevision(
  application: string,
  id: string,
  signal?: AbortSignal,
): Promise<StudioRevisionDiff> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/revisions/${encodeURIComponent(id)}`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioRevisionDiff
}

/** A revision of a live diff's `by`: a revision with the AI request whose accept made it, or null. */
export interface StudioLiveRevision extends StudioRevision {
  authoringRequest: string | null
}

/** A file that differs from the live release, with the revisions made since then that changed it, newest first. */
export interface StudioLiveDiffEntry extends StudioRevisionChange {
  titles: Record<string, string> | null
  by: StudioLiveRevision[]
}

/** The files that differ from the live release, of every page the route gave. */
export interface StudioLiveDiff {
  release: number
  resources: StudioLiveDiffEntry[]
}

/**
 * Loads every page of the files that differ from the live release, see docs/reference/authoring-revisions.md#live-diff. A
 * 404 resolves to `null`, which means the application has no live release or no revision history. Any other failed status
 * throws, and a 401 shows the sign-in prompt and throws as well.
 */
export async function fetchStudioLiveDiff(application: string, signal?: AbortSignal): Promise<StudioLiveDiff | null> {
  const base = `/api/studio/apps/${encodeURIComponent(application)}/releases/live/diff`
  const resources: StudioLiveDiffEntry[] = []
  let release = 0
  let cursor: string | null = null
  do {
    const path: string = cursor === null ? base : `${base}?cursor=${encodeURIComponent(cursor)}`
    const response = await studioFetch(path, { signal })
    if (response.status === 404) {
      return null
    }
    if (!response.ok) {
      throw new Error(`Loading '${path}' failed with status ${response.status}.`)
    }
    const page = (await response.json()) as StudioLiveDiff & { cursor: string | null }
    release = page.release
    resources.push(...page.resources)
    cursor = page.cursor
  } while (cursor !== null)
  return { release, resources }
}

/** The states of an authoring request, see docs/reference/authoring-requests.md#states. */
export type AuthoringRequestState =
  | 'blocked'
  | 'planning'
  | 'awaitingApproval'
  | 'working'
  | 'checking'
  | 'reviewing'
  | 'fixing'
  | 'ready'
  | 'accepted'
  | 'noChange'
  | 'dropped'
  | 'failed'

/**
 * One package the draft changed, as a `check` step stores it: the run of its tests, see
 * docs/reference/authoring-request-storage.md. `request` is the run's id, or null when it has none.
 */
export interface AuthoringPackageCheck {
  package: string
  request: string | null
  status: StudioRequestStatus
  diagnostics: StudioDiagnostic[]
  tests: StudioPackageTestResult[]
}

/**
 * The checks of a `check` step, `{ compile, packages, scenarios }`. The compile's diagnostics are those of `validate_draft`,
 * and the scenario items are those of `run_scenarios`. A `notRun` outcome means the step did not reach that check.
 */
export interface AuthoringRequestChecks {
  compile: { outcome: 'passed' | 'failed'; diagnostics: StudioDiagnostic[] }
  packages: { outcome: 'passed' | 'failed' | 'notRun'; items: AuthoringPackageCheck[] }
  scenarios: {
    outcome: 'passed' | 'failed' | 'notRun'
    request: string | null
    diagnostics: StudioDiagnostic[]
    items: (StudioScenarioResult | StudioSkippedScenarioResult)[]
  }
}

/** One finding of a review. `file` and `path` are null for a finding that is about no place in particular. */
export interface ReviewFinding {
  severity: 'blocking' | 'suggestion'
  text: string
  file: string | null
  path: string | null
}

/** A review's answer for a check of the plan (`check`) or for an item of Axis's checklist (`item`). `note` is null when it is `met`. */
export interface ReviewOutcomeEntry {
  check?: string
  item?: string
  outcome: 'met' | 'notMet' | 'skipped'
  note: string | null
}

/**
 * The checks of a `review` step: the review in its shape, see docs/reference/authoring-requests.md#states. `open` holds the
 * suggestions of a review that passed.
 */
export interface AuthoringRequestReviewChecks {
  review: {
    outcome: 'passed' | 'findings'
    summary: string
    findings: ReviewFinding[]
    criteria: ReviewOutcomeEntry[]
    checklist: ReviewOutcomeEntry[]
    open: ReviewFinding[]
  }
}

/** The resource a `write` step wrote or deleted. A part the call did not name is null. */
export interface AuthoringRequestStepResource {
  kind: string | null
  id: string | null
  name: string | null
}

/**
 * One step of an authoring request, in order. `outcome` says how the step ended, `checks` holds the checks of a `check`
 * or `review` step, and `resource` the resource of a `write` step, each null on any other. A `write` step's `summary` is the
 * name of the tool that made it. See docs/reference/authoring-requests.md#states.
 */
export interface AuthoringRequestStep {
  kind: string
  summary: string | null
  outcome: string | null
  tokens: number
  startedAt: string
  finishedAt: string | null
  checks: AuthoringRequestChecks | AuthoringRequestReviewChecks | null
  resource: AuthoringRequestStepResource | null
}

/**
 * A plan as the routes answer it, see docs/reference/authoring-requests.md#states. Every group is there, empty when AI left it out.
 * A question's `recommended` is the number of an option counting from 1, or 0 for none.
 */
export interface AuthoringPlan {
  summary: string
  questions: { question: string; options: string[]; recommended: number }[]
  changes: string[]
  decisions: { decision: string; reason: string }[]
  risks: string[]
  checks: string[]
  checklist: { item: string; how: string }[]
  details: string[]
  /** Why no change is needed, set only when the plan found none, see docs/reference/authoring-requests.md#states. */
  noChange?: string
  /**
   * The parts of a split the plan proposes, in order, set only when the plan proposed one. `needs` holds the numbers of the earlier parts a part is
   * blocked by, counting from 1, see docs/reference/authoring-requests.md#states.
   */
  parts?: { title: string; summary: string; needs: number[] }[]
}

/**
 * A request that another request names as a part or as a link, as the read route answers it, see
 * [the routes](../../../docs/reference/authoring-requests.md#routes). `title` is `null` before the request has one.
 */
export interface AuthoringRequestLink {
  id: string
  title: string | null
  state: AuthoringRequestState
}

/**
 * An authoring request as the read route answers it. `title` is the title AI gave it with its plan, and `plan` is the plan, both null
 * until AI has proposed a plan. `steps` is set only by the read route, and the other routes leave it out. `pausedUntil` and
 * `diagnosing` come only from the read route too, see docs/reference/authoring-requests.md#routes.
 */
export interface AuthoringRequest {
  id: string
  application: string
  author: string
  authorName: string | null
  text: string
  title: string | null
  state: AuthoringRequestState
  plan: AuthoringPlan | null
  round: number
  tokens: number
  autoAccept: boolean
  sentAt: string
  approvedAt: string | null
  finishedAt: string | null
  /** The id of the request's draft, or `null` when it has none. */
  draft: string | null
  /** The client that made the request: `studio`, or an outside app's client id with its registered name. */
  app: { client: string; name: string | null }
  steps?: AuthoringRequestStep[]
  /** A split request's parts in plan order. The read route answers it, and only for a split request. */
  parts?: AuthoringRequestLink[]
  /** The split request a part belongs to. The read route answers it, and only for a part. */
  partOf?: AuthoringRequestLink
  /** The parts a part needs, fixed by the split plan, so they stay once those parts are done. The read route answers it for a part, a list that may be empty. */
  blockedBy?: AuthoringRequestLink[]
  /** The parts that need a part, fixed by the split plan. The read route answers it for a part, a list that may be empty. */
  blocking?: AuthoringRequestLink[]
  /** The time a request paused at the usage limit carries on, or null. Set only by the read route, see docs/reference/authoring-requests.md#routes. */
  pausedUntil?: string | null
  /** Whether a fix round is diagnosing the checks that failed. Set only by the read route, see docs/reference/authoring-requests.md#routes. */
  diagnosing?: boolean
  /** The AIs that worked on the request, in the order they first worked. Set only by the read route, see docs/reference/authoring-requests.md#routes. */
  coAuthors?: string[]
}

/**
 * The author's answers to the engine's questions of the work: one option for each question, counting from 1, in the order the
 * questions are listed, and an optional `note` of 1 to 2,000 characters. See docs/reference/authoring-requests.md#routes.
 */
export interface AuthoringRequestAnswer {
  answers: { question: number; option: number }[]
  note?: string
}

/**
 * Loads one authoring request. A 404 resolves to `null`, which means the request does not exist for this application. Any
 * other failed status throws, and a 401 shows the sign-in prompt and throws as well.
 */
export async function fetchAuthoringRequest(
  application: string,
  id: string,
  signal?: AbortSignal,
): Promise<AuthoringRequest | null> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/authoring-requests/${encodeURIComponent(id)}`
  const response = await studioFetch(path, { signal })
  if (response.status === 404) {
    return null
  }
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as AuthoringRequest
}

/**
 * Loads one page of the authoring requests of an application, newest first unless `query` sorts them. `query` is the record
 * API's `page`, `pageSize`, `sort`, `search` and `filter` as a query string, see docs/reference/authoring-requests.md#routes.
 * A 401 shows the sign-in prompt and throws, as any other failure does.
 */
export async function fetchAuthoringRequests(
  application: string,
  query: string,
  signal?: AbortSignal,
): Promise<{ items: AuthoringRequest[]; totalCount: number }> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/authoring-requests${query ? `?${query}` : ''}`
  const response = await studioFetch(path, { signal })
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  const { items, totalCount } = (await response.json()) as { items: AuthoringRequest[]; totalCount: number }
  return { items, totalCount }
}

/**
 * The module resource a layer file changes, as a request's diff gives it. `before` and `after` are its JSON text with the
 * layer applied at the diff's `start` and `tip`, and null where the target names no module resource. `marks` and `removed`
 * are those of `after`.
 */
export interface AuthoringRequestLayerChange {
  id: string
  kind: string
  name: string | null
  file: string
  before: string | null
  after: string | null
  marks: StudioModuleResource['marks']
  removed: StudioModuleResource['removed']
}

/**
 * A file the request changes. `target` is the module resource a layer file changes, null for any other file. `module` is
 * that resource with the layer applied, on a layer file only. `titles` is the resource's label by locale, or null without one.
 */
export interface AuthoringRequestDiffEntry extends StudioRevisionChange {
  target: string | null
  module?: AuthoringRequestLayerChange
  titles?: Record<string, string> | null
}

/**
 * The changes of one authoring request. A request with a draft answers one page of the draft's diff, and `cursor` names the
 * next page, null on the last. An accepted request answers the changes of its accept's revision in one page, with `start`
 * its parent, `tip` the revision and a null `cursor`.
 */
export interface AuthoringRequestDiff {
  start: string
  tip: string
  resources: AuthoringRequestDiffEntry[]
  cursor: string | null
}

/**
 * Loads one page of the changes of an authoring request, the first without a `cursor` and the next with the one the page
 * before gave. A 404 resolves to `null`, which means the request does not exist or has neither a draft nor an accept. Any
 * other failed status throws, and a 401 shows the sign-in prompt and throws as well.
 */
export async function fetchAuthoringRequestDiff(
  application: string,
  id: string,
  cursor?: string | null,
  signal?: AbortSignal,
): Promise<AuthoringRequestDiff | null> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/authoring-requests/${encodeURIComponent(id)}/diff${
    cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
  }`
  const response = await studioFetch(path, { signal })
  if (response.status === 404) {
    return null
  }
  if (!response.ok) {
    throw new Error(`Loading '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as AuthoringRequestDiff
}

/**
 * Posts an action on one authoring request, `approve`, `change-plan`, `request-changes`, `answer`, `retry` or `drop`, and answers
 * the request. A 401 shows the sign-in prompt and throws, as any other failed status does.
 */
async function postAuthoringRequestAction(
  application: string,
  id: string,
  action: 'approve' | 'change-plan' | 'request-changes' | 'answer' | 'retry' | 'drop',
  body?: { comment: string } | AuthoringRequestAnswer,
): Promise<AuthoringRequest> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/authoring-requests/${encodeURIComponent(id)}/${action}`
  const response = await studioFetch(path, {
    method: 'POST',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as AuthoringRequest
}

/** Approves the plan of a request, which moves it to `working`, see docs/reference/authoring-requests.md#routes. */
export function approveAuthoringRequest(application: string, id: string): Promise<AuthoringRequest> {
  return postAuthoringRequestAction(application, id, 'approve')
}

/** Asks for another plan with the author's `comment` (1 to 2,000 characters), which moves the request back to `planning`. */
export function changeAuthoringRequestPlan(
  application: string,
  id: string,
  comment: string,
): Promise<AuthoringRequest> {
  return postAuthoringRequestAction(application, id, 'change-plan', { comment })
}

/**
 * Asks AI for other changes to the ready draft of a request with the author's `comment` (1 to 2,000 characters), which moves
 * the request back to `working` with its round at 0.
 */
export function requestAuthoringRequestChanges(
  application: string,
  id: string,
  comment: string,
): Promise<AuthoringRequest> {
  return postAuthoringRequestAction(application, id, 'request-changes', { comment })
}

/**
 * Answers the engine's questions of the work with the author's `answer`, which moves the request back to `working`, see
 * docs/reference/authoring-requests.md#routes. A 409 or 400 throws, as any other failed status does.
 */
export function answerAuthoringRequest(
  application: string,
  id: string,
  answer: AuthoringRequestAnswer,
): Promise<AuthoringRequest> {
  return postAuthoringRequestAction(application, id, 'answer', answer)
}

/**
 * Has AI make the change again after an accept met a conflict, which clears the draft and moves the request back to
 * `working` with its round at 0, see docs/reference/authoring-requests.md#routes.
 */
export function retryAuthoringRequest(application: string, id: string): Promise<AuthoringRequest> {
  return postAuthoringRequestAction(application, id, 'retry')
}

/** Drops a request, which ends it as `dropped`. */
export function dropAuthoringRequest(application: string, id: string): Promise<AuthoringRequest> {
  return postAuthoringRequestAction(application, id, 'drop')
}

/**
 * Accepts the ready draft of a request, which queues an `accept` publish request and answers it with 202. A 403, a 409
 * and any other failure throw, see docs/reference/authoring-requests.md#routes.
 */
export async function acceptAuthoringRequest(application: string, id: string): Promise<StudioRequest> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/authoring-requests/${encodeURIComponent(id)}/accept`
  const response = await studioFetch(path, { method: 'POST' })
  if (!response.ok) {
    throw new Error(`Posting '${path}' failed with status ${response.status}.`)
  }
  return (await response.json()) as StudioRequest
}

/**
 * The answer of an undo: `undone` with the new revision, `blocked` with the later revisions that changed the same files,
 * or `start` for the start of history, which nothing undoes.
 */
export type UndoResult =
  | { status: 'undone'; id: string | null; diagnostics: StudioDiagnostic[] }
  | { status: 'blocked'; revisions: StudioRevision[] }
  | { status: 'start' }

/**
 * Undoes a revision. A 409 with a `revisions` list is `blocked` and any other 409 is `start`, and nothing was written in
 * either. A quota refusal throws a {@link QuotaRefusedError}. A 401 shows the sign-in prompt and throws, as any other
 * failure does.
 */
export async function undoStudioRevision(application: string, id: string): Promise<UndoResult> {
  const path = `/api/studio/apps/${encodeURIComponent(application)}/revisions/${encodeURIComponent(id)}/undo`
  const response = await studioFetch(path, { method: 'POST' })
  if (response.status === 409) {
    const problem = (await response.json().catch(() => null)) as { revisions?: unknown } | null
    return Array.isArray(problem?.revisions)
      ? { status: 'blocked', revisions: problem.revisions as StudioRevision[] }
      : { status: 'start' }
  }
  const title = await quotaRefusalTitle(response)
  if (title !== null) {
    throw new QuotaRefusedError(title)
  }
  if (!response.ok) {
    throw new Error(`Undoing '${path}' failed with status ${response.status}.`)
  }
  const body = (await response.json()) as { id: string | null; diagnostics: StudioDiagnostic[] }
  return { status: 'undone', id: body.id, diagnostics: body.diagnostics }
}

/** Who made a revision: the author's name, or "System" for a revision the server made. */
export function revisionAuthor(revision: StudioRevision, t: (key: string) => string): string {
  return revision.userId === null ? t('shell.studio.releases.system') : revision.author
}

/** Who changed a file since the live release: a person by name, the server, or an AI request, see changeAuthors. */
export type StudioChangeAuthor =
  { type: 'person'; id: string; name: string } | { type: 'system' } | { type: 'request'; id: string; name: string }

/**
 * Who changed a file, in the order of their first change, each named once. `by` is newest first, so the walk starts at its
 * end. A revision with an AI request whose name is in `requestNames` names that request, and any other names the person
 * who made it: "System" for a revision the server made, else the person by name, who may be the reader, see
 * docs/reference/ai-authoring-in-studio.md#revisions.
 */
export function changeAuthors(
  by: StudioLiveRevision[],
  requestNames: ReadonlyMap<string, string>,
): StudioChangeAuthor[] {
  const seen = new Set<string>()
  const authors: StudioChangeAuthor[] = []
  for (const revision of [...by].reverse()) {
    const requestName = revision.authoringRequest === null ? undefined : requestNames.get(revision.authoringRequest)
    let key: string
    let author: StudioChangeAuthor
    if (revision.authoringRequest !== null && requestName !== undefined) {
      key = `request:${revision.authoringRequest}`
      author = { type: 'request', id: revision.authoringRequest, name: requestName }
    } else if (revision.userId === null) {
      key = 'system'
      author = { type: 'system' }
    } else {
      key = `user:${revision.userId}`
      author = { type: 'person', id: revision.userId, name: revision.author }
    }
    if (!seen.has(key)) {
      seen.add(key)
      authors.push(author)
    }
  }
  return authors
}

/** The client a revision came through: "Studio" for Studio, the client's own id for any other, and null for none. */
export function revisionClient(revision: StudioRevision, t: (key: string) => string): string | null {
  if (revision.client === null) {
    return null
  }
  return revision.client === 'studio' ? t('shell.studio.title') : revision.client
}

/** Whether a release is active and the folder compiles to other content than that release. */
export function folderDiffers(history: StudioReleases): boolean {
  return (
    history.active !== null &&
    history.folderContentHash !== null &&
    history.folderContentHash !== history.active.contentHash
  )
}

/**
 * The number the next publish gets, see docs/reference/studio.md#publishing. The server keeps one release for each content
 * hash, so a folder that matches an earlier release gets that release's number again. Otherwise it is the highest
 * number plus one, or 1 for the first release.
 */
export function nextReleaseNumber(history: StudioReleases): number {
  const same = history.items.find((item) => item.contentHash === history.folderContentHash)
  return same?.number ?? Math.max(0, ...history.items.map((item) => item.number)) + 1
}

/**
 * A row of the change list: its name, its kind when it has one, and the resource it opens, which a removed file lacks. A
 * package file has no kind of its own, so `packageFile` tells it apart, see docs/reference/studio-packages.md#diffs.
 */
export interface StudioChangeRow {
  key: string
  name: string
  kind: string | null
  packageFile: boolean
  change: StudioReleaseChange['change']
  resourceId: string | null
}

/**
 * The rows of the change list, in the sidebar's kind order and then by name. The manifest is named Settings and comes
 * first. A file the folder list lacks, or a removed file of a kind Studio does not name, is named by its path. A package
 * file comes last, sorted by its path, and is named by its path too, see docs/reference/studio-packages.md#diffs.
 */
export function changeRows(
  changes: readonly StudioReleaseChange[],
  items: readonly StudioResourceItem[],
  locale: string,
  t: (key: string) => string,
): StudioChangeRow[] {
  const rows = changes.map((change) => changeRow(change, items, locale, t))
  return sortByName(
    rows,
    ({ row }) => row.name,
    locale,
    ({ order }) => order,
  ).map(({ row }) => row)
}

function changeRow(
  change: StudioReleaseChange,
  items: readonly StudioResourceItem[],
  locale: string,
  t: (key: string) => string,
): { order: number; row: StudioChangeRow } {
  const key = `${change.change}:${change.path}`
  if (packageFileOf(change.path) !== null) {
    return {
      order: sidebarRank(null),
      row: { key, name: change.path, kind: null, packageFile: true, change: change.change, resourceId: null },
    }
  }
  const item = change.change === 'removed' ? undefined : items.find((candidate) => candidate.file === change.path)
  const kind = item?.kind ?? change.kind
  const resourceId = item?.id ?? null
  if (kind === 'application') {
    return {
      order: -1,
      row: {
        key,
        name: t('shell.studio.nav.settings'),
        kind: null,
        packageFile: false,
        change: change.change,
        resourceId,
      },
    }
  }
  const order = sidebarRank(kind)
  if (kind === null) {
    return {
      order,
      row: { key, name: change.path, kind: null, packageFile: false, change: change.change, resourceId: null },
    }
  }
  const titled: StudioResourceItem = item ?? {
    id: '',
    kind,
    name: change.name,
    file: change.path,
    version: '',
    usedBy: 0,
    titles: change.titles ?? {},
    locale: change.locale,
  }
  return {
    order,
    row: { key, name: resourceTitle(titled, locale, t), kind, packageFile: false, change: change.change, resourceId },
  }
}

/** The resources whose name or id contains `search`, ignoring letter case and surrounding spaces. An empty search keeps all. */
export function filterResources(items: StudioResourceItem[], search: string): StudioResourceItem[] {
  const needle = search.trim().toLowerCase()
  if (needle === '') {
    return items
  }
  return items.filter(
    (item) => item.id.toLowerCase().includes(needle) || (item.name?.toLowerCase().includes(needle) ?? false),
  )
}

/**
 * The text a resource shows: a text resource by its language in `locale`, such as "Vietnamese", else its label in
 * `locale`, then in `en`, then the name its author gave, then its kind's singular name. A file name never shows.
 */
export function resourceTitle(
  item: Pick<StudioResourceItem, 'kind' | 'name' | 'titles' | 'locale'>,
  locale: string,
  t: (key: string) => string,
): string {
  if (item.kind === 'text' && typeof item.locale === 'string') {
    return languageName(item.locale, locale)
  }
  return textIn(item.titles, locale) ?? item.name ?? kindSingular(item.kind, t)
}

/**
 * The heading of a module resource: its label in `locale`, else in `en`, from the resource activity's `titles`. Without a
 * label it is the name without the `<module>/` prefix, as the kind list shows the row, so `organization/Department` reads
 * `Department`.
 */
export function moduleResourceTitle(
  item: ModuleResourceItem,
  titles: Readonly<Record<string, string>> | null | undefined,
  locale: string,
): string {
  return textIn(titles, locale) ?? withoutModulePrefix(item.name, item.module)
}

/** A module resource's name without its module's `<module>/` prefix, so `organization/Department` reads `Department`. */
export function withoutModulePrefix(name: string, module: string | null): string {
  const prefix = `${module}/`
  return module !== null && name.startsWith(prefix) ? name.slice(prefix.length) : name
}

/**
 * The text in the author's language, else in `en`, else `undefined`. A blank text counts as missing. This is the one
 * rule for a label's language in Studio, see [label texts](docs/reference/studio.md#label-texts).
 */
export function textIn(texts: Readonly<Record<string, string>> | null | undefined, locale: string): string | undefined {
  for (const language of [locale, 'en']) {
    const text = texts?.[language]
    if (text !== undefined && text.trim() !== '') {
      return text
    }
  }
  return undefined
}

/** The name of the language `tag` in `locale`, such as "Vietnamese", or the tag itself when it has no name. */
export function languageName(tag: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(tag) ?? tag
  } catch (error) {
    if (error instanceof RangeError) {
      return tag
    }
    throw error
  }
}

/**
 * Groups resources by kind. Kinds are sorted ordinally, and each group's items by the shown name in `locale`, or by
 * name, or by file when `title` is not given.
 */
export function groupByKind(
  items: StudioResourceItem[],
  locale: string,
  title?: (item: StudioResourceItem) => string,
): ResourceGroup[] {
  const groups = new Map<string, StudioResourceItem[]>()
  for (const item of items) {
    const group = groups.get(item.kind)
    if (group) {
      group.push(item)
    } else {
      groups.set(item.kind, [item])
    }
  }
  const sortItems = title
    ? (members: StudioResourceItem[]) => sortByName(members, title, locale)
    : (members: StudioResourceItem[]) =>
        members.toSorted((left, right) => compareOrdinal(left.name ?? left.file, right.name ?? right.file))
  return [...groups.entries()]
    .sort(([left], [right]) => compareOrdinal(left, right))
    .map(([kind, members]) => ({ kind, items: sortItems(members) }))
}

/** The kind of a module resource that Studio lists. Every kind a module may hold is one. */
export type ModuleResourceKind = ModuleKind

/** A resource of a module the application uses, as the names give it. `name` is `<module>/<name>`. */
export interface ModuleResourceItem {
  id: string
  kind: ModuleResourceKind
  name: string
  module: string
}

/** The module resources of one kind, by name. */
export interface ModuleResourceGroup {
  kind: ModuleResourceKind
  items: ModuleResourceItem[]
}

type ModuleNameItem = { id: string; name: string; module: string | null }

/** Where the names list the resources of each module kind. */
const moduleNameLists: Record<ModuleKind, (names: StudioNames) => ModuleNameItem[]> = {
  entity: (names) => names.entities,
  dataSource: (names) => names.dataSources,
  rule: (names) => names.rules,
  sequence: (names) => names.sequences,
  form: (names) => names.forms,
  page: (names) => names.pages,
  process: (names) => names.processes,
  event: (names) => names.events,
  text: (names) => names.textResources,
  seed: (names) => names.seeds,
  policy: (names) => names.policies,
  trigger: (names) => names.triggers,
  scenario: (names) => names.scenarios,
  contract: (names) => names.contracts,
}

/**
 * The module resources in the names, one group for each kind that has some, in the order of `moduleKinds`, with the
 * application's own left out and each group's items by name in `locale`. An item stays when its name or id contains
 * `search`, ignoring letter case and surrounding spaces. A kind with no item has no group.
 */
export function moduleResources(names: StudioNames | null, search: string, locale: string): ModuleResourceGroup[] {
  if (names === null) {
    return []
  }
  const needle = search.trim().toLowerCase()
  return moduleKinds
    .map((kind) => ({
      kind,
      items: sortByName(
        moduleNameLists[kind](names).filter(
          (item) =>
            item.module !== null &&
            (needle === '' || item.name.toLowerCase().includes(needle) || item.id.toLowerCase().includes(needle)),
        ),
        (item) => item.name,
        locale,
      ).map((item): ModuleResourceItem => ({ id: item.id, kind, name: item.name, module: item.module! })),
    }))
    .filter((group) => group.items.length > 0)
}

function compareOrdinal(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
