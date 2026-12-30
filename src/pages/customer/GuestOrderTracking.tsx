import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, ArrowLeft, BellRing, Check, Circle, Clock3, LoaderCircle, RefreshCw, UtensilsCrossed, X } from 'lucide-react'
import { ApiError, claimUpiPayment, trackGuestOrder } from '../../utils/api'
import { UpiPayCard } from './UpiPayCard'
import { tableText } from '../../utils/kotPrint'
import { findMyOrderToken } from './myOrders'
import type { PublicOrderTrackingDTO } from '../../utils/api'
import { playChime, requestSystemNotifications, showSystemNotification, systemNotificationState } from '../../utils/alerts'
import type { SystemNotificationState } from '../../utils/alerts'
import { formatCurrency } from '../../utils/format'
import { GstBreakdownRows } from '../../components/common/GstBreakdown'

const storagePrefix = 'restroflow:guest-tracking:'

function dateLabel(value: string) {
  return new Intl.DateTimeFormat('en-IN', { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(value))
}

function statusText(order: PublicOrderTrackingDTO) {
  if (order.status === 'NEW' && order.acceptanceMode === 'MANUAL_ACCEPT') return 'Waiting for restaurant confirmation'
  const labels: Record<PublicOrderTrackingDTO['status'], string> = {
    NEW: 'Order received', ACCEPTED: 'Accepted by restaurant', PREPARING: 'Being prepared',
    READY: 'Ready to serve', SERVED: 'Served', COMPLETED: 'Completed',
    CANCELLED: 'Cancelled', REJECTED: 'Not accepted',
  }
  return labels[order.status]
}

/** How often the tracking page re-checks the order while it is in progress. */
const CUSTOMER_POLL_MS = 12_000

/** Message shown/notified when the status changes; null for no alert. */
function customerUpdateText(order: PublicOrderTrackingDTO): string | null {
  switch (order.status) {
    case 'ACCEPTED': return `Order ${order.orderNumber} was accepted by the restaurant.`
    case 'PREPARING': return `Order ${order.orderNumber} is being prepared.`
    case 'READY': return `Order ${order.orderNumber} is ready and on its way to your table.`
    case 'SERVED': return `Order ${order.orderNumber} has been served. Enjoy your meal!`
    case 'COMPLETED': return `Order ${order.orderNumber} is complete. Thank you!`
    case 'REJECTED': return `The restaurant could not accept order ${order.orderNumber}. Please ask staff for help.`
    case 'CANCELLED': return `Order ${order.orderNumber} was cancelled. Please ask staff for help.`
    default: return null
  }
}

function statusMessage(order: PublicOrderTrackingDTO) {
  if (order.status === 'NEW' && order.acceptanceMode === 'MANUAL_ACCEPT') return 'The restaurant will review the order before the kitchen begins.'
  if (order.status === 'CANCELLED') return 'Please speak with restaurant staff if you need help with this order.'
  if (order.status === 'REJECTED') return 'The restaurant could not accept this order. Please ask staff for assistance.'
  if (order.status === 'COMPLETED') return 'This order is complete. Thank you for dining with us.'
  return 'This status is retrieved from the restaurant order service.'
}

export function CustomerOrderTracking({ trackingSessionId, tokenFallback = null, onBack }: { trackingSessionId: string | null; tokenFallback?: string | null; onBack: () => void }) {
  const [order, setOrder] = useState<PublicOrderTrackingDTO | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const requestGeneration = useRef(0)

  const readToken = useCallback(() => {
    let token = ''
    if (trackingSessionId) {
      try { token = window.sessionStorage.getItem(`${storagePrefix}${trackingSessionId}`) ?? '' } catch { /* storage unavailable */ }
    }
    // New tab or reopened browser: fall back to the phone's "My orders" list
    return token || (tokenFallback ?? '') || (trackingSessionId ? findMyOrderToken(trackingSessionId) ?? '' : '')
  }, [trackingSessionId, tokenFallback])

  const claimUpi = useCallback(async () => {
    const token = readToken()
    if (!token) throw new Error('This tracking session has expired. Please tell the staff you have paid.')
    try {
      setOrder(await claimUpiPayment(token))
    } catch (cause) {
      throw new Error(cause instanceof ApiError ? cause.message : 'Could not reach the restaurant. Please tell the staff you have paid.')
    }
  }, [readToken])

  const refresh = useCallback(async (initial = false) => {
    const generation = ++requestGeneration.current
    if (!trackingSessionId) {
      setError('This tracking session is missing. Start a new order from a table QR code.')
      setLoading(false)
      return
    }
    const token = readToken()
    if (!token) {
      setError('This secure tracking session is unavailable or has expired. Scan the table QR code to start again.')
      setLoading(false)
      return
    }
    if (initial) setLoading(true)
    else setRefreshing(true)
    try {
      const current = await trackGuestOrder(token)
      if (generation !== requestGeneration.current) return
      setOrder(current)
      setError('')
    } catch (cause) {
      if (generation !== requestGeneration.current) return
      setError(cause instanceof ApiError && cause.status === 404
        ? 'This tracking link is invalid or expired. Ask restaurant staff for help.'
        : cause instanceof ApiError ? cause.message : 'Could not refresh order status. Try again.')
    } finally {
      if (generation === requestGeneration.current) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [trackingSessionId, readToken])

  useEffect(() => {
    void refresh(true)
  }, [refresh])

  const terminal = order?.status === 'CANCELLED' || order?.status === 'REJECTED' || order?.status === 'SERVED' || order?.status === 'COMPLETED'
  // Guests often pay after the meal, so keep checking until the payment is confirmed.
  const awaitingPayment = Boolean(order?.upi) && order?.paymentStatus !== 'PAID' && order?.status !== 'CANCELLED' && order?.status !== 'REJECTED'

  // Live status: re-check automatically until the order is finished and paid.
  useEffect(() => {
    if (!order || (terminal && !awaitingPayment)) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh(false)
    }, CUSTOMER_POLL_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(false) }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [order, terminal, awaitingPayment, refresh])

  // Tell the guest when the restaurant confirms their payment.
  const lastPayment = useRef<PublicOrderTrackingDTO['paymentStatus'] | null>(null)
  useEffect(() => {
    if (!order) return
    const previous = lastPayment.current
    lastPayment.current = order.paymentStatus
    if (previous && previous !== 'PAID' && order.paymentStatus === 'PAID') {
      setUpdate('Payment received. Thank you!')
      playChime(false)
    }
  }, [order])

  // Alert the customer when the restaurant changes the status.
  const lastStatus = useRef<PublicOrderTrackingDTO['status'] | null>(null)
  const [update, setUpdate] = useState<string | null>(null)
  const [alertsState, setAlertsState] = useState<SystemNotificationState>(() => systemNotificationState())
  useEffect(() => {
    if (!order) return
    const previous = lastStatus.current
    lastStatus.current = order.status
    if (previous === null || previous === order.status) return
    const text = customerUpdateText(order)
    if (!text) return
    setUpdate(text)
    playChime(order.status === 'READY' || order.status === 'SERVED')
    try { navigator.vibrate?.([180, 80, 180]) } catch { /* not supported */ }
    showSystemNotification(order.restaurantName, text, { tag: `order-${order.orderId}` })
  }, [order])

  return (
    <main className="customer-tracking-page customer-live-tracking">
      <button className="tracking-back-button" type="button" onClick={onBack}><ArrowLeft size={15}/> Back to menu</button>
      {loading && <div className="customer-live-state"><LoaderCircle size={21} className="customer-qr-spin"/><h1>Loading secure order tracking</h1><p>Checking order status with the restaurant.</p></div>}
      {!loading && error && <div className="customer-live-state" role="alert"><span className="customer-live-error-icon"><AlertCircle size={20}/></span><h1>Order status is unavailable</h1><p>{error}</p><button className="tracking-menu-button" type="button" onClick={() => void refresh(true)}>Try again</button></div>}
      {!loading && !error && order && <>
        <div className="tracking-success-mark"><Check size={26}/></div>
        <span className="tracking-eyebrow">LIVE RESTAURANT ORDER</span>
        <h1>{statusText(order)}</h1>
        <p className="tracking-intro">{statusMessage(order)}</p>
        {update && (
          <div className="customer-live-price-note" role="status" aria-live="polite" style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 600 }}>
            <BellRing size={15}/><span>{update}</span>
            <button type="button" onClick={() => setUpdate(null)} aria-label="Dismiss update" style={{ marginLeft: 'auto', border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer' }}><X size={14}/></button>
          </div>
        )}
        {!terminal && alertsState === 'default' && (
          <button
            className="tracking-refresh-button"
            type="button"
            onClick={async () => {
              const result = await requestSystemNotifications()
              setAlertsState(result)
              if (result === 'granted') showSystemNotification(order.restaurantName, `We'll let you know when order ${order.orderNumber} changes.`, { evenIfVisible: true })
            }}
          >
            <BellRing size={14}/> Notify me about this order
          </button>
        )}
        {!terminal && <p className="tracking-intro" style={{ fontSize: 12, opacity: 0.75 }}>This page updates automatically. Keep it open to get updates.</p>}
        {order.tokenNumber != null && <div className="tracking-token" aria-label={`Token number ${order.tokenNumber}`}><small>YOUR TOKEN</small><strong>{order.tokenNumber}</strong><span>{order.orderType === 'TAKEAWAY' ? 'Pack · show this when collecting' : 'Dine in'}</span></div>}
        <section className="tracking-order-card">
          <div className="tracking-order-top"><div><small>ORDER NUMBER</small><strong>{order.orderNumber}</strong></div><span className="tracking-status-pill"><i/> {order.status}</span></div>
          <div className="tracking-order-meta"><span><UtensilsCrossed size={14}/> {order.restaurantName}</span><span><Clock3 size={14}/> {order.tableLabel ? tableText(order.tableLabel) : 'Table not specified'}</span><span><Clock3 size={14}/> {dateLabel(order.createdAt)}</span></div>
          <div className="tracking-separator"/>
          <div className="tracking-summary-title"><UtensilsCrossed size={15}/><strong>Order summary</strong></div>
          <div className="tracking-lines">{order.items.map((item, index) => <div className="tracking-line" key={`${item.name}-${index}`}><div><span>{item.quantity} x {item.name}</span></div><strong>{formatCurrency(item.priceInSmallestUnit / 100)}</strong></div>)}</div>
          <div className="tracking-totals"><GstBreakdownRows totalPaise={order.totalInSmallestUnit} rowClass="" totalClass="tracking-total" totalLabel="Order total"/></div>
          <div className="customer-live-price-note">{order.paymentStatus === 'PAID' ? 'Paid. Thank you!' : order.upi ? 'Not paid yet. Pay by UPI below, or pay at the counter.' : 'Not paid yet. Please pay at the counter.'}</div>
        </section>
        <UpiPayCard order={order} onClaim={claimUpi}/>
        <section className="tracking-timeline">
          <div className="tracking-timeline-heading"><h2>Order progress</h2><span>UPDATED FROM RESTAURANT</span></div>
          <TrackingStep title="Order submitted" time={order.createdAt}/>
          <TrackingStep title={order.acceptanceMode === 'MANUAL_ACCEPT' ? 'Restaurant confirmation' : 'Accepted by restaurant'} time={order.acceptedAt}/>
          {order.preparingAt && <TrackingStep title="Preparation started" time={order.preparingAt}/>}
          {order.readyAt && <TrackingStep title="Ready to serve" time={order.readyAt}/>}
          {order.servedAt && <TrackingStep title="Served" time={order.servedAt}/>}
          {terminal && (order.status === 'CANCELLED' || order.status === 'REJECTED') && <p className="customer-live-error">Order {order.status.toLowerCase()}. Ask restaurant staff for assistance.</p>}
          <button className="tracking-refresh-button" type="button" disabled={refreshing} onClick={() => void refresh(false)}><RefreshCw size={14} className={refreshing ? 'customer-qr-spin' : ''}/>{refreshing ? 'Refreshing...' : 'Refresh status'}</button>
        </section>
        <button className="tracking-menu-button" type="button" onClick={onBack}>Back to menu · order more</button>
        <p className="tracking-intro" style={{ fontSize: 12, opacity: 0.8 }}>This order stays under <strong>My orders</strong> on the menu.</p>
      </>}
    </main>
  )
}

function TrackingStep({ title, time }: { title: string; time: string | null }) {
  const complete = Boolean(time)
  return <div className={`tracking-step ${complete ? 'tracking-step-current' : 'tracking-step-pending'}`}><span className="tracking-step-icon">{complete ? <Check size={14}/> : <Circle size={13}/>}</span><div><strong>{title}</strong><small>{time ? dateLabel(time) : 'Waiting for the restaurant'}</small></div><span className="tracking-step-state">{complete ? 'Done' : 'Waiting'}</span></div>
}
