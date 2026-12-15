# Writing the docs

The docs say what Axis is, why it is built the way it is, and exactly how it behaves. They are
written for people: the owner, a contributor who joins later, an operator who installs Axis. Agents
read the same docs, and a page that a person reads easily is also the best input for an agent. This
page says what goes where, how to write it, and how the docs stay correct while Axis grows. The
reasons are in [D133](decisions/d133-docs-state-each-current-rule-once.md) and
[D138](decisions/d138-the-docs-follow-arc42-c4-diagrams-in-mermaid-and-four-kinds-of-page.md).

## What goes where

Each kind of content has one home. Write a fact in its home and link to it from everywhere else.

| Content                                                        | Home                                                                                                                  |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| What Axis is, who it is designed for, the proving samples      | [Product brief](product-brief.md)                                                                                     |
| The vocabulary                                                 | [Concepts](domain/concepts.md)                                                                                        |
| How the parts fit together, and the pitfalls the design avoids | [Architecture](architecture.md) and [Knowledge](domain/knowledge.md)                                                  |
| A first walk through the platform for a newcomer               | [How Axis works](how-axis-works.md)                                                                                   |
| A choice between real alternatives, with its reasons           | A [decision](#decisions)                                                                                              |
| How Axis behaves: configuration, APIs, screens, commands       | A [reference page](#reference-pages)                                                                                  |
| How the work is done                                           | [Delivery](delivery.md), [Development](development.md) and this page                                                  |
| How an agent applies a rule, step by step                      | A skill under `.agents/skills/`, which links the rule and does not restate it                                         |
| A picture of how parts fit or how a flow runs | A Mermaid diagram in the page that owns the topic, see [diagrams](#diagrams) |
| Milestone status                                               | The [roadmap](roadmap.md)                                                                                             |
| Who builds what, and its progress                              | GitHub issues and pull requests                                                                                       |
| What changed, when and at whose request                        | Git and GitHub                                                                                                        |
| Values that code or a tool owns: token values, sizes, settings | The code or the tool. A doc names the token, the setting or the file, and a test compares any list a doc must repeat |

So no doc says that something "is built" or "is not built yet", other than by the
[planned marker](#planned-work), and no doc holds dates of discussions, who confirmed what, issue or
pull request numbers, or how a rule used to read. Links that track work are the exception, such as the
roadmap's links to GitHub milestones and the issue that a [planned marker](#planned-work) names.

## Decisions

A decision records a choice that had real alternatives and is costly to undo: an architectural
choice, a public contract, a security property, a way of working. The layout of a screen, the style
of a button or the columns of a list are not decisions: they are rules on the reference page of that
screen or widget.

A decision is a file `decisions/d<n>-<slug>.md` with a row in [the index](decisions.md), and it reads
like this:

```markdown
# D<n>. <title that states the choice>

Status: **Proposed**

## Context

What forces the choice, in a few sentences.

## Decision

What was chosen, as a few rules. The detail lives in the reference pages, which this links.

## Consequences

What becomes easier, what becomes harder, and what it costs.

## Alternatives

Each option not taken, and why. Optional.
```

A decision holds only the choice and its reasons, so it stays true while the reference pages around
it change. It never holds progress, dates, names or issue numbers.

- **Proposed** is a working default that can still change, and it may be edited freely.
- **Agreed** means the owner has accepted it and work may rely on it. A wording or a link may still be
  fixed, but a change to the choice is a new decision.
- **A new decision that changes an agreed one replaces it whole.** It restates the parts that still
  hold, so the old file is never half valid. In the same change the old file is deleted, its row in
  the index names the decision, or decisions, that superseded it, as `Superseded by Dn`, with a link to
  its last text in git, and every reference page, link and citation in the code follows the new decision,
  as [references in the code](#references-in-the-code) says. A number is never used again.
- **A branch that clashes with a decision on `main` renumbers its own.** When `main` brings a decision
  with the number the branch uses, the branch keeps `main`'s and moves its own to the next free number,
  with its row in [the index](decisions.md) and every link to it.

## Reference pages

A reference page describes how Axis behaves, as it is, and the agreed work that is not built yet.

- **Write the current rule, never the change.** When a rule changes, rewrite it where it lives and
  delete the old text. A page does not say "no longer", "now" or "this replaces", and does not point
  at a decision that changed it.
- **One home for each rule.** Other pages link to it. A page may summarize another page's rule in a
  sentence that links it, but never restates its detail.
- **Give the reason** when a reader would ask why, in a sentence next to the rule. A longer argument
  is a decision, which the page links.
- **State a rule's scope by kind.** A rule, in the docs, AGENTS.md, a skill or a check, says what it
  covers by what those things are, such as
  "every text that Axis shows or sends to a person", never by a list of the folders, files, pages or
  cases that hold them today. A new one then falls under the rule without a change, where a list
  would leave it out until someone remembers to add it.
- **Leave values to the code.** Name the token (`bar`), not its value (48 px), and name the file that
  holds a list rather than copying it. A page that lists what the code defines, such as the
  [diagnostic codes](reference/diagnostic-codes.md), has a test that compares the two, see
  [how the docs stay correct](#how-the-docs-stay-correct).
- **Describe screens by what a person sees and does:** what shows, in what order, what each action
  does and what is refused. Sizes, spacing and colours are the design tokens' and the
  [shared widgets](reference/shared-widgets.md)'.

### Planned work

Work that is agreed but not built yet carries a planned marker, in one of three places: on a line of
its own under the title of a page or the heading of a section that is planned as a whole, so that no
anchor ever changes; right after the bold lead-in of a single planned rule in a list; or in the row of
a table whose rows are items of their own. A marker never sits in the middle of a sentence, and nothing
else on a page says what is built.

There are two markers:

- `_(planned for Mx)_` marks work that the "Done when" of milestone Mx on the
  [roadmap](roadmap.md#milestones) names. It may also name the open issue that builds the work, as
  `_(planned for Mx, #<n>)_`.
- `_(planned, #<n>)_` marks agreed work that no milestone builds. It names the open issue that builds
  the rule. The docs check refuses a bare `_(planned)_` that names no issue.

A design review's docs change numbers each marker it writes with the number of the build issue that
waits for the design issue.

A planned rule describes the agreed result. It does not also describe what Axis does until then: the
issue that builds it knows the starting point. The docs sweep of a milestone removes each of its
`_(planned for Mx)_` markers once the work is built. When the work is not built, the sweep moves the
marker only to a later milestone whose "Done when" names the work. A moved marker has an open issue in
its new milestone, which the sweep links in its pull request. When there is none, the sweep opens one
in that milestone before its pull request is ready, as [follow-ups](delivery.md#the-life-of-an-issue)
say. When no later "Done when" names the work, the sweep adds the work to that row's "Done when", or
changes the marker to `_(planned, #<n>)_` with the issue that builds it. That issue leaves the milestone for
`improvement`.

## References in the code

Comments in the code point at places that still hold, so a reader can find the rule and its reason.

- **A comment that says what the code must do links the reference section that states the rule,** as
  `docs/reference/<page>.md#<section>`. The section holds the rule, so the comment stays true when the rule changes.
- **A comment that says why a choice was made cites the decision in force,** as `D<n>`. A superseded decision is
  not cited. Its successor is cited instead, or the reference section that holds the rule. A decision file may name
  the decisions it replaces.
- **The code names no milestone, issue or pull request.** Those are progress and history, which change as work moves.
- [`scripts/check-docs.mjs`](../scripts/check-docs.mjs) checks the decisions, the sections and the milestones that the
  code and the docs cite.

## Style

Write for a reader who knows software but not Axis.

- **Open with the purpose.** Each page, and each `##` section, starts with a sentence or two that say
  what it covers and why it matters.
- **Write whole sentences.** Join related facts with "and", "because" or "so". A sentence that must be
  decoded is too short, and one that needs a second reading is too long.
- **Use the terms of [concepts](domain/concepts.md),** and name the role that acts, never a
  development user.
- **Pick the form that fits.** A table for things with the same attributes, a numbered list for steps,
  a bulleted list for rules a reader scans, prose for an explanation. Use a bold lead-in only in a list
  of rules.
- **Show an example** when a rule is abstract: a snippet of configuration, a request and its answer,
  the words a screen shows.

For example, not "**The row stays.** The application row stays in place, as the band beside it does,
and only the sidebar's entries scroll under it." but "The application row and the band stay in place
while the page scrolls. Only the sidebar's entries scroll, under the row."

### Pages a person reads to understand Axis

Some pages are read from start to end by a person who wants to understand Axis, rather than searched
by someone who changes the code. They are the repository [README](../README.md), the
[product brief](product-brief.md), [how Axis works](how-axis-works.md), [architecture](architecture.md),
[knowledge](domain/knowledge.md) and any how-to guide or tutorial. They follow the rules above and these five:

- **Say what and why first.** A reader who starts at the top needs the purpose before the detail.
- **Give an example before the rule.** A reader grasps a rule sooner after seeing one case of it.
- **Use everyday words.** A newcomer follows the page without a glossary open beside it.
- **Define a term where it first appears.** A term used before its definition stops a reader who reads straight through.
- **Link a decision at the end of a section, not in its sentences.** A link in the middle of a sentence breaks the thread of a reader who reads from start to end.

Reference pages, the concepts page and decisions keep their own rules, as
[reference pages](#reference-pages) and [decisions](#decisions) state them.

## Structure

The docs are split so that a reader, or an agent, reads only what a change needs, and so that two
pull requests rarely edit the same lines.

- **One kind of page.** A page is a reference page, which says how Axis behaves; an explanation,
  which says why and how the parts fit, such as the architecture, the knowledge and the decisions; a
  how-to guide, the steps of one task for one reader; or a tutorial, a guided first project. These
  are the kinds of Diátaxis, and a page does not mix them.
- **One file for each topic.** [docs/README.md](README.md) opens with a reading path by what the
  reader wants: to understand Axis, build an application, run Axis or work on Axis. Then it lists every
  file with what it holds and when to read it, grouped by the area that a reader works in, and a new
  file gets its row in the same change. The grouping is in the map: files do not move into folders by area. A new topic that needs more than a few sections starts in
  a file of its own, and a table that many changes add rows to lives in a file of its own.
- **Small files.** A doc under `docs/` holds at most 12,000 words, counted as AGENTS.md's are, and it
  has no line limit: words measure what a reader reads, and a long line dodges a line count. A change
  that grows a doc past 10,000 words splits it, so that two changes that each add a few words both
  still pass. The split moves whole `##` sections, unchanged, to a new file in the same folder, named
  after its topic. The base for "grows" is the `NEXKIT_BASE_SHA` commit when NexKit sets it, else the
  merge base with `origin/main`.
  - **No shrinking to fit.** A change near the limit does not shorten, rewrap into longer lines,
    merge or delete existing text to stay under it. Text leaves a page only for its own reason, such
    as a statement that is false or a copy of a rule whose home is another page, and the pull request
    names that reason.
  - **Split by topic, with room to grow.** The split moves the whole `##` sections of one topic, not
    the least text that passes. It leaves each page at or under 8,000 words, so the next changes do not
    meet the limit again.
- **Short agent instructions.** [AGENTS.md](../AGENTS.md) holds only where to look, the working rules
  and the commands. A line belongs in it only when almost every session needs it, an agent would get
  it wrong without it, and it is a sentence that links the doc holding its detail, not a copy of that
  detail. The file holds at most 800 words and has no line limit, and a rule, a bullet with its
  continuation lines, holds at most 60 words, because every session reads the whole file and a long
  line dodges a line count. `CLAUDE.md` only
  imports it.
- **Short skills.** A skill under `.agents/skills/` holds the steps of one role's workflow and links
  the rules it applies, which live in `docs/`. Its `description` says what it does, when to use it and
  when not to. `SKILL.md` routes to the parts of the workflow. A part that few runs need is a file of
  its own in the skill's folder that `SKILL.md` links, so a run reads it only when it needs it.
  `SKILL.md` holds at most 1,000 words, counted as AGENTS.md's are. A skill does not describe an
  external tool's behaviour that the tool's own docs cover at the version the repository pins.
  - **Adding, renaming or removing a skill.** Each change does these steps together:
    1. Make the folder `.agents/skills/<name>/` with a `SKILL.md`. Its `name` is the folder's name, and its
       `description` says what the skill does and when to use it or not, as the
       [Agent Skills format](https://agentskills.io/specification) requires.
    2. Add the link `.claude/skills/<name>` → `../../.agents/skills/<name>`, a symlink, so Claude Code finds the skill.
    3. Renaming or removing a skill renames or removes its link in the same change.

    `scripts/check-docs.mjs` enforces these steps.
- **Stable links.** Link to a file, or to a heading in it, never to text that changes with status.
  Renaming or moving a heading changes its anchor, so the same change fixes every link to it.
- **The architecture page follows arc42.** [Architecture](architecture.md) holds, in this order,
  context and scope, building blocks, runtime view, deployment view, and crosscutting concepts such as
  tenancy, security and telemetry. It links the other parts of arc42 where they live: goals and
  constraints in the [product brief](product-brief.md), decisions in [decisions](decisions.md),
  quality goals in [knowledge](domain/knowledge.md), risks in the
  [threat model](reference/threat-model.md), and the glossary in [concepts](domain/concepts.md).

## Diagrams

A diagram shows what text says slowly: how the parts fit, or how a flow runs. Diagrams follow the C4
model and are written in Mermaid inside the Markdown, which GitHub draws. They are text, so a review
reads their diff and an agent can read and change them.

| View | Mermaid form | Where it lives |
| --- | --- | --- |
| Context: Axis, the people who use it and the systems around it | `flowchart` | [Architecture](architecture.md), context and scope |
| Containers: the hosts, the SPA and the databases | `flowchart` | [Architecture](architecture.md), building blocks |
| Components of one container, where its parts are not obvious | `flowchart` | The reference page of that container |
| A runtime flow, such as publishing or signing in | `sequenceDiagram` | The reference page of that flow |
| The data model of a store | `erDiagram` | The reference page of that store |
| An installation | `flowchart` | The page of that installation |
| A threat model's data flows | `flowchart` | Its threat model page, see the [method](reference/threat-model-method.md) |
| A walk through the platform, one part at a time, at the level of what a person does | `flowchart` or `sequenceDiagram` | [How Axis works](how-axis-works.md) |

- **Next to its text.** A diagram sits in the section that it illustrates, and the text says the same
  thing in words, so a reader who cannot see the diagram loses nothing.
- **One view.** A diagram shows one view at one level. A diagram that needs a legend, or more than
  about fifteen boxes, is split.
- **Names from the docs.** Boxes and arrows use the names of [concepts](domain/concepts.md) and of
  the code, so a reader can search for them.
- **No image files.** A picture that Mermaid cannot draw, such as a screen, is a Design artifact that
  an issue links, not a file under `docs/`.
- **True like any statement.** A change that makes a diagram wrong fixes it, as it fixes the text.

## How the docs stay correct

Docs drift when a change adds a rule and leaves the old one beside it, when progress is written into
the text, when one fact lives in two places, when work is built and its page still says planned, and
when a list of what the code defines misses an entry, and when a setting's value is copied into the
text. These rules close each of them, in three layers: every pull request, the tests, and an audit
every few merges, as [D145](decisions/d145-docs-stay-true-and-an-audit-reads-them-every-few-merges.md)
agrees.

1. **Every pull request states its docs.** Its plan and its description have a line `Docs:` that names
   the doc sections it changes, or says why it changes none. It rewrites the section that describes
   what it changes and deletes what it replaces, removes the planned marker of what it builds, and
   searches the docs for every name it renames or removes, such as a setting, a route, a command or a
   code. A pull request that makes any doc statement false fixes it. The review checks the docs diff
   against the code diff: each rule it touches has one home, nothing of an old rule is left, nothing
   it built is still marked planned, and no progress or history entered the text. NexKit's plan and
   review check these rules through the [review checklist](delivery.md#how-pull-requests-merge) in
   its settings.
2. **A changed decision is a new decision,** which replaces the old one as
   [Decisions](#decisions) says.
3. **A design review writes reference pages.** The docs change that ends a
   [design review](delivery.md#design-changes), which NexKit writes, rewrites the rules it agreed where
   they live: the Studio pages, the [shared widgets](reference/shared-widgets.md),
   [UI writing](reference/ui-writing.md). It adds a decision only for a choice between real
   alternatives.
4. **Status lives in the roadmap and on GitHub.** The roadmap records what each milestone delivers and
   its status. The docs mark only planned work.
5. **The threat model follows new trust boundaries.** A change that adds a new kind of route, host,
   caller, stored secret or integration updates [the threat model](reference/threat-model.md) in the
   same change, as [D106](decisions/d106-a-threat-model-kept-current-like-the-asvs-tracking.md) says.
6. **Each milestone's docs sweep tidies what the milestone touched.** Besides the planned markers, the
   sweep reads the sections that the milestone's pull requests changed, merges what is said twice,
   deletes what a later rule replaced, and checks that the decisions they link still hold only live
   choices. Its checklist is in [the life of a milestone](delivery.md#the-life-of-a-milestone).
7. **A list of what the code defines has a test, or is not written.** A doc that lists settings,
   routes, commands, codes, kinds, environment variables, metrics or anything else the code defines
   has a unit test that reads the list from the doc and from the code each time it runs and compares
   them, so the test holds no copy that could go stale. It finds the table under `docs/` by its
   header, wherever it moves. Without such a test, the doc names the file that holds the list rather
   than copying it. The review refuses a new list without its test.
   The routes are one such list. Their source is the server's OpenAPI document,
   `artifacts/openapi/axis-server.json`: every route in it has a row in a table whose header is `Route`,
   or a heading made of the backticked route, and the reverse holds too. A table of another service's
   routes uses another header, such as `Stub route`.
8. **A doc names a NexKit setting, never its value.** The docs, the decisions and the skills say
   which setting of `.nexkit/config.json` does a job and why it is set as it is, such as "raised above
   NexKit's default" or "every few merges". The value lives in that file alone, so the owner tunes it
   with a change to that file and no other. The review refuses a value copied from it.
9. **An audit reads the docs against the code every few merges.** The docs audit workflow reads a
   quarter of the pages each run, in turn. The pages are every Markdown page under `docs/`, every Markdown file of a
   skill under `.agents/skills/` and AGENTS.md. It reads them as the
   [`axis-docs-audit` skill](../.agents/skills/axis-docs-audit/SKILL.md) says. Its model only reads; a
   job with no model opens at most ten NexKit issues a run, milestone issues first, as
   [the skill's milestones](../.agents/skills/axis-docs-audit/milestones.md) say, then code and test fixes
   before docs fixes and split issues last, and a finding that the cap leaves out is reported again by its page's next run. A docs fix
   that holds a *wrong* finding is labelled `bug`, so it runs before the milestones' features: a wrong page
   misleads every agent that reads it. The same job counts the words of every doc under `docs/` each run,
   with the size check's word count. It opens one issue to split each doc past 9,000 words by topic, as
   [structure](#structure) says, unless an open issue already asks for that split. These split issues count
   toward the ten, so a page splits as work of its own, before a feature change meets the limit. The skill
   gives the details.
10. **Checks catch what a machine can.** `scripts/lint.sh` runs them on every change. A docs check is
    added only once the whole tree passes it: there are no baselines and no lists of exceptions.
    - [`scripts/check-links.mjs`](../scripts/check-links.mjs) checks every relative link and anchor in
      the repository.
    - [`scripts/check-docs.mjs`](../scripts/check-docs.mjs) checks that `docs/README.md` lists every
      doc, that the decisions index matches the decision files and that a superseded row names a live
      decision, that no planned marker names a milestone the roadmap calls Done, sits in a sentence or is a bare marker
      that names no issue, the size
      limits, the word limits of AGENTS.md, the scripts that its Commands table names, the [ASVS](reference/asvs.md#requirements) and threat model tables, and the
      [development users](reference/security.md#development-users) table against the development
      realm, the Studio spec folders table of the [E2E stack](testing-e2e-stack.md#the-e2e-stack) against the
      specs, and the [repository layout](repository-layout.md#repository-layout) tree against the folders
      and the projects of `Axis.slnx`, and the [skills](#structure): each skill under `.agents/skills/` has
      its link in `.claude/skills/`, nothing else is there, and each `SKILL.md` has a `name` equal to its
      folder and a `description`. It fails a row of the [capability map](capabilities.md) that has neither a link nor a planned
      marker. It also checks the decisions that the code and the docs cite, the sections the code links and
      the milestones the code names, as [references in the code](#references-in-the-code) says. It runs one
      module per rule under `scripts/lib/docs/`, each with its own test.
    - The unit tests of rule 7 compare each list with the code, such as the diagnostic code tables.
