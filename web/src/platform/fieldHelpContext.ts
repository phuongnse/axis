import { createContext } from 'react'

/** Proposed (#5032): lets an input's expanded dialog read the enclosing AxisField's help text without duplicating it at every call site. */
export const FieldHelpContext = createContext<string>('')
