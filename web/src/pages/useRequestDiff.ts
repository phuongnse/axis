import { useEffect, useState } from 'react'
import {
  type AuthoringRequest,
  type AuthoringRequestDiffEntry,
  fetchAuthoringRequestDiff,
  ServerUnreachableError,
} from '../platform/studio'
import { useStudioConnection } from '../platform/studioConnection'

const noFiles: AuthoringRequestDiffEntry[] = []

/** Every page of the request's diff, in order, or null when the request has neither a draft nor an accept. */
async function allDiffEntries(
  application: string,
  id: string,
  signal: AbortSignal,
): Promise<AuthoringRequestDiffEntry[] | null> {
  const entries: AuthoringRequestDiffEntry[] = []
  let cursor: string | null | undefined
  do {
    const page = await fetchAuthoringRequestDiff(application, id, cursor, signal)
    if (page === null) {
      return null
    }
    entries.push(...page.resources)
    cursor = page.cursor
  } while (cursor)
  return entries
}

/**
 * The files of an authoring request's diff, every page of it, or none while they load, when `request` is null, and when the
 * request has no draft and no accept. The changes are read again when the request's state or round changes or the connection
 * comes back, and until then the changes of the old read are not given. A failed read gives no files. An unreachable server
 * is reported through `useStudioConnection`. See docs/reference/ai-authoring-in-studio.md#the-diff.
 */
export function useRequestDiff(
  application: string,
  request: Pick<AuthoringRequest, 'id' | 'state' | 'round'> | null,
): AuthoringRequestDiffEntry[] {
  const { generation, lost } = useStudioConnection()
  const [loaded, setLoaded] = useState<{ key: string; files: AuthoringRequestDiffEntry[] }>()
  const id = request?.id ?? null
  const key = request === null ? null : `${application}/${request.id}/${request.state}/${request.round}/${generation}`
  useEffect(() => {
    if (key === null || id === null) {
      return
    }
    const controller = new AbortController()
    allDiffEntries(application, id, controller.signal).then(
      (entries) => {
        if (!controller.signal.aborted) {
          setLoaded({ key, files: entries ?? [] })
        }
      },
      (error: unknown) => {
        if (controller.signal.aborted) {
          return
        }
        if (error instanceof ServerUnreachableError) {
          lost()
          return
        }
        console.warn(`Loading the changes of the authoring request '${id}' of '${application}' failed`, error)
        setLoaded({ key, files: [] })
      },
    )
    return () => controller.abort()
  }, [key, application, id, lost])
  return key !== null && loaded?.key === key ? loaded.files : noFiles
}
