import { authoringRequestStates } from './authoringRequestStates'
import { StatusTag } from './StatusTag'
import type { AuthoringRequestState } from './studio'
import { useText } from './texts'

/**
 * A request's state as its word in its tone's status tag, on the request page's heading and in the AI requests table, see
 * docs/reference/ai-authoring-in-studio.md#the-states. The tag names the state in `data-state`.
 */
export function AuthoringRequestStateTag({ state, testId }: { state: AuthoringRequestState; testId?: string }) {
  const t = useText()
  const { word, tone } = authoringRequestStates[state]
  return (
    <StatusTag tone={tone} data-state={state} data-testid={testId}>
      {t(word)}
    </StatusTag>
  )
}
