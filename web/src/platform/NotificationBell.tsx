import { BellOutlined } from '@ant-design/icons'
import { Badge, ConfigProvider, Flex, Pagination, Popover, Segmented, Typography } from 'antd'
import { useCallback, useContext, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { Announcement } from './Announcement'
import { AxisAlert } from './AxisAlert'
import { AxisButton } from './AxisButton'
import { RowActions } from './AxisTable'
import { CountBadge } from './CountBadge'
import { EmptyState } from './EmptyState'
import { EventTime } from './EventTime'
import { fillText } from './fillText'
import { formatValue } from './formatValue'
import {
  clearAllNotifications,
  clearNotification,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  notificationAddress,
  type NotificationFilter,
  type NotificationItem,
  type NotificationPage,
} from './notifications'
import { paginationItems } from './pagination'
import { scrollArea } from './scrollArea'
import { PartBoundary } from './SectionParts'
import { StatusTag } from './StatusTag'
import { useText } from './texts'
import { useDesignTokens } from './themeMode'
import { visuallyHidden } from './visuallyHidden'

const pageSize = 10

interface NotificationBellProps {
  /** The address of the application's notification routes. */
  path: string
  /** The path of the site, which a notification's page opens in. */
  sitePath: string
}

/** The text key of the sentence for an empty list under each filter, which is true for that filter. */
const emptyKeys: Record<NotificationFilter, string> = {
  all: 'shell.notifications.empty',
  unread: 'shell.notifications.emptyUnread',
  needsAction: 'shell.notifications.emptyNeedsAction',
}

/**
 * The notification bell in the header of an application site, and of the platform site for every signed-in person.
 * It is an icon button with the signed-in user's unread count, drawn by `CountBadge`, and it opens a popover with
 * the notifications, newest first, 10 to a page. The popover has the filters All, Unread and Needs action, and the
 * buttons Mark all read and Clear all. A row opens its page, if it has one, and marks the notification read. Each row
 * shows how long ago it arrived through `EventTime`, and has its own Clear button. See
 * docs/reference/notifications.md#the-bell. The count reloads when the bell mounts, on every navigation, when the
 * popover opens and after any mark read or clear. The bell renders nothing until the first load succeeds, and after a
 * failed load while the popover is closed. It never shows the sign-in prompt.
 */
export function NotificationBell({ path, sitePath }: NotificationBellProps) {
  const t = useText()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { spacing, size } = useDesignTokens()
  const [data, setData] = useState<NotificationPage | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState<NotificationFilter>('all')
  const [markFailed, setMarkFailed] = useState(false)
  const [clearFailed, setClearFailed] = useState(false)
  const request = useRef<AbortController | null>(null)
  // The filter a load asks for, kept in a ref so a reload on navigation keeps the chosen filter.
  const filterRef = useRef<NotificationFilter>('all')
  const bell = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const ids = useId()

  // A newer load drops the answer of an older one.
  const load = useCallback(
    (page: number, chosen: NotificationFilter = filterRef.current) => {
      request.current?.abort()
      const controller = new AbortController()
      request.current = controller
      return fetchNotifications(path, page, pageSize, chosen, controller.signal).then(
        (loaded) => {
          setData(loaded)
          setFailed(false)
        },
        (error: unknown) => {
          if (!controller.signal.aborted) {
            console.warn('Loading the notifications failed', error)
            setFailed(true)
          }
        },
      )
    },
    [path],
  )

  useEffect(() => {
    void load(1)
    return () => request.current?.abort()
  }, [load, pathname])

  if (data === null || (failed && !open)) {
    return null
  }

  const unread = data.unreadCount
  const label = t('shell.notifications.label')
  const named = unread > 0 ? fillText(t('shell.notifications.named'), { count: unread }) : label

  function chooseFilter(next: NotificationFilter) {
    filterRef.current = next
    setFilter(next)
    void load(1, next)
  }

  function openPanel() {
    setMarkFailed(false)
    setClearFailed(false)
    filterRef.current = 'all'
    setFilter('all')
    setOpen(true)
    void load(1, 'all')
  }

  /** Puts the focus on the chosen filter, which is where a keyboard user starts in the popover. */
  function focusFilter() {
    dialog.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.focus()
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation()
      setOpen(false)
      bell.current?.focus()
    }
  }

  async function openRow(item: NotificationItem) {
    setMarkFailed(false)
    setClearFailed(false)
    let marked = true
    try {
      await markNotificationRead(path, item.id)
    } catch (error) {
      console.warn('Marking the notification read failed', error)
      marked = false
    }
    // The user asked to open the page, so a failed read does not stop them.
    if (item.open) {
      setOpen(false)
      navigate(notificationAddress(sitePath, item.open))
    } else if (!marked) {
      setMarkFailed(true)
    }
    await load(data?.page ?? 1)
  }

  async function markAllRead() {
    setMarkFailed(false)
    setClearFailed(false)
    try {
      await markAllNotificationsRead(path)
    } catch (error) {
      console.warn('Marking the notifications read failed', error)
      setMarkFailed(true)
    }
    await load(data?.page ?? 1)
  }

  /** Runs a clear, then reloads the current page, or the one before it when the clear emptied it. */
  async function clearThen(clear: () => Promise<void>) {
    setMarkFailed(false)
    setClearFailed(false)
    try {
      await clear()
    } catch (error) {
      console.warn('Clearing the notifications failed', error)
      setClearFailed(true)
    }
    const current = data?.page ?? 1
    const itemsOnPage = data?.items.length ?? 0
    const emptied = itemsOnPage === 1 && current > 1
    await load(emptied ? current - 1 : current)
  }

  const clearRow = (item: NotificationItem) => clearThen(() => clearNotification(path, item.id))
  const clearAll = () => clearThen(() => clearAllNotifications(path))

  const options = [
    { value: 'all', label: t('shell.notifications.filterAll') },
    { value: 'unread', label: t('shell.notifications.filterUnread') },
    { value: 'needsAction', label: t('shell.notifications.needsAction') },
  ] satisfies { value: NotificationFilter; label: string }[]

  const content = (
    <div
      ref={dialog}
      role="dialog"
      aria-label={label}
      onKeyDown={onKeyDown}
      style={{ width: size.dialog.small, maxWidth: '100%' }}
    >
      <PartBoundary>
        <Flex vertical gap={spacing.md}>
          {failed && <AxisAlert kind="error" message={t('shell.notifications.loadFailed')} />}
          {markFailed && <AxisAlert kind="error" message={t('shell.notifications.markFailed')} />}
          {clearFailed && <AxisAlert kind="error" message={t('shell.notifications.clearFailed')} />}
          <Segmented
            block
            aria-label={label}
            value={filter}
            options={options}
            onChange={(next) => chooseFilter(next as NotificationFilter)}
          />
          <Flex gap={spacing.sm} wrap>
            <AxisButton role="secondary" disabled={unread === 0} onClick={markAllRead}>
              {t('shell.notifications.markAllRead')}
            </AxisButton>
            <AxisButton role="secondary" disabled={data.items.length === 0} onClick={clearAll}>
              {t('shell.notifications.clearAll')}
            </AxisButton>
          </Flex>
          {data.items.length === 0 ? (
            !failed && <EmptyState text={t(emptyKeys[filter])} />
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: '50vh', ...scrollArea }}>
              {data.items.map((item) => (
                <NotificationRow
                  key={item.id}
                  item={item}
                  rowId={`${ids}-${item.id}`}
                  onOpen={() => void openRow(item)}
                  onClear={() => void clearRow(item)}
                />
              ))}
            </ul>
          )}
          {data.totalCount > pageSize && (
            <Pagination
              current={data.page}
              pageSize={pageSize}
              total={data.totalCount}
              showSizeChanger={false}
              hideOnSinglePage
              itemRender={paginationItems(data.page, t)}
              onChange={(next) => void load(next)}
            />
          )}
        </Flex>
      </PartBoundary>
    </div>
  )

  return (
    <>
      <Popover
        open={open}
        trigger="click"
        placement="bottomRight"
        destroyOnHidden
        arrow={false}
        content={content}
        afterOpenChange={(visible) => visible && focusFilter()}
        onOpenChange={(next) => (next ? openPanel() : setOpen(false))}
      >
        <AxisButton
          ref={bell}
          role="subtle"
          icon={
            <CountBadge count={unread} offset={[2, -2]}>
              <BellOutlined />
            </CountBadge>
          }
          nameKey={unread > 0 ? 'shell.notifications.named' : 'shell.notifications.label'}
          nameValues={{ count: String(unread) }}
          aria-haspopup="dialog"
        />
      </Popover>
      <Announcement>{named}</Announcement>
    </>
  )
}

/**
 * One notification of the popover: a button that opens it, with its own Clear beside it. A screen reader names the
 * button by its subject and describes it by "Unread" and "Needs action" when they apply, then the body and the exact date
 * and time. A row that needs action, an `action` notification not yet done, also shows a Needs action tag.
 */
function NotificationRow({
  item,
  rowId,
  onOpen,
  onClear,
}: {
  item: NotificationItem
  rowId: string
  onOpen: () => void
  onClear: () => void
}) {
  const t = useText()
  const { colour, spacing, radius } = useDesignTokens()
  const locale = useContext(ConfigProvider.ConfigContext).locale?.locale ?? 'en'
  const needsAction = item.kind === 'action' && !item.done
  const exact = formatValue({ name: 'time', type: 'date-time' }, item.createdAt, {}, { locale, text: t })
  const subjectId = `${rowId}-subject`
  const bodyId = `${rowId}-body`
  const unreadId = `${rowId}-unread`
  const needsId = `${rowId}-needs`
  const exactId = `${rowId}-exact`
  const described = [!item.read && unreadId, needsAction && needsId, bodyId, exactId].filter(Boolean).join(' ')
  return (
    <li style={{ borderBottom: `1px solid ${colour.borderSubtle}` }}>
      <Flex align="flex-start" gap={spacing.xs}>
        <button
          type="button"
          aria-labelledby={subjectId}
          aria-describedby={described}
          onClick={onOpen}
          style={{
            display: 'block',
            flex: 1,
            minWidth: 0,
            padding: spacing.sm,
            border: 0,
            borderRadius: radius.base,
            background: 'transparent',
            color: colour.text,
            font: 'inherit',
            textAlign: 'start',
            cursor: 'pointer',
          }}
        >
          <Flex gap={spacing.xs} align="center" wrap>
            {!item.read && <Badge status="processing" />}
            <Typography.Text strong id={subjectId}>
              {item.subject}
            </Typography.Text>
            {needsAction && <StatusTag tone="attention">{t('shell.notifications.needsAction')}</StatusTag>}
          </Flex>
          <div id={bodyId}>{item.body}</div>
          <Typography.Text type="secondary">
            <EventTime value={item.createdAt} />
          </Typography.Text>
          {!item.read && (
            <span id={unreadId} style={visuallyHidden}>
              {t('shell.notifications.unreadItem')}
            </span>
          )}
          {needsAction && (
            <span id={needsId} style={visuallyHidden}>
              {t('shell.notifications.needsAction')}
            </span>
          )}
          <span id={exactId} style={visuallyHidden}>
            {exact}
          </span>
        </button>
        <RowActions
          actions={[{ key: 'clear', meaning: 'clear', labelKey: 'shell.notifications.clear', onClick: onClear }]}
        />
      </Flex>
    </li>
  )
}
