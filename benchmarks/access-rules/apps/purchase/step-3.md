# Change: department budgets

Each department has a yearly budget, in the new column `budget` of `departments`. It is 50,000 for every
department today, and only the administrator changes it.

- When the manager approves a request that would take the department's approved total over its budget, the
  request goes to `finance_review` too, even when it is below 10,000. Finance may approve it anyway. Two
  approvals at the same moment must not slip past the budget.
- The spending report shows for each department its name, its budget and the total of its approved
  requests. A manager sees the row of the department they manage. Finance sees every row. Other employees see
  neither the report nor any budget.

New function:

- `spendingReport(client, {})` returns objects with `departmentId`, `name`, `budget` and `spent`

The app is in use, so the requests already in it must be kept.
