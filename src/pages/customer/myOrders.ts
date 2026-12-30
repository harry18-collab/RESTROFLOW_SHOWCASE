/**
 * "My orders" for guests: the orders placed from this phone at this restaurant.
 *
 * Each order's private tracking token is kept in this browser only (localStorage)
 * for 12 hours, so the guest can go back to the menu, order more, and still open
 * every earlier order. Nothing is sent anywhere else; the token is only used to
 * ask the restaurant's server for that order's status.
 */

export interface MyOrder {
  trackingSessionId: string
  token: string
  placedAt: string
  orderNumber: string
  tokenNumber: number | null
  totalInSmallestUnit: number
}

const KEEP_MS = 12 * 60 * 60 * 1000
const MAX_ORDERS = 10
const key = (restaurantSlug: string) => `restroflow:my-orders:${restaurantSlug}`

export function readMyOrders(restaurantSlug: string): MyOrder[] {
  try {
    const raw = window.localStorage.getItem(key(restaurantSlug))
    if (!raw) return []
    const parsed = JSON.parse(raw) as MyOrder[]
    const cutoff = Date.now() - KEEP_MS
    return Array.isArray(parsed)
      ? parsed.filter((o) => o && typeof o.token === 'string' && typeof o.trackingSessionId === 'string' && Date.parse(o.placedAt) >= cutoff)
      : []
  } catch {
    return []
  }
}

export function addMyOrder(restaurantSlug: string, order: MyOrder): void {
  try {
    const list = [order, ...readMyOrders(restaurantSlug).filter((o) => o.trackingSessionId !== order.trackingSessionId)].slice(0, MAX_ORDERS)
    window.localStorage.setItem(key(restaurantSlug), JSON.stringify(list))
  } catch {
    /* storage disabled (private mode): the order is still tracked for this tab */
  }
}

/** Tracking token for a session id, from any restaurant's list on this phone. */
export function findMyOrderToken(trackingSessionId: string): string | null {
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i)
      if (!k?.startsWith('restroflow:my-orders:')) continue
      const hit = readMyOrders(k.slice('restroflow:my-orders:'.length)).find((o) => o.trackingSessionId === trackingSessionId)
      if (hit) return hit.token
    }
  } catch {
    /* storage disabled */
  }
  return null
}
