import { Flex, Form, Input, Typography } from 'antd'
import { AxisForm } from '../platform/AxisForm'
import { useEffect, useState } from 'react'
import { useLinkClickHandler, useNavigate } from 'react-router'
import { AxisAlert } from '../platform/AxisAlert'
import { SidePanel } from '../platform/SidePanel'
import { AxisButton } from '../platform/AxisButton'
import { AxisCheckboxField } from '../platform/AxisCheckboxField'
import { AxisField } from '../platform/AxisField'
import { CopyIconButton } from '../platform/CopyableId'
import { SectionPart, SectionParts } from '../platform/SectionParts'
import { studioRequestAddress } from '../platform/studioAddress'
import {
  fetchStudioAi,
  fetchStudioSettings,
  sendAuthoringRequest,
  ServerUnreachableError,
  type StudioAi,
} from '../platform/studio'
import { useStudioConnection } from '../platform/studioConnection'
import { useText } from '../platform/texts'

/** The id of the request panel, which Ask AI on the band names in `aria-controls`. */
export const askAiPanelId = 'studio-ask-ai-panel'

const maxTextLength = 4000

type Values = { text: string; autoAccept?: boolean }

/** The address of Account's AI tab, where the author adds an AI connection. */
const aiTabAddress = '/account?tab=ai'

/**
 * The request panel of the open application, drawn in `SidePanel`, see
 * docs/reference/ai-authoring-in-studio.md#the-request-panel. It reads `fetchStudioAi` when it opens and draws nothing
 * but an empty busy body while that loads. While `connected` is false it shows two parts in place of the request form:
 * "AI connection", whose "Set up AI…" button links to Account's AI tab, and "External AI app". With `connected` true, or
 * when the read failed, it shows the request form and then "External AI app", so a failed read never locks out a
 * connected author, and the send route still enforces the rule.
 * The author writes a request of up to 4,000 characters and sends it. The check box "Accept when checks and review pass"
 * shows only when the application's auto-accept setting is on, which `fetchStudioSettings` reads, and a failed read hides
 * it. Send posts the trimmed text and the check box's value. After a send, the field is empty, the panel stays open and
 * the main area opens the request's address, `/studio?app=<application>&view=requests&request=<id>`. An empty request is
 * refused on click, with a message under the field. A failed send shows one error message above the form, and a server
 * that does not answer starts the reconnect. The panel has no list of requests and no count. "External AI app" shows the
 * MCP address that the server built with a copy button, and none when the read failed, see
 * docs/reference/ai-authoring-in-studio.md#connected-apps. `onClose` runs from the close button.
 */
export function StudioAskAi({ application, onClose }: { application: string; onClose: () => void }) {
  const t = useText()
  const navigate = useNavigate()
  const { lost } = useStudioConnection()
  const [form] = Form.useForm<Values>()
  const [autoAcceptOn, setAutoAcceptOn] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendFailed, setSendFailed] = useState(false)
  const [ai, setAi] = useState<StudioAi | 'loading' | 'failed'>('loading')
  const goToAiTab = useLinkClickHandler(aiTabAddress)

  useEffect(() => {
    const controller = new AbortController()
    fetchStudioAi(controller.signal).then(setAi, (error: unknown) => {
      if (!controller.signal.aborted) {
        console.warn('Loading the AI status failed', error)
        setAi('failed')
      }
    })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    fetchStudioSettings(application, controller.signal).then(
      (settings) => setAutoAcceptOn(settings.autoAccept === true),
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn(`Loading the settings of '${application}' failed`, error)
        }
      },
    )
    return () => controller.abort()
  }, [application])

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

  return (
    <SidePanel
      id={askAiPanelId}
      testId="studio-ask-ai-panel"
      closeTestId="studio-ask-ai-close"
      closeNameKey="shell.studio.askAi.close"
      title={t('shell.studio.askAi.title')}
      onClose={onClose}
    >
      {ai === 'loading' ? (
        <div aria-busy="true" />
      ) : ai !== 'failed' && !ai.connected ? (
        <SectionParts>
          <SectionPart
            testId="studio-ask-ai-connection"
            heading={{ title: t('shell.studio.askAi.connection'), line: t('shell.studio.askAi.connection.help') }}
          >
            <div>
              <AxisButton
                role="main"
                href={aiTabAddress}
                onClick={(event) => goToAiTab(event as never)}
                data-testid="studio-ask-ai-set-up"
              >
                {t('shell.studio.askAi.setUp')}
              </AxisButton>
            </div>
          </SectionPart>
          <OwnAppPart mcp={ai.mcp} />
        </SectionParts>
      ) : (
        <SectionParts>
          <SectionPart testId="studio-ask-ai-form">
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
          <OwnAppPart mcp={ai === 'failed' ? null : ai.mcp} />
        </SectionParts>
      )}
    </SidePanel>
  )
}

/**
 * The "External AI app" part: what an MCP app is, and the address the server built for the page's host with a copy button,
 * see docs/reference/ai-authoring-in-studio.md#connected-apps. With no address, because the status could not be read, it has
 * the line alone, since the browser never makes an address up.
 */
function OwnAppPart({ mcp }: { mcp: string | null }) {
  const t = useText()
  return (
    <SectionPart
      testId="studio-ask-ai-own-app"
      heading={{ title: t('shell.studio.askAi.ownApp'), line: t('shell.studio.askAi.ownApp.help') }}
    >
      {mcp !== null && (
        <Flex component="span" align="center" gap="small">
          <Typography.Text code data-testid="studio-mcp-address">
            {mcp}
          </Typography.Text>
          <CopyIconButton value={mcp} />
        </Flex>
      )}
    </SectionPart>
  )
}
