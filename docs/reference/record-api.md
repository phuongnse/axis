# Record API

The record API reads and writes the records of an application's entities over HTTP, under the
user's policies. This page covers its routes, the record shape, paging, writes, concurrency, errors
and request bodies and values. The form state endpoint and the form draft routes are in [record form state](record-form-state.md). Child rows, computed
fields and validations are in [record child rows](record-child-rows-and-validations.md).
How another system calls an inbound endpoint is in [inbound-endpoints.md](inbound-endpoints.md), and
the audit records and history of a record are in [record-audit.md](record-audit.md).

## Access

The record API serves the entities of the active release of an application, in the tenant that the
request host resolves to, to a caller with a session or a service account token and a grant for the
action.

- **Tenant.** A record of another tenant does not exist for the request, so it is a `404` like any
  unknown record.
- **Caller.** Every record endpoint needs a session, or a bearer token of a
  [service account](security.md#service-accounts). A request with an `Authorization: Bearer` header
  is a service account request. It is judged by the token alone, never reads or renews the session
  cookie and needs no CSRF header, and its caller id is the audit actor and the creator of a new
  record. Without a session or with a bad token the answer is a `401`, with
  `WWW-Authenticate: Bearer` for a token.
- **Grant.** The caller needs a policy grant for the action on the entity, as
  [Authorization](security.md#authorization) describes, or the answer is a `403`. A grant with a
  `filter` reaches only the records that match it, so a record outside every read filter is a `404`.
  A grant with a `fields` list covers only those fields: fields the user may not read are left out,
  and a write of a field no grant covers is a `403`.
- **Inbound endpoints.** [Inbound endpoints](inbound-endpoints.md) are the one exception to the
  session rule. Another system calls them with a bearer token, and they take no session.

## Routes

The records of an entity are listed, read, created, updated and deleted through these routes, and a
record's audit records are read through its history route.

| Route                                                                                  | Response                                                                                                          |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `GET /api/apps/{app}/entities/{entity}/records?page=&pageSize=&sort=&filter=&search=`  | `200` with one page of records                                                                                    |
| `GET /api/apps/{app}/entities/{entity}/records/{id}`                                   | `200` with one record                                                                                             |
| `POST /api/apps/{app}/entities/{entity}/records`                                       | `201` with the new record and a `Location` header                                                                 |
| `PATCH /api/apps/{app}/entities/{entity}/records/{id}`                                 | `200` with the updated record                                                                                     |
| `DELETE /api/apps/{app}/entities/{entity}/records/{id}`                                | `204` with no body                                                                                                |
| `GET /api/apps/{app}/entities/{entity}/records/{id}/history?page=&pageSize=`           | `200` with one page of the record's audit records. See [the history route](record-audit.md#the-history-route)     |
| `GET /api/apps/{app}/entities/{module}/{entity}/records?page=&pageSize=&sort=&filter=&search=` | `200` with one page of records of a module entity, see [routes](#routes)                                          |
| `GET /api/apps/{app}/entities/{module}/{entity}/records/{id}`                          | `200` with one record of a module entity, see [routes](#routes)                                                   |
| `POST /api/apps/{app}/entities/{module}/{entity}/records`                              | `201` with the new record of a module entity, see [routes](#routes)                                               |
| `PATCH /api/apps/{app}/entities/{module}/{entity}/records/{id}`                        | `200` with the updated record of a module entity, see [routes](#routes)                                           |
| `DELETE /api/apps/{app}/entities/{module}/{entity}/records/{id}`                       | `204` with no body, for a module entity, see [routes](#routes)                                                    |
| `POST /api/apps/{app}/entities/{entity}/records/bulk` _(planned for M42)_ | `200` with a result for each record, see [bulk actions](#bulk-actions) |
| `POST /api/apps/{app}/entities/{module}/{entity}/records/bulk` _(planned for M42)_ | `200` with a result for each record of a module entity, see [bulk actions](#bulk-actions) |
| `GET /api/apps/{app}/entities/{module}/{entity}/records/{id}/history?page=&pageSize=`  | One page of audit records of a module entity's record, see [the history route](record-audit.md#the-history-route) |
| `POST /api/apps/{app}/forms/{form}/state`                                              | The form state of a draft record, see [form state](record-form-state.md#form-state)                                                   |

**Recycle bin routes** _(planned for M41)_. The routes that restore and purge a deleted record, and the
list of records in the bin, are in [recycle-bin.md](recycle-bin.md).

**Form draft routes** _(planned for M42)_. The routes that read, replace and delete a person's draft of a
new record are in [form drafts](record-form-state.md#form-drafts).

**A record at a time** _(planned for M41)_. A read of one record takes `?at=` and answers the record as it was
at that time, see [a record at a time](record-audit.md#a-record-at-a-time).

`{app}` is the name of an active release, and `{entity}` an entity name in that
release. Both match ignoring letter case. `{id}` is a record id in the
hyphenated 8-4-4-4-12 hex form, in either letter case.

A module entity's `{entity}` is written `{module id}/{entity name}`, for example
`entities/organization/Department/records`, and matches ignoring letter case. It
is two path segments, and only that form reaches a module entity. An entity of
the application has one segment. A module entity named `records` cannot be listed
or created, because the route that reads a record by id takes that URL.

## Record shape

A record answers its id, its version, its [system fields](#system-fields), the values the user may read and
the labels of its references:

```json
{
  "id": "6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7",
  "version": 1,
  "createdAt": "2026-10-06T02:00:00.123456Z",
  "createdBy": "requester",
  "updatedAt": "2026-10-06T02:00:00.123456Z",
  "updatedBy": "requester",
  "values": {
    "name": "Desk",
    "quantity": 3,
    "price": 1250.50,
    "orderedAt": "2026-10-06T02:00:00.123456Z",
    "parts": [{ "name": "Leg" }, { "name": "Top" }],
    "department": "0b9e8d7c-6a5f-4e3d-9c2b-1a0f9e8d7c6b"
  },
  "labels": {
    "department": "Finance"
  }
}
```

`values` holds every declared field of the entity that the user may read,
under its declared name, in declaration order. A field that is SQL `NULL` is `null`; it is never left out.
A `child-collection` field is an array of its rows, in their stored order. It
is `[]` when the record has no rows. List responses leave it out. See
[Child rows, computed fields and validations](record-child-rows-and-validations.md#child-rows-computed-fields-and-validations).

`labels` maps each `reference` field that is not `null` to the display field
value of the referenced record, so a page can show "Finance" without one more
request per row. It is always present, and it is `{}` when the entity has no
reference or every reference is `null`. A `null` reference has no entry.
`values` keeps the record id of each reference, so a record read and sent back
is unchanged.

`values` and `labels` hold only the fields the user may read. They are the
union of the `fields` of the user's `read` grants on the entity, the same for
every record, and a grant without `fields` covers every field. A field the
user may not read is left out of both, so `null` still means an empty field.
That holds for computed, sequence and creator fields too. `id` and `version`
are always there. A user with a `create` grant and no `read` grant gets a
create response with empty `values` and `labels` and no [system fields](#system-fields). A child entity's rows follow their owner's `fields` entry for the
`child-collection` field, as a whole. See
[Authorization](security.md#authorization).

The labels come from the same SQL statement as the records, through one left
join per reference field to the target table. They are never read with one
query per row. Create and update return their labels from the same statement
as the write: the write is a data-modifying `WITH` clause, and the labels are
selected from it with the same joins, because `RETURNING` cannot join.

A reference field of a child row has its label in the row's place:
`"labels": { "lineItems": [{ "product": "Desk" }] }`, one object per row in
row order, read in the same statement as the rows. A collection gets an entry
only when its child entity has a reference whose label the user may see. The
object is `{}` for a row without a label, and the entry is `[]` when there are
no rows. A list response leaves child collections out, so it has no such
entry. A `references` field has an array of labels in the order of its ids, one per
id, in a single read and in the response of a create or update. A target whose
display field is `null` has `null` at its position. A user who may not read the
field, or the target's display field, gets no entry for it. A list response has no
such entry.

A label shows when the user may read the reference field and the target
entity's display field. For a child row's label, the reference field is the
owner's `child-collection` field. Otherwise the field has no entry in `labels`, as for a
`null` reference. The target's record filters do not hide it, so a user who
reads a request sees its department's name even when no read filter on
`Department` matches that department. The joins stay as they are.

A list response is `{ "items": [ ... ], "page": 1, "pageSize": 20,
"totalCount": 42 }`. `items` holds records in the shape above, including
`labels`. `page` and `pageSize` are the values used, and `totalCount` counts
the records of the entity that match the `search` and the `filter`, or every
record without them. A list holds only records that match one of the user's
read filters, and `totalCount` counts only those. A grant without a `filter` matches every
record. Each reference step of a read filter finds the target record through its
primary key. Every reference column and every child table's `owner_id` has an
index, and so does each index an entity declares, see
[schema planning](entity-tables.md#schema-planning). A filter on a field no index
covers reads the whole entity table.

### System fields

Every record has four system fields, which answer beside `id` and `version` and are never entries of
`values`:

```json
{
  "id": "6f1c2a3b-4d5e-4f60-8a71-92b3c4d5e6f7",
  "version": 2,
  "createdAt": "2026-10-06T02:00:00.123456Z",
  "createdBy": "requester",
  "updatedAt": "2026-10-06T02:05:00.123456Z",
  "updatedBy": "reviewer",
  "values": { "name": "Desk" },
  "labels": {}
}
```

- **Names and types.** `createdAt` and `updatedAt` are `date-time` values, written as in
  [reading values](#reading-values). `createdBy` and `updatedBy` are `text`: a user id, a service account id,
  or `system`.
- **Who sets them.** The server sets them in the write's transaction, so they hold the start time of the
  transaction, as `now()` does. A create sets `createdAt` and `createdBy`, and `updatedAt` and `updatedBy`
  to the same values. An update, including one with an empty `values`, and a process step set `updatedAt` and
  `updatedBy`. The actor is the actor of the write's
  [audit record](record-audit.md#audit-records-and-history), and a seed record has `system`.
- **Restore** _(planned for M41)_. A [restore](recycle-bin.md#restore) sets `updatedAt` and `updatedBy`, with the
  actor of its audit record.
- **Never written.** A body cannot set them. They are not fields, so a name in `values` that is one of
  them is an unknown field, and an entity cannot declare one, see
  [system fields](resource-files.md#system-fields).
- **Who reads them.** A user who may read the record reads them, with no `fields` entry needed, because they
  are not fields of the entity. A create response for a user with no `read` grant has none.
- **The person's name.** A read and a list give `labels.updatedBy`, the display name of the actor of the last
  change, from the actor's user profile, else the name that same actor's older write on the record stored. It is left out when the actor has no
  profile and no name stored, and for `system`. A create or update response and an export do not give it.
  `updatedBy` itself stays the id as text.
- **Why not `values`.** A field named like them would clash with a declared field, and a client that reads
  `values` and sends it back would send them.

## Reading values

Each field type has one JSON form in a read:

| Field type | JSON value |
| --- | --- |
| `text`, `enum` | A string |
| `integer` | A number |
| `decimal` | A number written as PostgreSQL renders the stored `numeric`. It is read as text, so no digit is lost and stored trailing zeros stay, such as `1250.50` |
| `boolean` | `true` or `false` |
| `date` | A string `yyyy-MM-dd` |
| `date-time` | A string in UTC with exactly six fraction digits and `Z`, such as `2026-10-06T02:00:00.123456Z`. PostgreSQL stores microseconds, so no precision is lost |
| `reference` | A string with the record id in the lowercase hyphenated form. Its label is in `labels` |
| `child-collection` | An array of row objects in stored order, in a single read and in the response of a create or update. List responses leave it out. See [Child rows](record-child-rows-and-validations.md#child-rows-computed-fields-and-validations) |
| `money` | A number written as for `decimal`. The currency is the field's, or the value of its `currencyField` |
| `file` | An object `{ "id", "name", "mediaType", "size" }`, or `null`, also in child rows and in list responses. See [file fields](file-fields.md#field-and-value) |
| `references` | An array of record ids, in the order they were written. Its labels are an array in the same order in `labels`. List responses leave it out, as for a child collection |

## Paging and sorting

A list takes a page, a page size, a sort, a filter and a search text in its query.

- **`page`.** An integer of at least 1. It defaults to 1.
- **`pageSize`.** An integer from 1 to 100. It defaults to 20.
- **`sort`.** A declared field name, or `-` and the name for descending
  order. The name matches exactly, so letter case matters. A `child-collection`
  or `sensitive` field is not a valid `sort`, nor is a field the user may not
  read, as for an unknown field.
- **`filter`.** Keeps only the records that match its conditions, on top of the user's read filters.
  It is URL-encoded JSON. The root is a group, `{"all": [...]}` or `{"any": [...]}`, which holds
  conditions `{"field", "op", "value"}` and more groups, so groups nest. A group without a condition
  is left out, and an empty `filter` means no filter. The field name matches exactly. A field is
  refused with one message, as an unknown field is, when it does not exist, when the user may not
  read it, when it is `sensitive`, or when it is not a `text`, `enum`, `integer`, `decimal`, `money`,
  `date` or `date-time` field. Each operator takes the field types in the table below, `number`
  standing for `integer`, `decimal` and `money`, and `date` for `date` and `date-time`. `value` is
  a JSON value of the field's type, such as an enum value that the field declares, and it is not
  checked against the field's `min`, `max` or length limits. It is never null, and `empty` and
  `notEmpty` take none. A text value holds at most 200 characters with no U+0000. A filter holds at
  most 50 conditions and groups, and it is invalid when it is repeated, when it is not valid JSON of
  this shape, or when a value does not fit. `ne` also keeps records whose value is empty. For text,
  `empty` matches `NULL` and the empty string. `contains` matches as `search` does, ignoring letter
  case and reading `%`, `_`, quotes and backslashes as plain characters, and `eq` is exact. Every value is a
  parameter and never part of the SQL.
- **`search`.** Keeps only the records where the display field or any
  `searchable` field the user may read contains the text, ignoring letter
  case. Both sides go through PostgreSQL `lower()`, so case folding follows the
  tenant database. The match is `lower(column) LIKE lower(@search)`, joined
  with `OR`, so the `pg_trgm` index of each searched column can serve it. The
  text has no wildcards: `%`, `_`, quotes and backslashes match as plain
  characters, because they are escaped before the match. The text is a
  parameter and never part of the SQL. It matches exactly as given, spaces
  included, and an empty `search` means no filter. It is invalid on an entity
  without a display field, when repeated, when longer than 200 characters, or
  when it contains U+0000. A searchable field the user may not read is skipped
  without an error, and only an unreadable display field makes `search`
  invalid. A text shorter than three characters has no trigrams, so the index
  does not speed it up. A search over 100,000 records with two searched fields
  answers a page within 2 s, and `SearchPerformanceTests` fails when it takes
  2 s or more.
- **Rich text** _(planned for M42)_. `search` reads a `searchable` `richText` field as its plain words: tags are
  removed and character references are decoded. So a tag name never matches, and `a &amp; b` matches `a & b`.
  See [more field types](resource-files.md#more-field-types-and-properties).
- **System fields.** `sort` and `filter` may name `createdAt`, `createdBy`, `updatedAt`
  and `updatedBy`, which are not entries of `values`, see [system fields](#system-fields). `createdAt` and
  `updatedAt` are `date` fields for the operators below, and `createdBy` and `updatedBy` are `text`. They
  need no field grant, and the names match exactly like a field name. Only the record list takes them: a
  platform list and a data source do not.
- **Order.** Records are ordered by the sort column and then by `id`
  ascending, also for descending sorts. Without `sort`, they are ordered by
  `id` alone. `NULL` values follow the PostgreSQL defaults: last when
  ascending and first when descending. Text sorts by the tenant database's
  collation.
- **Past the end.** A page past the last one is `200` with empty `items` and
  the real `totalCount`.
- **Count.** `totalCount` counts only the records that match the read filters and `filter`. It is counted in a separate statement from the page.
  Both run in one read-only `READ COMMITTED` transaction, so under concurrent
  writes it can still differ from the items by a few rows. When only the count
  runs past `Data:QueryTimeout`, `totalCount` is `null`.

| Operator   | Field types              | Matches                                             |
| ---------- | ------------------------ | --------------------------------------------------- |
| `eq`       | text, enum, number, date | The value equals the given one                      |
| `ne`       | text, enum, number, date | The value differs, or is empty                      |
| `contains` | text                     | The text contains the given text                    |
| `lt`       | number, date             | The value is less than the given one                |
| `lte`      | number, date             | The value is less than or equal to the given one    |
| `gt`       | number, date             | The value is greater than the given one             |
| `gte`      | number, date             | The value is greater than or equal to the given one |
| `empty`    | text, enum, number, date | The value is empty                                  |
| `notEmpty` | text, enum, number, date | The value is not empty                              |

The paging parameters are digits only: a sign, a space or a repeated parameter
(`page=1&page=2`) is invalid. A repeated `sort`, `search` or `filter` is invalid too.

A `sort`, `search` or `filter` that names a
[pending field](migrations.md#recomputing-computed-fields) is a `409`. For
`search`, that is any searched field. The title is fixed: "A field is being
recomputed." `errors` is keyed `sort`, `search` or `filter`, with one message for each
such field, in field order, that names the field. The request is valid, so this
is a state conflict, not a `400`. It is only reported once the query is valid.
A list with no `sort`, `search` or `filter` on a pending field answers with the stored
values. A single read computes the pending field on the spot.

### Changes since a time

Another system reads what changed since its last read with the list's own `filter` and `sort`, so there is
one way to filter a list. This reads the records created or changed since the time:

```text
GET /api/apps/{app}/entities/{entity}/records?sort=updatedAt&filter={"all":[{"field":"updatedAt","op":"gte","value":"2026-10-06T02:00:00.000000Z"}]}
```

- **What it finds.** A record created since the time has `updatedAt` equal to `createdAt`, so it is in.
- **Restore** _(planned for M41)_. A record that a [restore](recycle-bin.md#restore) brought back is in too.
- **Where to start next.** The next read starts from the `updatedAt` of the last record of this one, with
  `gte`, so a record that shares the instant is not missed. `updatedAt` is the start time of the write's
  transaction, so a write that is still open when a read runs commits with an earlier time. A reader
  starts a little before its last `updatedAt` and treats a record it sees twice as the same record.
- **Deletions** _(planned for M41)_. A deleted record is not in the list. The bin list, filtered on
  `deletedAt` with `gte`, has the records deleted since the time, see [the bin list](recycle-bin.md#the-bin-list).
  A record that was purged before the read is in neither list, so a reader reads at least once in the
  [period](recycle-bin.md#the-period).
- **Access.** The grants, the read filters and the field checks are those of the list.

## Create, update and delete

Writes go through the record command in `Axis.Processes`, which hosts without
HTTP also call. The record API maps its outcome to the responses below.

- **Create.** `POST` takes `{ "values": { ... } }`. The record gets a new
  version 7 UUID as its id and `version` 1. A field with a `default` that the
  body leaves out gets its default, and a body that sends `null` keeps `null`.
  Any other field the body leaves out is SQL `NULL`. A required field with a
  default may be left out, but sending `null` for it is still a `400`
  "Required.". `now()` in a default is the start time of the write
  transaction, the same time the validations and the `record.created` audit
  record see. A default that fails at run time, such as a division by zero,
  is a `400` at `/values/<field>` with "Could not be computed.", and nothing
  is written. The same holds for a record the record command creates as
  `system`. A field filled from its default is not checked against the
  user's field grants, because the server sets it. Rows of a child collection
  get no defaults: a field a row leaves out is SQL `NULL`, and its required
  fields stay required. The response is `201` with the record, and `Location` is
  `/api/apps/{app}/entities/{entity}/records/{id}`. It uses the application
  and entity names from the active model, not the letter case of the request,
  so a record always has one URL. The id is in the lowercase hyphenated form.
- **Update.** `PATCH` takes `{ "version": n, "values": { ... } }`. Only the
  fields in `values` change, and fields left out keep their value. An update
  never applies a `default`. `null` clears a field that is not required. An empty `values` only increments
  `version`. The response is `200` with the record and its new version.
- **Data change triggers.** A create or update that commits also starts the
  processes of the matching [data change triggers](process-events.md#starts-from-triggers)
  in the same transaction, as `system`. The user needs no `start` grant. A
  write that fails starts none, and a start that is skipped never fails the
  write.
- **Delete.** `DELETE` deletes the record by id only. It needs no body and no
  version. The response is `204` with no body. A record that another record
  references through a `reference` field is kept, and the response is `409`.
  So is a record that is the subject of a running or waiting process instance.
  A delete that commits also starts the processes of the matching
  [delete triggers](process-events.md#delete-triggers) in the same transaction,
  as `system`. A delete that is refused starts none.
- **Recycle bin** _(planned for M41)_. A delete keeps the record in the [recycle bin](recycle-bin.md#deleting-into-the-bin)
  with its child rows, files and references, and nowhere else shows it. Only a record outside the bin makes the
  `409` for a referenced record, so a record in the bin never blocks the delete of the record it refers to.
- **Content type.** Both need `Content-Type: application/json`. The media
  type matches ignoring letter case. The only allowed parameter is `charset`
  with the value `utf-8`, in any letter case. A cross-site page can send a
  `text/plain` or form body without a CORS preflight, so accepting it would
  open a CSRF path for the session cookie. SameSite cookies and the CSRF
  header stay the main defence.
- **CSRF header.** Every `POST`, `PUT`, `PATCH` and
  `DELETE` under `/api` must carry the header `X-Axis-Csrf: 1`. Without it,
  the response is a `403` problem details response, and nothing is written.
  Only exactly one header with the value `1` passes: an empty value, any
  other value or a repeated header is a `403` too. `GET` requests and paths
  outside `/api` need no header. A cross-site page cannot
  set a custom header without a CORS preflight, which Axis does not allow.
  This adds to the content type rule and the SameSite session cookie.
  `POST /api/apps/{app}/endpoints/{name}` is exempt from the header and
  takes no session. See [Inbound endpoints](inbound-endpoints.md). A
  [service account](security.md#service-accounts) request, which carries a
  bearer token, is exempt too, and takes no session.
- **One transaction.** A create or update writes the record and the rows of
  its child collections in one transaction. When any write fails, nothing is
  written, neither the owner nor any row. A delete also runs in a
  transaction. Each write commits its
  [audit record](record-audit.md#audit-records-and-history) in the same transaction. The
  validations run in the write's transaction, so `now()` in a validation is
  that transaction's start time.
- **References.** Before the write, each non-null `reference` value is looked
  up in the target table by id, in the write's transaction. The check does not
  lock the target. The foreign key is the backstop: a target removed in
  between is a foreign-key violation that maps to the same error.
- **Sequence fields.** A `text` field that names a
  [sequence](entity-logic-and-sequences.md#sequences) gets its number on create, in the
  write's transaction, after the reference check. A create that is refused
  uses no number, so the next create gets it. A body that sets it on create
  or update, even to `null`, is a `400` at its pointer with the message
  "Cannot be set.", as for a computed field. See
  [Audit records and sequence counters](audit-records-and-sequence-counters.md#audit-records-and-sequence-counters).
- **Creator fields.** A create by a signed-in user sets each `text` field that
  declares [`creator`](roles-and-policies.md#record-creator) to the user id from
  the session, in the write's transaction. It is set before the computed
  fields and validations, so they see it. A create without a session is a
  `401`, so the record API never leaves it `null`. A body that sets it on create or update, even to `null`, is a
  `400` at its pointer with the message "Cannot be set.", as for a sequence
  field.
- **Matched reference fields.** A `reference` field with
  [`match`](resource-files.md#matched-references) is set by the server, so a body that sets it on
  create or update, even to `null`, is a `400` at its pointer with the message "Cannot be set.".
- **Form conditions.** `POST` and `PATCH` take an optional query
  `?form=<name>`. The name must be a `form` resource over the entity. A name
  that is not, and an empty or repeated `form`, is a `400` keyed `form` with
  the message "Must name a form of this entity.". With a form, the server
  enforces its [`requiredWhen`](form-conditions.md#form-conditions-and-steps) at
  the validation step, on the record as it will be stored: a visible field
  whose condition is true and whose value is `null` is a `400` at
  `/values/<field>` with "Required.". A hidden field is not required. A child
  collection and a sequence field are never checked. The "Required." errors
  come in the same `400` as the entity's validation messages, and "Required."
  wins when both fail on one key. An update of a form with `requiredWhen`
  reads the stored record first, so an unknown record is a `404` there.
  Without `?form=`, form conditions are not applied, so a rule that must
  always hold belongs in an entity validation. `readOnlyWhen` follows
  `readOnly`: the record API does not enforce it, and the field write grants
  decide. The `form` name is checked after the grant and record checks and
  before the content type and the body, so a user without the grant still
  gets `403` or `404`.

### Bulk actions

_(planned for M42)_

`POST /api/apps/{app}/entities/{entity}/records/bulk` runs one operation on several records at once. The bulk
actions of a [table](table-widget.md#bulk-actions) use it.

```http
POST /api/apps/{app}/entities/{entity}/records/bulk
Content-Type: application/json

{ "operation": "update", "records": [{ "id": "0192f4b1-7a2c-7d3e-8f40-5b6c7d8e9f01", "version": 3 }], "values": { "status": "closed" } }
```

- **Operation.** `operation` is `update`, `delete` or `startProcess`. An `update` sets `values` on each record. A
  `delete` deletes each record. A `startProcess` also names its `process` and starts it with each record as the
  subject.
- **Records.** `records` holds 1 to 100 distinct ids, the largest page a table offers. Any other count, or a repeated
  id, is a `400` for the whole call, and nothing changes.
- **The whole call.** The `401`, the CSRF `403`, the read-only tenant `403` and the content type `415` apply to the
  whole call. A body of the wrong shape is a `400`.
- **Each record.** Each record is checked and written as a single `PATCH`, `DELETE` or
  [start](processes.md#start-endpoint) with that record would be, in its own transaction. It uses that record's
  grants, record filters and field grants. So one row's `403`, `404`, `409` or `400` leaves the other rows alone.
- **Versions.** An `update` names each record's `version`, and a record changed since it was read is a `409`, as in
  [concurrency](#concurrency). A `delete` and a `startProcess` need only the ids.
- **Repeats.** A start for a record whose instance is already running is a `409`. So a retry of the call, while that
  instance runs, starts nothing twice.
- **Answer.** The answer is `200` with `results: [{ id, status, errors? }]` in the order of the request. Each `status`
  is the status that a single call for that record would answer, such as `200`, `403` or `409`.
- **Audit and triggers.** Each write commits its own audit record and starts its triggers, as a single write does.
- **Rate.** The server's [rate limits](headers-and-rate-limits.md#rate-limits) apply to the call.

The reasons are in [D159](../decisions/d159-pages-show-related-lists-boards-and-calendars-forms-take-context-and-drafts-and-each-site-has-its-brand.md).

## Concurrency

Every record has a `version` that starts at 1 and grows by one on each update.
An update names the version it read and is applied only when the stored
version is still that one: `WHERE "id" = @id AND "version" = @version`. When
no row matches, a read by id decides between an unknown record (`404`) and a
stale version (`409`). The client then reads the record again and retries.

## Errors

Every error is problem details (`application/problem+json`). The titles are
fixed and never contain text from the request.

**Problem types.** Each answer's `type` names its kind of problem, see
[problem types](problem-types.md#problem-types) and [errors](../architecture.md#errors).

A request is checked in this order, and the first failure is the response:

1. The [CSRF header](#create-update-and-delete) of a write, `403`. A service account request has no
   such check. A write in a [read-only tenant](subscriptions.md#the-read-only-tenant) is refused
   right after it, `403` with `reason: tenant-read-only`, before the session check. While the operator's new terms
   wait, a tenant administrator's call is refused right after that, `403` with `reason: operator-terms-pending`, see
   [the operator's new terms](security.md#the-operators-new-terms).
2. The session or the bearer token, `401`, before the path, so a caller without a session cannot
   find out which applications or records exist. See
   [Sign-in and the session](security.md#sign-in-and-the-session). On create and update in a cell,
   the tenant's storage quota follows, `403` with `reason: quota-exceeded`, see
   [Refusals](tenant-quotas.md#refusals).
3. The path, `404`.
4. A grant for the action on the entity, `403`, before the query or body is read.
5. The stored record: unknown or outside every read filter, `404`. On update and delete, a user
   with no `read` grant on the entity cannot see the record either, so it is a `404`. A read filter
   that reads a pending field is a `409` first, before the `404`. That holds for a list too, and for
   a history.
6. On update and delete, the stored record outside every `update` or `delete` filter, `403`. An
   `update` or `delete` filter that reads a pending field of the stored record is a `409` first,
   before the `403`. On delete, a stored record that is the subject of a running or waiting process
   instance is a `409`, after the `403` and before storage.
7. The content type, `415`, answered before the body is read.
8. The query of a list, or the body, `400`. Then, on a list, a `sort`, `search` or `filter` on a
   pending field, `409`.
9. Fields the user may not write, `403`.
10. The matched references, then the computed fields and the validations, `400`, as
    [Child rows, computed fields and validations](record-child-rows-and-validations.md#child-rows-computed-fields-and-validations)
    says, then storage (`400`, `404` or `409`).
11. On create and update, the new record outside every `create` or `update` filter, `403`.

A delete has no body, so after the record checks it goes to storage.
`POST /api/apps/{app}/endpoints/{name}` is exempt from the CSRF header and takes no session, and
its own order is in [Inbound endpoints](inbound-endpoints.md).

So a caller learns that a record exists only once they may read it. The field
and value checks need the parsed body, so they come after it. The new record
is checked as it is stored, inside the write transaction and after storage,
so its creator, sequence and computed fields are set. When it is outside the
filters, the write is rolled back and nothing is stored. On update, the
`version` in the body must be the version the checks in steps 5 and 6 saw,
otherwise the answer is the stale-version `409`. See
[Authorization](security.md#authorization).

The `503` below is not a check of its own. It can follow any check that passed
on a create or update, because the request runs those checks again on the new
release.

- **`403` for the CSRF header.** A `POST`, `PUT`, `PATCH` or `DELETE`
  without `X-Axis-Csrf: 1`.
- **`401`.** A request without a session, or with a session from another
  tenant. A request with a bearer token that fails the checks of
  [service accounts](security.md#service-accounts) is a `401` too, with
  `WWW-Authenticate: Bearer`, and so is a token for another tenant's identity
  provider or the wrong audience. It comes before the path, so it is a `401`
  even for an unknown application. The title is fixed.
- **`403` without a grant.** The user has no grant for the action on the
  entity. A list or a single read needs `read`, a create `create`, an update
  `update` and a delete `delete`. History needs `read`. Only roles claim
  values that name a declared role of the application count. A grant with a
  `filter` counts, and reaches only the records that match it. A grant with
  a `fields` list counts too, and covers only those fields. The title is
  fixed and names no entity or action.
- **`404` outside every read filter.** A record that matches no read filter
  of the user is answered like an unknown record. That covers a single read,
  a history, an update and a delete. An update or a delete by a user with no
  `read` grant on the entity is a `404` too.
- **`403` for a record outside its write filters.** The stored record
  matches no `update` or `delete` filter, or the new record matches no
  `create` or `update` filter. Nothing is written. The title is fixed: "The
  record is outside your grants for this action." It names no entity or
  filter.
- **A filter that fails.** A filter that fails at run time for a record,
  such as an integer overflow, adds no records through its grant, and the
  server logs the policy name and the grant's index. Another grant can still
  match the record. A list whose combined read filters fail is a `400` with
  a fixed title, because PostgreSQL cannot fail one branch of an `or`.
- **`409` for a pending field.** A `sort`, `search` or `filter`
  names a field that is being recomputed. The title is fixed: "A field is being
  recomputed." `errors` is keyed `sort`, `search` or `filter`, with a message that names
  the field. See [Paging and sorting](#paging-and-sorting).
- **`409` for a policy that reads a pending field.** A
  `read` filter of the user's grants reads a field that is being recomputed.
  It covers a list, a single read and a history. An `update` or `delete`
  filter does the same on the stored record. A filter that reads a field of
  another entity through a reference counts when that entity is pending.
  Nothing is written. Read filters fail closed, because a stale value could
  allow or deny wrongly. The title is fixed: "Your access to
  this entity cannot be checked while a field is being recomputed." There is no
  `errors`, and the response names no field or policy. The server logs the
  policy name and the grant's index, never a record value. The answer comes
  before the `404`, so it holds until the backfill ends, and it is the same
  whether the record exists or not. It also comes before the query `400`.
- **`403` for a field write.** The body writes a field that no `create` or
  `update` grant of the user covers. It has the `errors` shape of a `400`,
  keyed `/values/<field>`, and lists every such field. A child collection is
  one field, so its rows are not checked one by one. Nothing is written. The
  title is fixed: "You have no grant to write these fields."
- **`404`.** An unknown application, an application with no active release,
  an unknown entity, an unknown record and an `{id}` that is not a UUID in the
  hyphenated form. The path is resolved before the query is checked, so a
  path that names nothing is a 404 whatever its query.
- **`400`.** An invalid `page`, `pageSize`, `sort`, `search` or `filter` is a
  validation problem whose `errors` is keyed by the parameter's name. Every invalid
  parameter is reported in the same response.
- **`400` for a body.** A body the parser rejects, as
  [request bodies and values](#request-bodies-and-values) says, is a validation problem whose `errors` is keyed by JSON Pointer. A
  `reference` value that names no record of the target entity is an error at
  `/values/<field>`.
- **`400` for a validation.** A record that breaks one of its entity's
  validations is a validation problem keyed at the validation's field. See
  [Child rows, computed fields and validations](record-child-rows-and-validations.md#child-rows-computed-fields-and-validations).
- **`400` for a validation with no field.** A record that breaks a validation with no `field` is a validation
  problem keyed `/values`, the whole record, not one field. A child entity's row is keyed at the row's pointer, such as
  `/values/lines/1`.
- **`415`.** A `POST` or `PATCH` without `Content-Type` or with any type other
  than `application/json` with an optional `utf-8` charset.
- **`409` for a unique value.** A value that repeats the value of a `unique`
  field in another record is a validation problem with status `409`, whose
  `errors` is keyed `/values/<field>`. A unique field of a child row repeats
  a value of any row in the child table, and is keyed
  `/values/<collection>/<index>/<field>`. A record that repeats the values of
  a unique index the entity declares is the same `409`, keyed at the first
  field of the index. The field is found by matching the violated constraint
  or index against the names the model declares.
- **`409` for a stale version.** An update whose `version` is not the stored
  one.
- **`409` for a referenced record.** A delete of a record that another record
  references. Any foreign-key violation on delete maps to it. The title is
  fixed, and the response never names the referencing entity, table or
  constraint.
- **`409` for a record in a running process.** A delete of a record that is
  the subject of a running or waiting process instance. The title is fixed,
  and the response never names the process. The check runs after the record
  filters, so a user who cannot reach the record never learns about its
  processes. It runs under the [start lock](processes.md#releases-and-running-work)
  and the record's row lock, so a start and a delete of the same record
  cannot both succeed.
- **`409` for a lifecycle refusal.** A write that the lifecycle of a
  [module contract](module-contracts.md#when-a-write-is-refused) refuses: a
  create outside an initial state, a state change along no transition or along
  one whose guard is not `true`, or a delete in a state that is not deletable.
  The title is fixed: "The record's state does not allow this change." The
  `errors` are keyed `/values/<state field>`. Nothing is written.
- **`409` for a failing effect.** An update that makes a transition whose effect
  cannot be written. The title is fixed: "A required change could not be
  recorded." The `point` member names the effect, such as
  `Claim/effects/entryRecorded`, and there is no `errors`. Nothing is written.
  See [when a write is refused](module-contracts.md#when-a-write-is-refused).
- **`409` for a schema conflict.** The table has a constraint the active model
  does not declare, such as a `NOT NULL` column left by an activation that
  failed after provisioning committed. The title is fixed, and the response
  never names a table, column or constraint.
- **`503` for a changed release.** Create, update and delete. The application's
  active release changed on each of three attempts, found under the
  [start lock](processes.md#releases-and-running-work). The server already ran
  the request again on the new release each time. Nothing was written, and the
  client may send the request again. The title is fixed: "The application's active release changed while the request ran. Try again."
- **`503` for a busy tenant.** A list in a cell, when the tenant's `concurrentQueries` quota has no free
  lease for 5 seconds, after the sign-in, path and grant checks. The title is "This tenant is busy. Try
  again in a moment.", the answer carries `Retry-After: 1` and nothing was queried. See
  [work at once](tenant-quotas.md#work-at-once).
- **`503` for a query timeout.** A read past `Data:QueryTimeout`, or a create,
  update or delete past `Data:WriteTimeout`, is cancelled by PostgreSQL. The
  title is "The query took too long. Try again or narrow it." for a read, and
  "The write took too long. Try again." for a write, which wrote nothing. The server logs the entity name and the duration, and counts it in
  `axis.queries.timeouts` (unit `{query}`, attributes `axis.tenant` and
  `axis.application`). When only the count of a list times out, the answer is
  `200` with `totalCount: null`. See [data settings](host-settings.md#data-settings).
- **`500`.** An unexpected error on any path is caught by the exception
  handler. The response has no exception type, message or stack trace.
- **`traceId`**. Every problem details answer has a
  `traceId` member, the request's 32-hex W3C trace id. It names no tenant,
  record or user. An operator uses it to find the request and its run, see
  [Telemetry](../architecture.md#telemetry).

No response body, including `title`, `detail` and the `errors`
messages, ever contains SQL, the `entities` schema, a table, column or
constraint name, an exception type or a stack trace. The `traceId` member is
allowed. The `errors` keys repeat
the request's property names by design, so they can hold any text the request
sent. A row of a child collection has a key such as
`/values/lineItems/1/quantity`. The integration tests check every error
response of the record API for this.

## Request bodies and values

`Axis.Data` parses a create or update body against the compiled entity
(`RecordInputParser`) without database access. It reports every problem in
one pass, or returns the typed values in the entity's field declaration order,
holding only the fields the body names.

- **Body.** The body is UTF-8 JSON. An empty body, malformed JSON, invalid
  UTF-8, nesting beyond the default depth of 64, a property name with an
  unpaired surrogate escape, or a body that is not an object is one error at
  `""`.
- **Body properties.** The body object has only `values`, plus `version` on
  update. Any other property, including `version` on create, is an error at
  `/<property>`.
- **`values`.** It is required and must be an object; otherwise it is one
  error at `/values`, and required fields are not reported as well. On update
  it may be empty, so the update only increments `version`.
- **Field names.** A `values` property name must equal a declared field name
  exactly, so letter case matters. Any other name is an error at
  `/values/<name>`.
- **Child collections.** A `child-collection` value must be an array of row
  objects. `null` or any other JSON type is an error at
  `/values/<collection>`, and an element that is not an object is an error at
  `/values/<collection>/<index>`. Each row is parsed like a create body
  against the child entity, with its errors keyed
  `/values/<collection>/<index>/<field>`. A parsed row holds every field of
  the child entity, and a field the row leaves out is SQL `NULL`.
- **Sets of records.** A `references` value must be an array of record ids
  in the form of a `reference`. `null` or any other JSON type is an error at
  `/values/<field>`: "Must be an array of record ids.". An empty array `[]`
  clears the set, and it has no other empty form. A malformed id, a repeated
  id and an id that names no record are errors at
  `/values/<field>/<index>`, the index of the element, and a repeat is
  reported at each element after the first. More than 1,000 ids are one error
  at `/values/<field>`, and the ids are not checked one by one. The array
  replaces the stored set and, like a child collection, raises the owner's
  `version` by one. A stale `version` is a `409` and leaves the links as they
  were. A user who holds no write grant on the field is refused with a `403`,
  as for any field.
- **Duplicates.** A property name repeated in the body or in `values` is an
  error at that property's pointer; the repeated value is not parsed.
- **Required fields.** On create, a required field that is missing or `null`
  is an error at `/values/<field>`. On update, missing fields are left
  untouched; `null` clears a field that is not required and is an error for a
  required one. `null` is SQL `NULL`. A required `references` field needs at
  least one id: a create must send it, and an update cannot set it to `[]`.
  Both are an error at `/values/<field>`.
- **`version`.** On update it is required and is an integral number from 1 to
  2^63 − 1, by the same integral rule as `integer`; otherwise an error at
  `/version`.

Values are never coerced between JSON types: `"5"` is not an `integer` and `5`
is not a `text`. A wrong JSON type or a value outside its bounds is an error at
`/values/<field>`.

| Field type | JSON value | Parsed as |
| --- | --- | --- |
| `text` | A string with no U+0000 and no unpaired surrogate escape, at most `maxLength` Unicode code points when set; a character outside the BMP counts as one | `string` |
| `integer` | A number that is integral and within the signed 64-bit range; `5.0` and `5e0` are integral, `5.5` is not | `long` |
| `decimal` | A number. After the exponent is applied, integer digits are counted without leading zeros and fraction digits without trailing zeros. With `precision`, at most `scale` (0 when omitted) fraction digits and `precision - scale` integer digits; without it, at most 131072 integer and 16383 fraction digits. Values are never rounded, and the limits are checked on the number text before any text is built, so a huge exponent is cheap to reject | `string` in plain notation that keeps the written trailing zeros (`1.50` stays `1.50`, `1.5e2` becomes `150`, `-0` becomes `0`), bound as text cast to `numeric` |
| `boolean` | `true` or `false` | `bool` |
| `date` | A string `yyyy-MM-dd` that is a valid date from 0001-01-01 to 9999-12-31 | `DateOnly` |
| `date-time` | An RFC 3339 string `yyyy-MM-ddTHH:mm:ss` with an optional fraction of 1 to 6 digits and `Z` or `±HH:mm`; `T` and `Z` may be lower case. A missing offset, an offset beyond ±14:00, a leap second (`:60`), more than 6 fraction digits (PostgreSQL stores microseconds) or an instant outside 0001..9999 in UTC is an error | `DateTimeOffset` converted to UTC with offset zero, the only offset Npgsql writes to `timestamp with time zone` |
| `enum` | A string equal to one of `values`, compared ordinally | `string` |
| `reference` | A string in the hyphenated 8-4-4-4-12 hex form, in either letter case; whether the record exists is checked when it is written | `Guid` |
| `money` | A number, checked as for `decimal` with the field's `precision` and `scale` | `string`, as for `decimal` |
| `file` | A file id from an upload, in the form of a `reference`. The file must be `pending` and uploaded by the same user for the same entity and field path, or already attached to this record at that path, see [file fields](file-fields.md#upload) | `Guid` |
| `references` | An array of distinct record ids, at most 1,000. The whole set replaces the stored one | `Guid[]` |

A value outside a field's limits is an error at the field's pointer, as for
`maxLength`. A value equal to a limit is accepted, and a missing or `null`
value is never checked against a limit.

- `min` and `max` apply to `integer`, `decimal`, `money`, `date` and
  `date-time` values. The messages are "Must be at least 1." and "Must be at most 10.",
  with the limit as written in the entity file. A `decimal` or `money` is compared
  exactly, with no rounding, so `0.49999999999999999999999999999999` is below
  `0.5`. A `date-time` is compared as an instant in UTC, whatever offset the
  value or the limit is written with.
- `minLength` applies to `text` values and counts code points, as `maxLength`
  does. The message is "Must be at least 3 characters.".
- The check is part of the request parser, so the record API, processes, task
  completion, form state, inbound endpoints and seeds all apply it. The limits
  are not stored as a `CHECK` constraint, so a stored row outside a tightened
  limit keeps its values and is read back unchanged.
- An endpoint `input` field has no limits of its own. An endpoint that writes
  a record is still checked by the entity field's limits.

The errors of a body are a dictionary from RFC 6901 JSON Pointer into the body to its
messages, in ordinal key order, usable as is for a validation problem
response. The keys are `""` for the body, `/<property>` for a body property,
`/values`, `/values/<field>`, `/values/<collection>/<index>`,
`/values/<collection>/<index>/<field>`, `/values/<field>/<index>` for the id of a set and `/version`. Pointers escape `~` as `~0` and
`/` as `~1`; declared names never need it, but unknown names can. Each key has
one fixed English message for the first problem found there, such as
"Unknown property." or "Must be at most 200 characters.". The message of a
failed validation is its text key instead. Messages may use
field type names and limits from the model. They never contain a table,
column, constraint or schema name, a PostgreSQL type name, exception text, or
text from the request; the key already says where the problem is.

## Inbound endpoints

Inbound endpoints are not record routes: how another system calls an inbound endpoint is in [inbound-endpoints.md](inbound-endpoints.md).
