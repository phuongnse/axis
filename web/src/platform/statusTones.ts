import type { ColourName } from './designTokens'

/**
 * The tones of a status, which say what the status asks of the reader. See docs/reference/shared-widgets.md#which-widget.
 * Proposed (#6128): `progress` is a sixth tone for a state in progress where work goes on by itself and the reader waits.
 */
export type StatusTone = 'neutral' | 'progress' | 'attention' | 'success' | 'muted' | 'danger'

/**
 * Each tone's icon colour, for the state icon of a step, see
 * docs/reference/process-inspector-widget.md#process-graph. A tag's colours come from `useStatusTints`.
 */
export const toneIconColours: Record<StatusTone, ColourName> = {
  // Proposed (#6128): `neutral` uses the primary text colour, matching `StatusTag`, while `progress` holds `infoText`.
  neutral: 'text',
  // Proposed (#6128): `progress` takes the blue `infoText` icon colour.
  progress: 'infoText',
  attention: 'warningText',
  success: 'successText',
  danger: 'dangerText',
  muted: 'textMuted',
}

/**
 * The tone of each queued job or request state (`queued`, `running`, `succeeded`, `failed`), shared across publishing
 * requests, cell jobs, and package builds and tests. Proposed (#6128): `queued` and `running` use `progress`.
 */
export const jobStateTones: Record<'queued' | 'running' | 'succeeded' | 'failed', StatusTone> = {
  queued: 'progress',
  running: 'progress',
  succeeded: 'success',
  failed: 'danger',
}
