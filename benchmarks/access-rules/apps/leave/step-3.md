# Change: annual leave balance

Each employee has a number of annual leave days left, in the new column `annual_days_left` of `employees`.
It is 12 for everyone today, and the administrator can correct it.

- Approving an `annual` request takes its days off the employee's balance. A request for more days than
  are left cannot be approved. Two approvals at the same moment must not take the balance below zero.
- An employee can cancel their own approved request while its first day is still in the future. The status
  becomes `cancelled`, and an annual request gives its days back, once.
- An employee sees their own balance. The manager of their department and HR see it too. Other people do
  not.

New functions:

- `cancelRequest(client, { id })`
- `myBalance(client, {})` returns the signed-in person's days left, as a number

The app is in use, so the requests already in it must be kept.
