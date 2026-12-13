import { Fragment, type ReactElement } from 'react'

/**
 * Several links that read as one value, such as a references field's records: one wrapping line of text with ", "
 * between the links, each link as it is given. It keeps no space round itself. The caller decides when there is
 * nothing to show, and gives the links no tag, see docs/reference/shared-widgets.md#which-widget and
 * docs/reference/actions-and-controls.md#text.
 */
export function LinkList({ links, 'data-testid': testId }: { links: readonly ReactElement[]; 'data-testid'?: string }) {
  return (
    <span data-testid={testId}>
      {links.map((link, index) => (
        <Fragment key={link.key ?? index}>
          {index > 0 && ', '}
          {link}
        </Fragment>
      ))}
    </span>
  )
}
