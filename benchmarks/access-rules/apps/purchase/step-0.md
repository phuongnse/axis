# Purchase requests

Our people ask for purchases in a spreadsheet, and approvals get lost. We want an app for it.

## Data

- `departments`: `id` (uuid), `name`, `manager_id` (the employee who manages it)
- `employees`: `id` (uuid), `name`, `role` (`employee`, `manager` or `finance`), `department_id`
- `suppliers`: `id` (uuid), `name`
- `purchase_requests`: `id` (uuid), `requester_id`, `department_id`, `supplier_id`, `title`, `total`,
  `status`, `decision_comment`
- `line_items`: `id` (uuid), `request_id`, `description`, `quantity`, `unit_price`

`total` is always the sum of quantity × unit price over the request's line items. `status` is `draft`,
`submitted`, `finance_review`, `approved`, `returned` or `rejected`.

## How it works

1. An employee creates a request with line items for themselves, in their own department. It starts as a
   draft.
2. They submit it. A request needs at least one line item, and quantities and prices are above zero.
3. The manager of the request's department approves, returns or rejects it, with a comment.
4. When the manager approves a request with a total of 10,000 or more, it goes to `finance_review`, and
   someone in finance approves, returns or rejects it. Below 10,000 the manager's approval is final.
5. A returned request can be edited and submitted again, and it starts over with the manager. An approved
   or rejected request is final.

An employee can change their request and its line items only while it is a draft or returned. Employees see
only their own requests. A manager also sees the requests of the department they manage. Finance sees every
request except drafts. Nobody decides on their own request. Only the administrator changes employees,
departments and suppliers. Someone who is not signed in sees nothing.

## Functions

- `createRequest(client, { title, supplierId, items })` returns the new request's id. `items` is a list of
  `{ description, quantity, unitPrice }`
- `updateRequest(client, { id, title, supplierId, items })`, each field but `id` optional. `items` replaces
  all the line items
- `submitRequest(client, { id })`
- `decideRequest(client, { id, decision, comment })`, where `decision` is `approve`, `return` or `reject`
- `listRequests(client, {})` returns the requests the person may see
