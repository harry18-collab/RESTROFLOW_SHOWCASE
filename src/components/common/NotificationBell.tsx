/**
 * NotificationBell + NotificationPanel
 *
 * Renders in the PortalFrame topbar. Shows an unread count badge on the bell,
 * and opens an inline dropdown panel listing per-portal notifications.
 */
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, BellRing, Check, CheckCheck, ChevronRight, Trash2, X } from 'lucide-react'
import { useNotifications } from '../../context/NotificationContext'
import type { AppNotification, NotificationLevel } from '../../context/NotificationContext'
import { playChime, requestSystemNotifications, showSystemNotification, systemNotificationState } from '../../utils/alerts'
import type { SystemNotificationState } from '../../utils/alerts'

// ─── Level → visual mapping ──────────────────────────────────────────────────

function levelClass(level: NotificationLevel): string {
  switch (level) {
    case 'success': return 'nf-level-success'
    case 'warning': return 'nf-level-warning'
    case 'error':   return 'nf-level-error'
    default:        return 'nf-level-info'
  }
}

function levelDot(level: NotificationLevel): string {
  switch (level) {
    case 'success': return 'nf-dot-success'
    case 'warning': return 'nf-dot-warning'
    case 'error':   return 'nf-dot-error'
    default:        return 'nf-dot-info'
  }
}

// ─── Relative timestamp ───────────────────────────────────────────────────────

function relativeTime(isoTs: string): string {
  const diff = Math.max(0, Date.now() - new Date(isoTs).getTime())
  const seconds = Math.floor(diff / 1000)
  if (seconds < 60) return 'just now'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short' }).format(new Date(isoTs))
}

// ─── Single notification row ──────────────────────────────────────────────────

function NotificationRow({
  notification,
  onNavigate,
}: {
  notification: AppNotification
  onNavigate: (n: AppNotification) => void
}) {
  return (
    <button
      type="button"
      className={`nf-row ${notification.read ? 'nf-row-read' : 'nf-row-unread'}`}
      onClick={() => onNavigate(notification)}
      aria-label={`${notification.title}: ${notification.message}`}
    >
      <span className={`nf-dot ${levelDot(notification.level)}`} aria-hidden="true" />
      <span className="nf-row-body">
        <span className="nf-row-header">
          <strong className={`nf-row-title ${levelClass(notification.level)}`}>
            {notification.title}
          </strong>
          <span className="nf-row-time">{relativeTime(notification.timestamp)}</span>
        </span>
        <span className="nf-row-message">{notification.message}</span>
        {notification.orderId && (
          <span className="nf-row-orderid">
            {notification.orderId}
            {notification.navigateTo && <ChevronRight size={10} />}
          </span>
        )}
      </span>
    </button>
  )
}

// ─── Panel ────────────────────────────────────────────────────────────────────

function NotificationPanel({ onClose }: { onClose: () => void }) {
  const { notifications, unreadCount, markRead, markAllRead, clearNotifications } =
    useNotifications()
  const navigate = useNavigate()

  function handleNavigate(n: AppNotification) {
    markRead(n.id)
    if (n.navigateTo) navigate(n.navigateTo)
    onClose()
  }

  return (
    <div className="nf-panel" role="dialog" aria-label="Notifications">
      {/* Header */}
      <div className="nf-panel-header">
        <div className="nf-panel-title">
          <BellRing size={14} />
          <strong>Notifications</strong>
          {unreadCount > 0 && (
            <span className="nf-unread-badge" aria-label={`${unreadCount} unread`}>
              {unreadCount}
            </span>
          )}
        </div>
        <div className="nf-panel-actions">
          {unreadCount > 0 && (
            <button
              type="button"
              className="nf-action-btn"
              onClick={markAllRead}
              title="Mark all as read"
              aria-label="Mark all notifications as read"
            >
              <CheckCheck size={13} />
            </button>
          )}
          {notifications.length > 0 && (
            <button
              type="button"
              className="nf-action-btn nf-action-danger"
              onClick={clearNotifications}
              title="Clear all"
              aria-label="Clear all notifications"
            >
              <Trash2 size={13} />
            </button>
          )}
          <button
            type="button"
            className="nf-action-btn"
            onClick={onClose}
            aria-label="Close notifications"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <SystemAlertsToggle />

      {/* Body */}
      <div className="nf-panel-body" role="list">
        {notifications.length === 0 ? (
          <div className="nf-empty">
            <Bell size={22} />
            <strong>All caught up</strong>
            <span>New orders and status changes appear here automatically.</span>
          </div>
        ) : (
          <>
            {unreadCount > 0 && (
              <div className="nf-section-label">
                UNREAD · {unreadCount}
              </div>
            )}
            {notifications
              .slice()
              .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
              .map((n) => (
                <div key={n.id} role="listitem">
                  <NotificationRow notification={n} onNavigate={handleNavigate} />
                  {!n.read && (
                    <button
                      type="button"
                      className="nf-mark-read-btn"
                      onClick={() => markRead(n.id)}
                      aria-label={`Mark "${n.title}" as read`}
                    >
                      <Check size={10} /> mark read
                    </button>
                  )}
                </div>
              ))}
          </>
        )}
      </div>
    </div>
  )
}

// ─── Desktop alerts opt-in ───────────────────────────────────────────────────

function SystemAlertsToggle() {
  const [state, setState] = useState<SystemNotificationState>(() => systemNotificationState())
  if (state === 'unsupported') return null
  const text =
    state === 'granted' ? 'Desktop alerts are on. New orders alert you even when this tab is in the background.'
    : state === 'denied' ? 'Desktop alerts are blocked. Allow notifications for this site in your browser settings.'
    : 'Get an alert for new orders even when this tab is in the background.'
  return (
    <div className="nf-section-label" style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'space-between', textTransform: 'none', letterSpacing: 0 }}>
      <span>{text}</span>
      {state === 'default' && (
        <button
          type="button"
          className="nf-action-btn"
          style={{ width: 'auto', padding: '0 8px', whiteSpace: 'nowrap' }}
          onClick={async () => {
            const result = await requestSystemNotifications()
            setState(result)
            if (result === 'granted') {
              playChime()
              showSystemNotification('Desktop alerts enabled', 'You will be alerted about new orders.', { evenIfVisible: true })
            }
          }}
        >
          Enable
        </button>
      )}
    </div>
  )
}

// ─── Bell button (topbar entry point) ────────────────────────────────────────

export function NotificationBell() {
  const { unreadCount } = useNotifications()
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  // Close when clicking outside
  useEffect(() => {
    if (!open) return
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [open])

  // Close on Escape
  useEffect(() => {
    if (!open) return
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [open])

  return (
    <div className="nf-bell-wrap" ref={containerRef}>
      <button
        type="button"
        className={`nf-bell-btn ${open ? 'nf-bell-active' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-label={
          unreadCount > 0
            ? `Notifications – ${unreadCount} unread`
            : 'Notifications'
        }
        aria-expanded={open}
        aria-haspopup="dialog"
      >
        {unreadCount > 0 ? <BellRing size={16} /> : <Bell size={16} />}
        {unreadCount > 0 && (
          <span className="nf-bell-count" aria-hidden="true">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>
      {open && <NotificationPanel onClose={() => setOpen(false)} />}
    </div>
  )
}
