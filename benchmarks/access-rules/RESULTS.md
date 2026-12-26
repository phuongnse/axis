# Results of the first run, 26 December 2026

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

## What the run does not show

- Three apps and one run of each are few. The plan was about ten apps.
- The briefs state every rule in clear words. A vague request may give a worse app.
- The agents had a local Supabase and wrote tests of their own. A chat-based app builder may do worse.
- The apps have no page, files, email or background work, and three changes are not years of changes.
- A test found an error of its own: it reused the same dates at two steps. It was corrected and run again.
- Leave and purchase step 1 ran twice. The first time, `--open` had left the database unprotected for the
  agent that came next, and one agent noticed. Those attempts were thrown away, and `run.mjs` now resets the
  database at the end.
