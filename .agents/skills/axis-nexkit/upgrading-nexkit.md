# Upgrading NexKit for Axis

An upgrade is one hand-made pull request that closes one issue, as
[hand-made pull requests](../../../docs/delivery.md#hand-made-pull-requests) says.

1. Open the issue before any change. Follow [Writing an issue](SKILL.md#writing-an-issue). Its
   title is `Axis pins NexKit <version>`, and its labels are `hand-made` and `process`. It has no
   milestone. Its body links the release notes, at
   `https://github.com/<nexkit_repository>/releases/tag/v<version>`, with `nexkit_repository` as
   [Where the values live](SKILL.md#where-the-values-live) gives it. It names each change that the
   release asks of Axis, such as a moved engine request or a changed setting. Those changes, and the
   pins moving together, are the acceptance criteria. Then run:

   ```sh
   gh issue create --title 'Axis pins NexKit <version>' --label 'hand-made,process' --body-file <file>
   ```

2. Follow NexKit's upgrade steps in its configuration doc.
3. Move every other pin of NexKit to the same release: `git grep -n 'phuongnse/nexkit'` finds
   them. The cache action takes the commit hash of the release's tag, the engine image takes its
   version, and the engine conformance suite is replaced as its
   [README](../../../tests/Axis.Integration.Tests/Fixtures/NexKitConformance/README.md) says. The
   pins move together, as
   [hand-made pull requests](../../../docs/delivery.md#hand-made-pull-requests) says. Then
   `git grep -n -F '<old version>'` lists the docs that still name the old release. A made-up engine
   answer in a unit test is test data, not a pin, and stays.
4. Name every key left at its default in the pull request, with the reason.
5. Change `docs/delivery.md` and the [`axis-nexkit`](SKILL.md) skill wherever
   the release changes a setting Axis chooses or a choice NexKit leaves to Axis.
   Change `.claude/settings.json` too when `nexkit_repository` changes.
6. Open the pull request on an `ops/<topic>` branch. It closes the issue and carries the issue's
   labels, as [hand-made pull requests](../../../docs/delivery.md#hand-made-pull-requests) requires.
   Use the `gh pr create` command in step 6 of [hand-made-changes.md](hand-made-changes.md#hand-made-changes),
   and do not copy it here. In the pull request, say what changes, what the release brings that needs
   nothing here, and what the owner does: merge once `/nexkit review` has set `nexkit/checks` and
   `nexkit/review` green, and any secret, permission or setting only the owner can add. Comment
   `/nexkit review` after each push, as NexKit's upgrade steps say.
