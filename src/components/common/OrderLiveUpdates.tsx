/**
 * OrderLiveUpdates
 *
 * Mounted once inside the Admin and Staff portal frame. Polls the order change
 * feed every few seconds while the tab is open and:
 *  - refreshes the order list in the background (no manual Refresh needed),
 *  - tells other screens (Kitchen) to refresh via a window event,
 *  - raises notifications (toast + bell + chime, and a system notification
 *    when the tab is in the background and permission was granted).
 *
 * Polling is used instead of WebSockets because the API runs as Vercel
 * serverless functions, which cannot hold long-lived connections.
 */
import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth, useStaffRole } from '../../context/AuthContext'
import { useRestaurant } from '../../context/RestaurantContext'
import { useOrders } from '../../context/OrderContext'
import { useNotificationStore } from '../../context/NotificationContext'
import type { NotificationPortal } from '../../context/NotificationContext'
import { apiUrl, getOrderFeed } from '../../utils/api'
import type { OrderFeedItem, OrderStatus } from '../../utils/api'
import { playChime, playKitchenBell, showSystemNotification } from '../../utils/alerts'
import { formatCurrency } from '../../utils/format'
import { tableText } from '../../utils/kotPrint'

/** Poll interval when the live stream is unavailable. */
const POLL_MS = 5_000
/** Safety-net poll interval while the live stream is connected. */
const SAFETY_POLL_MS = 60_000
/** Re-read a short window before the last server time so no change is missed. */
const OVERLAP_MS = 3_000

export const ORDERS_CHANGED_EVENT = 'restroflow:orders-changed'

type Role = 'admin' | 'Manager' | 'Cashier' | 'Waiter' | 'Kitchen Staff'

function shortNumber(id: string) {
  return `#${id.slice(-8).toUpperCase()}`
}

function describe(order: OrderFeedItem) {
  const platform = order.source === 'ZOMATO' ? 'Zomato' : order.source === 'SWIGGY' ? 'Swiggy' : null
  const type = platform
    ? `${platform}${order.externalOrderId ? ` #${order.externalOrderId}` : ''}`
    : order.orderType === 'TAKEAWAY' ? 'Pack' : order.orderType === 'DELIVERY' ? 'Delivery' : null
  const place = order.tableLabel ? tableText(order.tableLabel) : 'No table'
  const where = [order.tokenNumber != null ? `Token ${order.tokenNumber}` : null, type ?? place].filter(Boolean).join(' · ')
  const items = `${order.itemCount} item${order.itemCount === 1 ? '' : 's'}`
  return `${where} · ${items} · ${formatCurrency(order.totalInSmallestUnit / 100)} · ${order.customerName}`
}

/**
 * Which events this role is alerted about. Every feed item is a change made
 * after this page started watching; `previous` is the last status this page
 * saw (undefined if the order had not changed since the page opened).
 */
function alertFor(role: Role, order: OrderFeedItem, previous: OrderStatus | undefined, isNew: boolean) {
  const changedTo = (s: OrderStatus) => order.status === s && previous !== s
  const kitchen = role === 'Kitchen Staff'

  // A brand-new order from a customer or the POS.
  if (isNew && !kitchen) {
    const needsAction = order.status === 'NEW'
    const label = order.tokenNumber != null ? `Token ${order.tokenNumber}` : shortNumber(order.id)
    return {
      level: 'warning' as const,
      title: needsAction ? `New order ${label} — accept or reject` : `New order ${label}`,
      // Every new order rings the bell, accepted automatically or not.
      urgent: true,
    }
  }
  // Kitchen cares about orders once they are accepted (or auto-accepted).
  if (kitchen && changedTo('ACCEPTED')) {
    const ticket = order.kot ? `KOT ${order.kot.kotNumber}` : `kitchen ticket ${shortNumber(order.id)}`
    return { level: 'warning' as const, title: `New ${ticket}`, urgent: true }
  }
  // Floor staff serve ready orders.
  if ((role === 'Waiter' || role === 'Manager') && changedTo('READY')) {
    return { level: 'success' as const, title: `Order ${shortNumber(order.id)} is ready to serve`, urgent: false }
  }
  if (!isNew && changedTo('CANCELLED') && !(kitchen && previous === 'NEW')) {
    return { level: 'error' as const, title: `Order ${shortNumber(order.id)} was cancelled`, urgent: false }
  }
  return null
}

export function OrderLiveUpdates() {
  const { isAuthenticated } = useAuth()
  const { activeRestaurant, activeBranch } = useRestaurant()
  const { refreshOrdersSilently } = useOrders()
  const { notify } = useNotificationStore()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const staffRole = useStaffRole(activeBranch?.id)

  const portal: NotificationPortal = pathname.startsWith('/admin') ? 'admin' : 'staff'
  const role: Role | null = portal === 'admin' ? 'admin' : staffRole
  const restaurantId = isAuthenticated ? activeRestaurant?.id ?? null : null
  const branchId = activeBranch?.id

  // Latest values for the polling loop without restarting it.
  const live = useRef({ refreshOrdersSilently, notify, navigate, role, portal })
  live.current = { refreshOrdersSilently, notify, navigate, role, portal }

  useEffect(() => {
    if (!restaurantId || !role) return
    let cancelled = false
    let timer: number | undefined
    let since: string | undefined
    let watchStart = 0
    const knownStatus = new Map<string, OrderStatus>()
    // KOT tickets this page already announced as printed (by ticket id)
    const announcedPrints = new Set<string>()
    // Orders whose "I have paid (UPI)" this page already announced
    const announcedUpiClaims = new Set<string>()
    const seenVersion = new Set<string>()
    let stream: EventSource | null = null
    let streamHealthy = false
    let streamFailures = 0

    /** Handle a batch of changed orders from the stream or a poll. */
    function handleFeed(feed: { serverTime: string; orders: OrderFeedItem[] }) {
        if (!since && !watchStart) watchStart = Date.parse(feed.serverTime)

        const fresh = feed.orders.filter((o) => {
          // The overlap window can return changes from just before watching began.
          if (Date.parse(o.updatedAt) < watchStart) return false
          const key = `${o.id}:${o.updatedAt}`
          if (seenVersion.has(key)) return false
          seenVersion.add(key)
          return true
        })
        if (seenVersion.size > 2000) seenVersion.clear()

        if (fresh.length > 0) {
          const { refreshOrdersSilently, notify, navigate, role, portal } = live.current
          void refreshOrdersSilently()
          window.dispatchEvent(new CustomEvent(ORDERS_CHANGED_EVENT))

          const ordersPage = portal === 'admin' ? '/admin/orders' : role === 'Kitchen Staff' ? '/staff/kitchen' : '/staff/orders'
          let chime: 'none' | 'normal' | 'urgent' = 'none'
          for (const order of fresh) {
            const previous = knownStatus.get(order.id)
            const isNew = previous === undefined && Date.parse(order.createdAt) >= watchStart
            knownStatus.set(order.id, order.status)

            // Guest pressed "I have paid" (UPI link): ask counter staff to check.
            if (order.upiClaimedAt && order.paymentStatus !== 'PAID' && !announcedUpiClaims.has(order.id) && role !== 'Kitchen Staff' && Date.parse(order.upiClaimedAt) >= watchStart) {
              announcedUpiClaims.add(order.id)
              const who = order.tokenNumber != null ? `Token ${order.tokenNumber}` : shortNumber(order.id)
              const place = order.tableLabel ? ` · ${tableText(order.tableLabel)}` : ''
              const title = `${who} says paid ${formatCurrency(order.totalInSmallestUnit / 100)} by UPI`
              const message = `Check your UPI app or sound box${place}, then press Confirm UPI received`
              notify({ portal, level: 'warning', title, message, orderId: shortNumber(order.id), navigateTo: ordersPage })
              showSystemNotification(title, message, { tag: `upi-${order.id}`, onClick: () => navigate(ordersPage) })
              if (chime === 'none') chime = 'normal'
            } else if (order.upiClaimedAt) {
              announcedUpiClaims.add(order.id)
            }

            // Confirmation that the kitchen slip came out of the printer.
            const kot = order.kot
            if (kot?.printedAt && !announcedPrints.has(kot.id) && Date.parse(kot.printedAt) >= watchStart) {
              announcedPrints.add(kot.id)
              const title = `KOT ${kot.kotNumber} printed in the kitchen`
              const where = [order.tokenNumber != null ? `Token ${order.tokenNumber}` : null, order.orderType === 'TAKEAWAY' ? 'Pack' : order.tableLabel ? tableText(order.tableLabel) : null].filter(Boolean).join(' · ')
              notify({ portal, level: 'success', title, message: `${where}${where ? ' · ' : ''}${new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' }).format(new Date(kot.printedAt))}`, orderId: shortNumber(order.id), navigateTo: ordersPage })
            } else if (kot?.printedAt) {
              announcedPrints.add(kot.id)
            }

            const alert = role ? alertFor(role, order, previous, isNew) : null
            if (!alert) continue
            const message = describe(order)
            notify({ portal, level: alert.level, title: alert.title, message, orderId: shortNumber(order.id), navigateTo: ordersPage })
            showSystemNotification(alert.title, message, { tag: `order-${order.id}-${order.status}`, onClick: () => navigate(ordersPage) })
            chime = alert.urgent ? 'urgent' : chime === 'none' ? 'normal' : chime
          }
          // New orders (and new kitchen tickets) ring the loud bell on every
          // signed-in screen; other updates get the short chime.
          if (chime === 'urgent') playKitchenBell()
          else if (chime !== 'none') playChime(false)
        }
        // Step back a little so changes committed during this request are re-read.
        since = new Date(Date.parse(feed.serverTime) - OVERLAP_MS).toISOString()
    }

    // ── Instant updates: Server-Sent Events stream ──────────────────────────
    // The server pushes changes the moment they happen. Each connection lasts
    // ~25 s (serverless function limit), then reconnects from the last time.
    function openStream() {
      if (cancelled || typeof EventSource === 'undefined') return
      const params = new URLSearchParams()
      if (since) params.set('since', since)
      if (branchId) params.set('branchId', branchId)
      const url = apiUrl(`/api/restaurants/${encodeURIComponent(restaurantId!)}/orders/stream?${params}`)
      const source = new EventSource(url, { withCredentials: true })
      stream = source

      const parse = (e: MessageEvent) => { try { return JSON.parse(e.data) } catch { return null } }
      source.addEventListener('ready', (e) => {
        const data = parse(e as MessageEvent)
        streamHealthy = true
        streamFailures = 0
        if (data?.serverTime && !since) {
          watchStart ||= Date.parse(data.serverTime)
          since = data.serverTime
        }
        schedule(SAFETY_POLL_MS) // stream is up: polling only as a safety net
      })
      source.addEventListener('orders', (e) => {
        const data = parse(e as MessageEvent)
        if (data && Array.isArray(data.orders)) handleFeed(data)
      })
      source.addEventListener('end', () => {
        source.close()
        if (stream === source) stream = null
        openStream() // continue from the latest `since`
      })
      source.onerror = () => {
        // Closed by the server, network drop or auth failure: fall back to polling
        // and retry the stream with backoff.
        source.close()
        if (stream === source) stream = null
        streamHealthy = false
        streamFailures += 1
        schedule(0)
        if (!cancelled) window.setTimeout(openStream, Math.min(30_000, 1_000 * 2 ** Math.min(streamFailures, 5)))
      }
    }

    // ── Polling: fallback when the stream is unavailable, plus a slow safety net ─
    async function poll() {
      if (cancelled) return
      try {
        const feed = await getOrderFeed(restaurantId!, { since, branchId })
        if (cancelled) return
        handleFeed(feed)
      } catch {
        /* network or session hiccup: try again on the next tick */
      }
      const base = streamHealthy ? SAFETY_POLL_MS : POLL_MS
      schedule(document.visibilityState === 'hidden' ? base * 2 : base)
    }

    function schedule(ms: number) {
      if (cancelled) return
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(() => void poll(), ms)
    }

    function onVisible() {
      if (document.visibilityState !== 'visible') return
      schedule(0)
      if (!stream) openStream()
    }

    // First poll sets the starting point, then the stream takes over.
    void poll().then(() => openStream())
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      if (timer) window.clearTimeout(timer)
      stream?.close()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [restaurantId, branchId, role])

  return null
}
