# Upgrading NexKit for Axis

An upgrade is one hand-made pull request. Follow NexKit's upgrade steps in its
configuration doc, then:

1. Move every other pin of NexKit to the same release: `git grep -n 'phuongnse/nexkit'` finds
   them. The cache action takes the commit hash of the release's tag, the engine image takes its
   version, and the engine conformance suite is replaced as its
   [README](../../../tests/Axis.Integration.Tests/Fixtures/NexKitConformance/README.md) says. The
   pins move together, as
   [hand-made pull requests](../../../docs/delivery.md#hand-made-pull-requests) says. Then
   `git grep -n -F '<old version>'` lists the docs that still name the old release. A made-up engine
   answer in a unit test is test data, not a pin, and stays.
2. Name every key left at its default in the pull request, with the reason.
3. Change `docs/delivery.md` and the [`axis-nexkit`](SKILL.md) skill wherever
   the release changes a setting Axis chooses or a choice NexKit leaves to Axis.
   Change `.claude/settings.json` too when `nexkit_repository` changes.
4. Say in the pull request what changes, what the release brings that needs
   nothing here, and what the owner does: merge once `/nexkit review` has set
   `nexkit/checks` and `nexkit/review` green, and any secret, permission or
   setting only the owner can add. Comment `/nexkit review` after each push,
   as NexKit's upgrade steps say.
