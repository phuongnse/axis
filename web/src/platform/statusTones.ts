import type { ColourName } from './designTokens'

/** The six tones of a status, which say what the status asks of the reader. See docs/reference/shared-widgets.md#which-widget. */
export type StatusTone = 'neutral' | 'progress' | 'attention' | 'success' | 'muted' | 'danger'

/**
 * Each tone's icon colour, for the state icon of a step, see
 * docs/reference/process-inspector-widget.md#process-graph. A tag's colours come from `useStatusTints`.
 */
export const toneIconColours: Record<StatusTone, ColourName> = {
  neutral: 'text',
  progress: 'infoText',
  attention: 'warningText',
  success: 'successText',
  danger: 'dangerText',
  muted: 'textMuted',
}

/**
 * The tone of a job's or a publish request's state, see docs/reference/shared-widgets.md#which-widget. Publishing requests,
 * cell jobs and a package's builds and test runs share it.
 */
export const jobStateTones: Record<'queued' | 'running' | 'succeeded' | 'failed', StatusTone> = {
  queued: 'progress',
  running: 'progress',
  succeeded: 'success',
  failed: 'danger',
}
