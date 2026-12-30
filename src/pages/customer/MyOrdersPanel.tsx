/**
 * "Your orders" panel on the guest menu: every order placed from this phone at
 * this restaurant in the last 12 hours, with live status and payment, so going
 * back to the menu never loses an order.
 */

import { useEffect, useState } from 'react'
import { ChevronRight, ReceiptText } from 'lucide-react'
import { trackGuestOrder } from '../../utils/api'
import type { PublicOrderTrackingDTO } from '../../utils/api'
import { formatCurrency } from '../../utils/format'
import { readMyOrders } from './myOrders'
import type { MyOrder } from './myOrders'

const STATUS_TEXT: Record<PublicOrderTrackingDTO['status'], string> = {
  NEW: 'Waiting for the restaurant', ACCEPTED: 'Accepted', PREPARING: 'Being prepared', READY: 'Ready',
  SERVED: 'Served', COMPLETED: 'Completed', CANCELLED: 'Cancelled', REJECTED: 'Not accepted',
}
const REFRESH_MS = 20_000

export function MyOrdersPanel({ restaurantSlug, onOpen }: { restaurantSlug: string; onOpen: (order: MyOrder) => void }) {
  const [orders] = useState<MyOrder[]>(() => readMyOrders(restaurantSlug))
  const [live, setLive] = useState<Record<string, PublicOrderTrackingDTO | null>>({})

  useEffect(() => {
    if (!orders.length) return
    let cancelled = false
    const load = async () => {
      const results = await Promise.all(orders.map((o) => trackGuestOrder(o.token).then((d) => [o.trackingSessionId, d] as const).catch(() => [o.trackingSessionId, null] as const)))
      if (!cancelled) setLive(Object.fromEntries(results))
    }
    void load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, REFRESH_MS)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [orders])

  if (!orders.length) return null

  return (
    <section className="my-orders-panel" id="my-orders" aria-labelledby="my-orders-title">
      <div className="my-orders-head">
        <span className="my-orders-icon"><ReceiptText size={16}/></span>
        <div><h2 id="my-orders-title">Your orders</h2><p>Placed from this phone. Tap one to see its status or pay.</p></div>
      </div>
      <ul className="my-orders-list">
        {orders.map((o) => {
          const d = live[o.trackingSessionId]
          const status = d ? STATUS_TEXT[d.status] : 'Checking…'
          const paid = d?.paymentStatus === 'PAID'
          const tone = d && (d.status === 'CANCELLED' || d.status === 'REJECTED') ? 'bad' : d && (d.status === 'READY' || d.status === 'SERVED' || d.status === 'COMPLETED') ? 'good' : 'wait'
          return (
            <li key={o.trackingSessionId}>
              <button type="button" className="my-order-row" onClick={() => onOpen(o)}>
                <span className="my-order-token"><small>TOKEN</small><strong>{o.tokenNumber ?? '–'}</strong></span>
                <span className="my-order-copy">
                  <strong>Order {o.orderNumber} · {formatCurrency((d?.totalInSmallestUnit ?? o.totalInSmallestUnit) / 100)}</strong>
                  <small>
                    <i className={`my-order-dot my-order-${tone}`}/>{status}
                    {d && d.status !== 'CANCELLED' && d.status !== 'REJECTED' && <> · {paid ? 'Paid' : 'Not paid yet'}</>}
                    {' · '}{new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' }).format(new Date(o.placedAt))}
                  </small>
                </span>
                <ChevronRight size={16}/>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
