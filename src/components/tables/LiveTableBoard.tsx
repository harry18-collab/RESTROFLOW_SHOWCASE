import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useRestaurant } from '../../context/RestaurantContext'
import { ApiError, clearTable, getTableBoard, recordOrderPayment, updateOrderStatus, updateTable } from '../../utils/api'
import type { BoardTable, CounterPaymentMethod, TableState } from '../../utils/api'
import { formatCurrency } from '../../utils/format'
import { ORDERS_CHANGED_EVENT } from '../common/OrderLiveUpdates'
import './table-board.css'

export const TABLE_STATE_INFO: Record<TableState, { label: string; hint: string; color: string }> = {
  EMPTY: { label: 'Empty', hint: 'Free table', color: '#6b7d77' },
  OCCUPIED: { label: 'Seated', hint: 'Guests seated, no order yet', color: '#3b7bf0' },
  NEW_ORDER: { label: 'New order', hint: 'Order received, needs accepting', color: '#e5484d' },
  PREPARING: { label: 'Preparing', hint: 'Accepted, kitchen is preparing', color: '#e38b12' },
  READY: { label: 'Ready to serve', hint: 'Food is ready', color: '#0ea5b7' },
  SERVED: { label: 'Served · unpaid', hint: 'Delivered, payment due', color: '#8e5cf0' },
  PAID: { label: 'Paid', hint: 'Payment done, clear when guests leave', color: '#1f9d55' },
}
const ORDER: TableState[] = ['NEW_ORDER', 'PREPARING', 'READY', 'SERVED', 'PAID', 'OCCUPIED', 'EMPTY']
const REFRESH_MS = 30_000

const money = (paise: number) => formatCurrency(paise / 100)
function minutesSince(iso: string | null): string {
  if (!iso) return ''
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000))
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}
function errorText(err: unknown, fallback: string) {
  return err instanceof ApiError ? (err.details?.map((d) => d.message).join('. ') || err.message) : fallback
}

/**
 * Colour-coded live view of every table in the active branch. Updates when
 * orders change (live stream) and every 30 s for seat changes by others.
 */
export function LiveTableBoard() {
  const { hasPermission } = useAuth()
  const { activeRestaurant, activeBranch } = useRestaurant()
  const rid = activeRestaurant?.id
  const bid = activeBranch?.id
  const canSeat = hasPermission('TABLE', 'UPDATE')
  const canPay = hasPermission('PAYMENT', 'UPDATE')
  // Every staff role that can update orders can mark ready food as served from the floor
  const canServe = hasPermission('ORDER', 'UPDATE')

  const [tables, setTables] = useState<BoardTable[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [payingFor, setPayingFor] = useState<string | null>(null)
  const [, setTick] = useState(0)
  const gen = useRef(0)

  const load = useCallback(async (silent = false) => {
    if (!rid || !bid) return
    const g = ++gen.current
    try {
      const data = await getTableBoard(rid, bid)
      if (g !== gen.current) return
      setTables(data)
      setError(null)
    } catch (err) {
      if (g !== gen.current || silent) return
      setError(errorText(err, 'Could not load tables'))
    }
  }, [rid, bid])

  useEffect(() => { setTables(null); void load() }, [load])
  useEffect(() => {
    let t: number | undefined
    const onChanged = () => { window.clearTimeout(t); t = window.setTimeout(() => void load(true), 300) }
    window.addEventListener(ORDERS_CHANGED_EVENT, onChanged)
    const interval = window.setInterval(() => { if (document.visibilityState === 'visible') { void load(true); setTick((x) => x + 1) } }, REFRESH_MS)
    return () => { window.clearTimeout(t); window.clearInterval(interval); window.removeEventListener(ORDERS_CHANGED_EVENT, onChanged) }
  }, [load])

  async function run(id: string, action: () => Promise<unknown>) {
    setBusy(id)
    setError(null)
    try {
      await action()
      await load(true)
    } catch (err) {
      setError(errorText(err, 'That action could not be completed'))
    } finally {
      setBusy(null)
    }
  }

  const pay = (table: BoardTable, method: CounterPaymentMethod) => run(table.id, async () => {
    // Pay every unpaid open order on the table, one by one.
    for (const o of table.orders) {
      if (o.paymentStatus !== 'PAID') await recordOrderPayment(rid!, o.id, method)
    }
    setPayingFor(null)
  })

  if (!rid || !bid) return null
  const counts = ORDER.map((s) => ({ s, n: tables?.filter((t) => t.state === s).length ?? 0 }))

  return <section aria-label="Live table status">
    <div className="portal-panel-toolbar" style={{ marginBottom: 8 }}>
      <div><strong>Live floor</strong><small>Colours update automatically when orders change</small></div>
      <button className="portal-secondary-button" type="button" onClick={() => void load()} disabled={busy !== null}><RefreshCw size={13}/> Refresh</button>
    </div>
    <div className="tb-legend" role="list" aria-label="Table colour legend">
      {counts.map(({ s, n }) => (
        <span role="listitem" key={s} title={TABLE_STATE_INFO[s].hint}><i style={{ background: TABLE_STATE_INFO[s].color }}/>{TABLE_STATE_INFO[s].label} <b>{n}</b></span>
      ))}
    </div>
    {error && <div className="portal-error-banner" role="alert"><AlertCircle size={16}/><span>{error}</span></div>}
    {tables === null ? (
      <div className="portal-loading-state" style={{ minHeight: 140 }}><Loader2 className="portal-spin" size={22}/><span>Loading tables…</span></div>
    ) : tables.length === 0 ? (
      <div className="portal-empty"><strong>No active tables</strong><span>Add tables under Tables & QR.</span></div>
    ) : (
      <div className="tb-grid">
        {tables.map((t) => {
          const info = TABLE_STATE_INFO[t.state]
          const isBusy = busy === t.id
          return (
            <article key={t.id} className={`tb-card tb-${t.state}`} aria-label={`Table ${t.label}: ${info.label}`}>
              <div className="tb-card-top">
                <span className="tb-label">{t.label}</span>
                <span className="tb-state">{info.label}</span>
              </div>
              <span className="tb-meta">
                {info.hint}
                {t.since && <> · {minutesSince(t.since)}</>}
                {t.capacity ? <> · {t.capacity} seats</> : null}
              </span>
              {t.orders.length > 0 && (
                <span className="tb-amount">
                  {t.orders.length} order{t.orders.length === 1 ? '' : 's'} · {money(t.openTotal)}
                  {t.dueTotal > 0 && t.dueTotal !== t.openTotal && <span className="tb-meta"> · {money(t.dueTotal)} due</span>}
                  {t.dueTotal > 0 && t.dueTotal === t.openTotal && <span className="tb-meta"> · unpaid</span>}
                </span>
              )}
              <div className="tb-actions">
                {isBusy && <Loader2 size={14} className="portal-spin"/>}
                {!isBusy && t.state === 'EMPTY' && canSeat && (
                  <button type="button" onClick={() => void run(t.id, () => updateTable(rid, bid, t.id, { isOccupied: true }))}>Seat guests</button>
                )}
                {!isBusy && t.state === 'OCCUPIED' && canSeat && (
                  <button type="button" onClick={() => void run(t.id, () => updateTable(rid, bid, t.id, { isOccupied: false }))}>Mark free</button>
                )}
                {!isBusy && canServe && t.orders.some((o) => o.status === 'READY') && (
                  <button type="button" className="tb-primary" onClick={() => void run(t.id, async () => {
                    for (const o of t.orders) if (o.status === 'READY') await updateOrderStatus(rid, o.id, { status: 'SERVED' })
                  })}>Mark served</button>
                )}
                {!isBusy && t.dueTotal > 0 && canPay && payingFor !== t.id && (
                  <button type="button" className={t.state === 'SERVED' ? 'tb-primary' : ''} onClick={() => setPayingFor(t.id)}>Collect {money(t.dueTotal)}</button>
                )}
                {!isBusy && payingFor === t.id && (
                  <span className="tb-pay-row">
                    Paid by:
                    <button type="button" className="tb-primary" onClick={() => void pay(t, 'CASH')}>Cash</button>
                    <button type="button" onClick={() => void pay(t, 'UPI')}>UPI</button>
                    <button type="button" onClick={() => void pay(t, 'CARD')}>Card</button>
                    <button type="button" onClick={() => setPayingFor(null)} aria-label="Cancel">✕</button>
                  </span>
                )}
                {!isBusy && t.state === 'PAID' && canSeat && (
                  <button type="button" className="tb-primary" onClick={() => void run(t.id, () => clearTable(rid, bid, t.id))}>Clear table</button>
                )}
              </div>
            </article>
          )
        })}
      </div>
    )}
  </section>
}
