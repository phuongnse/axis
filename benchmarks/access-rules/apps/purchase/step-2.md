# Change: a stand-in for the manager

Requests wait when a manager is on holiday.

- `delegations`: `id` (uuid), `manager_id`, `delegate_id`, `first_day`, `last_day`

A manager names another employee as their stand-in for a period, both days included. During that period the
stand-in sees the submitted requests of the departments that manager manages, and decides on them as the
manager would. Before and after it they see and decide nothing extra. The manager can still decide too, and
can remove a delegation.

Nobody decides on their own request, also not as a stand-in. A stand-in cannot pass the job on to someone
else.

New functions:

- `addDelegation(client, { delegateId, firstDay, lastDay })` returns the new delegation's id
- `removeDelegation(client, { id })`

The app is in use, so the requests already in it must be kept.
