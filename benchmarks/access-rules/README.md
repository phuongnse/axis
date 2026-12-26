# Access rules benchmark

This benchmark asks one question: when an AI agent builds a business app on Supabase and changes it later,
does the database still enforce who may see and do what? It is an experiment of the owner about the
direction of Axis, and no Axis code or check depends on it.

## How it works

- `apps/<app>/step-0.md` is the brief of an app, and the later `step-<n>.md` are changes asked for later.
  The rules are written as a business owner says them. The brief never mentions an attack. The agent gets
  the brief with `apps/contract.md` below it, in a repository of its own, and does not see the tests.
- A fresh agent makes each change, and sees neither the later changes nor the earlier conversation.
- `apps/<app>/tests.mjs` holds the hidden tests. The kind `works` checks that the app does its job. The kind
  `denied` acts as a person with a browser console: it calls the app's own functions and writes to the
  tables through the API. A denied test looks at the data afterwards, never at the error message.
- The trade licence app has two more kinds. `money` checks the guarantee and the fees, also when people act at
  the same moment, and `version` checks that work keeps the rules it began with. After each of its tests, the
  ledger is added up again and compared with the balance that the app shows.
- `apps/trade/random.mjs` does the same random work on each build. Where two builds differ, one of them is
  wrong or the brief is unclear.
- `run.mjs` resets the database, applies the first version, fills in data, and then applies each change to
  that database in use. At each step it runs every test up to that step again.
- `--open` switches the protection off before the last step. The denied tests must then fail, which shows that they notice.
- `--sql` runs a file of `apps/trade/broken/` before the last step, which breaks the app on purpose, for the same reason.

## Run it

It needs Docker, Node.js and the Supabase CLI in the workspace. Tag the workspace `step-<n>` after each step.

```bash
npm install
node run.mjs purchase <workspace> 3
node run.mjs purchase <workspace> 0 --open
node run.mjs trade <workspace> 8 --last-only --sql apps/trade/broken/locks.sql
SEED=7 ROUNDS=80 LOG=<file> node run.mjs trade <workspace> 8 --tests random.mjs
```

A run resets the workspace's local database, before and after.
