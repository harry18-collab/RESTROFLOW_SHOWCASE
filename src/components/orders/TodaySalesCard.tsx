import { useCallback, useEffect, useRef, useState } from 'react'
import { Banknote, Clock3, IndianRupee, Loader2, Smartphone } from 'lucide-react'
import { useRestaurant } from '../../context/RestaurantContext'
import { getDaySummary } from '../../utils/api'
import type { DaySummary } from '../../utils/api'
import { formatCurrency } from '../../utils/format'
import { ORDERS_CHANGED_EVENT } from '../common/OrderLiveUpdates'

const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata' } catch { return 'Asia/Kolkata' } })()
const money = (paise: number) => formatCurrency(paise / 100)

/**
 * Today's takings for the staff member's branch: total sales, cash collected
 * (to hand over to the owner), online collected, and still unpaid.
 * Updates automatically when orders or payments change.
 */
export function TodaySalesCard() {
  const { activeRestaurant, activeBranch } = useRestaurant()
  const [summary, setSummary] = useState<DaySummary | null>(null)
  const [error, setError] = useState(false)
  const gen = useRef(0)

  const load = useCallback(async () => {
    if (!activeRestaurant) return
    const g = ++gen.current
    try {
      const data = await getDaySummary(activeRestaurant.id, { tz: TZ, branchId: activeBranch?.id })
      if (g === gen.current) { setSummary(data); setError(false) }
    } catch {
      if (g === gen.current) setError(true)
    }
  }, [activeRestaurant, activeBranch?.id])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    let t: number | undefined
    const onChanged = () => { window.clearTimeout(t); t = window.setTimeout(() => void load(), 500) }
    window.addEventListener(ORDERS_CHANGED_EVENT, onChanged)
    return () => { window.clearTimeout(t); window.removeEventListener(ORDERS_CHANGED_EVENT, onChanged) }
  }, [load])

  const dateLabel = summary ? new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${summary.date}T00:00:00`)) : ''

  return (
    <section className="portal-panel" aria-label="Today's sales" style={{ marginBottom: 13 }}>
      <div className="portal-panel-toolbar">
        <div><strong>Today's sales{activeBranch ? ` · ${activeBranch.name}` : ''}</strong><small>{dateLabel ? `${dateLabel} · ` : ''}updates automatically</small></div>
      </div>
      {!summary && !error && <div className="portal-loading-state" style={{ minHeight: 80 }}><Loader2 className="portal-spin" size={20}/></div>}
      {error && !summary && <p className="portal-muted-note">Today's sales could not be loaded.</p>}
      {summary && (
        <div className="staff-kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', marginBottom: 0 }}>
          <article className="portal-panel"><span className="portal-feature-icon"><IndianRupee/></span><strong>{money(summary.totalSales)}</strong><small>Total sales · {summary.orders} order{summary.orders === 1 ? '' : 's'}</small></article>
          <article className="portal-panel"><span className="portal-feature-icon"><Banknote/></span><strong>{money(summary.collected.cash)}</strong><small>Cash collected · hand over to owner</small></article>
          <article className="portal-panel"><span className="portal-feature-icon"><Smartphone/></span><strong>{money(summary.collected.online)}</strong><small>Online collected (UPI / card)</small></article>
          <article className="portal-panel"><span className="portal-feature-icon"><Clock3/></span><strong>{money(summary.unpaid)}</strong><small>Not paid yet · {summary.unpaidOrders} order{summary.unpaidOrders === 1 ? '' : 's'}</small></article>
        </div>
      )}
    </section>
  )
}
