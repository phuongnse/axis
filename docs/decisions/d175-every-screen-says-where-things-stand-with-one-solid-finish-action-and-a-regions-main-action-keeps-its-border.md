# D175. Every screen says where things stand, with one solid finish action, and a region's main action keeps its border

Status: **Agreed**

## Context

A person who opens a screen must see at once where things stand and which action finishes the task. A
screen with several solid actions leaves the person to guess which one to press, and a screen that says
nothing of its state leaves them to read the whole page to find out. A region's main action, such as a
table's New, must stay easy to find beside the Finish button, so it cannot look like a tool.

## Decision

- **Every screen says where things stand.** _(planned for M35)_ A screen names its state in a few plain
  words, such as "Release 7 is live.", as [what comes next](../reference/actions-and-controls.md#what-comes-next) says.
- **One finish action.** A screen has at most one finish action, its one solid Finish button, as
  [buttons](../reference/actions-and-controls.md#buttons) says.
- **Every other action beside it is subtle.** _(planned for M35)_ Every other action beside the Finish
  button is a subtle button, except a region's main action, which keeps its border, as
  [what comes next](../reference/actions-and-controls.md#what-comes-next) says.

## Consequences

- A person reads a screen's state without opening anything else.
- A screen that needs two finishing actions must split its work, or make the second one a subtle button.
- A region's main action stays outlined beside the Finish button.
- Each screen gives a line to its state, which costs some space on a small screen.

## Alternatives

- **No statement of state.** A person works out the state from the table and the buttons.
- **Several solid finish actions.** A person must judge which one to press, and the screen looks as if
  every action finishes the task.
- **Every other action subtle, a region's main action included.** The main action would look like a
  tool beside the Finish button, and a person could miss it.
