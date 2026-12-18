# What the issues look like

The file step writes them, so this is what to expect, not what to do:

- One docs issue per page, labelled `documentation`, with every `wrong`, `built`, `missing`, `unmarked` and
  `standard` finding of that page as an acceptance criterion. An `unmarked` criterion asks to add
  `_(planned for Mx)_` where [planned work](../../../docs/writing-docs.md#planned-work) says it goes. The issue is
  also labelled `bug` when it holds a `wrong` finding, as [how the docs stay correct](../../../docs/writing-docs.md#how-the-docs-stay-correct) says.
- One `bug` issue per page for its `unbuilt` findings, with one criterion and one marker for each, and one test
  issue per `untested-list` finding, labelled `documentation`.
- One milestone issue per milestone whose GitHub close and roadmap row disagree, labelled `documentation`, as
  [milestones](milestones.md) says. Its hidden `docs-audit milestone` marker holds the milestone, so an open one stops a second.
- One split issue per doc past the size mark, labelled `documentation`. It gives the doc's word count and asks
  to split the page by topic. Its hidden `docs-audit split` marker holds the page, so an open one stops a second.
- Each issue carries the `docs-audit` label, which is its home, as [how issues run](../../../docs/delivery.md#how-issues-run)
  says, so it is in no milestone. It links the page and the code it rests on, and carries a hidden
  `docs-audit` marker, so a later run leaves it alone while it is open, and NexKit's marker of the run
  that opened it.
- A code issue holds one marker per finding, and a test issue one marker. Each holds the page, the kind and the
  statement with its spaces and case normalised, not the line, so a moved line or a repeated finding opens no
  second issue, and an open code issue covers its findings one by one.
