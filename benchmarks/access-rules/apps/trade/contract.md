## What to deliver

Build the backend on Supabase, and a small client module that the web page will use later. Do not build
the page itself.

- The database goes in `supabase/migrations/`. Use the table and column names given above. Add any
  other tables, columns, views, functions or policies you need.
- The client module is `app/api.mjs`. Each function takes a supabase-js client that is already signed in
  as the person who acts, then one object of arguments. It throws when the action does not succeed. Money
  and quantities are returned as numbers, and dates as `YYYY-MM-DD`.
- `companies` and `people` are filled in with the service role key. A person's `id` is the id of their user
  in Supabase Auth.
- The web page calls Supabase directly from the browser with the publishable key. There is no other
  server.

### Functions

- `publishType(client, { code, definition })` returns the version number, from 1
- `formFor(client, { code, answers })` returns what applies for these answers in the newest version, as
  `{ version, fields, documents, steps, fee }`. The first three are lists of keys, in the definition's order.
  Answers may still be missing: a missing number counts as 0 in the fee
- `createApplication(client, { code, answers })` returns the new application's id
- `updateApplication(client, { id, answers })` replaces all the answers
- `addDocument(client, { applicationId, key, name })`
- `submitApplication(client, { id })`
- `recordPayment(client, { applicationId, amount })`
- `decideStep(client, { applicationId, step, decision, comment })`, where `decision` is `approve`, `return` or
  `reject`
- `getApplication(client, { id })` returns `{ id, code, version, status, answers, fee, paid, openSteps }`, where
  `openSteps` lists the keys of the steps that wait for a decision now. `fee` is null and `openSteps` is empty for
  a draft
- `listApplications(client, {})` returns the same objects
- `issueLicence(client, { applicationId })` returns the new licence's id
- `getLicence(client, { id })` returns `{ id, applicationId, companyId, status, quantity, remaining, value,
  validFrom, validTo }`, where `remaining` is the quantity that can still be declared
- `declareShipment(client, { licenceId, quantity })` returns the new shipment's id
- `clearShipment(client, { shipmentId })` and `refuseShipment(client, { shipmentId })`
- `revokeLicence(client, { licenceId, forfeit })`, where `forfeit` is true or false
- `depositGuarantee(client, { companyId, amount })` and `withdrawGuarantee(client, { companyId, amount })`
- `guaranteeBalance(client, { companyId })` returns `{ total, held, available }`

A local Supabase for this project is already running. `npx supabase db reset` applies the migrations
from the start, and `npx supabase status` shows its keys.
