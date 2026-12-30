/**
 * ToastContainer
 *
 * Renders auto-dismissing toast notifications anchored to the bottom-right of
 * the viewport. At most 3 toasts are visible simultaneously (oldest is hidden).
 * Each toast is dismissed automatically after 4 s (timer managed in context)
 * or immediately on the × button.
 */
import { X } from 'lucide-react'
import { useNotifications } from '../../context/NotificationContext'
import type { AppNotification, NotificationLevel } from '../../context/NotificationContext'

const MAX_VISIBLE = 3

function toastIcon(level: NotificationLevel): string {
  switch (level) {
    case 'success': return '✓'
    case 'warning': return '⚠'
    case 'error':   return '✕'
    default:        return 'ℹ'
  }
}

function Toast({
  notification,
  onDismiss,
}: {
  notification: AppNotification
  onDismiss: (id: string) => void
}) {
  return (
    <div
      className={`toast-item toast-${notification.level}`}
      role="alert"
      aria-live="polite"
    >
      <span className="toast-icon" aria-hidden="true">
        {toastIcon(notification.level)}
      </span>
      <div className="toast-body">
        <strong className="toast-title">{notification.title}</strong>
        <span className="toast-message">{notification.message}</span>
      </div>
      <button
        type="button"
        className="toast-close"
        onClick={() => onDismiss(notification.id)}
        aria-label="Dismiss notification"
      >
        <X size={13} />
      </button>
    </div>
  )
}

export function ToastContainer() {
  const { toasts, dismissToast } = useNotifications()
  const visible = toasts.slice(0, MAX_VISIBLE)
  if (visible.length === 0) return null

  return (
    <div className="toast-container" aria-label="Notifications" aria-live="polite">
      {visible.map((n) => (
        <Toast key={n.id} notification={n} onDismiss={dismissToast} />
      ))}
    </div>
  )
}
