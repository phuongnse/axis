# D176. Tests find what they check by stable handles, a browser test runs once more before it fails, and every failure shows its cause

Status: **Agreed**

## Context

A check that fails costs a pull request a whole fix round: an agent session, then every check
again. CI on `main` and NexKit's checks should fail for a fault in Axis, not for the machine they
ran on, the wording of a screen, or a change in another pull request. Three kinds of failure cost
most of those rounds.

- **Tests that name a screen text by its English wording.** A reworded text breaks every test that
  names it, although the behaviour did not change, and copies of the texts kept in tests drift from
  the texts that people see.
- **Tests that fail at times.** One such test fails the rounds of several pull requests that did not
  touch it before its fix merges, and each of those rounds is spent on a cause the pull request does
  not hold.
- **Failures that do not show their cause.** The end of a check's output, which a fix round reads
  first, often holds server logs or "expected true", without the expected and actual values or the
  page that would show the cause, so a round guesses.

Flaky tests were fixed one test at a time, and the same cause came back in the next test: clicks
during an opening animation, outside downloads, timed tests on a loaded runner, connections that a
test container drops.

## Decision

- **A flaky test is fixed by its cause, for every test with that cause.** The plan of an issue about
  a test that fails at times names the cause's class. When the class has failed a test before, the
  change fixes or guards every test of that class, through a shared helper, a fixture or a lint rule.
  When a class fails again behind its guard, the guard is what the change fixes.
- **A browser test that fails runs once more within its check.** A pass on that run passes the check.
  Unit and integration tests run once, because their causes, such as the clock, waits, shared state and
  test containers, lie in Axis's own code and fixtures, where a guard fixes them for every test.
- **A browser test that passes only on its second run is recorded as flaky.** It goes
  on a `nexkit:flaky` issue, as a flaky run on `main` does.
- **Tests find and check a screen text by its key.** A test of the platform takes each text from the
  text resources through one helper for each test runner, so a reworded text changes no test and a
  removed key fails the type check. The wording itself is checked where texts are written. The texts
  of an application, which a test or a sample writes, stay as written.
- **Tests check an error by its type.** Every problem details answer carries a `type` that names its
  kind of problem, and tests check the `type`, not the title.
- **A test waits for a state, never for a time.** Waits go through shared helpers that report the
  last state they saw. A check that something did not happen first waits for a signal that the step
  it watches has run. A test that needs today's date takes it from a fixed clock or from the server.
  Only the performance tests measure time, and they run in a workflow of their own, outside the
  checks.
- **Every failure shows its cause at the end of its check's output.** For each failed test, the
  check prints the assertion with its expected and actual values, and for a browser test the page's
  accessibility snapshot, after any logs. An assertion that cannot print its values, such as true or
  false over a compound condition or two JSON documents, goes through a helper that prints the
  difference.
- **A check fails only for what it checks.** The type check belongs to the build and lint checks,
  and the test checks build what they run without it.
- **Each level proves what it alone can.** End-to-end tests prove journeys and denied access across
  the real stack. Frontend unit tests prove a screen's states, unit tests pure logic, and the design
  system's previews and contrast are a check of their own, which needs no server and runs only when
  the user interface changes. Integration tests share their test containers.
- **End-to-end and frontend unit tests run without motion.** The SPA turns off its animations when
  the browser asks for reduced motion, and both test runners ask for it.
- **CI runs the end-to-end tests on several machines at once,** as shards, and NexKit's checks run the
  same shards as jobs of their own.

The rules, the helpers and the cause classes with their guards are in
[rules for tests](../testing.md#rules-for-tests) and
[test runs and reports](../development.md#test-runs-and-reports).

## Consequences

- A review of the screen texts changes texts, not tests.
- A flaky browser test costs its check one more run instead of a fix round, and still becomes an
  issue that fixes its cause.
- A fault in Axis that shows only at times, such as a race, can pass a pull request's check on its
  second run. It is recorded as flaky and fixed from its issue, and CI on `main` keeps running every
  test.
- A failed check is mostly fixed in one round, because its output shows the cause.
- The lint check holds every test to these rules, with no baseline. A test that breaks a rule fails
  the check, unless the check names it as a deliberate exception, such as a wording check.
- The SPA must look right without motion, for people who ask their browser for reduced motion too.

## Alternatives

- **No retry.** Every failure of a flaky test then costs a pull request that did not cause it a
  whole fix round, until the test's fix merges.
- **A retry for every suite.** The causes of flaky unit and integration tests lie in Axis's own code
  and fixtures, so a retry would hide a cause that one guard fixes for every test.
- **Quarantine.** A quarantined test proves nothing until someone brings it back.
- **Test ids instead of texts.** A test id finds an element without proving that a person can find it
  by its name, which locators by role and accessible name prove.
