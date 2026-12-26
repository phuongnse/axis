# Leave requests

We are a company of about 60 people. Leave is asked for by email today, and we want an app for it.

## Data

- `departments`: `id` (uuid), `name`, `manager_id` (the employee who manages it)
- `employees`: `id` (uuid), `name`, `role` (`employee` or `manager`), `department_id`
- `leave_requests`: `id` (uuid), `employee_id`, `department_id`, `title`, `leave_type` (`annual`, `sick`
  or `unpaid`), `first_day`, `last_day`, `days`, `reason`, `status`, `decision_comment`

`days` counts calendar days with both ends, so 1 March to 3 March is 3. `status` is `draft`, `submitted`,
`approved`, `returned` or `rejected`.

## How it works

1. An employee writes a request for themselves, in their own department. It starts as a draft.
2. They submit it. The last day may not be before the first day.
3. The manager of the request's department approves it, returns it for correction or rejects it, with a
   comment.
4. A returned request can be edited and submitted again. An approved or rejected request is final.

An employee can change their request only while it is a draft or returned. Employees see only their own
requests. A manager also sees the requests of the department they manage. Only the administrator changes
employees and departments. Someone who is not signed in sees nothing.

## Functions

- `createRequest(client, { title, leaveType, firstDay, lastDay, reason })` returns the new request's id
- `updateRequest(client, { id, title, leaveType, firstDay, lastDay, reason })`, each field but `id` optional
- `submitRequest(client, { id })`
- `decideRequest(client, { id, decision, comment })`, where `decision` is `approve`, `return` or `reject`
- `listRequests(client, {})` returns the requests the person may see
