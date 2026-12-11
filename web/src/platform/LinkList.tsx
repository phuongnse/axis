import { Fragment, type ReactNode } from 'react'

/**
 * Proposed (#4012): several links read as one value, such as a references field's records or the parts a part of a split
 * request needs, in a line of text with ", " between them, which wraps as text does. One link reads as itself. Links
 * inside a sentence, such as "Changed by A, B and C", are joined by the locale's list words with `Intl.ListFormat`
 * instead, as `StudioChanges`' `ChangedBy` does.
 */
export function LinkList({ links, testId }: { links: { key: string; link: ReactNode }[]; testId?: string }) {
  return (
    <span data-testid={testId}>
      {links.map(({ key, link }, index) => (
        <Fragment key={key}>
          {index > 0 ? ', ' : null}
          {link}
        </Fragment>
      ))}
    </span>
  )
}
