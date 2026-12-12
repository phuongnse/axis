import type {
  AuthoringPlan,
  AuthoringRequest,
  AuthoringRequestChecks,
  AuthoringRequestDiff,
  AuthoringRequestReviewChecks,
  AuthoringRequestStep,
  ExpressionCheck,
  ExpressionReading,
  ExpressionScope,
  StudioApplication,
  StudioBindings,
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
  StudioPackageTestResult,
  StudioRevisionChange,
  StudioRevisionDiff,
  StudioScenarioResult,
} from '../platform/studio'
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
      modifiedBy: index === 0 ? 'Linh Nguyen' : null,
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
      ['entity', 'history', 'releases', 'usedBy', 'texts', 'moduleTexts'].map((table) => [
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

/**
 * The id of the AI request of the Authoring request with a split plan state, whose plan proposes three parts. Proposed
 * (#4012).
 */
export const splitPlanRequestId = id(52)

/**
 * The id of the AI request of the Authoring request split into parts state, whose approved split made three parts.
 * Proposed (#4012).
 */
export const splitRequestId = id(53)

/**
 * The ids of the three parts of that request, each a request of its own, which the Authoring request part states open.
 * Proposed (#4012).
 */
export const partIds = [id(54), id(55), id(56)]

/**
 * Proposed (#4012): the ids of the failed AI requests of the Authoring request with failed checks and Authoring request
 * with changes requested states.
 */
export const failedChecksRequestId = id(57)
export const changesRequestedRequestId = id(58)

/** The id of the Request entity of the Typical folder, which the Entity state opens at `&resource=<id>`. */
export const typicalEntityId = id(firstEntityId)

/** The id of the RequestList page of the Typical folder, which the page design card opens at `&resource=<id>`. */
export const typicalPageId = pageId

/** The id of the RequestForm form of the Typical folder, which the form design card opens at `&resource=<id>`. */
export const typicalFormId = formId

/** The id of the RequestApproval process of the Typical folder, which the process design card opens at `&resource=<id>`. */
export const typicalProcessId = processId

/** The body path of an expression request, which the expression routes answer by. */
function expressionPath(init?: RequestInit): string | undefined {
  if (typeof init?.body !== 'string') {
    return undefined
  }
  return (JSON.parse(init.body) as { path?: string }).path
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
      ],
      validations: [
        {
          name: 'amountPositive',
          expression: 'amount > 0 and title != null',
          message: { textKey: 'request.amountPositive' },
          field: 'amount',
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
            ],
          }
        : entity,
    ),
    texts: [
      ...own.texts,
      { key: 'request.amountWithTax', texts: { [locale]: 'Amount with tax' }, usedBy: 1 },
      { key: 'request.amountPositive', texts: { [locale]: 'The amount must be more than zero.' }, usedBy: 1 },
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

/** The check's answer for each expression of the Entity with expressions state, by its path. */
const expressionChecks: Partial<Record<string, ExpressionCheck>> = {
  '/fields/2/expression': { type: 'decimal', diagnostics: [], reading: amountWithTaxReading },
  '/validations/0/expression': { type: 'boolean', diagnostics: [], reading: amountPositiveReading },
}

/** The fields in scope at the computed field and at the validation. */
const expressionFields: ExpressionScope['fields'] = [
  { name: 'title', labelKey: 'request.title', type: 'text' },
  { name: 'amount', labelKey: 'request.amount', type: 'decimal' },
]

/** The scope of the computed field, which gives a decimal, and of the validation, which gives yes or no. */
const expressionScopes: Partial<Record<string, ExpressionScope>> = {
  '/fields/2/expression': { type: 'decimal', fields: expressionFields, functions: [] },
  '/validations/0/expression': { type: 'boolean', fields: expressionFields, functions: [] },
}

/**
 * The routes of the Entity with expressions state: Typical's, with the Request entity, its names and the answers of the
 * expression check and scope by the path in the body. A path with no expression has no type and no reading.
 */
const withExpressions: Record<string, FixtureRoute> = {
  ...workspaceRoutes(typicalFolder),
  [`${folderPath}/resources/${typicalEntityId}`]: () => expressionEntityResource(),
  [`${folderPath}/names`]: () => expressionNames(),
  [`${folderPath}/expressions/check`]: (init) =>
    expressionChecks[expressionPath(init) ?? ''] ??
    ({ type: null, diagnostics: [], reading: null } satisfies ExpressionCheck),
  [`${folderPath}/expressions/scope`]: (init) =>
    expressionScopes[expressionPath(init) ?? ''] ??
    ({ type: null, fields: [], functions: [] } satisfies ExpressionScope),
}

/** Axis's checklist, word for word as the plan and the review answer it, see docs/reference/authoring-requests.md#states. */
const axisChecklist = [
  'The draft does what the request and the approved plan say, and nothing more.',
  'A change that a built-in module covers uses it, with a customization layer.',
  'Each behaviour that the draft adds or changes has a scenario.',
  'Every text the draft adds has each locale the application offers.',
]

/** The plan the author approved: a summary and the three changes that the draft makes to the package's files. */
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
  checks: [
    'A request of 800 needs only the first approval.',
    'A request over 1000 still goes to review.',
    'The review limit is read from new.py.',
  ],
  checklist: [
    { item: axisChecklist[0], how: 'It changes only the two limits and the file that holds the review limit.' },
    { item: axisChecklist[1], how: 'No built-in module covers approval limits, so the package changes.' },
    { item: axisChecklist[2], how: 'The three approval scenarios cover the first limit, review and the budget.' },
    { item: axisChecklist[3], how: 'The draft adds no text.' },
  ],
  details: [],
} satisfies AuthoringPlan

/** The three scenarios of the approval rules, each ending as `outcomes` says, the second failing at its third step. */
function approvalScenarios(outcomes: ('passed' | 'failed')[]): StudioScenarioResult[] {
  const scenarios = [
    { name: 'Approve under the first limit', slug: 'approve-under-first-limit' },
    { name: 'Send a large request to review', slug: 'large-request-to-review' },
    { name: 'Reject over the budget', slug: 'reject-over-budget' },
  ]
  return scenarios.map((scenario, index) => ({
    name: scenario.name,
    resourceId: `scenario-${scenario.slug}`,
    file: `scenarios/${scenario.slug}.json`,
    outcome: outcomes[index],
    durationMs: 1200 + index * 700,
    step: outcomes[index] === 'failed' ? 3 : null,
    path: outcomes[index] === 'failed' ? '/steps/2' : null,
    message:
      outcomes[index] === 'failed' ? 'Expected the request to wait for review, but it was approved at once.' : null,
  }))
}

/** The tests of the `approval-rules` package, each passed. */
const approvalRulesTests = [
  { name: 'test_first_limit_is_1000', outcome: 'passed', message: null, durationMs: 12 },
  { name: 'test_review_limit_from_new', outcome: 'passed', message: null, durationMs: 9 },
  { name: 'test_over_budget_rejected', outcome: 'passed', message: null, durationMs: 15 },
] satisfies StudioPackageTestResult[]

/**
 * The checks of the draft: it compiles, the tests of the package it changes pass and the approval rules' three scenarios
 * pass.
 */
const draftChecks = {
  compile: { outcome: 'passed', diagnostics: [] },
  packages: {
    outcome: 'passed',
    items: [
      {
        package: 'approval-rules',
        request: 'package-test-1',
        status: 'succeeded',
        diagnostics: [],
        tests: approvalRulesTests,
      },
    ],
  },
  scenarios: {
    outcome: 'passed',
    request: 'scenario-run-1',
    diagnostics: [],
    items: approvalScenarios(['passed', 'passed', 'passed']),
  },
} satisfies AuthoringRequestChecks

/** The review of the ready request: every criterion and checklist item met, and one suggestion left open. */
const draftReview = {
  outcome: 'passed',
  summary: 'The draft does the request: the first limit is 1000 and the review limit moved into new.py.',
  findings: [
    {
      severity: 'suggestion',
      text: 'Name the 1000 as a constant, so the next change of the limit is in one place.',
      file: 'packages/approval-rules/adapter.py',
      path: null,
    },
  ],
  criteria: approvedPlan.checks.map((check) => ({ check, outcome: 'met', note: null })),
  checklist: axisChecklist.map((item) => ({ item, outcome: 'met', note: null })),
  open: [
    {
      severity: 'suggestion',
      text: 'Name the 1000 as a constant, so the next change of the limit is in one place.',
      file: 'packages/approval-rules/adapter.py',
      path: null,
    },
  ],
} satisfies AuthoringRequestReviewChecks['review']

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
    checks: { review: draftReview },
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
  steps: draftSteps,
} satisfies AuthoringRequest

/**
 * Proposed (#4012): the same request once its fix rounds ran out on its checks: it compiles with a warning, one of the
 * package's tests and one of the three scenarios fail, so the review never ran.
 */
const failedChecksRequest = {
  ...readyRequest,
  id: failedChecksRequestId,
  state: 'failed',
  round: 3,
  finishedAt: '2026-11-23T09:20:00Z',
  steps: [
    ...draftSteps.slice(0, 2),
    {
      ...draftSteps[2],
      outcome: 'failed',
      checks: {
        ...draftChecks,
        compile: {
          outcome: 'passed',
          diagnostics: [
            {
              code: 'AX0412',
              severity: 'warning',
              message: 'The policy grants no action on any entity.',
              file: 'policies/requester.json',
              path: '/grants',
              resourceId: policyId,
            },
          ],
        },
        packages: {
          outcome: 'failed',
          items: [
            {
              ...draftChecks.packages.items[0],
              status: 'failed',
              tests: [
                approvalRulesTests[0],
                {
                  name: 'test_review_limit_from_new',
                  outcome: 'failed',
                  message: 'AssertionError: expected the review limit 1000, got 5000.',
                  durationMs: 11,
                  file: 'test_adapter.py',
                  line: 24,
                },
                approvalRulesTests[2],
              ],
            },
          ],
        },
        scenarios: {
          ...draftChecks.scenarios,
          outcome: 'failed',
          items: approvalScenarios(['passed', 'failed', 'passed']),
        },
      },
    },
  ],
} satisfies AuthoringRequest

/**
 * Proposed (#4012): the same request once its fix rounds ran out on its review: the checks pass, and the review asks for
 * changes, with one blocking finding about the draft's file, a suggestion, a criterion not met and a checklist item it could
 * not check.
 */
const changesRequestedRequest = {
  ...readyRequest,
  id: changesRequestedRequestId,
  state: 'failed',
  round: 3,
  finishedAt: '2026-11-23T09:20:00Z',
  steps: [
    ...draftSteps.slice(0, 3),
    {
      ...draftSteps[3],
      outcome: 'findings',
      checks: {
        review: {
          outcome: 'findings',
          summary:
            'The first limit is raised, but a request over 1000 now skips review, as old.py still sets the review limit.',
          findings: [
            {
              severity: 'blocking',
              text: 'The review limit is still imported from old.py, so a request over 1000 is approved without review.',
              file: 'packages/approval-rules/adapter.py',
              path: null,
            },
            {
              severity: 'suggestion',
              text: 'Name the 1000 as a constant, so the next change of the limit is in one place.',
              file: 'packages/approval-rules/adapter.py',
              path: null,
            },
          ],
          criteria: [
            { check: approvedPlan.checks[0], outcome: 'met', note: null },
            {
              check: approvedPlan.checks[1],
              outcome: 'notMet',
              note: 'A request of 1200 is approved at the first step.',
            },
            { check: approvedPlan.checks[2], outcome: 'met', note: null },
          ],
          checklist: axisChecklist.map((item, index) => ({
            item,
            outcome: index === 3 ? 'skipped' : 'met',
            note: index === 3 ? 'The draft adds no text, so there was nothing to check.' : null,
          })),
          open: [],
        },
      },
    },
  ],
} satisfies AuthoringRequest

/**
 * Proposed (#4012): a plan that finds its request too large for one change and proposes three parts, the second waiting
 * for the first and the third for both. Its other groups are about the whole request.
 */
const splitPlan = {
  summary:
    'Add suppliers with their contacts, a supplier on each purchase request, and a weekly report of spend by supplier.',
  questions: [],
  changes: [
    'Add a Supplier entity with its name, tax code and contacts, and a page to list and edit suppliers.',
    'Add a required Supplier field to Purchase request, chosen before the request goes to approval.',
    'Add a weekly report of approved spend for each supplier to the purchasing dashboard.',
  ],
  decisions: [
    {
      decision: 'Existing purchase requests keep no supplier.',
      reason: 'The request does not say which supplier each one had, and the field is required only for new requests.',
    },
  ],
  risks: ['The report counts only requests approved once they name a supplier, as older ones have none.'],
  checks: [],
  checklist: [],
  details: [],
  parts: [
    {
      title: 'Add suppliers',
      summary: 'Adds the Supplier entity with its contacts, and the page that lists and edits suppliers.',
      needs: [],
    },
    {
      title: 'Choose a supplier on a purchase request',
      summary: 'Adds the required Supplier field to Purchase request, and shows it on the request and in its approval.',
      needs: [1],
    },
    {
      title: 'Report spend by supplier',
      summary: 'Adds a weekly report of approved spend for each supplier to the purchasing dashboard.',
      needs: [1, 2],
    },
  ],
} satisfies AuthoringPlan

/** Proposed (#4012): the signed-in author's request, whose plan proposes a split and waits for them. */
const splitPlanRequest = {
  id: splitPlanRequestId,
  application,
  author: currentUser.id,
  authorName: currentUser.displayName,
  text: 'Let a purchase request name its supplier, keep suppliers with their contacts, and report each week how much we spend with each supplier.',
  title: 'Suppliers on purchase requests',
  state: 'awaitingApproval',
  plan: splitPlan,
  round: 0,
  tokens: 7400,
  autoAccept: false,
  sentAt: '2026-11-23T10:00:00Z',
  approvedAt: null,
  finishedAt: null,
  draft: null,
  steps: [
    {
      kind: 'plan',
      summary: null,
      outcome: null,
      tokens: 7400,
      startedAt: '2026-11-23T10:00:00Z',
      finishedAt: '2026-11-23T10:01:10Z',
      checks: null,
      resource: null,
    },
  ],
} satisfies AuthoringRequest

/**
 * Proposed (#4012): the same request once its author approved the split: it waits for its three parts, the first
 * accepted, the second being worked on and the third blocked by the first two, so it reads working.
 */
const splitRequest = {
  ...splitPlanRequest,
  id: splitRequestId,
  state: 'working',
  approvedAt: '2026-11-23T10:04:00Z',
  parts: splitPlan.parts.map((part, index) => ({
    id: partIds[index],
    title: part.title,
    state: (['accepted', 'working', 'blocked'] as const)[index],
  })),
} satisfies AuthoringRequest

/**
 * Proposed (#4012): the plans of the first two parts, each its own: what that part changes, and the decisions and risks
 * that belong to it. The third part is blocked and has no plan yet.
 */
const partPlans = [
  {
    summary: 'Add suppliers with their name, tax code and contacts, and a page to list and edit them.',
    questions: [],
    changes: ['Add a Supplier entity with its name, tax code and contacts, and a page to list and edit suppliers.'],
    decisions: [],
    risks: [],
    checks: [],
    checklist: [],
    details: [],
  },
  {
    summary: 'Add a required Supplier field to purchase requests, chosen before a request goes to approval.',
    questions: [],
    changes: ['Add a required Supplier field to Purchase request, chosen before the request goes to approval.'],
    decisions: splitPlan.decisions,
    risks: [],
    checks: [],
    checklist: [],
    details: [],
  },
] satisfies AuthoringPlan[]

/**
 * Proposed (#4012): the steps of a part that has a plan: AI wrote the plan, then changed the draft, which is still
 * going on while the part reads Working.
 */
function partSteps(working: boolean): AuthoringRequestStep[] {
  return [
    {
      kind: 'plan',
      summary: null,
      outcome: null,
      tokens: 3100,
      startedAt: '2026-11-23T10:04:10Z',
      finishedAt: '2026-11-23T10:05:00Z',
      checks: null,
      resource: null,
    },
    {
      kind: 'work',
      summary: null,
      outcome: null,
      tokens: 9200,
      startedAt: '2026-11-23T10:06:10Z',
      finishedAt: working ? null : '2026-11-23T10:12:00Z',
      checks: null,
      resource: null,
    },
  ]
}

/**
 * Proposed (#4012): the three parts of the split request, each a request of its own whose words are what its part
 * changes. Each names the split request it belongs to, the parts it needs and the parts that need it, as the split's plan
 * fixes them: the first is needed by the second and the third, and the blocked third needs the first two.
 */
const partRequests = splitRequest.parts.map(
  (part, index) =>
    ({
      id: part.id,
      application,
      author: currentUser.id,
      authorName: currentUser.displayName,
      text: splitPlan.parts[index].summary,
      title: part.title,
      state: part.state,
      partOf: { id: splitRequest.id, title: splitRequest.title, state: splitRequest.state },
      blockedBy: splitPlan.parts[index].needs.map((need) => splitRequest.parts[need - 1]),
      blocking: splitRequest.parts.filter((_, later) => splitPlan.parts[later].needs.includes(index + 1)),
      plan: part.state === 'blocked' ? null : partPlans[index],
      round: part.state === 'blocked' ? 0 : 1,
      tokens: 0,
      autoAccept: false,
      sentAt: '2026-11-23T10:04:00Z',
      approvedAt: part.state === 'blocked' ? null : '2026-11-23T10:06:00Z',
      finishedAt: part.state === 'accepted' ? '2026-11-23T10:30:00Z' : null,
      draft: null,
      steps: part.state === 'blocked' ? [] : partSteps(part.state === 'working'),
    }) satisfies AuthoringRequest,
)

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
 * The routes of the Authoring request state: Typical's, with the ready request, its draft's changes and the author's
 * Ask AI.
 */
const authoringRequestRoutes: Record<string, FixtureRoute> = {
  ...workspaceRoutes(typicalFolder),
  [`${folderPath}/authoring-requests/${authoringRequestId}`]: () => readyRequest,
  [`${folderPath}/authoring-requests/${authoringRequestId}/diff`]: () => draftDiff,
  '/api/me': () => ({ ...currentUser, studioAi: true }),
}

/**
 * Proposed (#4012): the routes of the Authoring request with failed checks and Authoring request with changes requested
 * states: Typical's, with the failed request and its draft's changes.
 */
function failedRequestRoutes(request: AuthoringRequest): Record<string, FixtureRoute> {
  return {
    ...workspaceRoutes(typicalFolder),
    [`${folderPath}/authoring-requests/${request.id}`]: () => request,
    [`${folderPath}/authoring-requests/${request.id}/diff`]: () => draftDiff,
    '/api/me': () => ({ ...currentUser, studioAi: true }),
  }
}

/** Proposed (#4012): the routes of the Authoring request with a split plan state: Typical's, with the split plan's request. */
const splitPlanRoutes: Record<string, FixtureRoute> = {
  ...workspaceRoutes(typicalFolder),
  [`${folderPath}/authoring-requests/${splitPlanRequestId}`]: () => splitPlanRequest,
  '/api/me': () => ({ ...currentUser, studioAi: true }),
}

/**
 * Proposed (#4012): the routes of the Authoring request split into parts state: Typical's, with the split request, each
 * of its parts and the changes of the accepted first part, which its Result shows.
 */
const splitRoutes: Record<string, FixtureRoute> = {
  ...workspaceRoutes(typicalFolder),
  [`${folderPath}/authoring-requests/${splitRequestId}`]: () => splitRequest,
  ...Object.fromEntries(
    partRequests.map((part) => [`${folderPath}/authoring-requests/${part.id}`, (): AuthoringRequest => part]),
  ),
  [`${folderPath}/authoring-requests/${partIds[0]}/diff`]: () => draftDiff,
  '/api/me': () => ({ ...currentUser, studioAi: true }),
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
  authoringRequestSplitPlan: splitPlanRoutes,
  authoringRequestSplit: splitRoutes,
  authoringRequestFailedChecks: failedRequestRoutes(failedChecksRequest),
  authoringRequestChangesRequested: failedRequestRoutes(changesRequestedRequest),
  askAi: askAiRoutes(true),
  askAiWithoutConnection: askAiRoutes(false),
  publishPage: publishPageRoutes,
  withExpressions,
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
