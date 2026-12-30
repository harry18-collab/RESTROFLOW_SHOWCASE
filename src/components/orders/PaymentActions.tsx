import { useState } from 'react'
import { Banknote, CreditCard, Loader2, Smartphone } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useRestaurant } from '../../context/RestaurantContext'
import { useOrders } from '../../context/OrderContext'
import { ApiError, recordOrderPayment } from '../../utils/api'
import type { CounterPaymentMethod, OrderDTO } from '../../utils/api'
import { formatCurrency } from '../../utils/format'

const clock = (iso: string) => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

/**
 * "Mark as paid" buttons for the order detail window (Cash / UPI / Card).
 * Shown to roles with PAYMENT:UPDATE (admin, manager, cashier) for unpaid,
 * non-cancelled orders.
 */
export function PaymentActions({ order }: { order: OrderDTO }) {
  const { hasPermission } = useAuth()
  const { activeRestaurant } = useRestaurant()
  const { selectOrder, refreshOrdersSilently } = useOrders()
  const [busy, setBusy] = useState<CounterPaymentMethod | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (order.paymentStatus === 'PAID') {
    const p = order.payment
    const method = p ? ({ CASH: 'cash', UPI: 'UPI', CARD: 'card', ONLINE: 'online', PLATFORM: 'platform' } as const)[p.method] : null
    return (
      <div className="portal-order-section" style={{ color: '#1f9d55', fontWeight: 700, fontSize: 12 }}>
        ✓ Paid{method ? ` by ${method}` : ''}{p?.paidAt ? ` · ${clock(p.paidAt)}` : ''}{p?.confirmedBy ? ` · confirmed by ${p.confirmedBy}` : ''}
      </div>
    )
  }
  if (!activeRestaurant || !hasPermission('PAYMENT', 'UPDATE') || order.status === 'CANCELLED' || order.status === 'REJECTED') return null

  async function pay(method: CounterPaymentMethod) {
    setBusy(method)
    setError(null)
    try {
      await recordOrderPayment(activeRestaurant!.id, order.id, method)
      await Promise.all([selectOrder(order.id), refreshOrdersSilently()])
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not record the payment')
    } finally {
      setBusy(null)
    }
  }

  const button = (method: CounterPaymentMethod, label: string, Icon: typeof Banknote) => (
    <button type="button" className={method === (order.upiClaimedAt ? 'UPI' : 'CASH') ? 'portal-primary-button' : 'portal-secondary-button'} disabled={busy !== null} onClick={() => void pay(method)}>
      {busy === method ? <Loader2 size={14} className="portal-spin"/> : <Icon size={14}/>} {label}
    </button>
  )

  return (
    <div className="portal-order-section">
      <h4>Collect payment · {formatCurrency(order.totalInSmallestUnit / 100)}</h4>
      {order.upiClaimedAt && (
        <div className="upi-claim-notice" role="status">
          <strong>Customer says they paid {formatCurrency(order.totalInSmallestUnit / 100)} by UPI at {clock(order.upiClaimedAt)}.</strong>
          <span>Check your UPI business app or sound box for this amount{order.tokenNumber != null ? <> with note &quot;Token {order.tokenNumber}&quot;</> : null}. Confirm only when you see the money, never from a screenshot.</span>
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {button('CASH', 'Paid by cash', Banknote)}
        {button('UPI', order.upiClaimedAt ? 'Confirm UPI received' : 'Paid by UPI', Smartphone)}
        {button('CARD', 'Paid by card', CreditCard)}
      </div>
      {error && <p className="portal-field-error" role="alert" style={{ marginTop: 6 }}>{error}</p>}
    </div>
  )
}
