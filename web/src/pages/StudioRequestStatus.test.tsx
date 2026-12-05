import { render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TextProvider } from '../platform/TextProvider'
import type { StudioRequest } from '../platform/studio'
import { ThemeModeProvider } from '../platform/theme'
import { platformCatalog, text } from '../test/texts'
import { StudioRequestStatus } from './StudioRequestStatus'

function request(overrides: Partial<StudioRequest>): StudioRequest {
  return {
    id: '5b6c7d8e-9f01-4a2b-8c3d-4e5f60718293',
    application: 'PurchaseRequests',
    kind: 'publish',
    target: 'tenant',
    status: 'queued',
    label: null,
    note: null,
    releaseId: null,
    diagnostics: [],
    scenarios: null,
    ...overrides,
  }
}

function renderStatus(value: StudioRequest, releaseNumber: number | null = null) {
  render(
    <ThemeModeProvider>
      <TextProvider catalogs={[platformCatalog]} development={false}>
        <StudioRequestStatus request={value} releaseNumber={releaseNumber} />
      </TextProvider>
    </ThemeModeProvider>,
  )
  return screen.getByTestId('studio-request-status')
}

afterEach(() => localStorage.clear())

describe.each(['light', 'dark'])('StudioRequestStatus in %s mode', (mode) => {
  beforeEach(() => localStorage.setItem('axis.themeMode', mode))

  it('shows a queued request as pending', () => {
    const status = renderStatus(request({ status: 'queued' }))

    expect(status).toHaveAttribute('data-status', 'queued')
    expect(status).toHaveTextContent(text('shell.studio.request.queued'))
    expect(screen.queryByTestId('studio-release-number')).not.toBeInTheDocument()
  })

  it('shows a running request as pending', () => {
    const status = renderStatus(request({ status: 'running' }))

    expect(status).toHaveAttribute('data-status', 'running')
    expect(status).toHaveTextContent(text('shell.studio.request.running'))
    expect(within(status).getByRole('img', { name: 'info-circle', hidden: true })).toBeInTheDocument()
    expect(status.querySelector('[aria-busy="true"]')).not.toBeNull()
  })

  it('shows the release number of a succeeded publish', () => {
    const status = renderStatus(request({ status: 'succeeded', releaseId: 'r3' }), 3)

    expect(status).toHaveAttribute('data-status', 'succeeded')
    expect(status).toHaveTextContent(text('shell.studio.request.published'))
    expect(within(status).getByRole('img', { name: 'check-circle', hidden: true })).toBeInTheDocument()
    expect(screen.getByTestId('studio-release-number')).toHaveTextContent('3')
  })

  it('shows a succeeded validate without a release number', () => {
    const status = renderStatus(request({ kind: 'validate', status: 'succeeded' }))

    expect(status).toHaveAttribute('data-status', 'succeeded')
    expect(status).toHaveTextContent('Validated')
    expect(screen.queryByTestId('studio-release-number')).not.toBeInTheDocument()
  })

  it('shows a failed publish as a failure, even when it names a release', () => {
    const status = renderStatus(request({ status: 'failed', releaseId: 'r3' }), 3)

    expect(status).toHaveAttribute('data-status', 'failed')
    expect(status).toHaveTextContent(text('shell.studio.request.publishFailed'))
    expect(screen.queryByTestId('studio-release-number')).not.toBeInTheDocument()
  })

  it('shows a failed validate as a failure', () => {
    const status = renderStatus(request({ kind: 'validate', status: 'failed' }))

    expect(status).toHaveAttribute('data-status', 'failed')
    expect(status).toHaveTextContent(text('shell.studio.request.validateFailed'))
  })

  it('shows the release number of a succeeded activation', () => {
    const status = renderStatus(request({ kind: 'activate', status: 'succeeded', releaseId: 'r1' }), 1)

    expect(status).toHaveAttribute('data-status', 'succeeded')
    expect(status).toHaveTextContent(text('shell.studio.request.activated'))
    expect(screen.getByTestId('studio-release-number')).toHaveTextContent('1')
  })

  it('shows a failed activation as a failure, without a release number', () => {
    const status = renderStatus(request({ kind: 'activate', status: 'failed', releaseId: 'r1' }), 1)

    expect(status).toHaveAttribute('data-status', 'failed')
    expect(status).toHaveTextContent(text('shell.studio.request.activationFailed'))
    expect(screen.queryByTestId('studio-release-number')).not.toBeInTheDocument()
  })

  it('shows a succeeded test as passed, not as an activation, without a release number', () => {
    const status = renderStatus(request({ kind: 'test', status: 'succeeded', scenarios: [] }))

    expect(status).toHaveAttribute('data-status', 'succeeded')
    expect(status).toHaveTextContent(text('shell.studio.request.tested'))
    expect(status).not.toHaveTextContent(text('shell.studio.request.activated'))
    expect(screen.queryByTestId('studio-release-number')).not.toBeInTheDocument()
  })

  it('shows a failed test as failed, not as a validation', () => {
    const status = renderStatus(request({ kind: 'test', status: 'failed', scenarios: [] }))

    expect(status).toHaveAttribute('data-status', 'failed')
    expect(status).toHaveTextContent(text('shell.studio.request.testFailed'))
    expect(status).not.toHaveTextContent(text('shell.studio.request.validateFailed'))
  })

  it('shows a succeeded accept as accepted, without a release number', () => {
    const status = renderStatus(request({ kind: 'accept', status: 'succeeded' }))

    expect(status).toHaveAttribute('data-status', 'succeeded')
    expect(status).toHaveTextContent(text('shell.studio.request.accepted'))
    expect(screen.queryByTestId('studio-release-number')).not.toBeInTheDocument()
  })

  it('shows a failed accept as not accepted', () => {
    const status = renderStatus(request({ kind: 'accept', status: 'failed' }))

    expect(status).toHaveAttribute('data-status', 'failed')
    expect(status).toHaveTextContent(text('shell.studio.request.acceptFailed'))
  })
})
