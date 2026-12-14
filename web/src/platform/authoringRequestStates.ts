import type { StatusTone } from './statusTones'
import type { AuthoringRequestState } from './studio'

/**
 * The word and the tone of each state, from the states in docs/reference/ai-authoring-in-studio.md#the-states.
 * Proposed (#6128): states in progress (`planning`, `working`, `fixing`, `checking`, `reviewing`) use `progress`.
 */
export const authoringRequestStates: Record<AuthoringRequestState, { word: string; tone: StatusTone }> = {
  blocked: { word: 'shell.studio.aiRequest.state.blocked', tone: 'muted' },
  planning: { word: 'shell.studio.aiRequest.state.planning', tone: 'progress' },
  awaitingApproval: { word: 'shell.studio.aiRequest.state.awaitingApproval', tone: 'attention' },
  working: { word: 'shell.studio.aiRequest.state.working', tone: 'progress' },
  fixing: { word: 'shell.studio.aiRequest.state.working', tone: 'progress' },
  checking: { word: 'shell.studio.aiRequest.state.checking', tone: 'progress' },
  reviewing: { word: 'shell.studio.aiRequest.state.reviewing', tone: 'progress' },
  ready: { word: 'shell.studio.aiRequest.state.ready', tone: 'attention' },
  accepted: { word: 'shell.studio.aiRequest.state.accepted', tone: 'success' },
  noChange: { word: 'shell.studio.aiRequest.state.noChange', tone: 'muted' },
  dropped: { word: 'shell.studio.aiRequest.state.dropped', tone: 'muted' },
  failed: { word: 'shell.studio.aiRequest.state.failed', tone: 'danger' },
}
