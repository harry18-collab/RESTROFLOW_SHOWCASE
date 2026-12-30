/**
 * NotificationContext
 *
 * In-app notification store for the Admin and Staff portals. Notifications are
 * scoped to the portal derived from the current URL (/admin/* or /staff/*).
 *
 * Order notifications are produced by OrderLiveUpdates, which polls the
 * backend order feed. Notifications live in memory for the current tab.
 *
 * Earlier versions generated notifications from a browser-only demo order
 * store and persisted them to localStorage; that stale data is cleared on load.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'

// ─── Types ───────────────────────────────────────────────────────────────────

export type NotificationLevel = 'info' | 'success' | 'warning' | 'error'
export type NotificationPortal = 'admin' | 'staff'

export interface AppNotification {
  id: string
  portal: NotificationPortal
  orderId?: string
  level: NotificationLevel
  title: string
  message: string
  timestamp: string // ISO 8601
  read: boolean
  /** Route to navigate to when the notification is clicked */
  navigateTo?: string
}

export interface NotifyInput {
  portal: NotificationPortal
  level: NotificationLevel
  title: string
  message: string
  orderId?: string
  navigateTo?: string
}

interface NotificationContextValue {
  _all: AppNotification[]
  _toastIds: Set<string>
  notify: (input: NotifyInput) => void
  dismissToast: (id: string) => void
  markRead: (id: string) => void
  markAllRead: (portal: NotificationPortal) => void
  clearNotifications: (portal: NotificationPortal) => void
}

const LEGACY_STORAGE_KEY = 'restroflow-notifications'
const MAX_KEPT = 120
const TOAST_MS = 8000

function makeId(): string {
  return `notif-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function portalFromPath(pathname: string): NotificationPortal | null {
  if (pathname.startsWith('/admin')) return 'admin'
  if (pathname.startsWith('/staff')) return 'staff'
  return null
}

// ─── Context ─────────────────────────────────────────────────────────────────

const NotificationContext = createContext<NotificationContextValue | null>(null)

export function NotificationProvider({ children }: { children: ReactNode }) {
  const [all, setAll] = useState<AppNotification[]>([])
  const [toastIds, setToastIds] = useState<Set<string>>(new Set())
  const timerRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  // Remove notifications persisted by the old demo implementation.
  useEffect(() => {
    try { localStorage.removeItem(LEGACY_STORAGE_KEY) } catch { /* ignore */ }
  }, [])

  useEffect(() => {
    const timers = timerRef.current
    return () => timers.forEach((t) => clearTimeout(t))
  }, [])

  const dismissToast = useCallback((id: string) => {
    setToastIds((prev) => { const next = new Set(prev); next.delete(id); return next })
    const t = timerRef.current.get(id)
    if (t) { clearTimeout(t); timerRef.current.delete(id) }
  }, [])

  const notify = useCallback((input: NotifyInput) => {
    const id = makeId()
    setAll((prev) => [{ ...input, id, timestamp: new Date().toISOString(), read: false }, ...prev].slice(0, MAX_KEPT))
    setToastIds((prev) => new Set(prev).add(id))
    timerRef.current.set(id, setTimeout(() => dismissToast(id), TOAST_MS))
  }, [dismissToast])

  const markRead = useCallback((id: string) => {
    setAll((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)))
  }, [])

  const markAllRead = useCallback((portal: NotificationPortal) => {
    setAll((prev) => prev.map((n) => (n.portal === portal ? { ...n, read: true } : n)))
  }, [])

  const clearNotifications = useCallback((portal: NotificationPortal) => {
    setAll((prev) => prev.filter((n) => n.portal !== portal))
  }, [])

  const value = useMemo<NotificationContextValue>(() => ({
    _all: all,
    _toastIds: toastIds,
    notify,
    dismissToast,
    markRead,
    markAllRead,
    clearNotifications,
  }), [all, toastIds, notify, dismissToast, markRead, markAllRead, clearNotifications])

  return <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>
}

export function useNotificationStore() {
  const ctx = useContext(NotificationContext)
  if (!ctx) throw new Error('useNotificationStore must be used inside NotificationProvider')
  return ctx
}

/**
 * Notifications for the portal the user is currently in.
 * Uses window.location so it works outside the router context too.
 */
export function useNotifications() {
  const store = useNotificationStore()
  const portal = portalFromPath(typeof window === 'undefined' ? '' : window.location.pathname)

  const notifications = useMemo(
    () => (portal ? store._all.filter((n) => n.portal === portal) : []),
    [store._all, portal],
  )
  const toasts = useMemo(
    () => notifications.filter((n) => store._toastIds.has(n.id)),
    [notifications, store._toastIds],
  )
  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications])

  const markAllRead = useCallback(() => { if (portal) store.markAllRead(portal) }, [portal, store])
  const clearNotifications = useCallback(() => { if (portal) store.clearNotifications(portal) }, [portal, store])

  return {
    notifications,
    toasts,
    unreadCount,
    notify: store.notify,
    dismissToast: store.dismissToast,
    markRead: store.markRead,
    markAllRead,
    clearNotifications,
  }
}
