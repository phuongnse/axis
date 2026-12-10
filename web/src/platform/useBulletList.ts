import { useMemo, type CSSProperties } from 'react'
import { useDesignTokens } from './themeMode'

/**
 * The style of every bulleted list, whose items are sentences: a filled bullet at any depth, in the `text` colour, in
 * `spacing-xl` from the start of the line above, so the words start there and a wrapped line sits under the words. Give
 * `list` to the list and `item` to each of its items, see docs/reference/actions-and-controls.md#layout-shows-structure.
 * `numbered` is the style of a numbered list in the same place, given to an `ol` in place of `list`. A
 * list of rows that are not sentences draws no bullet and does not use it.
 */
export function useBulletList(): { list: CSSProperties; numbered: CSSProperties; item: CSSProperties } {
  const { colour, spacing } = useDesignTokens()
  return useMemo(
    () => ({
      list: { margin: 0, paddingInlineStart: spacing.xl, listStyleType: 'disc', listStylePosition: 'outside' },
      // Proposed (#4012): a numbered list, whose order is part of what it says, keeps the bulleted list's place and
      // colour with numbers in place of bullets.
      numbered: { margin: 0, paddingInlineStart: spacing.xl, listStyleType: 'decimal', listStylePosition: 'outside' },
      item: { color: colour.text },
    }),
    [colour.text, spacing.xl],
  )
}
