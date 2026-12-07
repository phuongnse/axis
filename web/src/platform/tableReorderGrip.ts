import { createContext, type HTMLAttributes, type Ref } from 'react'

/**
 * What a row hands its drag handle while the drag code is loaded: the attributes and event handlers that make the handle
 * pick the row up, and the ref the drag code keeps the focus on. The drag code, `TableReorder`, gives it, so this file
 * holds no `@dnd-kit` and stays in the main bundle, see docs/development.md#bundle-budget.
 */
export interface RowGrip {
  /** Without `role`, which the button names itself and which `AxisButton` reads as its own. */
  handlers: Omit<HTMLAttributes<HTMLButtonElement>, 'role'>
  ref: Ref<HTMLButtonElement>
}

export const RowGripContext = createContext<RowGrip | null>(null)
