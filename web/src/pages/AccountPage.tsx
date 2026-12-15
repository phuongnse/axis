import { Flex, Tabs } from 'antd'
import { AxisAlert } from '../platform/AxisAlert'
import { AxisButton } from '../platform/AxisButton'
import { useCallback, useEffect, useState } from 'react'
import { accountActionUrl, reauthenticateUrl } from '../platform/api'
import { AxisTable } from '../platform/AxisTable'
import { assignLocation } from '../platform/navigation'
import { fetchOwnAuthenticators, type OwnAuthenticator, type OwnAuthenticators } from '../platform/ownAuthenticators'
import {
  endOtherSessions,
  endSession,
  fetchOwnSessions,
  type OwnSession,
  type OwnSessions,
} from '../platform/ownSessions'
import { PageLayout } from '../platform/PageLayout'
import { SectionPart, SectionParts } from '../platform/SectionParts'
import { StatusTag } from '../platform/StatusTag'
import { useText } from '../platform/texts'
import { useAddressTab } from '../platform/useAddressTab'
import { AccountAi } from './AccountAi'
import { AccountNotifications } from './AccountNotifications'
import { AccountSecrets } from './AccountSecrets'
import { usePlatform } from './context'

/** The keys of the account page's tabs in the address, Security first, see docs/reference/platform-pages.md#tabs. */
const accountTabs = ['security', 'notifications', 'secrets', 'ai'] as const

/**
 * The person's account page, titled Account, with a Security tab, which opens first, a Notifications tab, see
 * {@link AccountNotifications}, a Secrets tab, see {@link AccountSecrets}, and an AI tab, see {@link AccountAi}. The
 * open tab is kept in the address as `tab`: Security leaves it out, and an unknown `tab` opens Security, see docs/reference/platform-pages.md#tabs. On
 * Security, for an account of the tenant's realm, Change password and the
 * authenticators come first: each button sends the browser to the identity provider's own step
 * through the sign-in route, which returns here. Remove is disabled on the only authenticator. A
 * brokered user sees neither. Below come the person's live sessions, with an End button on every
 * session but the current one and a button to end all the others. When the last login is too old to
 * end sessions, the buttons are disabled and Sign in again starts a fresh login that returns here.
 * Both tables are small, so they have no view controls, and their actions, Add authenticator and End
 * all other sessions, sit on the right of their part's heading row, see docs/reference/platform-pages.md#account-page.
 */
export function AccountPage() {
  const t = useText()
  const platform = usePlatform()
  const { locale } = platform.current
  const [tab, selectTab] = useAddressTab('tab', accountTabs)
  const [sessions, setSessions] = useState<OwnSessions>()
  const [loadFailed, setLoadFailed] = useState(false)
  const [endFailed, setEndFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [authenticators, setAuthenticators] = useState<OwnAuthenticators>()
  const [authenticatorsFailed, setAuthenticatorsFailed] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    fetchOwnAuthenticators(controller.signal).then(setAuthenticators, (error: unknown) => {
      if (!controller.signal.aborted) {
        console.warn('Loading the authenticators failed', error)
        setAuthenticatorsFailed(true)
      }
    })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    fetchOwnSessions(controller.signal).then(
      (loaded) => {
        setSessions(loaded)
        setLoadFailed(false)
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          console.warn('Loading the sessions failed', error)
          setLoadFailed(true)
        }
      },
    )
    return () => controller.abort()
  }, [reload])

  // A 403 means the 5-minute window closed, so the fresh list shows Sign in again.
  const end = useCallback((request: () => Promise<number>) => {
    setEndFailed(false)
    request().then(
      (status) => {
        setEndFailed(status !== 204 && status !== 403)
        if (status === 204 || status === 403) {
          setReload((count) => count + 1)
        }
      },
      (error: unknown) => {
        console.warn('Ending the session failed', error)
        setEndFailed(true)
      },
    )
  }, [])

  const endAllowed = sessions?.endAllowed ?? false
  const time = (value: string) => new Date(value).toLocaleString(locale)

  return (
    <PageLayout title={t('shell.account.title')} band>
      <Tabs
        activeKey={tab}
        onChange={selectTab}
        items={[
          {
            key: 'security',
            label: t('shell.account.tabs.security'),
            children: (
              <>
                {authenticatorsFailed && (
                  <AxisAlert
                    data-testid="authenticators-error"
                    kind="error"
                    message={t('shell.account.authenticators.loadFailed')}
                  />
                )}
                <SectionParts>
                  {authenticators?.account && (
                    <SectionPart
                      testName="password"
                      heading={{ title: t('shell.account.password.title'), line: t('shell.account.password.line') }}
                    >
                      <Flex vertical gap="small" align="flex-start">
                        <AxisButton
                          role="secondary"
                          onClick={() => assignLocation(accountActionUrl('/account', 'UPDATE_PASSWORD'))}
                        >
                          {t('shell.account.password.change')}
                        </AxisButton>
                      </Flex>
                    </SectionPart>
                  )}
                  {authenticators?.account && (
                    <SectionPart
                      testName="authenticators"
                      heading={{
                        title: t('shell.account.authenticators.title'),
                        line: t('shell.account.authenticators.line'),
                      }}
                      action={
                        <AxisButton
                          role="main"
                          onClick={() => assignLocation(accountActionUrl('/account', 'CONFIGURE_TOTP'))}
                        >
                          {t('shell.account.authenticators.add')}
                        </AxisButton>
                      }
                    >
                      <AxisTable<OwnAuthenticator>
                        rowKey={(authenticator) => authenticator.id}
                        dataSource={authenticators.authenticators}
                        emptyText={t('shell.account.authenticators.empty')}
                        columns={[
                          {
                            key: 'label',
                            kind: 'freeText',
                            title: t('shell.account.authenticators.name'),
                            render: (_value, authenticator) =>
                              authenticator.label ?? t('shell.account.authenticators.unnamed'),
                          },
                          {
                            key: 'createdAt',
                            kind: 'fixed',
                            title: t('shell.account.authenticators.addedAt'),
                            render: (_value, authenticator) =>
                              authenticator.createdAt ? time(authenticator.createdAt) : null,
                          },
                        ]}
                        rowActions={{
                          configured: 1,
                          actions: (authenticator) => [
                            {
                              key: 'remove',
                              labelKey: 'shell.account.authenticators.remove',
                              meaning: 'remove',
                              disabled: authenticators.authenticators.length <= 1,
                              onClick: () =>
                                assignLocation(accountActionUrl('/account', `delete_credential:${authenticator.id}`)),
                            },
                          ],
                        }}
                      />
                    </SectionPart>
                  )}
                  <SectionPart
                    testName="sessions"
                    heading={{ title: t('shell.account.sessions.heading'), line: t('shell.account.sessions.line') }}
                    action={
                      sessions && (
                        <AxisButton
                          role="secondary"
                          destructive
                          disabled={!endAllowed || sessions.sessions.every((session) => session.current)}
                          onClick={() => end(endOtherSessions)}
                        >
                          {t('shell.account.sessions.endOthers')}
                        </AxisButton>
                      )
                    }
                    message={
                      <>
                        {loadFailed && (
                          <AxisAlert
                            data-testid="sessions-error"
                            kind="error"
                            message={t('shell.account.sessions.loadFailed')}
                          />
                        )}
                        {endFailed && (
                          <AxisAlert
                            data-testid="sessions-end-error"
                            kind="error"
                            message={t('shell.account.sessions.endFailed')}
                          />
                        )}
                        {sessions && !sessions.endAllowed && (
                          <AxisAlert
                            data-testid="sessions-reauthenticate"
                            kind="info"
                            message={t('shell.account.sessions.reauthenticate')}
                            action={
                              <AxisButton
                                role="secondary"
                                size="small"
                                onClick={() => assignLocation(reauthenticateUrl('/account'))}
                              >
                                {t('shell.account.sessions.signInAgain')}
                              </AxisButton>
                            }
                          />
                        )}
                      </>
                    }
                  >
                    <Flex vertical gap="small">
                      {sessions && (
                        <AxisTable<OwnSession>
                          rowKey={(session) => session.id}
                          dataSource={sessions.sessions}
                          emptyText={t('shell.account.sessions.empty')}
                          columns={[
                            {
                              key: 'signedInAt',
                              kind: 'fixed',
                              title: t('shell.account.sessions.signedInAt'),
                              render: (_value, session) => (
                                <Flex gap="small" align="center">
                                  {time(session.signedInAt)}
                                  {session.current && (
                                    <StatusTag tone="neutral">{t('shell.account.sessions.current')}</StatusTag>
                                  )}
                                </Flex>
                              ),
                            },
                            {
                              key: 'lastRequestAt',
                              kind: 'fixed',
                              title: t('shell.account.sessions.lastRequestAt'),
                              render: (_value, session) => time(session.lastRequestAt),
                            },
                          ]}
                          rowActions={{
                            configured: 1,
                            actions: (session) =>
                              session.current
                                ? null
                                : [
                                    {
                                      key: 'end',
                                      labelKey: 'shell.account.sessions.end',
                                      meaning: 'end',
                                      disabled: !endAllowed,
                                      onClick: () => end(() => endSession(session.id)),
                                    },
                                  ],
                          }}
                        />
                      )}
                    </Flex>
                  </SectionPart>
                </SectionParts>
              </>
            ),
          },
          { key: 'notifications', label: t('shell.account.tabs.notifications'), children: <AccountNotifications /> },
          { key: 'secrets', label: t('shell.account.tabs.secrets'), children: <AccountSecrets /> },
          { key: 'ai', label: t('shell.account.tabs.ai'), children: <AccountAi /> },
        ]}
      />
    </PageLayout>
  )
}
