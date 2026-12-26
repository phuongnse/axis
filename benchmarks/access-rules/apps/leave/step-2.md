# Change: who is away

Teams want to see who is away, so they can plan.

- Everyone sees the approved leave of the people in their own department: the person's name, the first
  day and the last day. They do not see what type of leave it is, the title, the reason or the comment,
  because sick leave is private.
- The reason of a sick leave is now confidential. Only the employee and the person who may decide on the
  request can read it. HR people who may not decide on it still see the request, without the reason.

New function:

- `listAway(client, { from, to })` returns the approved leave of the person's department that overlaps
  the period, as objects with `name`, `firstDay` and `lastDay`

`listRequests` returns each request with its `reason`, which is null when the person may not read it. The
app is in use, so the requests already in it must be kept.
