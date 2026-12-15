import { message } from 'antd'
import type { MessageInstance } from 'antd/es/message/interface'
import { createContext, useContext, type ReactNode } from 'react'

const savedNoticeKey = 'axis-saved'

/** Route-persistent `MessageInstance` provided by `NoticeProvider` above the router outlet. */
export const NoticeContext = createContext<MessageInstance | null>(null)

/**
 * Returns the shell's shared `MessageInstance`, falling back to a local `messageHolder` when a component renders
 * outside `NoticeProvider`.
 */
export function useNotice(): { messageApi: MessageInstance; messageHolder: ReactNode } {
  const shared = useContext(NoticeContext)
  const [localApi, localHolder] = message.useMessage()
  return shared ? { messageApi: shared, messageHolder: null } : { messageApi: localApi, messageHolder: localHolder }
}

/**
 * Proposed (#4253): opens a brief, non-stacking `"Saved."` toast after an explicit save succeeds, replacing static
 * footer `"Saved."` labels in Studio editors and giving immediate feedback on `SaveBar`.
 */
export function openSavedNotice(messageApi: MessageInstance, text: string): void {
  void messageApi.open({
    key: savedNoticeKey,
    type: 'success',
    content: text,
    duration: 3,
  })
}
