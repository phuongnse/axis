import { createContext } from 'react'
import type { AuthoringRequestDiffEntry } from '../platform/studio'

/**
 * The anchor of a changed file's block in a request's diff: `change-` and the file, each character that is not a letter,
 * a digit, an underscore or a hyphen as a hyphen. It is the block's `id` and the hash of a pointer to the file.
 */
export function changeAnchorOf(file: string): string {
  return `change-${file.replace(/[^A-Za-z0-9_-]/g, '-')}`
}

/**
 * What a pointer to a resource only a request's draft adds needs: the draft's `added` entries that name a resource, which
 * give the pointer its name and kind, `anchorOf` the block of a file, `open` which opens that block, and `opened` the last
 * file asked to open and how many times a file has been, so one more ask opens a block the reader folded again. The request's
 * page gives its diff to this context while the request is not accepted, and `ResourceReference` reads it. A page without a
 * provider, and an accepted request, which has the resource in the application, have none. See
 * docs/reference/ai-authoring-in-studio.md#what-changes.
 */
export interface DraftResources {
  added: AuthoringRequestDiffEntry[]
  anchorOf: (file: string) => string
  open: (file: string) => void
  opened: { file: string; count: number } | null
}

export const DraftResourcesContext = createContext<DraftResources | null>(null)
