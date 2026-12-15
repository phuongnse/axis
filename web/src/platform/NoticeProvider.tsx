import { message } from 'antd'
import type { ReactNode } from 'react'
import { NoticeContext } from './savedNotice'

/**
 * Provides one route-persistent `MessageInstance` so transient notices (such as `"Saved."`) remain visible when a save
 * navigates to another route, see docs/reference/actions-and-controls.md#messages.
 *
 * Proposed (#4253): mounted above `<PlatformRoutes />` in `PlatformRoot` and `ShellPreview`.
 */
export function NoticeProvider({ children }: { children: ReactNode }): ReactNode {
  const [messageApi, messageHolder] = message.useMessage()
  return (
    <NoticeContext.Provider value={messageApi}>
      {messageHolder}
      {children}
    </NoticeContext.Provider>
  )
}
