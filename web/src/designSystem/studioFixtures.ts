import type {
  AuthoringPlan,
  AuthoringRequest,
  AuthoringRequestChecks,
  AuthoringRequestDiff,
  AuthoringRequestLink,
  AuthoringRequestStep,
  ExpressionCheck,
  ExpressionReading,
  ExpressionScope,
  ReviewFinding,
  StudioApplication,
  StudioBindings,
  StudioPackageTestResult,
  StudioScenarioResult,
  StudioCatalog,
  StudioDiagnostic,
  StudioFormMetadataAnswer,
  StudioKindListItem,
  StudioLiveDiff,
  StudioLiveDiffEntry,
  StudioNameEntity,
  StudioNames,
  StudioPageMetadataAnswer,
  StudioPolicyMatrix,
  StudioRelease,
  StudioReleaseListRow,
  StudioReleases,
  StudioResource,
  StudioResourceItem,
  StudioResourceReferences,
  StudioRevision,
  StudioRevisionChange,
  StudioRevisionDiff,
} from '../platform/studio'
import { requestFields } from '../pages/studioAuthoringRequest'
import { localDay, matchesFilter, parseFilter, type FilterReader } from '../platform/tableFilterModel'
import {
  application,
  currentUser,
  entity as requestEntity,
  fields,
  formWidget,
  locale,
  noTableChoices,
  tableWidget,
} from './fixtures'
import type { FixtureRoute } from './fixtureFetch'

// The answers of the `studio` preview. Its states answer the same `/api/studio/apps` path, so each state brings its own
// routes, and the preview shows one state at a time. A state may also answer a path the shared routes answer, such as
// `/api/me`, while it shows, see docs/reference/widget-previews.md#the-bundle.

const appsPath = '/api/studio/apps'
const folderPath = `${appsPath}/${application}`

/** An id in the form of a resource id, made from a number. */
function id(number: number): string {
  return `5d1e0000-0000-4000-8000-${number.toString(16).padStart(12, '0')}`
}

const manifestId = id(1)
const siteId = id(2)
const pageId = id(3)
const formId = id(4)
const roleId = id(5)
const policyId = id(6)
const approverRoleId = id(7)
const buyerRoleId = id(8)
const processId = id(9)
const firstEntityId = 100

/** What a state's folder holds: its applications, resources and names. */
interface Folder {
  apps: StudioApplication[]
  /** The title of the open application, which the application list shows too. */
  title: string
  entities: { name: string; title: string }[]
  /** Set for a folder that holds only its manifest, as a new application does. */
  bare?: boolean
}

function resource(
  itemId: string,
  kind: string,
  name: string,
  file: string,
  titles: Record<string, string>,
  usedBy = 0,
): StudioResourceItem {
  return { id: itemId, kind, name, file, version: `v-${itemId.slice(-4)}`, usedBy, titles }
}

const pageItem = resource(pageId, 'page', 'RequestList', 'pages/request-list.json', { [locale]: 'Requests' }, 1)
const formItem = resource(formId, 'form', 'RequestForm', 'forms/request-form.json', { [locale]: 'Request' }, 1)
const processItem = resource(processId, 'process', 'RequestApproval', 'processes/request-approval.json', {
  [locale]: 'Request approval',
})

function entityItems(folder: Folder): StudioResourceItem[] {
  return folder.entities.map((entity, index) =>
    resource(
      id(firstEntityId + index),
      'entity',
      entity.name,
      `entities/${entity.name}.json`,
      { [locale]: entity.title },
      index === 0 ? 2 : 0,
    ),
  )
}

function items(folder: Folder): StudioResourceItem[] {
  if (folder.bare) {
    return [resource(manifestId, 'application', application, 'application.json', {})]
  }
  return [
    resource(manifestId, 'application', application, 'application.json', {}),
    resource(siteId, 'site', 'Requests', 'sites/requests.json', { [locale]: folder.title }, 0),
    ...entityItems(folder),
    pageItem,
    formItem,
    processItem,
    resource(roleId, 'role', 'Requester', 'roles/requester.json', { [locale]: 'Requester' }, 1),
    resource(approverRoleId, 'role', 'Approver', 'roles/approver.json', { [locale]: 'Approver' }),
    resource(buyerRoleId, 'role', 'Buyer', 'roles/buyer.json', { [locale]: 'Buyer' }),
    resource(policyId, 'policy', 'RequesterPolicy', 'policies/requester.json', { [locale]: 'Requester' }),
  ]
}

/**
 * The first page of the entity list: 20 rows at most, with a mix of statuses and a writer and a time on the first row.
 * The answer ignores the query, so a sort or a page change in the preview shows the same rows.
 */
function entityList(folder: Folder): {
  items: StudioKindListItem[]
  page: number
  pageSize: number
  totalCount: number
} {
  const statuses = ['new', 'changed', 'published', null] as const
  const pageSize = 20
  return {
    items: folder.entities.slice(0, pageSize).map((entity, index) => ({
      id: id(firstEntityId + index),
      title: entity.title,
      locale: null,
      description: null,
      module: null,
      moduleLabel: null,
      status: statuses[index % statuses.length],
      modifiedBy: index === 0 ? { id: 'linh', name: 'Linh Nguyen' } : null,
      modifiedAt: index === 0 ? '2026-11-02T09:30:00Z' : null,
    })),
    page: 1,
    pageSize,
    totalCount: folder.entities.length,
  }
}

const manifest: StudioResource = {
  ...resource(manifestId, 'application', application, 'application.json', {}),
  content: {
    id: manifestId,
    kind: 'application',
    name: application,
    formatVersion: 1,
    label: { textKey: 'application.title' },
    description: { textKey: 'application.description' },
    timeZone: 'Asia/Ho_Chi_Minh',
    modules: [{ id: 'organization', version: '^1.0.0', roles: { admin: 'Requester' } }],
  },
}

const typicalDiagnostics = [
  {
    code: 'AX0412',
    severity: 'warning',
    message: 'The policy grants no action on any entity.',
    file: 'policies/requester.json',
    path: '/grants',
    resourceId: policyId,
  },
] satisfies StudioDiagnostic[]

/**
 * An entity with the content the entity designer opens. Its fields have plain types and no default, so the designer asks
 * for the scope of each Default editor and checks no expression.
 */
function entityResource(folder: Folder, index: number): StudioResource {
  const entity = folder.entities[index]
  const key = entity.name.toLowerCase()
  return {
    ...entityItems(folder)[index],
    content: {
      id: id(firstEntityId + index),
      kind: 'entity',
      name: entity.name,
      formatVersion: 1,
      label: { textKey: `${key}.label` },
      displayField: 'title',
      fields: [
        { name: 'title', type: 'text', maxLength: 200, label: { textKey: `${key}.title` } },
        { name: 'amount', type: 'decimal', precision: 12, scale: 2, label: { textKey: `${key}.amount` } },
      ],
    },
  }
}

function entityNames(folder: Folder): StudioNameEntity[] {
  return folder.entities.map((entity, index) => ({
    id: id(firstEntityId + index),
    name: entity.name,
    module: null,
    fields: [
      { name: 'title', type: 'text', target: null, values: null, unique: false },
      { name: 'amount', type: 'decimal', target: null, values: null, unique: false },
    ],
  }))
}

function entityTexts(folder: Folder): StudioNames['texts'] {
  return folder.entities.flatMap((entity) => {
    const key = entity.name.toLowerCase()
    return [
      { key: `${key}.label`, texts: { [locale]: entity.title }, usedBy: 1 },
      { key: `${key}.title`, texts: { [locale]: 'Title' }, usedBy: 1 },
      { key: `${key}.amount`, texts: { [locale]: 'Amount' }, usedBy: 1 },
    ]
  })
}

/** The texts of the page, form and process that the designers of the Typical folder open. */
const pageAndProcessTexts: StudioNames['texts'] = [
  { key: 'requestList.title', texts: { [locale]: 'Requests' }, usedBy: 1 },
  { key: 'request.sections.details', texts: { [locale]: 'Details' }, usedBy: 1 },
  { key: 'requestApproval.review', texts: { [locale]: 'Review the request' }, usedBy: 1 },
  { key: 'task.approve', texts: { [locale]: 'Approve' }, usedBy: 1 },
  { key: 'task.reject', texts: { [locale]: 'Reject' }, usedBy: 1 },
]

/** The page of the Typical folder: a table of its Request entity, which the page designer opens. */
const pageResource: StudioResource = {
  ...pageItem,
  content: {
    id: pageId,
    kind: 'page',
    name: 'RequestList',
    formatVersion: 1,
    title: { textKey: 'requestList.title' },
    widgets: [{ type: 'table', name: 'requests', entity: 'Request' }],
  },
}

/** The form of the Typical folder: the title and the amount of a request, which the form designer opens. */
const formResource: StudioResource = {
  ...formItem,
  content: {
    id: formId,
    kind: 'form',
    name: 'RequestForm',
    formatVersion: 1,
    entity: 'Request',
    sections: [
      {
        name: 'general',
        title: { textKey: 'request.sections.details' },
        fields: [{ field: 'title' }, { field: 'amount' }],
      },
    ],
  },
}

/** The process of the Typical folder: a large request goes to an approver, and a small one ends at once. */
const processResource: StudioResource = {
  ...processItem,
  content: {
    id: processId,
    kind: 'process',
    name: 'RequestApproval',
    formatVersion: 1,
    entity: 'Request',
    start: 'checkAmount',
    steps: [
      {
        name: 'checkAmount',
        type: 'decision',
        branches: [{ name: 'large', when: 'amount >= 1000', next: 'review' }],
        otherwise: 'done',
      },
      {
        name: 'review',
        type: 'task',
        label: { textKey: 'requestApproval.review' },
        assignee: { role: 'Approver' },
        form: 'RequestForm',
        outcomes: [
          { name: 'approve', label: { textKey: 'task.approve' }, next: 'done' },
          { name: 'reject', label: { textKey: 'task.reject' }, next: 'done' },
        ],
      },
      { name: 'done', type: 'end' },
    ],
  },
}

/** The page designer's canvas of the page: the table, drawn with the site's widgets over placeholder data. */
const pageMetadata = {
  page: {
    name: 'RequestList',
    titleKey: 'requestList.title',
    parameters: [],
    widgets: [{ ...tableWidget, path: '/widgets/0' }],
  },
  diagnostics: [],
} satisfies StudioPageMetadataAnswer

/** The form designer's canvas of the form: the title and the amount, with no action. */
const formMetadata = {
  widget: {
    ...formWidget,
    actions: [],
    entity: { ...requestEntity, fields: [fields.text, fields.decimal] },
    form: {
      name: 'RequestForm',
      steps: [],
      sections: [
        {
          name: 'general',
          titleKey: 'request.sections.details',
          path: '/sections/0',
          fields: [
            { name: 'title', readOnly: false, path: '/sections/0/fields/0' },
            { name: 'amount', readOnly: false, path: '/sections/0/fields/1' },
          ],
        },
      ],
    },
  },
  diagnostics: [],
} satisfies StudioFormMetadataAnswer

/** The form's uses: the process's approval task uses it, so the form designer lists the process. */
const formReferences = {
  uses: [],
  usedBy: [
    {
      relation: 'task form',
      file: 'processes/request-approval.json',
      path: '/steps/1/form',
      node: {
        type: 'resource',
        id: processId,
        kind: 'process',
        name: 'RequestApproval',
        file: 'processes/request-approval.json',
      },
    },
  ],
} satisfies StudioResourceReferences

function names(folder: Folder): StudioNames {
  const own = folder.bare !== true
  return {
    locales: [locale],
    entities: entityNames(folder),
    dataSources: [],
    processes: own
      ? [
          {
            id: processId,
            name: 'RequestApproval',
            module: null,
            entity: 'Request',
            parameters: [],
            steps: [
              { name: 'checkAmount', type: 'decision', outcomes: [] },
              { name: 'review', type: 'task', outcomes: ['approve', 'reject'] },
              { name: 'done', type: 'end', outcomes: [] },
            ],
          },
        ]
      : [],
    rules: [],
    connectors: [],
    events: [],
    roles: own
      ? [
          { id: roleId, name: 'Requester' },
          { id: approverRoleId, name: 'Approver' },
          { id: buyerRoleId, name: 'Buyer' },
        ]
      : [],
    sequences: [],
    forms: own ? [{ id: formId, name: 'RequestForm', module: null }] : [],
    pages: own ? [{ id: pageId, name: 'RequestList', module: null, parameters: [] }] : [],
    policies: own ? [{ id: policyId, name: 'RequesterPolicy', module: null }] : [],
    contracts: [],
    texts: [
      { key: 'application.title', texts: { [locale]: folder.title }, usedBy: 1 },
      { key: 'application.description', texts: { [locale]: 'Request purchases and approve them.' }, usedBy: 1 },
      ...entityTexts(folder),
      ...(own ? pageAndProcessTexts : []),
    ],
    seeds: [],
    triggers: [],
    scenarios: [],
    textResources: [],
  } satisfies StudioNames
}

const typicalReleases = {
  active: { releaseId: '7c1d0000-0000-4000-8000-000000000002', number: 2, contentHash: 'c2' },
  folderContentHash: 'c3',
  items: [
    {
      releaseId: '7c1d0000-0000-4000-8000-000000000002',
      number: 2,
      contentHash: 'c2',
      activatedAt: '2026-10-21T09:30:00Z',
      actor: '3f8e9d0c-1b2a-4c3d-8e4f-5a6b7c8d9e0f',
      actorName: 'Alex Morgan',
      label: 'Approval step',
      note: 'Adds the approval step to purchase requests, so a manager approves every request over the spending limit before it is ordered.',
      requestId: null,
      offStandard: false,
      relaxed: [],
    },
    {
      releaseId: '7c1d0000-0000-4000-8000-000000000001',
      number: 1,
      contentHash: 'c1',
      activatedAt: '2026-10-14T14:05:00Z',
      actor: '3f8e9d0c-1b2a-4c3d-8e4f-5a6b7c8d9e0f',
      actorName: 'Alex Morgan',
      label: 'First release',
      note: null,
      requestId: null,
      offStandard: false,
      relaxed: [],
    },
  ],
  changes: [{ path: 'pages/request-list.json', change: 'changed', kind: null, name: null, titles: null, locale: null }],
  partChanges: [],
} satisfies StudioReleases

/** Revision r3 of Typical: a person's change in Studio, which the Revision state opens at `&revision=r3`. */
const approvalStepRevision = {
  id: 'r3',
  summary: 'Added the approval step',
  author: 'Alex Morgan',
  userId: '3f8e9d0c-1b2a-4c3d-8e4f-5a6b7c8d9e0f',
  client: 'studio',
  request: null,
  time: '2026-10-21T09:30:00Z',
} satisfies StudioRevision

/** Revision r4 of Typical: a change made outside Studio, which History lists first and Package file revision opens. */
const outsideChangeRevision = {
  id: 'r4',
  summary: 'Outside change',
  author: 'Axis',
  userId: null,
  client: null,
  request: null,
  time: '2026-10-22T10:15:00Z',
} satisfies StudioRevision

/**
 * The revisions of Typical, newest first: an outside change, a person in Studio, a command-line client, and the server's
 * own start of history.
 */
const typicalRevisions = {
  items: [
    outsideChangeRevision,
    approvalStepRevision,
    {
      id: 'r2',
      summary: 'Added the supplier entity',
      author: 'Alex Morgan',
      userId: '3f8e9d0c-1b2a-4c3d-8e4f-5a6b7c8d9e0f',
      client: 'cli',
      request: null,
      time: '2026-10-18T14:05:00Z',
    },
    {
      id: 'r1',
      summary: 'Created the application',
      author: '',
      userId: null,
      client: null,
      request: null,
      time: '2026-10-14T08:00:00Z',
    },
  ],
  page: 1,
  pageSize: 20,
  totalCount: 4,
  start: 'r1',
} satisfies { items: StudioRevision[]; page: number; pageSize: number; totalCount: number; start: string }

/** The page file that revision r3 changed, and that the publish page lists as a change since the live release. */
const requestListChange: StudioRevisionChange = {
  file: 'pages/request-list.json',
  change: 'changed',
  id: pageId,
  kind: 'page',
  name: 'RequestList',
  before: JSON.stringify({
    kind: 'page',
    name: 'RequestList',
    title: { textKey: 'requestList.title' },
    widgets: [],
  }),
  after: JSON.stringify({
    kind: 'page',
    name: 'RequestList',
    title: { textKey: 'requestList.title' },
    widgets: [{ type: 'table', name: 'requests', entity: 'Request' }],
  }),
}

/** Revision r3 of Typical with the three files it changed, which the Revision state opens. */
const typicalRevisionDiff = {
  revision: approvalStepRevision,
  resources: [
    requestListChange,
    {
      file: 'roles/approver.json',
      change: 'added',
      id: approverRoleId,
      kind: 'role',
      name: 'Approver',
      before: null,
      after: JSON.stringify({ kind: 'role', name: 'Approver', label: { textKey: 'role.approver' } }),
    },
    {
      file: 'forms/old-request.json',
      change: 'removed',
      id: null,
      kind: 'form',
      name: 'OldRequest',
      before: JSON.stringify({ kind: 'form', name: 'OldRequest', entity: 'Request', sections: [] }),
      after: null,
    },
  ],
} satisfies StudioRevisionDiff

/**
 * The three files of the `approval-rules` package that revision r4 changes, sorted by file: `adapter.py` changed, `old.py`
 * removed and `new.py` added. Each file is Python text, not JSON, and it has no resource id, kind or name. The changed file
 * keeps a run of unchanged lines, so its line diff folds one.
 */
const approvalRulesFiles = [
  {
    file: 'packages/approval-rules/adapter.py',
    change: 'changed',
    id: null,
    kind: null,
    name: null,
    before: [
      '"""Approval rules for purchase requests."""',
      '',
      'from decimal import Decimal',
      '',
      'from .old import legacy_limit',
      '',
      '',
      'def approval_level(amount: Decimal) -> int:',
      '    """Return the approval level that an amount needs."""',
      '    if amount <= Decimal("500"):',
      '        return 1',
      '    if amount <= Decimal("5000"):',
      '        return 2',
      '    return 3',
      '',
      '',
      'def needs_review(amount: Decimal) -> bool:',
      '    return amount > legacy_limit()',
      '',
    ].join('\n'),
    after: [
      '"""Approval rules for purchase requests."""',
      '',
      'from decimal import Decimal',
      '',
      'from .new import review_limit',
      '',
      '',
      'def approval_level(amount: Decimal) -> int:',
      '    """Return the approval level that an amount needs."""',
      '    if amount <= Decimal("1000"):',
      '        return 1',
      '    if amount <= Decimal("5000"):',
      '        return 2',
      '    return 3',
      '',
      '',
      'def needs_review(amount: Decimal) -> bool:',
      '    return amount > review_limit()',
      '',
    ].join('\n'),
  },
  {
    file: 'packages/approval-rules/new.py',
    change: 'added',
    id: null,
    kind: null,
    name: null,
    before: null,
    after: [
      'from decimal import Decimal',
      '',
      '',
      'def review_limit() -> Decimal:',
      '    return Decimal("1000")',
      '',
    ].join('\n'),
  },
  {
    file: 'packages/approval-rules/old.py',
    change: 'removed',
    id: null,
    kind: null,
    name: null,
    before: [
      'from decimal import Decimal',
      '',
      '',
      'def legacy_limit() -> Decimal:',
      '    return Decimal("500")',
      '',
    ].join('\n'),
    after: null,
  },
] satisfies StudioRevisionChange[]

/**
 * Revision r4 of Typical, the outside change with the three package files it changed. History opens it at
 * `&revision=r4`.
 */
const packageRevisionDiff = {
  revision: outsideChangeRevision,
  resources: approvalRulesFiles,
} satisfies StudioRevisionDiff

/** Release 2 of Typical's history, which is live: it pins the Organization module and compares with release 1. */
const typicalRelease: StudioRelease = {
  number: 2,
  previous: 1,
  previousIsLive: false,
  live: true,
  changes: typicalReleases.changes,
  partChanges: [],
  modules: [{ id: 'organization', label: 'Organization', version: '1.2.0', previousVersion: '1.0.0' }],
  packages: [],
  blockers: [],
}

/**
 * The release list of a state's releases: one row for each release, the highest number first, from its first activation,
 * as the server builds it, with the whole list as one page.
 */
export function releasePage(releases: StudioReleases) {
  const first = new Map<string, StudioReleases['items'][number]>()
  for (const item of releases.items) {
    const known = first.get(item.releaseId)
    if (!known || Date.parse(item.activatedAt) < Date.parse(known.activatedAt)) {
      first.set(item.releaseId, item)
    }
  }
  const items: StudioReleaseListRow[] = [...first.values()]
    .map((item) => ({
      releaseId: item.releaseId,
      number: item.number,
      label: item.label,
      note: item.note,
      publishedAt: item.activatedAt,
      actor: item.actor,
      actorName: item.actorName,
      live: item.releaseId === releases.active?.releaseId,
      offStandard: item.offStandard,
      relaxed: item.relaxed,
    }))
    .sort((left, right) => right.number - left.number)
  return { items, page: 1, pageSize: 20, totalCount: items.length }
}

/** What a state's folder answers for its diagnostics and its releases. */
interface StateAnswers {
  diagnostics: StudioDiagnostic[]
  releases: StudioReleases
}

const typicalAnswers: StateAnswers = { diagnostics: typicalDiagnostics, releases: typicalReleases }

const errorAnswers: StateAnswers = {
  diagnostics: [
    {
      code: 'AX0101',
      severity: 'error',
      message: 'The display field does not name a field of the entity.',
      file: 'entities/Request.json',
      path: '/displayField',
      resourceId: id(firstEntityId),
    },
    {
      code: 'AX0207',
      severity: 'error',
      message: 'The page lists an entity that does not exist.',
      file: 'pages/request-list.json',
      path: '/content/entity',
      resourceId: pageId,
    },
    {
      code: 'AX0233',
      severity: 'error',
      message: 'The form binds a field that the entity does not have.',
      file: 'forms/request-form.json',
      path: '/fields/2/field',
      resourceId: formId,
    },
    ...typicalDiagnostics,
  ],
  releases: {
    ...typicalReleases,
    changes: [
      { path: 'entities/Request.json', change: 'changed', kind: null, name: null, titles: null, locale: null },
      { path: 'pages/request-list.json', change: 'changed', kind: null, name: null, titles: null, locale: null },
      { path: 'roles/approver.json', change: 'added', kind: null, name: null, titles: null, locale: null },
      {
        path: 'forms/old-request.json',
        change: 'removed',
        kind: 'form',
        name: 'OldRequestForm',
        titles: { [locale]: 'Old request' },
        locale,
      },
    ],
  },
}

/**
 * Problems of a folder with many entities, one for each of its first entities, each with a code that
 * docs/reference/diagnostic-codes-resources.md lists, so the Problems panel holds more problems than it shows at once.
 * AXC0022 is retired, so it is skipped.
 */
const manyProblemCodes: [code: string, message: string][] = [
  ['AXC0011', 'Another field of the same entity already uses this name.'],
  ['AXC0012', 'A reference target names no loaded entity.'],
  ['AXC0013', 'A field property does not fit the field type.'],
  ['AXC0014', 'A field lacks a property its type needs.'],
  ['AXC0015', 'A table column has no field and no migration covers it.'],
  ['AXC0016', 'A field changed in a way its existing column cannot follow.'],
  ['AXC0017', 'An entity provisioned for the application is missing from it.'],
  ['AXC0018', "The entity's id is already provisioned for another application."],
  ['AXC0019', 'The application folder could not be listed.'],
  ['AXC0020', "The application's name is active for another application."],
  ['AXC0021', "A widget's entity names no loaded entity."],
  ['AXC0023', 'A navigation entry names no loaded page.'],
  ['AXC0024', 'A site path is reserved or already used by another site.'],
  ['AXC0025', "A site's default locale is not one of its available locales."],
  ['AXC0026', 'Another text resource already holds this locale.'],
  ['AXC0027', 'A text key that another locale has is missing from this locale.'],
  ['AXC0028', 'No locale has the text key of this label.'],
  ['AXC0029', "The entity's display field names no required text field."],
  ['AXC0030', "A reference's target entity has no display field."],
  ['AXC0031', 'A site path is active for another application.'],
  ['AXC0032', "A seed's entity names no loaded entity."],
  ['AXC0033', 'A seed value is one the record API would reject.'],
  ['AXC0034', 'An earlier seed record already uses this record id.'],
  ['AXC0039', 'The child entity is already owned by another child collection.'],
]

export const manyProblemsDiagnostics: StudioDiagnostic[] = manyProblemCodes.map(([code, message], index) => ({
  code,
  severity: 'error',
  message,
  file: `entities/Entity${index + 1}.json`,
  path: '/fields',
  resourceId: id(firstEntityId + index),
}))

const manyProblemsAnswers: StateAnswers = { diagnostics: manyProblemsDiagnostics, releases: typicalReleases }

const unpublishedAnswers: StateAnswers = {
  diagnostics: [],
  releases: { active: null, folderContentHash: 'n1', items: [], changes: null, partChanges: null },
}

const catalog = {
  modules: [
    {
      id: 'organization',
      label: 'Organization',
      versions: ['1.2.0', '1.0.0'],
      roles: [{ name: 'admin', titles: { [locale]: 'Administrator' } }],
      connectors: [],
    },
  ],
  packages: [],
  timeZones: [
    { id: 'Asia/Ho_Chi_Minh', offset: 420 },
    { id: 'Europe/Paris', offset: 60 },
  ],
} satisfies StudioCatalog

const bindings = {
  url: ['PurchasingSystemUrl', 'PurchasingSystemTokenUrl'],
  secret: ['PurchasingSystemClientId', 'PurchasingSystemClientSecret'],
  storage: ['Files'],
} satisfies StudioBindings

const settings = { autoAccept: false } satisfies { autoAccept: boolean }

/** The routes of the open application, with the state's own applications, resources and names. */
function policyMatrix(folder: Folder) {
  const actions = ['read', 'create', 'update', 'delete', 'export', 'import']
  const granted: Record<string, string[]> = {
    Requester: ['read', 'create'],
    Approver: ['read', 'update'],
    Buyer: ['read', 'export'],
  }
  return {
    targets: folder.entities.map((entity, index) => ({
      kind: 'entity' as const,
      id: id(firstEntityId + index),
      name: entity.name,
      module: null,
      actions,
      entity: null,
    })),
    roles: Object.entries(granted).map(([name, roleActions], row) => ({
      id: [roleId, approverRoleId, buyerRoleId][row],
      name,
      accessPolicy: { name: `${name}Access`, id: null },
      editable: true,
      readOnlyReason: null,
      cells: folder.entities.map((entity, index) => ({
        kind: 'entity',
        target: entity.name,
        actions: index === 0 ? roleActions : roleActions.slice(0, 1),
        missingEntityRead: null,
        grants:
          name === 'Requester' && index === 0
            ? [
                {
                  policyId,
                  policy: 'RequesterPolicy',
                  index: 0,
                  actions: roleActions,
                  filter: null,
                  fields: null,
                  shared: true,
                  module: null,
                },
              ]
            : [],
      })),
    })),
  } satisfies StudioPolicyMatrix
}

/**
 * The routes of the open application, with the state's own applications, resources and names. `answers` holds the
 * diagnostics and releases of the state, and Typical's by default.
 */
function workspaceRoutes(folder: Folder, answers: StateAnswers = typicalAnswers): Record<string, () => unknown> {
  return {
    ...Object.fromEntries(
      folder.entities.map((_, index) => [
        `${folderPath}/resources/${id(firstEntityId + index)}`,
        () => entityResource(folder, index),
      ]),
    ),
    [`${folderPath}/policy-matrix`]: () => policyMatrix(folder),
    [appsPath]: () => ({ items: folder.apps }) satisfies { items: StudioApplication[] },
    [`${folderPath}/resources`]: () => ({ items: items(folder) }) satisfies { items: StudioResourceItem[] },
    [`${folderPath}/kinds/entity/resources`]: () => entityList(folder),
    [`${folderPath}/diagnostics`]: () =>
      ({ diagnostics: answers.diagnostics }) satisfies { diagnostics: StudioDiagnostic[] },
    // A field's default has no field in scope, so the scope is empty. Only the Entity with expressions state answers more.
    [`${folderPath}/expressions/scope`]: () => ({ type: null, fields: [], functions: [] }) satisfies ExpressionScope,
    [`${folderPath}/names`]: () => names(folder),
    '/api/studio/catalog': () => catalog,
    '/api/studio/bindings': () => bindings,
    [`${folderPath}/relaxed`]: () => ({ items: [] }),
    [`${folderPath}/resources/${manifestId}`]: () => manifest,
    [`${folderPath}/resources/${pageId}`]: () => pageResource,
    [`${folderPath}/resources/${pageId}/page-metadata`]: () => pageMetadata,
    [`${folderPath}/resources/${formId}`]: () => formResource,
    [`${folderPath}/resources/${formId}/page-metadata`]: () => formMetadata,
    [`${folderPath}/resources/${formId}/references`]: () => formReferences,
    [`${folderPath}/resources/${processId}`]: () => processResource,
    [`${folderPath}/releases`]: () => answers.releases,
    [`${folderPath}/release-list`]: () => releasePage(answers.releases),
    [`${folderPath}/revisions`]: () => typicalRevisions,
    [`${folderPath}/revisions/${typicalRevisionId}`]: () => typicalRevisionDiff,
    [`${folderPath}/revisions/${packageRevisionId}`]: () => packageRevisionDiff,
    [`${folderPath}/settings`]: () => settings,
    // A table of the open application asks for the person's kept choices, and no state keeps any.
    ...Object.fromEntries(
      ['entity', 'history', 'releases', 'usedBy', 'texts', 'moduleTexts', 'requests'].map((table) => [
        `/api/me/tables/studio.${application}.${table}`,
        () => noTableChoices,
      ]),
    ),
  }
}

function app(name: string, title: string, description: string | null): StudioApplication {
  return {
    name,
    titles: { [locale]: title },
    descriptions: description === null ? {} : { [locale]: description },
  }
}

const typicalFolder: Folder = {
  apps: [
    app(application, 'Purchase requests', 'Request purchases and approve them.'),
    app('LeaveRequests', 'Leave requests', 'Book time off and see who is away.'),
  ],
  title: 'Purchase requests',
  entities: [
    { name: 'Request', title: 'Purchase request' },
    { name: 'Supplier', title: 'Supplier' },
    { name: 'Category', title: 'Category' },
  ],
}

const manyFolder: Folder = {
  apps: [
    app(application, 'Purchase requests', 'Request purchases and approve them.'),
    ...Array.from({ length: 19 }, (_, index) =>
      app(`Application${index + 1}`, `Application ${index + 1}`, index % 2 === 0 ? 'A team’s own workspace.' : null),
    ),
  ],
  title: 'Purchase requests',
  entities: Array.from({ length: 40 }, (_, index) => ({
    name: `Entity${index + 1}`,
    title: `Entity ${index + 1}`,
  })),
}

const longTitle = 'Purchase requests, approvals and supplier orders for every office, branch and warehouse we run'
const longFolder: Folder = {
  apps: [
    app(
      application,
      longTitle,
      'Request purchases, take them through approval, order them from a supplier and receive the goods, with every step kept for the yearly audit.',
    ),
    app('LeaveRequests', 'Leave requests', null),
  ],
  title: longTitle,
  entities: [
    {
      name: 'SupplierInvoiceReconciliationLineItemForQuarterlyAuditWithManualOverride',
      title: 'Supplier invoice reconciliation line item for the quarterly audit with a manual override',
    },
    {
      name: 'PurchaseRequestApprovalEscalationForTheRegionalFinanceController',
      title: 'Purchase request approval escalation for the regional finance controller',
    },
    { name: 'Category', title: 'Category' },
  ],
}

const newFolder: Folder = {
  apps: [app(application, 'Equipment loans', null), app('LeaveRequests', 'Leave requests', null)],
  title: 'Equipment loans',
  entities: [],
  bare: true,
}

/** The id of revision r3 of Typical, which the Revision state opens at `&revision=<id>`. */
export const typicalRevisionId = approvalStepRevision.id

/** The id of revision r4 of Typical, the outside change that Package file revision opens at `&revision=<id>`. */
export const packageRevisionId = outsideChangeRevision.id

/** The id of the ready AI request of the Authoring request state, which opens at `&request=<id>`. */
export const authoringRequestId = id(50)

/** The id of the draft of that request, whose changes are the three package files of revision r4. */
const authoringDraftId = id(51)

/** The id of the request whose plan proposes a split, which the Authoring request with a split plan state opens at `&request=<id>`. */
export const splitPlanRequestId = id(52)

/**
 * The ids of the split request and of its three parts, in plan order: the first part accepted, the second working and the
 * third blocked. The Authoring request split into parts states open the split request, and the three part states open
 * each part at `&request=<id>`.
 */
export const splitRequestId = id(53)
export const firstPartId = id(54)
export const partId = id(55)
export const blockedPartId = id(56)

/**
 * The ids of the failed requests of the Authoring request with failed checks and Authoring request with changes requested
 * states, which open at `&request=<id>`. Their drafts are the next two ids.
 */
export const failedChecksRequestId = id(57)
export const changesRequestedRequestId = id(58)
const failedChecksDraftId = id(59)
const changesRequestedDraftId = id(60)

/** The id of the Request entity of the Typical folder, which the Entity state opens at `&resource=<id>`. */
export const typicalEntityId = id(firstEntityId)

/** The id of the RequestList page of the Typical folder, which the page design card opens at `&resource=<id>`. */
export const typicalPageId = pageId

/** The id of the RequestForm form of the Typical folder, which the form design card opens at `&resource=<id>`. */
export const typicalFormId = formId

/** The id of the RequestApproval process of the Typical folder, which the process design card opens at `&resource=<id>`. */
export const typicalProcessId = processId

/** The body path and expression of an expression request, which the expression routes answer by. */
function expressionRequest(init?: RequestInit): { path?: string; expression?: string } {
  if (typeof init?.body !== 'string') {
    return {}
  }
  return JSON.parse(init.body) as { path?: string; expression?: string }
}

function expressionPath(init?: RequestInit): string | undefined {
  return expressionRequest(init).path
}

/** The Request entity of the Entity with expressions state: Typical's fields, a computed amount with tax and a validation. */
function expressionEntityResource(): StudioResource {
  const typical = entityResource(typicalFolder, 0)
  return {
    ...typical,
    content: {
      ...typical.content,
      fields: [
        ...(typical.content.fields as object[]),
        {
          name: 'amountWithTax',
          type: 'decimal',
          precision: 12,
          scale: 2,
          label: { textKey: 'request.amountWithTax' },
          expression: 'amount * 1.1',
        },
        {
          name: 'neededBy',
          type: 'date',
          label: { textKey: 'request.neededBy' },
        },
        {
          name: 'urgent',
          type: 'boolean',
          label: { textKey: 'request.urgent' },
        },
      ],
      validations: [
        {
          name: 'amountPositive',
          expression: 'amount > 0 and title != null',
          message: { textKey: 'request.amountPositive' },
          field: 'amount',
        },
        {
          name: 'budgetCheck',
          expression: 'amount > 0 and departmentBudget > 0 and urgent == true and neededBy >= today()',
          message: { textKey: 'request.budgetCheck' },
          field: 'amount',
        },
        {
          name: 'neededByFuture',
          expression: '',
          message: { textKey: 'request.neededByFuture' },
          field: 'neededBy',
        },
      ],
    },
  }
}

/** The names of the Entity with expressions state: Typical's, with the computed amount on Request and its texts. */
function expressionNames(): StudioNames {
  const own = names(typicalFolder)
  return {
    ...own,
    entities: own.entities.map((entity) =>
      entity.name === 'Request'
        ? {
            ...entity,
            fields: [
              ...entity.fields,
              { name: 'amountWithTax', type: 'decimal', target: null, values: null, unique: false },
              { name: 'neededBy', type: 'date', target: null, values: null, unique: false },
              { name: 'urgent', type: 'boolean', target: null, values: null, unique: false },
            ],
          }
        : entity,
    ),
    texts: [
      ...own.texts,
      { key: 'request.amountWithTax', texts: { [locale]: 'Amount with tax' }, usedBy: 1 },
      { key: 'request.neededBy', texts: { [locale]: 'Needed by' }, usedBy: 1 },
      { key: 'request.urgent', texts: { [locale]: 'Urgent' }, usedBy: 1 },
      { key: 'request.amountPositive', texts: { [locale]: 'The amount must be more than zero.' }, usedBy: 1 },
      {
        key: 'request.budgetCheck',
        texts: { [locale]: 'The amount must stay within the department budget.' },
        usedBy: 1,
      },
      { key: 'request.neededByFuture', texts: { [locale]: 'Needed by must be today or later.' }, usedBy: 1 },
    ],
  }
}

/** The reading of `amount * 1.1`, the computed field's expression, as the check answers it. */
const amountWithTaxReading: ExpressionReading = {
  kind: 'phrase',
  words: 'multiply',
  slots: [
    [{ kind: 'name', name: 'amount', labelKey: 'request.amount' }],
    [{ kind: 'value', type: 'decimal', value: 1.1, labelKey: null }],
  ],
}

/** The reading of `amount > 0 and title != null`, the validation's expression, as the check answers it. */
const amountPositiveReading: ExpressionReading = {
  kind: 'all',
  items: [
    {
      kind: 'phrase',
      words: 'greater',
      slots: [
        [{ kind: 'name', name: 'amount', labelKey: 'request.amount' }],
        [{ kind: 'value', type: 'decimal', value: 0, labelKey: null }],
      ],
    },
    {
      kind: 'phrase',
      words: 'is-not-null',
      slots: [[{ kind: 'name', name: 'title', labelKey: 'request.title' }]],
    },
  ],
}

/** Known expression answers for the Entity with expressions state, keyed by path and exact expression text. */
const expressionAnswers: Partial<Record<string, { text: string; answer: ExpressionCheck }>> = {
  '/fields/2/expression': {
    text: 'amount * 1.1',
    answer: { type: 'decimal', diagnostics: [], reading: amountWithTaxReading },
  },
  '/validations/0/expression': {
    text: 'amount > 0 and title != null',
    answer: { type: 'boolean', diagnostics: [], reading: amountPositiveReading },
  },
  '/validations/1/expression': {
    text: 'amount > 0 and departmentBudget > 0 and urgent == true and neededBy >= today()',
    answer: {
      type: null,
      diagnostics: [{ code: 'AXC0046', message: "Unknown field 'departmentBudget'", start: 15, end: 31 }],
      reading: null,
    },
  },
}

/** The fields in scope at the computed field and at the validation. */
const expressionFields: ExpressionScope['fields'] = [
  { name: 'title', labelKey: 'request.title', type: 'text' },
  { name: 'amount', labelKey: 'request.amount', type: 'decimal' },
  { name: 'neededBy', labelKey: 'request.neededBy', type: 'date' },
  { name: 'urgent', labelKey: 'request.urgent', type: 'boolean' },
]

/** The functions `POST /api/studio/apps/{application}/expressions/scope` answers for these places, matching ExpressionFunctions.cs. */
const expressionFunctions: ExpressionScope['functions'] = [
  {
    name: 'length',
    parameters: ['text'],
    result: 'integer',
    group: 'text',
    example: 'length(title)',
    description: 'Counts the characters in a text.',
  },
  {
    name: 'contains',
    parameters: ['text', 'text'],
    result: 'boolean',
    group: 'text',
    example: "contains(title, 'PR-')",
    description: 'Tells whether a text holds another text, matching letter case.',
  },
  {
    name: 'startsWith',
    parameters: ['text', 'text'],
    result: 'boolean',
    group: 'text',
    example: "startsWith(title, 'PR-')",
    description: 'Tells whether a text starts with another text, matching letter case.',
  },
  {
    name: 'abs',
    parameters: ['n'],
    result: 'n',
    group: 'number',
    example: 'abs(balance)',
    description: 'Gives the absolute value of a number.',
  },
  {
    name: 'round',
    parameters: ['decimal', 'integer'],
    result: 'decimal',
    group: 'number',
    example: 'round(amount, 2)',
    description: 'Rounds a number to the given number of digits after the decimal point.',
  },
  {
    name: 'addDays',
    parameters: ['date', 'integer'],
    result: 'date',
    group: 'date',
    example: 'addDays(orderDate, 30)',
    description: 'Adds a number of days to a date. A negative number goes back.',
  },
  {
    name: 'daysBetween',
    parameters: ['date', 'date'],
    result: 'integer',
    group: 'date',
    example: 'daysBetween(orderDate, dueDate)',
    description: 'Counts the days from the first date to the second.',
  },
  {
    name: 'today',
    parameters: [],
    result: 'date',
    group: 'date',
    example: 'today()',
    description: "Gives today's date in the application's time zone.",
  },
  {
    name: 'coalesce',
    parameters: ['a', 'b', '…'],
    result: 'a',
    group: 'logic',
    example: 'coalesce(nickname, name)',
    description: 'Gives the first value that is not empty.',
  },
  {
    name: 'if',
    parameters: ['condition', 'then', 'else'],
    result: 'then',
    group: 'logic',
    example: 'if(urgent, 1, 3)',
    description: 'Gives the then value when the condition is true, and the else value otherwise.',
  },
  {
    name: 'currentUser',
    parameters: [],
    result: 'text',
    group: 'context',
    example: 'currentUser()',
    description: 'Gives the id of the signed-in user.',
  },
]

const knownExpressionWords = new Set([
  'and',
  'or',
  'not',
  'in',
  'is',
  'null',
  'true',
  'false',
  'date',
  ...expressionFields.map((field) => field.name),
  ...expressionFunctions.map((fn) => fn.name),
])

/** Answers `/expressions/check` in previews: exact matches keep their fixture reading/error; edits show an error on unknown tokens. */
function checkFixtureExpression(init?: RequestInit): ExpressionCheck {
  const { path = '', expression } = expressionRequest(init)
  const entry = expressionAnswers[path]
  if (typeof expression !== 'string' || expression === '') {
    return { type: null, diagnostics: [], reading: null }
  }
  if (entry && entry.text === expression) {
    return entry.answer
  }
  const stripped = expression.replace(/'[^']*'/g, (match) => ' '.repeat(match.length))
  for (const match of stripped.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) {
    if (!knownExpressionWords.has(match[0])) {
      const start = match.index ?? 0
      return {
        type: null,
        diagnostics: [{ code: 'AXC0046', message: `Unknown field '${match[0]}'`, start, end: start + match[0].length }],
        reading: null,
      }
    }
  }
  const start = Math.max(0, expression.length - 1)
  return {
    type: null,
    diagnostics: [{ code: 'AXC0035', message: 'Unexpected expression syntax.', start, end: expression.length }],
    reading: null,
  }
}

/** The scope of the computed field, which gives a decimal, and of the validation, which gives yes or no. */
const expressionScopes: Partial<Record<string, ExpressionScope>> = {
  '/fields/2/expression': { type: 'decimal', fields: expressionFields, functions: expressionFunctions },
  '/validations/0/expression': { type: 'boolean', fields: expressionFields, functions: expressionFunctions },
  '/validations/1/expression': { type: 'boolean', fields: expressionFields, functions: expressionFunctions },
  '/validations/2/expression': { type: 'boolean', fields: expressionFields, functions: expressionFunctions },
}

/**
 * The routes of the Entity with expressions state: Typical's, with the Request entity, its names and the answers of the
 * expression check and scope by the path in the body. A path with no expression has no type and no reading.
 */
const withExpressions: Record<string, FixtureRoute> = {
  ...workspaceRoutes(typicalFolder),
  [`${folderPath}/resources/${typicalEntityId}`]: () => expressionEntityResource(),
  [`${folderPath}/names`]: () => expressionNames(),
  [`${folderPath}/expressions/check`]: (init) => checkFixtureExpression(init),
  [`${folderPath}/expressions/scope`]: (init) =>
    expressionScopes[expressionPath(init) ?? ''] ??
    ({ type: null, fields: [], functions: [] } satisfies ExpressionScope),
}

/** The locales of the application in the Label translations state: English, Vietnamese, Japanese and German. */
const multilingualLocales = ['en', 'vi', 'ja', 'de']

/**
 * The texts that Vietnamese, Japanese and German translate, by key. A text with no entry here is English only. A text that
 * lacks one of these locales is not translated into it yet, which the Label translations state shows.
 */
const multilingualTranslations: Record<string, Record<string, string>> = {
  'application.title': { vi: 'Yêu cầu mua hàng', ja: '購買依頼', de: 'Einkaufsanforderungen' },
  'application.description': {
    vi: 'Yêu cầu mua hàng và phê duyệt chúng.',
    ja: '購入を依頼し、承認します。',
    de: 'Einkäufe anfordern und genehmigen.',
  },
  'request.label': { vi: 'Yêu cầu mua hàng', ja: '購買依頼', de: 'Einkaufsanforderung' },
  'request.title': { vi: 'Tiêu đề', ja: 'タイトル' },
  'request.amount': { vi: 'Số tiền', ja: '金額', de: 'Betrag' },
  'supplier.label': { vi: 'Nhà cung cấp', ja: 'サプライヤー', de: 'Lieferant' },
  'supplier.title': { vi: 'Tiêu đề', ja: 'タイトル', de: 'Titel' },
  'supplier.amount': { vi: 'Số tiền', ja: '金額', de: 'Betrag' },
  'category.label': { vi: 'Danh mục', ja: 'カテゴリー', de: 'Kategorie' },
  'category.title': { vi: 'Tiêu đề', de: 'Titel' },
  'category.amount': { vi: 'Số tiền', ja: '金額', de: 'Betrag' },
  'requestList.title': { vi: 'Yêu cầu', ja: '依頼一覧', de: 'Anfragen' },
  'request.sections.details': { vi: 'Chi tiết', ja: '詳細', de: 'Details' },
  'requestApproval.review': { vi: 'Xem xét yêu cầu', ja: '依頼を確認', de: 'Anfrage prüfen' },
  'task.approve': { vi: 'Phê duyệt', ja: '承認', de: 'Genehmigen' },
  'task.reject': { vi: 'Từ chối', ja: '却下' },
}

/**
 * The Request entity of the Label translations state: Typical's, with a description that the designer draws as a label box.
 */
function multilingualEntityResource(): StudioResource {
  const typical = entityResource(typicalFolder, 0)
  return {
    ...typical,
    content: { ...typical.content, description: { textKey: 'request.description' } },
  }
}

/**
 * The names of the Label translations state: Typical's, in four locales. The description of Request is in English and
 * Vietnamese only, so its label box shows the untranslated line.
 */
function multilingualNames(): StudioNames {
  const own = names(typicalFolder)
  return {
    ...own,
    locales: multilingualLocales,
    texts: [
      ...own.texts.map((text) => ({ ...text, texts: { ...text.texts, ...multilingualTranslations[text.key] } })),
      {
        key: 'request.description',
        texts: {
          [locale]: 'A purchase that a person asks for, with its amount and the supplier who sells it.',
          vi: 'Một khoản mua mà người dùng yêu cầu, gồm số tiền và nhà cung cấp bán hàng đó.',
        },
        usedBy: 1,
      },
    ],
  }
}

/**
 * The routes of the Label translations state: Typical's, with the Request entity's description and the names in four
 * locales. Its description's Translations button opens the dialog with a field for each language.
 */
const multilingual: Record<string, FixtureRoute> = {
  ...workspaceRoutes(typicalFolder),
  [`${folderPath}/resources/${typicalEntityId}`]: () => multilingualEntityResource(),
  [`${folderPath}/names`]: () => multilingualNames(),
}

/** The plan the author approved: a summary, the three changes that the draft makes to the package's files and two criteria. */
const approvedPlan = {
  summary: 'Raise the first approval limit to 1000, and move the review limit into its own file.',
  questions: [],
  changes: [
    'Raise the first approval limit in adapter.py from 500 to 1000.',
    'Import the review limit from new.py instead of old.py.',
    'Remove old.py, and add new.py with the review limit.',
  ],
  decisions: [],
  risks: [],
  checks: ['The first approval limit is 1000.', 'The review limit is read from new.py.'],
  checklist: [{ item: 'The package keeps its tests passing.', how: 'Run the package tests.' }],
  details: [],
} satisfies AuthoringPlan

/** The three tests of the approval-rules package, which the draft's checks ran, in their order. */
const packageTests = [
  {
    name: 'the first limit is 1000',
    outcome: 'passed',
    message: null,
    durationMs: 12,
    file: 'packages/approval-rules/test_adapter.py',
    line: 4,
  },
  {
    name: 'the review limit is read from new.py',
    outcome: 'passed',
    message: null,
    durationMs: 9,
    file: 'packages/approval-rules/test_adapter.py',
    line: 11,
  },
  {
    name: 'an amount above 5000 needs level 3',
    outcome: 'passed',
    message: null,
    durationMs: 7,
    file: 'packages/approval-rules/test_adapter.py',
    line: 18,
  },
] satisfies StudioPackageTestResult[]

/** The three scenarios that the draft's checks ran, which all passed. */
const passedScenarios = [
  {
    name: 'A purchase of 400 needs level 1',
    resourceId: id(61),
    file: 'scenarios/approval-levels.json',
    outcome: 'passed',
    durationMs: 120,
    step: null,
    path: null,
    message: null,
  },
  {
    name: 'A purchase of 800 needs level 2',
    resourceId: id(62),
    file: 'scenarios/approval-levels.json',
    outcome: 'passed',
    durationMs: 95,
    step: null,
    path: null,
    message: null,
  },
  {
    name: 'A purchase of 6000 needs level 3',
    resourceId: id(63),
    file: 'scenarios/approval-levels.json',
    outcome: 'passed',
    durationMs: 110,
    step: null,
    path: null,
    message: null,
  },
] satisfies StudioScenarioResult[]

/** The checks of the draft: it compiles, its package's tests pass and its three scenarios pass. */
const draftChecks = {
  compile: { outcome: 'passed', diagnostics: [] },
  packages: {
    outcome: 'passed',
    items: [{ package: 'approval-rules', request: null, status: 'succeeded', diagnostics: [], tests: packageTests }],
  },
  scenarios: { outcome: 'passed', request: null, diagnostics: [], items: passedScenarios },
} satisfies AuthoringRequestChecks

/** The review's suggestion on the RequestApproval process, which every review of the draft leaves. */
const processSuggestion = {
  severity: 'suggestion',
  text: 'Name the review limit after the file that holds it.',
  file: 'processes/request-approval.json',
  path: '/steps/0',
} satisfies ReviewFinding

/** The finished steps of the ready request, in order: its plan, the work on the draft, the checks and the review. */
const draftSteps = [
  {
    kind: 'plan',
    summary: null,
    outcome: null,
    tokens: 6120,
    startedAt: '2026-11-23T09:00:00Z',
    finishedAt: '2026-11-23T09:01:00Z',
    checks: null,
    resource: null,
  },
  {
    kind: 'work',
    summary: null,
    outcome: null,
    tokens: 18450,
    startedAt: '2026-11-23T09:02:00Z',
    finishedAt: '2026-11-23T09:05:00Z',
    checks: null,
    resource: null,
  },
  {
    kind: 'check',
    summary: null,
    outcome: 'passed',
    tokens: 0,
    startedAt: '2026-11-23T09:05:00Z',
    finishedAt: '2026-11-23T09:06:00Z',
    checks: draftChecks,
    resource: null,
  },
  {
    kind: 'review',
    summary: null,
    outcome: 'passed',
    tokens: 2400,
    startedAt: '2026-11-23T09:06:00Z',
    finishedAt: '2026-11-23T09:07:00Z',
    checks: {
      review: {
        outcome: 'passed',
        summary: 'The draft does the request.',
        findings: [processSuggestion],
        criteria: [
          { check: approvedPlan.checks[0], outcome: 'met', note: null },
          { check: approvedPlan.checks[1], outcome: 'met', note: null },
        ],
        checklist: [{ item: approvedPlan.checklist[0].item, outcome: 'met', note: null }],
        open: [processSuggestion],
      },
    },
    resource: null,
  },
] satisfies AuthoringRequestStep[]

/** The ready AI request of the signed-in author, whose draft changes the three package files of `approval-rules`. */
const readyRequest = {
  id: authoringRequestId,
  application,
  author: currentUser.id,
  authorName: currentUser.displayName,
  text: 'Raise the first approval limit to 1000, and keep the review limit in its own file.',
  title: 'Raise the approval limit',
  state: 'ready',
  plan: approvedPlan,
  round: 1,
  tokens: 27000,
  autoAccept: false,
  sentAt: '2026-11-23T09:00:00Z',
  approvedAt: '2026-11-23T09:01:30Z',
  finishedAt: null,
  draft: authoringDraftId,
  app: { client: 'studio', name: null },
  steps: draftSteps,
} satisfies AuthoringRequest

/**
 * The draft's changes, which start from revision r4 and change the package's three files, as the request's diff gives
 * them.
 */
const draftDiff = {
  start: packageRevisionId,
  tip: authoringDraftId,
  resources: approvalRulesFiles.map((file) => ({ ...file, target: null })),
  cursor: null,
} satisfies AuthoringRequestDiff

/** The files that differ from the live release, as the publish page reads them: Typical's page and the package's files. */
const liveDiff = {
  release: 2,
  resources: [
    { ...requestListChange, titles: null, by: [{ ...approvalStepRevision, authoringRequest: null }] },
    ...approvalRulesFiles.map((file) => ({
      ...file,
      titles: null,
      by: [{ ...outsideChangeRevision, authoringRequest: null }],
    })),
  ] satisfies StudioLiveDiffEntry[],
  cursor: null,
} satisfies StudioLiveDiff & { cursor: string | null }

/**
 * The routes shared by the states of an author who may use Ask AI: Typical's, with that author. The request states build on
 * it, so each says the author may use Ask AI in one place.
 */
const aiWorkspaceRoutes: Record<string, FixtureRoute> = {
  ...workspaceRoutes(typicalFolder),
  '/api/me': () => ({ ...currentUser, studioAi: true }),
}

/**
 * The routes of the Authoring request state: Typical's, with the ready request, its draft's changes and the author's
 * Ask AI.
 */
const authoringRequestRoutes: Record<string, FixtureRoute> = {
  ...aiWorkspaceRoutes,
  [`${folderPath}/authoring-requests/${authoringRequestId}`]: () => readyRequest,
  [`${folderPath}/authoring-requests/${authoringRequestId}/diff`]: () => draftDiff,
}

/** The scenario that failed in the failed checks: the third one, which found the level 2 where level 3 was due. */
const failedScenario = {
  name: 'A purchase of 6000 needs level 3',
  resourceId: id(63),
  file: 'scenarios/approval-levels.json',
  outcome: 'failed',
  durationMs: 110,
  step: 2,
  path: '/steps/1',
  message: 'The approval level is 2, not 3.',
} satisfies StudioScenarioResult

/** The package test that failed in the failed checks: the third one, which had the same amount as the scenario. */
const failedPackageTest = {
  name: 'an amount above 5000 needs level 3',
  outcome: 'failed',
  message: 'Expected level 3, got 2.',
  durationMs: 8,
  file: 'packages/approval-rules/test_adapter.py',
  line: 18,
} satisfies StudioPackageTestResult

/** The checks of the failed request: it compiles, but one of the package's three tests and one of three scenarios fail. */
const failedChecks = {
  compile: { outcome: 'passed', diagnostics: [] },
  packages: {
    outcome: 'failed',
    items: [
      {
        package: 'approval-rules',
        request: null,
        status: 'failed',
        diagnostics: [],
        tests: [packageTests[0], packageTests[1], failedPackageTest],
      },
    ],
  },
  scenarios: {
    outcome: 'failed',
    request: null,
    diagnostics: [],
    items: [passedScenarios[0], passedScenarios[1], failedScenario],
  },
} satisfies AuthoringRequestChecks

/** The steps of the failed checks request: its plan, its work, then the check that failed. It has no review. */
const failedChecksSteps = [
  ...draftSteps.slice(0, 2),
  {
    kind: 'check',
    summary: null,
    outcome: 'failed',
    tokens: 0,
    startedAt: '2026-11-23T09:05:00Z',
    finishedAt: '2026-11-23T09:06:00Z',
    checks: failedChecks,
    resource: null,
  },
] satisfies AuthoringRequestStep[]

/** The failed request whose checks failed, with the author's approved plan and its draft. */
const failedChecksRequest = {
  id: failedChecksRequestId,
  application,
  author: currentUser.id,
  authorName: currentUser.displayName,
  text: readyRequest.text,
  title: readyRequest.title,
  state: 'failed',
  plan: approvedPlan,
  round: 3,
  tokens: 40000,
  autoAccept: false,
  sentAt: '2026-11-23T09:00:00Z',
  approvedAt: '2026-11-23T09:01:30Z',
  finishedAt: '2026-11-23T09:06:00Z',
  draft: failedChecksDraftId,
  app: { client: 'studio', name: null },
  steps: failedChecksSteps,
} satisfies AuthoringRequest

/** The review's blocking finding in the changes requested: the adapter still imports the limit from the old file. */
const adapterBlockingFinding = {
  severity: 'blocking',
  text: 'The adapter still imports the review limit from old.py.',
  file: 'packages/approval-rules/adapter.py',
  path: null,
} satisfies ReviewFinding

/** The steps of the changes requested request: its plan, its work, the passed checks, then a review that asks for changes. */
const changesRequestedSteps = [
  ...draftSteps.slice(0, 3),
  {
    kind: 'review',
    summary: null,
    outcome: 'findings',
    tokens: 2400,
    startedAt: '2026-11-23T09:06:00Z',
    finishedAt: '2026-11-23T09:07:00Z',
    checks: {
      review: {
        outcome: 'findings',
        summary: 'The limit is right, but the adapter still reads the review limit from the old file.',
        // The suggestion comes first, so the Result must sort the blocking finding before it.
        findings: [processSuggestion, adapterBlockingFinding],
        criteria: [
          { check: approvedPlan.checks[0], outcome: 'met', note: null },
          {
            check: approvedPlan.checks[1],
            outcome: 'notMet',
            note: 'The adapter still imports the limit from old.py.',
          },
        ],
        checklist: [{ item: approvedPlan.checklist[0].item, outcome: 'met', note: null }],
        open: [],
      },
    },
    resource: null,
  },
] satisfies AuthoringRequestStep[]

/** The failed request whose review asks for changes, with the author's approved plan and its draft. */
const changesRequestedRequest = {
  id: changesRequestedRequestId,
  application,
  author: currentUser.id,
  authorName: currentUser.displayName,
  text: readyRequest.text,
  title: readyRequest.title,
  state: 'failed',
  plan: approvedPlan,
  round: 2,
  tokens: 39000,
  autoAccept: false,
  sentAt: '2026-11-23T09:00:00Z',
  approvedAt: '2026-11-23T09:01:30Z',
  finishedAt: '2026-11-23T09:07:00Z',
  draft: changesRequestedDraftId,
  app: { client: 'studio', name: null },
  steps: changesRequestedSteps,
} satisfies AuthoringRequest

/**
 * The routes of the failed request states: Typical's, with the failed request and the changes requested request, each with
 * its draft's changes, and the author's Ask AI.
 */
const failedRequestRoutes: Record<string, FixtureRoute> = {
  ...aiWorkspaceRoutes,
  [`${folderPath}/authoring-requests/${failedChecksRequestId}`]: () => failedChecksRequest,
  [`${folderPath}/authoring-requests/${failedChecksRequestId}/diff`]: () => ({
    ...draftDiff,
    tip: failedChecksDraftId,
  }),
  [`${folderPath}/authoring-requests/${changesRequestedRequestId}`]: () => changesRequestedRequest,
  [`${folderPath}/authoring-requests/${changesRequestedRequestId}/diff`]: () => ({
    ...draftDiff,
    tip: changesRequestedDraftId,
  }),
}

/**
 * The plan of the split request: a summary that names only what changes, the changes about the whole request, and three
 * parts in a chain, the second needing the first and the third needing the second.
 */
const splitPlan = {
  summary:
    'Add suppliers with their contacts, a supplier on each purchase request, and a weekly report of spend by supplier.',
  questions: [],
  changes: [
    'Add a Supplier entity with a name and its contacts.',
    'Add a supplier field to the purchase request form.',
    'Add a weekly report of spend by supplier.',
  ],
  decisions: [{ decision: 'Keep one supplier per purchase request', reason: 'It keeps the report simple.' }],
  risks: ['Purchase requests made before the change have no supplier until one is chosen.'],
  checks: [],
  checklist: [],
  details: [],
  parts: [
    { title: 'Suppliers with their contacts', summary: 'Add the Supplier entity with its contacts.', needs: [] },
    {
      title: 'A supplier on each purchase request',
      summary: 'Add a supplier field to the purchase request form.',
      needs: [1],
    },
    {
      title: 'A weekly report of spend by supplier',
      summary: 'Add a weekly report of spend by supplier.',
      needs: [2],
    },
  ],
} satisfies AuthoringPlan
/** The one finished step of the split request, its plan. */
const splitPlanSteps = [
  {
    kind: 'plan',
    summary: null,
    outcome: null,
    tokens: 6120,
    startedAt: '2026-11-23T09:00:00Z',
    finishedAt: '2026-11-23T09:01:00Z',
    checks: null,
    resource: null,
  },
] satisfies AuthoringRequestStep[]
/** The request that waits for its author to approve its split, whose plan proposes three parts. */
const splitPlanRequest = {
  id: splitPlanRequestId,
  application,
  author: currentUser.id,
  authorName: currentUser.displayName,
  text: 'Add suppliers to purchase requests, with their contacts, and a weekly report of spend by supplier.',
  title: 'Add suppliers to purchase requests',
  state: 'awaitingApproval',
  plan: splitPlan,
  round: 0,
  tokens: 6120,
  autoAccept: false,
  sentAt: '2026-11-23T09:00:00Z',
  approvedAt: null,
  finishedAt: null,
  draft: null,
  app: { client: 'studio', name: null },
  steps: splitPlanSteps,
} satisfies AuthoringRequest
/**
 * The routes of the Authoring request with a split plan state: Typical's, with the request that waits for its author's
 * approval of the split, and the author's Ask AI.
 */
const splitPlanRoutes: Record<string, FixtureRoute> = {
  ...aiWorkspaceRoutes,
  [`${folderPath}/authoring-requests/${splitPlanRequestId}`]: () => splitPlanRequest,
}
/** The plan of the first part, which the split request's approval made, and which the first part's author approved. */
const firstPartPlan = {
  summary: 'Add the Supplier entity with its name and its contacts.',
  questions: [],
  changes: ['Add a Supplier entity with a name and its contacts.'],
  decisions: [],
  risks: [],
  checks: [],
  checklist: [],
  details: [],
} satisfies AuthoringPlan
/** The plan of the second part, which AI is working on. */
const secondPartPlan = {
  summary: 'Add a supplier field to the purchase request form.',
  questions: [],
  changes: ['Add a supplier field to the purchase request form.'],
  decisions: [],
  risks: [],
  checks: [],
  checklist: [],
  details: [],
} satisfies AuthoringPlan
/** The step of the second part that runs: its work on the draft has not finished. */
const runningWorkStep = {
  kind: 'work',
  summary: null,
  outcome: null,
  tokens: 0,
  startedAt: '2026-11-23T09:02:00Z',
  finishedAt: null,
  checks: null,
  resource: null,
} satisfies AuthoringRequestStep
/** The split request as its parts name it, from each part's page. */
const splitLink = {
  id: splitRequestId,
  title: 'Add suppliers to purchase requests',
  state: 'working',
} satisfies AuthoringRequestLink
/** The first part, accepted, as the split request and the second part name it. */
const firstPartLink = {
  id: firstPartId,
  title: splitPlan.parts[0].title,
  state: 'accepted',
} satisfies AuthoringRequestLink
/** The second part, working, as the split request and the others name it. */
const partLink = { id: partId, title: splitPlan.parts[1].title, state: 'working' } satisfies AuthoringRequestLink
/** The third part, blocked, as the split request and the second part name it. */
const blockedPartLink = {
  id: blockedPartId,
  title: splitPlan.parts[2].title,
  state: 'blocked',
} satisfies AuthoringRequestLink
/** The split request, approved and working, whose parts are accepted, working and blocked. */
const splitRequest = {
  id: splitRequestId,
  application,
  author: currentUser.id,
  authorName: currentUser.displayName,
  text: 'Add suppliers to purchase requests, with their contacts, and a weekly report of spend by supplier.',
  title: 'Add suppliers to purchase requests',
  state: 'working',
  plan: splitPlan,
  round: 0,
  tokens: 6120,
  autoAccept: false,
  sentAt: '2026-11-23T09:00:00Z',
  approvedAt: '2026-11-23T09:01:30Z',
  finishedAt: null,
  draft: null,
  app: { client: 'studio', name: null },
  steps: splitPlanSteps,
  parts: [firstPartLink, partLink, blockedPartLink],
} satisfies AuthoringRequest
/** The first part, accepted: its draft is the one the Result shows, and it blocks the second part. */
const firstPartRequest = {
  id: firstPartId,
  application,
  author: currentUser.id,
  authorName: currentUser.displayName,
  text: splitPlan.parts[0].summary,
  title: splitPlan.parts[0].title,
  state: 'accepted',
  plan: firstPartPlan,
  round: 1,
  tokens: 27000,
  autoAccept: false,
  sentAt: '2026-11-23T09:00:00Z',
  approvedAt: '2026-11-23T09:01:30Z',
  finishedAt: '2026-11-23T09:07:00Z',
  draft: authoringDraftId,
  app: { client: 'studio', name: null },
  steps: draftSteps,
  partOf: splitLink,
  blockedBy: [],
  blocking: [partLink],
} satisfies AuthoringRequest
/** The second part, working: its plan is approved and its work on the draft runs. */
const partRequest = {
  id: partId,
  application,
  author: currentUser.id,
  authorName: currentUser.displayName,
  text: splitPlan.parts[1].summary,
  title: splitPlan.parts[1].title,
  state: 'working',
  plan: secondPartPlan,
  round: 0,
  tokens: 6120,
  autoAccept: false,
  sentAt: '2026-11-23T09:00:00Z',
  approvedAt: '2026-11-23T09:02:00Z',
  finishedAt: null,
  draft: null,
  app: { client: 'studio', name: null },
  steps: [...splitPlanSteps, runningWorkStep],
  partOf: splitLink,
  blockedBy: [firstPartLink],
  blocking: [blockedPartLink],
} satisfies AuthoringRequest
/** The third part, blocked: it waits for the second part, and its plan is not written yet. */
const blockedPartRequest = {
  id: blockedPartId,
  application,
  author: currentUser.id,
  authorName: currentUser.displayName,
  text: splitPlan.parts[2].summary,
  title: splitPlan.parts[2].title,
  state: 'blocked',
  plan: null,
  round: 0,
  tokens: 0,
  autoAccept: false,
  sentAt: '2026-11-23T09:00:00Z',
  approvedAt: null,
  finishedAt: null,
  draft: null,
  app: { client: 'studio', name: null },
  steps: [],
  partOf: splitLink,
  blockedBy: [partLink],
  blocking: [],
} satisfies AuthoringRequest
/**
 * The routes of the Authoring request split into parts states: Typical's, with the split request and its three parts, and
 * the first part's diff, which its Result shows.
 */
const splitRoutes: Record<string, FixtureRoute> = {
  ...aiWorkspaceRoutes,
  [`${folderPath}/authoring-requests/${splitRequestId}`]: () => splitRequest,
  [`${folderPath}/authoring-requests/${firstPartId}`]: () => firstPartRequest,
  [`${folderPath}/authoring-requests/${firstPartId}/diff`]: () => draftDiff,
  [`${folderPath}/authoring-requests/${partId}`]: () => partRequest,
  [`${folderPath}/authoring-requests/${blockedPartId}`]: () => blockedPartRequest,
}

/**
 * The AI requests table's rows, in the order the agreed rule names them: the split request, its blocked, working and
 * accepted parts, the ready request and the failed request with failed checks. The list route answers each row without the
 * steps, the parts and the links of a request's page, which the page's own read gives.
 */
/** The row the list route answers for a request: the request without the fields that only its own page reads. */
function listRow(request: AuthoringRequest): AuthoringRequest {
  const row = { ...request }
  delete row.steps
  delete row.parts
  delete row.partOf
  delete row.blockedBy
  delete row.blocking
  return row
}

const aiRequestRows: AuthoringRequest[] = [
  splitRequest,
  blockedPartRequest,
  partRequest,
  firstPartRequest,
  readyRequest,
  failedChecksRequest,
].map(listRow)

const requestFieldNames = requestFields.map((field) => field.name)

/** How the AI requests table reads each column it can filter on, as the list route reads them, see {@link requestFields}. */
const requestReaders: Record<string, FilterReader<AuthoringRequest>> = {
  title: { kind: 'text', value: (row) => row.title },
  state: { kind: 'enum', value: (row) => row.state },
  author: { kind: 'text', value: (row) => row.authorName ?? row.author },
  sentAt: { kind: 'date', value: (row) => localDay(row.sentAt) },
}

/**
 * The routes of the AI requests state: the request routes of the other states, with the AI requests table answered from
 * the fixtures. The list applies only the `filter`, through {@link matchesFilter}, so its rows are the ones a filter leaves.
 * It ignores the search, the sort and the page, since six rows fit on one page.
 */
const aiRequestsRoutes: Record<string, FixtureRoute> = {
  ...authoringRequestRoutes,
  ...failedRequestRoutes,
  ...splitRoutes,
  [`${folderPath}/authoring-requests`]: (_, url) => {
    const text = url?.searchParams.get('filter')
    const filter = text ? parseFilter(text, requestFieldNames) : undefined
    const items = filter
      ? aiRequestRows.filter((row) => matchesFilter(row, filter, (field) => requestReaders[field], locale))
      : aiRequestRows
    return { items, totalCount: items.length } satisfies { items: AuthoringRequest[]; totalCount: number }
  },
}
/** The address of the MCP server that the preview's server builds for its host, see docs/reference/authoring-requests.md#routes. */
const previewMcp = 'https://contoso.example.com/mcp'

/**
 * The routes of the Ask AI states: Typical's, with an author who may use Ask AI and the AI status, connected or not.
 */
function askAiRoutes(connected: boolean): Record<string, FixtureRoute> {
  return {
    ...workspaceRoutes(typicalFolder),
    '/api/me': () => ({ ...currentUser, studioAi: true }),
    '/api/studio/ai': () => ({ connected, mcp: previewMcp }),
  }
}

/**
 * The routes of the Publish page: Typical's, with a person who may publish and the files that differ from the live
 * release.
 */
const publishPageRoutes: Record<string, FixtureRoute> = {
  ...workspaceRoutes(typicalFolder),
  '/api/me': () => ({ ...currentUser, studioPublisher: true }),
  [`${folderPath}/releases/live/diff`]: () => liveDiff,
}

/** The applications Studio lists in each state, with the routes of the open application where the state opens one. */
export const studioFixtures = {
  typical: workspaceRoutes(typicalFolder),
  authoringRequest: authoringRequestRoutes,
  authoringRequestFailed: failedRequestRoutes,
  authoringRequestSplitPlan: splitPlanRoutes,
  authoringRequestSplit: splitRoutes,
  aiRequests: aiRequestsRoutes,
  askAi: askAiRoutes(true),
  askAiWithoutConnection: askAiRoutes(false),
  publishPage: publishPageRoutes,
  withExpressions,
  multilingual,
  empty: { [appsPath]: () => ({ items: [] }) satisfies { items: StudioApplication[] } },
  loading: { [appsPath]: () => new Promise<never>(() => {}) },
  failed: { [appsPath]: () => new Response(null, { status: 500 }) },
  manyRows: workspaceRoutes(manyFolder),
  manyProblems: workspaceRoutes(manyFolder, manyProblemsAnswers),
  longNames: workspaceRoutes(longFolder),
  withErrors: workspaceRoutes(typicalFolder, errorAnswers),
  newApplication: workspaceRoutes(newFolder, unpublishedAnswers),
  releasePage: { ...workspaceRoutes(typicalFolder), [`${folderPath}/releases/2`]: () => typicalRelease },
  accessDenied: { [appsPath]: () => new Response(null, { status: 403 }) },
} satisfies Record<string, Record<string, FixtureRoute>>
