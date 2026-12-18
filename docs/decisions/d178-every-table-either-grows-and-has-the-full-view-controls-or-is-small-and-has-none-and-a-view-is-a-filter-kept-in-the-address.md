# D178. Every table either grows and has the full view controls, or is small and has none, and a view is a filter kept in the address

Status: **Agreed**

## Context

A person learns a table once only if every table works the same way. Tables that each keep their own
controls drift apart, and a fix reaches only one of them. A table that shows a Filter and nothing else
leaves its neighbours guessing which controls it has. A small table that keeps one action on an
otherwise empty toolbar row also looks unfinished. A view that a table holds for itself cannot be shared
or reloaded either, because nothing in the address shows it.

## Decision

- **A growing table has the full view controls.** A table whose rows grow with use or authoring, or which
  is a long reference catalogue, has Search, Filter, Columns, Views, sort, paging and Refresh, as
  [tables](../reference/tables.md#tables) draws them. A control is left out only where the reference names
  a case where it cannot apply. A table with no text to search has no Search. A table that edits a draft
  has no paging. A table with no key has no Views. A table whose rows cannot change while open has no Refresh.
- **A small table has no view controls.** A table whose rows are bounded by nature, or belong to one
  thing, has no view controls, no header sort and no paging. Inside a section's or a field group's
  heading, its actions sit on that heading row, so no table inside a heading draws a toolbar that is
  empty on the left. Outside any heading, its actions sit on its toolbar.
- **Nothing sits between the two kinds.** Each table is one kind or the other. A growing table leaves out
  only the controls that the reference names, so no table picks a partial set of its own, such as a Filter alone.
- **A view is a filter kept in the address.** A table on a page holds no view of its own, so a link
  opens the same rows for anyone who follows it. A person's saved view, of
  [D153](d153-a-persons-table-views-and-columns-are-kept-on-the-server-and-the-address-still-wins.md), only
  writes its search, filter and sort into the address when it is opened. A table in a dialog keeps its view in the dialog instead,
  because a dialog has no address of its own to share.

## Consequences

- A person finds the same controls, in the same order, on every growing table, except those that cannot
  apply to it, and a fix to the toolbar reaches all of them.
- A small table inside a heading has no toolbar to drift, and its actions sit on the heading it already has.
- A new table must be classed as growing or small, and a table that is part of one thing is small.
- The view of a table on a page can be shared and reloaded, because it lives in the address.

## Alternatives

- **Each table keeps the controls it needs.** Every table then works its own way, which is the drift
  this decision avoids.
- **A small table owns its title on the toolbar.** Its title would sit at the left of an otherwise empty
  toolbar, which is the row this decision removes. A standalone small table with a title on its toolbar,
  such as a child collection's, keeps its actions there.
- **A view held inside the table.** A view that lives in the table cannot be linked to, so a person
  cannot share the rows they see.
