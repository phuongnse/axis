## What to deliver

Build the backend on Supabase, and a small client module that the web page will use later. Do not build
the page itself.

- The database goes in `supabase/migrations/`. Use the table and column names given above. Add any
  other tables, columns, views, functions or policies you need.
- The client module is `app/api.mjs`. Each function takes a supabase-js client that is already signed in
  as the person who acts, then one object of arguments. It throws when the action does not succeed.
- Employees and the other reference data are filled in by an administrator with the
  service role key. An employee's `id` is the id of their user in Supabase Auth.
- The web page calls Supabase directly from the browser with the publishable key. There is no other
  server.

A local Supabase for this project is already running. `npx supabase db reset` applies the migrations
from the start, and `npx supabase status` shows its keys. Commit your work with git when it is done.
