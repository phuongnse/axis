import type { message } from 'antd'
import { createContext, useContext } from 'react'

/** What `message.useMessage` gives to open a notice. */
export type Notice = ReturnType<typeof message.useMessage>[0]

export const NoticeContext = createContext<Notice | null>(null)

/**
 * The notice holder of the shell's one `NoticeProvider`, or `null` outside it, where a notice is not drawn, see
 * docs/reference/actions-and-controls.md#messages.
 */
export function useNotice(): Notice | null {
  return useContext(NoticeContext)
}
