import { StatusTag } from '../platform/StatusTag'
import { useText } from '../platform/texts'
import type { AuthoringRequestState } from '../platform/studio'
import { authoringRequestStates } from './studioAuthoringRequest'

/**
 * An authoring request's state as its word in its tone's status tag, from the states in
 * docs/reference/ai-authoring-in-studio.md#the-states. The one tag of a request's state: the page's heading, the AI
 * requests table and the Parts of a split request draw it.
 */
export function AuthoringRequestStateTag({ state, testId }: { state: AuthoringRequestState; testId?: string }) {
  const t = useText()
  const { tone, word } = authoringRequestStates[state]
  return (
    <StatusTag tone={tone} data-testid={testId}>
      {t(word)}
    </StatusTag>
  )
}
