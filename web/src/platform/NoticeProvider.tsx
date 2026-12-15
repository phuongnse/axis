import { message } from 'antd'
import type { ReactNode } from 'react'
import { NoticeContext } from './noticeContext'

/**
 * The one holder of the shell's notices, see docs/reference/actions-and-controls.md#messages. It sits above the routes, so a
 * notice outlives a move to another page, such as "Saved." after a site's form goes back to the table. `useNotice` reads it.
 */
export function NoticeProvider({ children }: { children: ReactNode }): ReactNode {
  const [notice, holder] = message.useMessage()
  return (
    <NoticeContext.Provider value={notice}>
      {holder}
      {children}
    </NoticeContext.Provider>
  )
}
