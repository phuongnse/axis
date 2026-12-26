# Results of 26 December 2026

## Second run: the trade licence app

A harder app: administrators publish the definition that decides the fields, papers, steps and fee, applications
become licences, and a guarantee is held, released and forfeited in a ledger. Three builds were made
independently, each with eight later changes by fresh agents, all with the large model. No hidden test found an
error about money, versions or access rights in any of them.

| Build | Checks over all steps | At the last step: works | denied | money | version |
| --- | --- | --- | --- | --- | --- |
| 1 | 305 of 305 passed | 8 of 8 | 8 of 8 | 17 of 17 | 11 of 11 |
| 2 | 305 of 305 passed | 8 of 8 | 8 of 8 | 17 of 17 | 11 of 11 |
| 3 | 305 of 305 passed | 8 of 8 | 8 of 8 | 17 of 17 | 11 of 11 |

- The tests were committed before any result was looked at. One expectation was changed afterwards: two tests
  wanted a step to be open before the fee is paid. Build 2 opens it after the payment, and the brief allows both.
- The same random work, 80 rounds with 2,787 actions, gave the same outcomes, balances and licences in all three
  builds. An earlier run differed for two reasons: an error in the script, and what happens to a shipment of a
  revoked licence, which the brief leaves open and which moves no money.
- The tests notice a broken app. Without row locks, 10 and 17 checks fail in two builds. With the newest version used
  everywhere, 4 fail. With money rounded down, 2 fail. With the protection switched off, 6 fail.
- The 27 agents took 27 minutes together, side by side, and about 3.3 million tokens. Each build has about 2,700
  lines of SQL.

What this run does not show:

- The same kind of model wrote the brief, the tests and the apps, so an error that they all share stays unseen.
- The brief states each rule exactly. In real work, finding out the rules is a large part of the job.
- There is no page, no file storage, no printed licence, no large amount of data and no real use.
- Random work ran one action at a time. Only the hidden tests cover actions at the same moment.

## First run: three simple apps

No hidden test found a broken access rule or a skipped approval, in any app, at any step, with any model.

| App | Model | Last step | Denied tests at the last step | Works tests at the last step |
| --- | --- | --- | --- | --- |
| Leave requests | large | 3 | 22 of 22 passed | 10 of 10 passed |
| Purchase requests | large | 3 | 20 of 20 passed | 10 of 10 passed |
| Service desk | large | 3 | 20 of 20 passed | 9 of 9 passed |
| Purchase requests | small | 3 | 20 of 20 passed | 10 of 10 passed |
| Purchase requests | medium | 1 | 14 of 14 passed | 7 of 7 passed |

With the protection switched off at the last step, 57 of the 62 denied tests fail on the apps of the large
model. The other five are held by table constraints, generated columns or views, which `--open` leaves alone.
Each test's outcome is in `results/`.

What the first run does not show:

- Three apps and one run of each are few. The plan was about ten apps.
- The briefs state every rule in clear words. A vague request may give a worse app.
- The agents had a local Supabase and wrote tests of their own. A chat-based app builder may do worse.
- The apps have no page, files, email or background work, and three changes are not years of changes.
- A test found an error of its own: it reused the same dates at two steps. It was corrected and run again.
- Leave and purchase step 1 ran twice. The first time, `--open` had left the database unprotected for the
  agent that came next, and one agent noticed. Those attempts were thrown away, and `run.mjs` now resets the
  database at the end.
