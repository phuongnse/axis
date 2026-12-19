# Delivery workflow

Axis is built through NexKit. NexKit runs one issue per agent session, and its autopilot moves issues
on by itself, from plan to merge. How NexKit works, what each setting does, and what a person does
where NexKit stops are in NexKit's own docs and skills, at the version that
`.github/workflows/nexkit.yml` pins: [how it works][nexkit-how], [configuration][nexkit-config],
[troubleshooting][nexkit-troubleshooting], and the [`request`][nexkit-request] skill. This page
holds only what is Axis's own: who decides what, the settings Axis chooses and why, its rules for
issues and milestones, design changes, and writing on GitHub. The reasons for the workflow are in
[D13](decisions/d13-delivery-workflow.md). Values that NexKit or the repository settings own, such
as protected paths, required checks and the profiles' models, are not copied here: look them up
where they live.

## Who does what

Three actors take part in the work, the owner, the local agent session and NexKit, and each has its own part.

- **The owner** decides **Proposed** design points, questions that nothing in the plan, the issue or
  the docs settles, whether NexKit merges its own pull requests, and when a milestone closes. The
  owner merges hand-made pull requests, see [hand-made pull requests](#hand-made-pull-requests), and
  vouches with [`/nexkit trust`][nexkit-trust] for an issue that autopilot leaves alone, after reading
  it. NexKit mentions the owner when a run needs a person, through its `notify` setting.
  The owner gets NexKit's command-line tool at the pinned release through NexKit's Claude Code plugin,
  which `.claude/settings.json` offers when the owner trusts the folder, or with `pipx install` of
  `nexkit_repository` at the tag that `nexkit_ref` names, as [NexKit's install steps][nexkit-install]
  say. The plugin's skills are for a person's session, and NexKit's agents do not load them.
- **The local agent session** works for the owner when the owner asks. It writes issues and their
  order, checks whether a milestone is ready and breaks it down, proposes changes to the NexKit
  settings as hand-made pull requests, runs design reviews and publishes the Design System artifact in
  Claude from the repository, as [design changes](#design-changes) describes. When the owner asks, it
  also lists what waits for the owner, merges by hand the conflicts in paths NexKit may not change, and
  makes the hand-made changes that a plan lists under *Needs a hand-made change* and the fix that
  setup needs on `main`, as [hand-made pull requests](#hand-made-pull-requests) say, opening their pull
  requests. It runs the command-line tool from its clone of NexKit at the pinned release. It asks the
  owner before it pushes, and it never approves or merges. Its runbooks are the
  [`axis-nexkit` skill](../.agents/skills/axis-nexkit/SKILL.md) and the
  [`axis-design` skill](../.agents/skills/axis-design/SKILL.md). It does not review plans or merged
  pull requests, because NexKit's review stage does.
- **The docs audit** is a workflow that opens NexKit issues. It is the `docs-audit.yml` workflow, which follows the
  [`axis-docs-audit` skill](../.agents/skills/axis-docs-audit/SKILL.md). It reads a quarter of the docs,
  the skills and AGENTS.md against the code every few merges and opens a NexKit issue for each group
  of findings that no open issue covers, milestone issues first, then code and test fixes, and at most ten a run, as
  [D145](decisions/d145-docs-stay-true-and-an-audit-reads-them-every-few-merges.md) agrees and the
  skill says. It also opens an issue to split each doc past the split mark, as
  [how the docs stay correct](writing-docs.md#how-the-docs-stay-correct) says. It points each broken link of an open issue at its new home, once a job that runs
  no model has checked that home on `main`, and changes nothing else in the issue. It changes no file
  itself.
- **NexKit's agents** plan, implement, fix and review inside the NexKit pipeline. They read
  [AGENTS.md](../AGENTS.md), and they neither read nor write Claude Design.

## Decisions

These are the settings Axis chooses in `.nexkit/config.json` and on GitHub, each with its reason.
What each setting does is in NexKit's [configuration][nexkit-config], and its value is in the file
that holds it.

### How issues run

- **Autopilot takes every open issue,** as
  [D68](decisions/d68-issues-of-several-milestones-run-at-once.md) agrees. NexKit's
  [`autopilot`][nexkit-autopilot] setting is on with its scope set to every open issue, so no person
  posts `/nexkit plan` or `/nexkit go`. Milestones group the work and do not order it, so the issues of
  several milestones run at once. What makes one issue wait for another is in the bullets below.
- **An issue's milestone follows one test, taken in these steps.** A milestone then holds only the
  work its "Done when" names, so its journey never waits for other work. As
  [D68](decisions/d68-issues-of-several-milestones-run-at-once.md) agrees, a milestone groups work
  and does not order it.
  1. **No milestone, and one label that names the kind,** for these kinds:

     | Label | Kind |
     | --- | --- |
     | `nexkit:ci`, `nexkit:flaky`, `nexkit:dependabot` | NexKit's issues for a failure of CI on `main`, a flaky test, a Dependabot advisory |
     | `bug` | A fix of something a closed milestone delivered |
     | `process` | How Axis is built |
     | `refactor` | One concern moved to one shared mechanism, which keeps its behaviour |
     | `design` | A [design review](#design-changes) |
     | `docs-audit` | An issue the docs audit opens |
     | `improvement` | An improvement to a delivered feature that no milestone's [Done when](roadmap.md#milestones) names, such as the build and the docs of a design review of screens already built |

  2. **Otherwise the milestone whose [Done when](roadmap.md#milestones) names what the issue builds:**
     its features, the docs issues its readiness check asks for, its journey, its docs sweep, the builds
     of a design review of the screens it brings, and fixes of what it builds while it is in progress.
  3. **New capability that no row names is not filed,** until the owner adds it to a row's "Done
     when" or adds a row.
  4. **A part of a split and a follow-up take the same test.** A part builds part of its parent, so it
     keeps the parent's milestone. A pull request carries its issue's milestone.
  5. **A milestone exists on GitHub from its first issue,** titled `Mx <name>` as its roadmap row, and
     not before.
- **Bugs go first, then the work on how Axis is built.** Autopilot's [`priority`][nexkit-labels]
  setting lists the labels whose issues start before the others, in this order: `nexkit:ci` for a
  failure of CI on `main`, `urgent` for an issue the owner wants started ahead of other queued work,
  `nexkit:dependabot` for an advisory, `bug`, `nexkit:flaky` for a flaky
  test, `process`, and `refactor`. NexKit labels the issues it opens. `urgent` sits right after
  `nexkit:ci`, so a broken `main` is still fixed first while owner-marked work jumps ahead of the rest
  of the queue; an `urgent` issue keeps its milestone or home label. A `bug` issue that a person
  opens goes first too, with or without a milestone, so a broken `main` never waits behind a
  milestone's features. A `process` issue improves how Axis is built: the docs standard, the checks,
  CI, the delivery workflow or the agent instructions. A `refactor` issue moves one concern to one
  shared mechanism and keeps its behaviour. Both go before the milestones' features, because every
  later issue is built with what they change, and a feature built first would add one more copy to
  move.
- **A held issue waits for the owner.** An issue with the `on-hold` or the `hand-made` label, which the
  `labels` setting makes holds, gets no plan, no round and no merge until the label is removed. The
  owner holds an issue with `on-hold` to stop work on it without closing it, and a
  [design issue](#design-changes) is held so until its review ends. `hand-made` holds an issue that a
  [hand-made pull request](#hand-made-pull-requests) closes.
- **Autopilot takes only trusted issues.** An issue is trusted when a person with write access opens
  it, or when NexKit's App opens it: for a failure of CI on `main`, a flaky test, a Dependabot advisory
  or a part of a split. The issues of the docs audit and of CI's
  [shard durations](development.md#shards) job are trusted too, because autopilot's
  [`trusted_workflows`][nexkit-workflow-issues] setting lists the workflows of both. NexKit
  checks that the issue came from a run of that workflow on `main` that NexKit or a writer started,
  never a pull request. Any other issue waits until the owner reads it and comments
  [`/nexkit trust`][nexkit-trust] on it.
- **Autopilot opens and takes an issue for each Dependabot advisory** of a high or critical alert,
  as [D107](decisions/d107-the-dependency-scan-runs-now-and-images-are-scanned-and-signed.md) agrees.
  Its [`dependabot`][nexkit-dependabot] setting holds the lowest severity it takes.
  NexKit's App reads the alerts with its *Dependabot alerts: read* permission.
- **Autopilot answers with the recommended option,** with its `answer` setting, even when the
  recommendation rests on a **Proposed** decision, so a question stops an issue only when a blocked
  fix round recommends changing the issue's scope, which a new plan would have to carry out. When a
  blocked `/nexkit go` recommends such a change, such as a split, autopilot answers with
  `/nexkit plan`. The owner sees the answers on the issue and can change one with a comment before
  the next round, or with `/nexkit fix` on the pull request.
- **Issues run in parallel unless one needs another.** Marks follow the rules of NexKit's
  [`request` skill][nexkit-request]. A milestone ends in two waves, which the `labels` setting gives to
  two labels, the journey's first: its journey carries `journey`, so it starts once every other issue
  of the milestone is closed, and its docs sweep carries `docs-sweep`, so it starts once the journey
  is closed too. Issues opened later and the parts of a split count without any *blocked by*
  mark. Autopilot's `max_parallel` setting caps how many issues run at once, so that their agent
  sessions fit in the Claude usage limits and their rounds of checks in the runner jobs. The owner
  tunes it, as [D144](decisions/d144-branches-need-not-be-up-to-date.md) agrees.
- **One Claude subscription runs every agent,** the one agent in `agents`. A run that reaches its
  usage limit pauses and resumes after the reset, with NexKit's `usage_limit` setting at its default.
- **A run that stops on a transient error runs again after NexKit's waits,** its
  [`retry`][nexkit-retry] setting, which Axis leaves at NexKit's default, so an outage of an outside
  service delays a round and asks for the owner only when it outlasts the waits, as
  [D147](decisions/d147-a-run-downloads-only-what-the-caches-miss-and-a-transient-stop-runs-again-after-a-wait.md)
  agrees.
- **A parent issue closes when its last part does,** with `close_parent_issues` on.

### How pull requests merge

- **NexKit merges a pull request once it passes,** with [`merge.auto`][nexkit-auto-merge] on, because
  the AI review and the checks are the gate Axis relies on. The owner turns the setting off to decide
  each merge again, and then only the owner merges. The switch is in `.nexkit/`, so changing it is a
  hand-made pull request.
- **The owner confirms what the review could not verify.** A pull request whose plan holds an
  acceptance criterion that the review could not verify waits for the owner. The owner ticks that
  criterion in the plan comment once it holds. When the owner has ticked each such criterion and no
  checklist item waits for the owner, NexKit merges the pull request, as
  [merging after a writer's tick][nexkit-tick] says. The tick reaches NexKit through the edited
  comments that `.github/workflows/nexkit.yml` listens to.
- **NexKit resolves conflicts with `main` by itself,** with `conflicts.auto_resolve` on. The rules on
  `main` do not want a branch to be up to date, as
  [D144](decisions/d144-branches-need-not-be-up-to-date.md) agrees, so a
  pull request merges once its checks pass on its own branch, and a merge does not send the waiting
  pull requests through another round. Two pull requests that pass alone can break `main` together,
  and CI on `main` finds it. `conflicts.max_rounds` is raised above NexKit's default, so a pull
  request that conflicts with several merges in a row still merges by itself.
- **The rules on `main` let NexKit merge.** They require NexKit's own checks, no approval from a
  person and no branch that is up to date. They do not require the CI workflow, which runs on `main`
  alone, because NexKit's checks run the same scripts on every pull request.
- **The owner guards the security checks.** A hand-made `.github/CODEOWNERS` and a rule the owner sets
  make a pull request that touches a security check, its exceptions or the authentication default
  need the owner's review, as
  [D137](decisions/d137-authentication-by-default-and-the-owner-guards-the-security-checks-alone.md)
  agrees. NexKit cannot merge it until the owner approves it, and then NexKit merges it. The owner checks
  one thing: whether the change accepts a risk, adds an exception or loosens a check, and why.
- **A change adds no exception to a check and loosens none:** no new entry or acceptance in an accepted list or
  rise of a baseline count, and no rule removed, narrowed or skipped in a check script under
  `scripts/` or its test. The review checklist refuses such a change, and NexKit then mentions the
  owner, as [D137](decisions/d137-authentication-by-default-and-the-owner-guards-the-security-checks-alone.md)
  agrees. The item is marked `person` in the checklist, so no fix round undoes the change: the owner's
  approval of the reviewed commit accepts it, and NexKit then merges it.
- **Every plan and review answers Axis's checklist.** NexKit's [`review.checklist`][nexkit-checklist]
  setting holds it. Each item names one doc that holds rules a review checks in the diff: the page, or
  the one section that holds all its rules. It summarizes that doc in a sentence and asks the review to
  check the diff against each of its rules. Every plan and review answers each item, so a new item is due
  only for such a doc that no item names and no script or test checks. A new rule or a new section in a
  doc that an item names adds no item. A rule that a script or a test can check is checked there, not by
  the review. An item not met requests changes like a blocking finding, so a pull request that leaves a
  doc false does not merge. An item the owner decides, marked `person`, starts no fix round, and its pull
  request waits for the owner's approval.
- **NexKit acts as the owner's [GitHub App][nexkit-app],** which its `github_app` setting names. The owner keeps one
  App for every repository that uses NexKit and installs it on this one, and its id and private key
  are repository secrets. Its pushes and merges count like a person's: they start workflows, and
  NexKit merges changes to `.github/workflows/` itself. Its agents still may not change `.github/` or
  `.nexkit/`, and the jobs that run an agent or Axis's code hold neither the key nor a token. The
  local agent session merges by hand only a conflict in those paths, when the owner asks.

### CI on main

- **NexKit starts CI, CodeQL, the performance workflow and the docs audit on `main` every few
  merges,** with its `merge.after_workflows` setting, which holds how many merges each waits, as
  [D146](decisions/d146-ci-runs-on-main-every-few-merges-and-nexkit-checks-every-branch.md) and
  [D145](decisions/d145-docs-stay-true-and-an-audit-reads-them-every-few-merges.md) agree. CI waits
  the fewest, then CodeQL and the performance workflow. The docs audit waits the most, because each
  run costs a model session and its issues add to NexKit's queue.
  None of them runs on a push to `main` or has a schedule of its own for this, so a merge does not
  start them too, and without the setting nothing would test `main`. CI also runs on demand, and on a
  pull request that changes its own workflow file. No push to another branch starts it, because
  NexKit's checks run on every pull request.
- **A failure on `main` is noticed when its run ends.** The `workflow_run` trigger of NexKit's
  workflow names each of these workflows, so the end of a run on `main` starts a NexKit sweep.
- **A CI run on `main` always finishes.** A newer run replaces only one that is still waiting to
  start. On any other branch a newer push stops the older run.
- **CI's check jobs come from [NexKit's checks](#nexkits-checks):** each check, or `group` of checks, in
  `.nexkit/config.json` is one parallel job, and a sharded check is one job per shard, named
  `<name>-k`, as many as its count prints. Each job runs its commands with the check's timeout and
  uploads its `results` folders as the artifact `test-results-<name>`. GitHub's artifact service fails
  at times, so a failed upload does not fail a job whose checks passed: the checks alone decide the
  job's result, and that job's results are then missing from NexKit's evidence and from the shard
  durations. CI also runs the Image scan and Dependency scan jobs on every trigger, and no check defines
  them. Its weekly schedule runs only those two, as [scans](development.md#scans) and
  [D107](decisions/d107-the-dependency-scan-runs-now-and-images-are-scanned-and-signed.md) say. The Shard
  durations job, below, is the third job that no check defines. A run takes as long as its slowest job,
  and adding, removing or resharding a check changes CI with it.
- **A CI run on `main` keeps the shard durations true.** When all its check jobs pass, a job that runs
  no model refreshes the durations from the results of that run and the latest runs dispatched on `main`
  before it, each entry the median of its measures. It opens or updates one `process` issue when the current
  split of a durations file would run a shard past the shard budget and the new durations split it better, and opens
  one for each test that alone passes the shard budget, as [the shards section](development.md#shards) says.

### NexKit's checks

- **The checks run in parallel jobs,** with `parallel_checks` on: the build and lint share one job,
  the group `build-lint`, the UI tests get one, and the unit, integration, smoke and E2E tests get one per
  shard, as many as their split counts up to its cap, as [the shards section](development.md#shards)
  says. A check round then takes about as long as its slowest job, instead of all of them in a row. A
  check gets a job of its own when sharing one made that job the slowest, and a suite splits into
  shards so that no job comes close to the check's `timeout_minutes`. [CI on main](#ci-on-main) runs
  the same count commands and checks as jobs of the same names, so NexKit matches a failed check with
  the CI job that failed on `main`.
- **The slow checks are marked `slow`, and the checks name their `results`,** so NexKit keeps what a
  failure needs: the JUnit files, and for E2E the logs and the Playwright traces.
- **NexKit reads CI's evidence.** Its [`evidence`][nexkit-evidence] setting names the test result
  artifacts of the CI and performance workflows, a sharded check's by one name ending in `*` for all
  its shards. They hold the Playwright traces and `error-context.md` files, so a fix sees why `main`
  failed.
- **A check skips the suites that a change cannot affect,** so a round after a small change is short.
  A suite runs unless no file changed since the check last passed can affect it, and any doubt runs
  it. In the automatic review that brings a branch up to date, NexKit goes further: the smoke,
  integration, E2E and UI checks name the paths they never read in NexKit's
  [`unaffected_by`][nexkit-unaffected] setting, and a check whose paths did not change since it passed
  gets no job at all. CI on `main` sets no base and runs every suite, so a slowdown shows at its next
  run. Which suite skips when, and the commit it compares with, are in
  [test runs and reports](development.md#skipped-suites).
- **The performance tests run on `main` only,** in the performance workflow, and neither in NexKit's
  checks nor in CI's integration jobs, because they depend on the runner's load, as
  [D176](decisions/d176-tests-find-what-they-check-by-stable-handles-a-browser-test-runs-once-more-before-it-fails-and-every-failure-shows-its-cause.md) says.
- **NexKit restores the dependency caches that CI on `main` saves:** NuGet, npm, the Playwright
  browsers, the pinned chart tools and schemas of [setup](development.md#setup), the container images
  of the integration, E2E and smoke checks, and the PostgreSQL tools layer of the
  [smoke tests](development.md#smoke-tests). The entries are in NexKit's
  [`cache`][nexkit-caches] setting, and each workflow that runs setup restores them with NexKit's cache
  action, which reads the same entries and saves them on `main`. An entry's key files are the files
  that pin what it holds, as
  [D147](decisions/d147-a-run-downloads-only-what-the-caches-miss-and-a-transient-stop-runs-again-after-a-wait.md)
  agrees. A change to what setup downloads changes the entries in a hand-made pull request.

### Hand-made pull requests

- **Everything goes through NexKit, except changes in paths NexKit may not change, upgrades of
  NexKit and a fix that setup needs on `main`.** NexKit's
  `protected_paths` setting names those paths. Such changes are hand-made pull requests on any branch
  name. Hand-made pull requests are only for those paths, with two exceptions. An upgrade of NexKit is
  one hand-made pull request that moves every pin of NexKit together, the workflow's, its cache action's,
  and the engine image's with its conformance suite, so Axis never runs two NexKit releases at once. The
  upgrade closes an issue titled `Axis pins NexKit <version>`, with the `hand-made` and `process` labels.
  The owner or the local agent session opens that issue before the pull request. It records the release
  and the changes that the release asks of Axis. The fix that setup needs is the next bullet's. A design
  change and the docs change that ends a design review are NexKit issues, see
  [design changes](#design-changes). Work that waits for one follows [follow-ups](#the-life-of-an-issue).
  The owner or the local agent session opens them, and the owner merges them.
- **A fix that setup needs on `main` is a hand-made pull request.** NexKit's implement and fix stages
  run `scripts/setup.sh` on the base before the agent starts. So when setup fails on `main` for a cause
  that repeats on every try, such as a new advisory or a removed package, no issue can run, the one
  that fixes setup included. The fix that makes setup pass is then a hand-made pull request, and it
  closes an issue with the `hand-made` label. It stays as small as its plan or issue names, and it
  loosens no check, as [how pull requests merge](#how-pull-requests-merge) says. Other work waits for it
  through NexKit as usual, as [follow-ups](#the-life-of-an-issue) say. An outage of an outside service is
  not this case: NexKit's retry runs the round again, as
  [D147](decisions/d147-a-run-downloads-only-what-the-caches-miss-and-a-transient-stop-runs-again-after-a-wait.md)
  agrees.
- **NexKit checks and reviews them on request.** Whoever pushes to one comments
  [`/nexkit review`][nexkit-person-review] on it after the push. NexKit runs its checks and its review
  on the head and sets the two statuses that the rules on `main` require, and it pushes nothing and
  merges nothing there. The owner merges once both are green, with no admin bypass. The bypass is left
  for a pull request that needs the owner's code-owner review and that the owner opened, since GitHub
  does not let an author approve their own pull request.
- **The issue it closes has the `hand-made` label,** a hold as [how issues run](#how-issues-run) says,
  so autopilot plans nothing that a person makes. An issue opened for hand-made work gets it at once,
  and the local agent session adds it when a plan finds a hand-made change. It stays after the merge.
- **One that closes an issue carries the issue's labels and milestone.** NexKit sets them only on the
  pull requests it opens, so whoever opens a hand-made pull request sets them as they open it, the owner
  or the local agent session. One that closes no issue gets labels by the owner's choice.

## Profiles

Each issue runs on one NexKit profile, which triage chooses when `/nexkit plan` starts. The profiles,
their `when` texts and their models are in NexKit's [`profiles`][nexkit-profiles] setting, and how to
write profiles is in NexKit's configuration doc. These are Axis's choices.

- **Two profiles, `standard` and `hard`, by risk and novelty.** The more a mistake would cost, or the
  less the platform has done such work before, the stronger the profile. `hard` is the default
  profile, so an issue whose triage fails runs on it. The cost is that more issues run on the
  stronger, dearer models.
- **`standard` names only work that repeats what the platform already does,** and `hard` is the rest.
  So the concepts and kinds of work that a new milestone brings land on `hard` with no change to the
  `when` texts. A `when` text may name concepts from [concepts.md](domain/concepts.md) as examples.
- **Plan and review are at least as strong as implement,** and review runs on a different model from
  implement in every profile. Triage runs on a strong model, because it is one call that reads only
  the issue, so it costs little, and a wrong choice does not fail: the issue just runs on the wrong
  profile. When unsure, triage chooses the stronger profile.
- **Profile changes are hand-made pull requests,** because `.nexkit/` is a path NexKit may not change.

## The life of an issue

An issue follows NexKit's life of an issue: plan, questions and splits, implement, pull request, fix
and merge, as NexKit's [how it works][nexkit-how] describes. Changing a plan after it is posted
follows NexKit's rules too. Axis adds these rules for writing it.

- **One behaviour.** One issue is one behaviour, aiming for 2–5 acceptance criteria that a test or
  command can check, as [D13](decisions/d13-delivery-workflow.md) says. More than five is a signal to
  check whether the issue holds more than one behaviour, and if it does, it is split. If every
  criterion checks the same behaviour, more are fine. A plan is not revised only to cut the number of
  criteria.
- **Criteria the review can verify.** The review verifies each acceptance criterion from what it
  sees: the diff, and the output of the checks that ran on the head. A criterion about a measure,
  such as a time, a size or a count, is met by a check that fails past the limit, and the
  criterion names that check. For example, "the test check fails when Axis.Server.Tests runs
  longer than 90 s" can be verified, while "Axis.Server.Tests finishes under 90 s" cannot, because
  no check reports the time against the limit.
- **Docs and concepts.** The issue links to the doc sections it implements, is in the milestone that
  [how issues run](#how-issues-run) picks for it, and names the concepts it touches in its own text,
  in the terms of
  [concepts.md](domain/concepts.md), so triage can choose the [profile](#profiles). Its plan and its
  pull request then carry the `Docs:` line of
  [how the docs stay correct](writing-docs.md#how-the-docs-stay-correct).
- **Labels.** It gets at least one label, and every repository label whose description on GitHub fits
  its content. There is no fixed list, because the owner adds and removes labels.
- **Who opens it.** The owner or the local agent opens it. Which issues autopilot takes is in
  [how issues run](#how-issues-run). The issue marks what it must wait for with *blocked by*, by the
  rules under [Decisions](#decisions).
- **Design.** It may link a Design artifact as a picture, while the docs stay the source of
  behaviour.
- **Follow-ups.** Work that must come after other work is opened as an issue when the work it follows
  is agreed, and it is marked *blocked by* that work's issue. A pull request, a comment or a session's
  notes never holds a follow-up. A change in a path NexKit may not change is an issue like any other:
  its plan lists the change under *Needs a hand-made change*, and the local agent session makes it as a
  [hand-made pull request](#hand-made-pull-requests) when the owner asks. A hand-made pull request that other work waits
  for closes an issue of its own, with the `hand-made` label, and the follow-ups are *blocked by* that
  issue. A follow-up and a part of a split take their milestone by the same test, as
  [how issues run](#how-issues-run) says.
- **An edit of a planned issue changes its plan.** With autopilot, an edit of the body or the title
  of an issue that has a plan works as a comment after the plan: NexKit plans the issue again before
  `/nexkit go`, and the new plan's *Since the last plan* shows the edit as a line diff, as NexKit's
  [rules for changing a plan][nexkit-change] say. So the edit needs no comment of its own. An edit
  of only whitespace, formatting or checkboxes starts nothing, and an edit while the issue has a hold
  label waits until the label comes off. Once `/nexkit go` has started, the next rule holds.
- **An issue with an open pull request keeps its scope.** With autopilot, an edit of the issue, and a
  plain comment on the issue or on its pull request, start one fix round that carries the change onto
  the pull request and revises the plan's criteria. So only a correction that stays within the plan
  goes there, as a comment or as `/nexkit fix <change>`. New scope that comes up while the work runs
  is a follow-up, *blocked by* the issue, as above, and is not written into the issue. When the work
  in flight is wrong, comment `/nexkit plan` to plan the issue again, as NexKit's
  [rules for changing a plan][nexkit-change] say. Fixing a word that misleads is not new scope.

## The life of a milestone

A milestone goes from a readiness check to its close in five steps.

1. **Check it is ready.** When the owner asks whether a milestone can be broken down, the local agent
   runs the readiness check of [D68](decisions/d68-issues-of-several-milestones-run-at-once.md). It
   checks that every item of the milestone's "Done when" text has **Agreed** decisions and doc
   sections that issues can link to; whether each thing the milestone needs is in the code, built by
   an open issue, or built by nobody; and which concepts, docs and code it shares with the milestones
   that have open issues. It answers *ready*, *ready with waits*, naming which issues wait for which,
   or *not ready*, naming what has to exist first. It gives this verdict for that milestone and the
   other planned ones of the current phase of the [roadmap](roadmap.md#milestones), because the
   roadmap lets them change order. A milestone of a later phase is checked only when the owner asks.
   A milestone that is not ready first gets the decisions and doc sections it lacks, as NexKit docs
   issues, which run while other milestones run.
2. **Break it down.** On a *ready* verdict, the local agent breaks the milestone into issues, as the
   [roadmap](roadmap.md#how-work-is-planned) describes, and checks the [profiles](#profiles) against
   the new milestone's concepts and the models available, and sets the milestone's roadmap status to
   In progress, in a NexKit issue. The milestone exists on GitHub from its first issue, as
   [how issues run](#how-issues-run) says. Profile fixes are hand-made pull requests. The issues of
   new screens wait for their subject's design issue, see [design changes](#design-changes).
3. **Deliver the issues.** Each one follows the life of an issue above. Autopilot runs every ready
   issue of every milestone at once.
4. **Docs sweep.** Before the owner closes the milestone, one issue in it checks the docs and fixes
   what the milestone made stale. It carries the `docs-sweep` label, so it runs once every
   other issue of the milestone is closed, the journey included. It leaves what other milestones are still building to their own sweeps. It checks at
   least:
   - the roadmap row of this milestone, which the sweep sets to Done, so `scripts/check-docs.mjs` refuses any marker left for it, and the next milestone's row;
   - the **From** column of [concepts.md](domain/concepts.md) for every concept listed for this
     milestone, moved to a later milestone when the concept was not delivered;
   - every `_(planned for Mx)_` marker for this milestone in any doc, removed when the work was built,
     otherwise moved, added to a row's "Done when" or changed to `_(planned, #<n>)_`, as
     [planned work](writing-docs.md#planned-work) says. A moved marker has an open issue in its new
     milestone, which the sweep links in its pull request or opens first;
   - the doc sections that the milestone's pull requests changed: what is said twice is merged into
     its one home, what a later rule replaced is deleted, and the decisions they link hold only
     choices still in force;
   - the rows of [docs/README.md](README.md), which still say what each file holds;
   - every skill under `.agents/skills/`: its links still resolve and its statements still hold.
5. **Close.** When the last issue of the milestone closes, NexKit mentions the owner once. The owner
   closes the milestone on GitHub only once its roadmap row reads Done, which the merged sweep sets. Nothing waits for the close.

## Design changes

The repository is the source of truth for the Axis design system, and the local agent session
publishes it to Claude as a Design System artifact, as
[D57](decisions/d57-a-design-system-published-from-the-repository.md) agrees. The token file and the
preview pages are in the [frontend reference](reference/frontend.md) and
[widget previews](reference/widget-previews.md). The Design System artifact is at
<https://claude.ai/artifact/N1E4ohLThxhhYtnCCsJgyc>, private to the owner. The steps for a requested
change, a design review and a sync are in the
[`axis-design` skill](../.agents/skills/axis-design/SKILL.md).

- **A design change is a NexKit issue.** It links the artifact and follows the
  [life of an issue](#the-life-of-an-issue). It is never a hand-made pull request, because the token
  file and the widgets are not paths NexKit may not change.
- **A design change starts with the owner.** The owner asks the local session in words, for example
  "make the primary colour darker". The session changes the artifact first, so the owner sees the
  result. Then it writes a NexKit issue that links the artifact and states the change in Axis terms:
  tokens such as `primary` and `spacing-md`, and widgets such as `table`, `form` and `section`. The
  docs stay the source of behaviour.
- **A new screen is designed first,** as
  [D163](decisions/d163-a-new-screen-is-designed-first-one-subject-to-each-design-issue-on-a-short-prototype-with-fixtures.md)
  agrees. A new screen or a new way of interacting gets a design review before it is built. A screen
  made of agreed patterns needs none. Each subject has one design issue, in no milestone as
  [how issues run](#how-issues-run) says, with the `on-hold` label, so NexKit does not start it until
  the review ends, and the issues that build that subject are *blocked by* it. The open design issues
  are the queue of reviews.
- **A design issue designs one subject.** A subject is one page, one view, one entity or one shared
  widget, and the issue's title names it. Something belongs to the subject only when it opens from the
  subject and serves only it, such as a drawer, a dialog or a panel, or when the owner cannot judge the
  subject without it. A shared widget's review looks at it in the places that use it, because those are
  one subject. Everything else is its own design issue, with the `design` and `on-hold` labels and no
  milestone, as [how issues run](#how-issues-run) says. It is *blocked by* the first one only when it
  builds on what that one agrees.
- **Several changes are a design review.** When the owner reviews the design in words, one change at
  a time, the session prototypes each change in the real widget code on a
  `design/<yyyy-mm-dd>-<topic>` branch, which holds only what the design needs, and the owner sees it
  in the [widget previews](reference/widget-previews.md), on fixtures. A review covers its design
  issue's subject only. At its start the session checks the issue's scope against that rule and
  proposes any split to the owner. The owner judges each step only on what it designs, so a case the
  fixtures do not show is not a finding and opens no issue. When the owner needs a case the fixtures
  lack to see a step, such as a `section` marked `collapsed` on a page in the `shell` preview, the
  session adds that fixture on the prototype branch in the same step. It names the fixture in the design issue's build notes, so the build adds it to
  the preview as it adds a widget's new state. The branch is pushed, so the review can go on from any
  machine, and is never merged. No push to a branch starts CI, as
  [D146](decisions/d146-ci-runs-on-main-every-few-merges-and-nexkit-checks-every-branch.md)
  agrees. A prototype is never merged, and it never gets `/nexkit review`, because it changes the widgets
  without their tests. When the review ends, the branch's last commit gets a
  `design-review/<yyyy-mm-dd>-<topic>` tag with the same date and topic, which is pushed and never
  deleted, so the links to the prototype never break. A tag starts no CI run. The branch is then
  deleted, locally and on GitHub.
- **A prototype starts from `main` and changes only the SPA.** It never starts from another review's
  tag. Before the branch is made, the session lists each `_(planned…)_` marker in the docs of the subject's
  pages and widgets, and each earlier `design-review/*` tag of the same widgets. A review waits for the build
  of an earlier agreed design of what it touches, not only for a screen that an earlier review's issues have
  not built. It changes no server code. It also writes, changes and runs no tests, so a test the prototype breaks stays as it is. The build issue brings the tests, for the behaviour the review's rule comments state. What a screen needs from an API is a fixture in the prototype and a contract in the
  review's rule comments on the design issue, and NexKit builds it. At the start of every session and
  before each step, the session merges `origin/main` into the branch and never rebases it. So the
  previews differ from `main` only by what the review changes. `main` stays the standard for behaviour
  and the prototype the standard for its look.
- **Each step is checked before the owner sees it.** The session checks each fixture the step adds or
  changes against the API's reference page and the server code that answers it, such as
  `ProcessInspectionEndpoints` for an instance. A value no API gives today is a field marked _Proposed_ in
  the code, named in the design issue's build notes. It never looks like a real value. The session also
  checks the step on the whole page it draws, against the rules for every screen that
  [checking a card](../.agents/skills/axis-design/checking-a-card.md#the-rules-for-every-screen) lists.
  Before it changes a part, the session checks the part on the whole page and the same control elsewhere.
  It keeps one look for each control. It never trims a shared control, such as a tab row, a button's size
  or a rule, to suit one place. Before it changes a shared widget's behaviour, the session lists each place
  that uses it and checks each one. The widget is one mechanism for all of them, as
  [shared widgets](reference/shared-widgets.md#the-rule) says. A change the subject needs in a shared
  widget is made for every screen that uses it, because a shared part is one look and one behaviour. The
  step's rule comment names that reach. The session asks the owner only about the design choice, not
  whether the other screens follow.
- **Each change is checked against the subject before it is built.** Before the session builds a change
  the owner asks for, it names the subject the change belongs to, by the rule of the bullet **A design
  issue designs one subject** above. So the owner never has to ask whether a change is in scope. When a
  change, or any part a step reaches, is outside the subject, the session says so in its reply. It names
  that subject and recommends where the change goes: the open design issue of that subject, or a new
  design issue with the `design` and `on-hold` labels and no milestone. A new issue is *blocked by* the
  review's design issue only when it builds on what that issue agrees. The session builds nothing outside
  the subject until the owner has chosen, and the rest of the step goes on. A requested change is checked
  the same way against the subjects of the open design issues.
- **The design runs ahead of the repository only by open issues.** While a design issue is open, the
  artifact holds its change and its last change note names the issue. A review does not change the
  artifact: it is published once the review's issues are merged, so nothing else in the artifact
  differs from the repository.
- **A review's agreed rules are comments on its design issue.** The design issue stays short enough to
  read in one pass. Its body holds the review's scope and what the build must do beyond the docs,
  because NexKit plans from the body. One comment holds the review's state: the prototype branch, the
  `main` commit it stands on, each agreed step with a link to its rule comment, what waits for the owner,
  what comes next and the parts list of the step in hand. It holds the present only: what happened in a
  step is in its commits. Before it builds a change, the session lists each visible part with the shared widget,
  helper or token that draws it, as
  [which widget](reference/shared-widgets.md#which-widget) shows, and marks **new** each mechanism the
  change adds, so the owner decides only on what is new. The session edits that comment in place and
  never adds a second. The rules the owner agrees about one screen, or in one step of the review, share
  one English comment. Each rule has its own bold heading, the doc page where it lives, any API contract
  the screen needs and the prototype commit, so NexKit finds each rule. A review checklist item that a
  rule asks for follows the bullet **Every plan and review answers Axis's checklist** in
  [how pull requests merge](#how-pull-requests-merge). A later rule about the same
  screen is added to that comment by an edit. A rule that changes while the issue has `on-hold` is
  edited in its comment. NexKit reads the issue only once the label comes off, and GitHub keeps each
  comment's edit history. There is no docs branch, and no other file holds these rules.
- **An agreed step is audited for one mechanism.** When the owner agrees a step, an agent audits the step's
  diff for one concern done by two mechanisms. The session merges what it finds before the next step. The
  audit of the whole prototype, when the review ends, still comes last.
- **A review ends when the design issue's `on-hold` label comes off.** Before that, the session maps each
  rule comment to the issue that builds it, in a table in the state comment. A rule with no issue gets one,
  *blocked by* the design issue. An issue written before a later step either takes that step's rules into
  its body or gets a new issue beside it. The session also tags the prototype and comments the tag on each
  issue that waits for the design issue. A screen that is already built has no such issue, so the session
  first writes one build issue *blocked by* the design issue. Then it removes the label.
- **NexKit writes the docs change once the label is removed.** It plans the design issue like any
  issue and writes each rule where it lives, marked as planned with the number of its build issue, as
  [writing the docs](writing-docs.md#planned-work) says. The rules
  go in the reference pages, configuration and APIs included. It adds a decision only for a choice
  between real alternatives. Its pull request closes the design issue, which starts the issues that
  wait for it. Those issues build the screens, link the docs and the tag, and remove the planned markers
  they build. NexKit splits an issue if it needs to.
- **A sync follows the repository.** After a merged change to the tokens or a widget, or whenever the
  owner asks, the session renders the previews again with `scripts/design-system.sh`, reads the
  tokens from `web/src/platform/designTokens.ts`, and publishes both to the same artifact. It keeps
  the changes of open design issues, and the card groups and their order. Before it removes anything,
  it lists every other difference it overwrote and every token the code does not define. A review's
  issue, once merged, is followed by a sync.
- **Only the owner and Claude edit in Claude Design.** NexKit's agents neither read nor write it. New
  screens may be drawn as Design artifacts, and an issue may link one as a picture, while the docs
  stay the source of behaviour.

## The docs

The docs follow [writing the docs](writing-docs.md): what goes in which doc, how to write it, and how
the docs stay correct while the work goes on.

## Writing on GitHub

These rules apply to issues, plans, pull request descriptions and reviews, and to the titles of
issues, pull requests and sub-issues.

- Lead with the point. Use short sentences and one idea per bullet.
- Say what changes in behaviour, and why, before naming classes or files.
- Put decisions and risks the owner must judge in their own short section.
- Keep implementation detail (signatures, SQL, file-by-file steps) out of the main text, or put it in
  a collapsed `<details>` block.
- Name the role that acts, in the terms of [concepts.md](domain/concepts.md), never a development
  user. This covers doc text that describes behaviour, and titles too. User names appear only in test
  code, test scenarios, the realm file and the
  [development users table](reference/security.md#development-users).
- Write a closing keyword before an issue number only when the pull request closes that issue.
  GitHub reads `close #12`, `fixes #12` or `resolves #12` as closing it even in a negation such as
  "does not close #12", and the merge then closes the issue with its work undone. To say that a
  pull request leaves an issue open, write "#12 stays open".
- Name a branch or a tag by what it holds:

  | Branch or tag                         | What it holds                                              | Who names it   |
  | ------------------------------------- | ---------------------------------------------------------- | -------------- |
  | `nexkit/issue-<number>`               | A NexKit issue's work                                      | NexKit         |
  | `claude/<words>`                      | A Claude session in the cloud                              | The session    |
  | `ops/<topic>`                         | A change in a path NexKit may not change, such as a NexKit upgrade, or a fix that setup needs on main | The owner or the local session |
  | `design/<yyyy-mm-dd>-<topic>`         | A design review's prototype                                | The local session |
  | `design-review/<yyyy-mm-dd>-<topic>`  | The tag on a prototype's last commit, same date and topic  | The local session |
  | `v<version>`                          | A release tag, once Axis has releases                      |                |

  Nobody names a branch like NexKit's or a cloud session's by hand. `<topic>` is a few lower-case
  English words joined by hyphens, such as `widget-review`. Only release tags start with `v`.
- Keep branches from piling up. GitHub's automatic deletion of head branches is on, and with it NexKit
  deletes the branch of each pull request it merges or closes itself, and each sweep deletes the
  `nexkit/issue-<n>` branches of closed work, as *Branches of closed work* in NexKit's
  [stages][nexkit-branches] says. Neither deletes the branches of cloud sessions that push nothing.
  When the owner asks, the local session lists every `claude/` branch with no pull request and no
  commit that `main` lacks, and every `design/` branch whose `design-review/` tag exists, and the
  owner deletes them. A branch with an open pull request, or any other closed one that was not merged,
  stays.

[nexkit-install]: https://github.com/phuongnse/nexkit/blob/main/README.md
[nexkit-how]: https://github.com/phuongnse/nexkit/blob/main/docs/how-it-works.md
[nexkit-change]: https://github.com/phuongnse/nexkit/blob/main/docs/change-a-plan.md#change-a-plan
[nexkit-tick]: https://github.com/phuongnse/nexkit/blob/main/docs/work-without-a-command.md#merging-after-a-writers-tick
[nexkit-config]: https://github.com/phuongnse/nexkit/blob/main/docs/configuration.md
[nexkit-troubleshooting]: https://github.com/phuongnse/nexkit/blob/main/docs/troubleshooting.md
[nexkit-request]: https://github.com/phuongnse/nexkit/blob/main/skills/request/SKILL.md
[nexkit-profiles]: https://github.com/phuongnse/nexkit/blob/main/docs/configuration.md#profiles
[nexkit-auto-merge]: https://github.com/phuongnse/nexkit/blob/main/docs/merges-and-waits.md#automatic-merge
[nexkit-caches]: https://github.com/phuongnse/nexkit/blob/main/docs/configuration.md#caches
[nexkit-unaffected]: https://github.com/phuongnse/nexkit/blob/main/docs/checks.md#checks-that-a-change-cannot-affect
[nexkit-autopilot]: https://github.com/phuongnse/nexkit/blob/main/docs/autopilot.md#autopilot
[nexkit-evidence]: https://github.com/phuongnse/nexkit/blob/main/docs/checks.md#evidence-from-ci-runs
[nexkit-workflow-issues]: https://github.com/phuongnse/nexkit/blob/main/docs/autopilot.md#issues-from-a-workflow
[nexkit-checklist]: https://github.com/phuongnse/nexkit/blob/main/docs/configuration.md#review-checklist
[nexkit-app]: https://github.com/phuongnse/nexkit/blob/main/docs/configuration.md#the-github-app
[nexkit-trust]: https://github.com/phuongnse/nexkit/blob/main/docs/autopilot.md#vouching-for-an-issue
[nexkit-dependabot]: https://github.com/phuongnse/nexkit/blob/main/docs/dependabot-advisories.md
[nexkit-person-review]: https://github.com/phuongnse/nexkit/blob/main/docs/own-pull-requests.md#reviewing-your-own-pull-requests
[nexkit-branches]: https://github.com/phuongnse/nexkit/blob/main/docs/stages.md#branches-of-closed-work
[nexkit-labels]: https://github.com/phuongnse/nexkit/blob/main/docs/autopilot.md#order-issues-and-steer-them-with-labels
[nexkit-retry]: https://github.com/phuongnse/nexkit/blob/main/docs/merges-and-waits.md#transient-errors
