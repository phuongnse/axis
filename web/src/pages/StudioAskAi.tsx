import { Form, Input, Typography } from 'antd'
import { useEffect, useState } from 'react'
import { useLinkClickHandler, useNavigate } from 'react-router'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { AxisCheckboxField } from '../platform/AxisCheckboxField'
import { AxisField } from '../platform/AxisField'
import { AxisForm } from '../platform/AxisForm'
import { PartBoundary, SectionPart, SectionParts } from '../platform/SectionParts'
import { SidePanel } from '../platform/SidePanel'
import {
  fetchStudioAi,
  fetchStudioSettings,
  sendAuthoringRequest,
  ServerUnreachableError,
  type StudioAiStatus,
} from '../platform/studio'
import { studioRequestAddress } from '../platform/studioAddress'
import { useStudioConnection } from '../platform/studioConnection'
import { useText } from '../platform/texts'

/** The id of the request panel, which Ask AI on the band names in `aria-controls`. */
export const askAiPanelId = 'studio-ask-ai-panel'

const maxTextLength = 4000
const accountAiAddress = '/account?tab=ai'

type Values = { text: string; autoAccept?: boolean }

/**
 * Proposed (#3926): the second part of the Ask AI panel, shared by both states: how to connect an outside MCP client
 * using its own subscription.
 */
function OwnAppPart({ mcp }: { mcp: string }) {
  const t = useText()
  return (
    <SectionPart
      testName="ask-ai-own-app"
      heading={{ title: t('shell.studio.askAi.ownApp'), line: t('shell.studio.askAi.ownApp.help') }}
    >
      <Typography.Text code copyable data-testid="studio-mcp-address">
        {mcp}
      </Typography.Text>
    </SectionPart>
  )
}

/**
 * Proposed (#3926): shown in place of the request form when the signed-in author has no AI connection configured yet.
 * Links straight to `/account?tab=ai`.
 */
function ConnectAiPart() {
  const t = useText()
  const goAi = useLinkClickHandler(accountAiAddress)
  return (
    <SectionPart
      testName="ask-ai-connect"
      heading={{ title: t('shell.studio.askAi.connectTitle'), line: t('shell.studio.askAi.connectLine') }}
    >
      <AxisButton
        role="main"
        data-testid="studio-ask-ai-setup"
        href={accountAiAddress}
        onClick={(event) => goAi(event as never)}
      >
        {t('shell.studio.askAi.setup')}
      </AxisButton>
    </SectionPart>
  )
}

/**
 * The request panel of the open application, drawn in `SidePanel`, see
 * docs/reference/ai-authoring-in-studio.md#the-request-panel. Proposed (#3926): loads `GET /api/studio/ai` first. When
 * the author has no AI connection yet, the panel shows two parts instead of the form: setting up an AI connection on
 * `/account?tab=ai` and using an outside MCP app. Otherwise the author writes a request of up to 4,000 characters and
 * sends it. The check box "Accept when checks and review pass" shows only when the application's auto-accept setting is
 * on, which `fetchStudioSettings` reads, and a failed read hides it. After a send, the field is empty, the panel stays
 * open and the main area opens the request's address, `/studio?app=<application>&view=requests&request=<id>`. `onClose`
 * runs from the close button.
 */
export function StudioAskAi({ application, onClose }: { application: string; onClose: () => void }) {
  const t = useText()
  const navigate = useNavigate()
  const { lost } = useStudioConnection()
  const [form] = Form.useForm<Values>()
  const [ai, setAi] = useState<StudioAiStatus | 'failed'>()
  const [autoAcceptOn, setAutoAcceptOn] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendFailed, setSendFailed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    fetchStudioAi(controller.signal).then(
      (status) => {
        if (!controller.signal.aborted) {
          setAi(status)
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          if (error instanceof ServerUnreachableError) {
            lost()
          } else {
            console.warn('Loading the AI status failed', error)
            setAi('failed')
          }
        }
      },
    )
    fetchStudioSettings(application, controller.signal).then(
      (settings) => setAutoAcceptOn(settings.autoAccept === true),
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn(`Loading the settings of '${application}' failed`, error)
        }
      },
    )
    return () => controller.abort()
  }, [application, lost])

  async function send(values: Values) {
    setSending(true)
    setSendFailed(false)
    try {
      const sent = await sendAuthoringRequest(application, {
        text: values.text.trim(),
        autoAccept: autoAcceptOn && values.autoAccept === true,
      })
      form.resetFields()
      navigate(studioRequestAddress(application, sent.id))
    } catch (error) {
      if (error instanceof ServerUnreachableError) {
        lost()
      } else {
        console.warn(`Sending the authoring request for '${application}' failed`, error)
        setSendFailed(true)
      }
    } finally {
      setSending(false)
    }
  }

  const loaded = ai && ai !== 'failed' ? ai : undefined
  const mcpAddress = loaded?.mcp || `${window.location.origin}/mcp`

  return (
    <SidePanel
      id={askAiPanelId}
      testId="studio-ask-ai-panel"
      closeTestId="studio-ask-ai-close"
      closeNameKey="shell.studio.askAi.close"
      title={t('shell.studio.askAi.title')}
      onClose={onClose}
    >
      <PartBoundary>
        <SectionParts>
          {ai === undefined && (
            <SectionPart testName="ask-ai-loading" busy>
              <Typography.Text>{t('shell.studio.askAi.loading')}</Typography.Text>
            </SectionPart>
          )}
          {ai === 'failed' && (
            <SectionPart
              testName="ask-ai-failed"
              message={
                <AxisAlert
                  data-testid="studio-ask-ai-load-error"
                  kind="error"
                  message={t('shell.studio.askAi.loadFailed')}
                />
              }
            >
              {null}
            </SectionPart>
          )}
          {loaded && !loaded.connected && <ConnectAiPart />}
          {loaded && loaded.connected && (
            <SectionPart testName="ask-ai-form">
              <AxisForm
                form={form}
                onFinish={send}
                message={
                  sendFailed && (
                    <AxisAlert
                      data-testid="studio-ask-ai-error"
                      kind="error"
                      message={t('shell.studio.askAi.sendFailed')}
                    />
                  )
                }
              >
                <AxisField
                  name="text"
                  label={t('shell.studio.askAi.text')}
                  help={t('shell.studio.askAi.text.help')}
                  requiredMessage={t('shell.studio.askAi.text.required')}
                  rules={[{ max: maxTextLength, message: t('shell.studio.askAi.text.tooLong') }]}
                >
                  <Input.TextArea rows={6} />
                </AxisField>
                {autoAcceptOn && (
                  <AxisCheckboxField
                    name="autoAccept"
                    label={t('shell.studio.askAi.autoAccept')}
                    help={t('shell.studio.askAi.autoAccept.help')}
                  />
                )}
                <div>
                  <AxisButton role="main" htmlType="submit" data-testid="studio-ask-ai-send" loading={sending}>
                    {t('shell.studio.askAi.send')}
                  </AxisButton>
                </div>
              </AxisForm>
            </SectionPart>
          )}
          {ai !== undefined && <OwnAppPart mcp={mcpAddress} />}
        </SectionParts>
      </PartBoundary>
    </SidePanel>
  )
}
