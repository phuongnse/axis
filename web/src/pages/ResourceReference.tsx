import { Typography } from 'antd'
import { type ReactNode, useContext } from 'react'
import { Link, useLocation } from 'react-router'
import { resourceTitle, type StudioResourceItem } from '../platform/studio'
import { kindSingular } from '../platform/studioKinds'
import { useText } from '../platform/texts'
import { useDesignTokens } from '../platform/themeMode'
import { PlatformContext } from './context'
import { type DraftResources, DraftResourcesContext } from './draftResourcesContext'
import { FileAtLine } from './FileAtLine'

/**
 * A pointer to a resource, named as people read it: its title, with its kind muted after it, inline with the words before
 * it. The title is a real link to `href` when one is given, which opens in a new tab with Ctrl+click and can be copied, and
 * plain text otherwise. Without a `resource` Studio cannot name the thing, so the pointer is its `file`, drawn by
 * {@link FileAtLine} as muted text, and it opens nothing.
 *
 * Given the resource's `id`, a pointer under a `DraftResourcesContext` that holds an added entry with that id is a resource
 * only a request's draft adds. It is named by the diff's label and kind, and it ignores `href`. It is a link to the entry's
 * block in the page, the page's address with the block's anchor as its hash. A plain click opens the block and scrolls to it,
 * as the context's `open` does, and Ctrl+click and a copied address open the page at the block. See
 * docs/reference/actions-and-controls.md#opening-things and the which-widget row of
 * docs/reference/shared-widgets.md#which-widget.
 */
export function ResourceReference({
  file,
  resource,
  href,
  id,
}: {
  file: string
  resource: Pick<StudioResourceItem, 'kind' | 'name' | 'titles' | 'locale'> | undefined
  href?: string
  id?: string | null
}) {
  const t = useText()
  const locale = useContext(PlatformContext)?.current.locale ?? 'en'
  const { colour } = useDesignTokens()
  const drafts = useContext(DraftResourcesContext)
  const added = id ? drafts?.added.find((entry) => entry.id === id) : undefined
  const named =
    added === undefined
      ? resource
      : added.kind === null && resource === undefined
        ? undefined
        : { kind: added.kind ?? resource!.kind, name: added.name, titles: added.titles ?? undefined, locale: null }
  if (named === undefined) {
    return <FileAtLine file={file} />
  }
  const title = resourceTitle(named, locale, t)
  let link: ReactNode = <Typography.Text>{title}</Typography.Text>
  if (added !== undefined && drafts !== null) {
    link = <DraftLink drafts={drafts} file={added.file} title={title} />
  } else if (href) {
    link = <Link to={href}>{title}</Link>
  }
  return (
    <span>
      {link} <Typography.Text style={{ color: colour.textMuted }}>{kindSingular(named.kind, t)}</Typography.Text>
    </span>
  )
}

/** The link to a draft entry's block. It reads the address, which needs a router, so only a pointer the context holds draws it. */
function DraftLink({ drafts, file, title }: { drafts: DraftResources; file: string; title: string }) {
  const location = useLocation()
  return (
    <Link
      to={{ pathname: location.pathname, search: location.search, hash: `#${drafts.anchorOf(file)}` }}
      onClick={(event) => {
        if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          event.preventDefault()
          drafts.open(file)
        }
      }}
    >
      {title}
    </Link>
  )
}
