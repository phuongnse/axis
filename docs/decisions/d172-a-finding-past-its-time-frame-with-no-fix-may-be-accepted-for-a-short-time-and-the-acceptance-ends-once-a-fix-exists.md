# D172. A finding past its time frame with no fix may be accepted for a short time, and the acceptance ends once a fix exists

Status: **Agreed**

## Context

[D107](d107-the-dependency-scan-runs-now-and-images-are-scanned-and-signed.md) fails the scan on a
high or critical finding past its time frame, and the one way out is to update or remove the package.
A finding can have no fix anywhere, such as a flaw that a vendor image still ships and its vendor will
not fix. Then `main` stays red until the vendor acts, and the red scan blocks all other work.

## Decision

- **The owner may accept such a finding for a short time.** An entry of the accepted list carries an
  `until` date and an `assessment` that says why the finding cannot be reached or does little harm in
  Axis, and what limits it. The finding then passes up to and including `until`.
- **The acceptance is short.** `until` is at most the severity's time frame after the day the scan
  runs, and an acceptance without an assessment is refused. When `until` passes, the scan fails again,
  and each renewal is a new change that the owner approves.
- **The acceptance ends when a fix exists.** The scan fails as soon as its scanner names a fixed
  version of the finding. A source that names none ends the acceptance on its date alone.

The rule is one helper that both scans share, and its detail is in
[dependency updates](../development.md#dependency-updates). It adds a way out to D107 and leaves
the rest of it true.

## Consequences

- `main` stays green while no fix exists, so the finding blocks no work.
- The owner reads the reason, and the acceptance cannot outlast a fix or be forgotten.
- Each renewal costs the owner a review, which keeps the risk in view.

## Alternatives

- **Move `found` forward.** It would hide how long the finding has been open.
- **Longer time frames.** They would loosen the rule for every finding, not only for those with no fix.
- **Trivy's `--ignore-unfixed`.** It would hide every finding with no fix, with no assessment, no
  limit and no end.
- **Replace the package in a vendor image.** It would make Axis maintain a fork of the vendor's image.
