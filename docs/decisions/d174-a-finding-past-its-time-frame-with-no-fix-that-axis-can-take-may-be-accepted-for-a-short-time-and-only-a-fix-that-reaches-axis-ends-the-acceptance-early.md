# D174. A finding past its time frame with no fix that Axis can take may be accepted for a short time, and only a fix that reaches Axis ends the acceptance early

Status: **Agreed**

## Context

[D107](d107-the-dependency-scan-runs-now-and-images-are-scanned-and-signed.md) fails the scan on a
high or critical finding past its time frame, and the one way out is to update or remove the package.
A finding can have no fix that Axis can take, such as a flaw that a vendor image still ships and its
vendor will not fix yet. Then `main` stays red until the vendor acts, and the red scan blocks all
other work.

A fixed version that the scanner names does not always reach Axis. For a package that an image Axis
builds installs directly, Axis takes the fix with its next build. For a package that another component
bundles, such as a module or the standard library compiled into a Go binary, or a package inside the
folder of another npm package, the fix reaches Axis only in a release of that component. In an image
that Axis pulls from a vendor, the fix reaches Axis only when the vendor releases a new image. The
scanner cannot see either release.

## Decision

- **The owner may accept such a finding for a short time.** An entry of the accepted list carries an
  `until` date and an `assessment` that says why the finding cannot be reached or does little harm in
  Axis, and what limits it. The finding then passes up to and including `until`.
- **The acceptance is short.** `until` is at most the severity's time frame after the day the scan
  runs, and an acceptance without an assessment is refused. When `until` passes, the scan fails again,
  and each renewal is a new change that the owner approves.
- **The acceptance ends when a fix that Axis can take exists.** For a package that an image Axis
  builds installs directly, such as a Debian package or npm itself, the scan fails as soon as its
  scanner names a fixed version of the finding. A package that another component bundles in an image
  that Axis builds, which is a module or the standard library of a Go binary or an npm package inside
  the folder of another npm package, has a fix only when that component's release ships it, which the
  scanner cannot see, so that acceptance ends on its date alone. So does an acceptance in an image that
  Axis does not build, because a fix exists only when the vendor's image ships it, and so does a NuGet
  acceptance. A source that names no fixed version ends the acceptance on its date alone.
- **Only the scanner's report says that a package is bundled.** The scan reads it from the report of
  the image scanner. A field of the accepted-list entry cannot mark its own finding as bundled.

The rule is one helper that both scans share, and its detail is in
[dependency updates](../development.md#dependency-updates). It adds a way out to D107 and leaves the
rest of it true. It replaces D173 and restates it whole.

## Consequences

- `main` stays green while no fix exists that Axis can take, so the finding blocks no work.
- The owner reads the reason, and the acceptance cannot outlast a fix that Axis can take in a package
  that an image Axis builds installs directly, or be forgotten.
- For a bundled package and in a vendor image, the owner checks for a release of the bundling component
  or the vendor at each renewal, because the scan does not show one.
- Each renewal costs the owner a review, which keeps the risk in view.

## Alternatives

- **Move `found` forward.** It would hide how long the finding has been open.
- **Longer time frames.** They would loosen the rule for every finding, not only for those with no fix.
- **Trivy's `--ignore-unfixed`.** It would hide every finding with no fix, with no assessment, no
  limit and no end.
- **Replace the package in a vendor image.** It would make Axis maintain a fork of the vendor's image.
- **End a vendor-image acceptance on the package's upstream fix.** It would keep `main` red while Axis
  can do nothing, because the fix reaches Axis only in the vendor's next image.
- **End a bundled-package acceptance on the package's upstream fix.** It would keep `main` red while
  Axis can do nothing, because the fix reaches Axis only in the bundling component's next release.
