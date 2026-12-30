/**
 * Admin → Zomato & Swiggy: every order staff typed in from Zomato or Swiggy,
 * with who entered it, when, the platform order ID, items, menu value vs the
 * platform bill, payment and status, plus totals per platform.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Bike, ChevronDown, ChevronUp, Download, Info, Loader2, RefreshCw, ShoppingBag } from 'lucide-react'
import { useRestaurant } from '../../context/RestaurantContext'
import { ApiError, getManualOrders } from '../../utils/api'
import type { ManualOrderRow, ManualOrdersReport } from '../../utils/api'
import { formatCurrency } from '../../utils/format'
import { ORDERS_CHANGED_EVENT } from '../../components/common/OrderLiveUpdates'
import './sales.css'
import './manual-orders.css'

type Preset = 'today' | '7d' | '30d' | 'month' | 'custom'
const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata' } catch { return 'Asia/Kolkata' } })()
const money = (paise: number) => formatCurrency(paise / 100)
const PLATFORM = { ZOMATO: 'Zomato', SWIGGY: 'Swiggy' } as const
const STATUS: Record<string, string> = { NEW: 'Waiting', ACCEPTED: 'Accepted', PREPARING: 'Preparing', READY: 'Ready', SERVED: 'Handed over', COMPLETED: 'Completed', CANCELLED: 'Cancelled', REJECTED: 'Rejected' }

function localDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function rangeFor(p: Exclude<Preset, 'custom'>) {
  const t = new Date()
  const back = (n: number) => { const d = new Date(t); d.setDate(d.getDate() - n); return localDay(d) }
  if (p === 'today') return { from: localDay(t), to: localDay(t) }
  if (p === '7d') return { from: back(6), to: localDay(t) }
  if (p === '30d') return { from: back(29), to: localDay(t) }
  return { from: localDay(new Date(t.getFullYear(), t.getMonth(), 1)), to: localDay(t) }
}
const when = (iso: string | null) => iso ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : '—'

function paymentText(o: ManualOrderRow) {
  if (o.status === 'CANCELLED' || o.status === 'REJECTED') return 'Cancelled'
  if (o.paidOnPlatform) return `Paid online on ${PLATFORM[o.source]}`
  if (o.payment) return `Cash on delivery · collected${o.payment.recordedBy ? ` by ${o.payment.recordedBy}` : ''}`
  return 'Cash on delivery · not collected yet'
}

/** CSV for the accountant: one row per order. */
function toCsv(rows: ManualOrderRow[]): string {
  const head = ['Entered at', 'Entered by', 'Email', 'Platform', 'Platform order ID', 'Type', 'Status', 'Branch', 'Token', 'KOT', 'Items', 'Menu value', 'Platform bill', 'Difference', 'Payment', 'Paid at', 'Customer', 'Note']
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const lines = rows.map((o) => [
    when(o.enteredAt), o.enteredBy?.name ?? 'Unknown', o.enteredBy?.email ?? '', PLATFORM[o.source], o.externalOrderId ?? '', o.orderType === 'TAKEAWAY' ? 'Pickup' : 'Delivery',
    STATUS[o.status] ?? o.status, o.branchName, o.tokenNumber ?? '', o.kotNumber ?? '',
    o.items.map((i) => `${i.quantity} x ${i.name}${i.modifiers.length ? ` (${i.modifiers.join(', ')})` : ''}`).join('; '),
    (o.menuValueInSmallestUnit / 100).toFixed(2), (o.billInSmallestUnit / 100).toFixed(2), (o.differenceInSmallestUnit / 100).toFixed(2),
    paymentText(o), o.payment?.paidAt ? when(o.payment.paidAt) : '', o.customerName, o.specialInstructions ?? '',
  ].map(q).join(','))
  return [head.map(q).join(','), ...lines].join('\r\n')
}

export function AdminManualOrdersPage() {
  const { activeRestaurant, branches } = useRestaurant()
  const restaurantId = activeRestaurant?.id ?? null
  const [preset, setPreset] = useState<Preset>('today')
  const [range, setRange] = useState(() => rangeFor('today'))
  const [source, setSource] = useState<'' | 'ZOMATO' | 'SWIGGY'>('')
  const [branchId, setBranchId] = useState('')
  const [report, setReport] = useState<ManualOrdersReport | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const gen = useRef(0)

  const load = useCallback(async (silent = false) => {
    if (!restaurantId) return
    const g = ++gen.current
    if (!silent) { setIsLoading(true); setError(null) }
    try {
      const data = await getManualOrders(restaurantId, { ...range, tz: TZ, branchId: branchId || undefined, source: source || undefined })
      if (g !== gen.current) return
      setReport(data); setError(null)
    } catch (err) {
      if (g !== gen.current || silent) return
      setError(err instanceof ApiError ? (err.details?.map((d) => d.message).join('. ') || err.message) : 'Could not load Zomato/Swiggy orders')
    } finally {
      if (g === gen.current) setIsLoading(false)
    }
  }, [restaurantId, range, branchId, source])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    let t: number | undefined
    const onChanged = () => { window.clearTimeout(t); t = window.setTimeout(() => void load(true), 800) }
    window.addEventListener(ORDERS_CHANGED_EVENT, onChanged)
    return () => { window.clearTimeout(t); window.removeEventListener(ORDERS_CHANGED_EVENT, onChanged) }
  }, [load])

  function download() {
    if (!report) return
    const blob = new Blob([`\uFEFF${toCsv(report.orders)}`], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `zomato-swiggy-orders-${range.from}-to-${range.to}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return <>
    <header className="portal-page-heading">
      <div><span className="portal-page-eyebrow">ADMIN · CONNECTIONS</span><h1>Zomato &amp; Swiggy</h1><p>Orders your staff entered from the Zomato and Swiggy partner apps: who entered each one, when, and every detail.</p></div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="portal-secondary-button" onClick={download} disabled={!report?.orders.length}><Download size={14}/> Download CSV</button>
        <button className="portal-secondary-button" onClick={() => void load()} disabled={isLoading || !restaurantId}><RefreshCw size={14} className={isLoading ? 'portal-spin' : ''}/> Refresh</button>
      </div>
    </header>

    <div className="portal-callout manual-how"><Info size={15}/><span>Staff enter these orders in <strong>Staff portal → Point of sale → Order from: Zomato / Swiggy</strong> (Manager, Cashier and Waiter). The KOT prints in the kitchen and the order counts in Sales under that platform. Automatic order sync is not connected yet.</span></div>

    <div className="sales-toolbar" role="group" aria-label="Filters">
      {([['today', 'Today'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'], ['month', 'This month']] as const).map(([p, label]) => (
        <button key={p} type="button" className={`portal-secondary-button ${preset === p ? 'active' : ''}`} onClick={() => { setPreset(p); setRange(rangeFor(p)) }}>{label}</button>
      ))}
      <input type="date" aria-label="From" value={range.from} max={range.to} onChange={(e) => { if (e.target.value) { setPreset('custom'); setRange((r) => ({ ...r, from: e.target.value })) } }}/>
      <span style={{ color: 'var(--rf-muted)', fontSize: 11 }}>to</span>
      <input type="date" aria-label="To" value={range.to} min={range.from} onChange={(e) => { if (e.target.value) { setPreset('custom'); setRange((r) => ({ ...r, to: e.target.value })) } }}/>
      <select aria-label="Platform" value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
        <option value="">Zomato and Swiggy</option><option value="ZOMATO">Zomato only</option><option value="SWIGGY">Swiggy only</option>
      </select>
      {branches.length > 1 && (
        <select aria-label="Branch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          <option value="">All branches</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      )}
    </div>

    {error && <div className="portal-error-banner" role="alert"><AlertCircle size={16}/><span>{error}</span></div>}
    {!report && isLoading && <div className="portal-loading-state"><Loader2 className="portal-spin" size={24}/><span>Loading orders…</span></div>}

    {report && <>
      <div className="sales-kpis manual-kpis">
        {report.totals.map((t) => (
          <div className="sales-kpi" key={t.source}>
            <small>{PLATFORM[t.source]}</small>
            <strong>{money(t.billTotal)}</strong>
            <span>{t.orders} order{t.orders === 1 ? '' : 's'}{t.cancelled ? ` · ${t.cancelled} cancelled` : ''}</span>
            <span>Paid online {money(t.paidOnline)} · COD collected {money(t.cashOnDelivery)}{t.unpaid ? ` · not collected ${money(t.unpaid)}` : ''}</span>
          </div>
        ))}
      </div>

      <section className="sales-panel manual-log">
        <h3>Entries</h3>
        <p>{report.orders.length} order{report.orders.length === 1 ? '' : 's'}{report.truncated ? ' (showing the latest 500; narrow the dates for older ones)' : ''}. Newest first. Tap a row for items and payment details.</p>
        {report.orders.length === 0 ? <div className="sales-empty">No Zomato or Swiggy orders entered in this period.</div> : (
          <div className="manual-table-wrap">
            <table className="manual-table">
              <thead><tr><th>Entered</th><th>Entered by</th><th>Platform · order ID</th><th>Type</th><th className="num">Bill</th><th>Payment</th><th>Status</th><th aria-label="Details"/></tr></thead>
              <tbody>
                {report.orders.map((o) => {
                  const expanded = open === o.id
                  return [
                    <tr key={o.id} className={`manual-row${expanded ? ' open' : ''}`} onClick={() => setOpen(expanded ? null : o.id)}>
                      <td>{when(o.enteredAt)}<small>Token {o.tokenNumber ?? '—'}{o.kotNumber != null ? ` · KOT ${o.kotNumber}` : ''}</small></td>
                      <td><strong>{o.enteredBy?.name ?? 'Unknown'}</strong><small>{o.enteredBy?.email ?? ''}</small></td>
                      <td><span className={`manual-platform manual-${o.source.toLowerCase()}`}>{o.source === 'ZOMATO' ? <ShoppingBag size={12}/> : <Bike size={12}/>}{PLATFORM[o.source]}</span><small className="manual-ext">#{o.externalOrderId ?? '—'}</small></td>
                      <td>{o.orderType === 'TAKEAWAY' ? 'Pickup' : 'Delivery'}</td>
                      <td className="num"><strong>{money(o.billInSmallestUnit)}</strong>{o.differenceInSmallestUnit !== 0 && <small>menu {money(o.menuValueInSmallestUnit)}</small>}</td>
                      <td>{paymentText(o)}</td>
                      <td><span className={`kot-badge ${o.status === 'CANCELLED' || o.status === 'REJECTED' ? 'kot-badge-wait' : 'kot-badge-ok'}`}>{STATUS[o.status] ?? o.status}</span></td>
                      <td>{expanded ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}</td>
                    </tr>,
                    expanded && (
                      <tr key={`${o.id}-d`} className="manual-detail"><td colSpan={8}>
                        <div className="manual-detail-grid">
                          <div>
                            <h4>Items</h4>
                            <ul>{o.items.map((i, n) => <li key={n}><span>{i.quantity} × {i.name}{i.modifiers.length > 0 && <small> + {i.modifiers.join(', ')}</small>}{i.note && <small> · {i.note}</small>}</span><strong>{money(i.lineTotalInSmallestUnit)}</strong></li>)}</ul>
                            <div className="manual-sum"><span>Menu value</span><strong>{money(o.menuValueInSmallestUnit)}</strong></div>
                            <div className="manual-sum"><span>{PLATFORM[o.source]} bill (counted in Sales)</span><strong>{money(o.billInSmallestUnit)}</strong></div>
                            {o.differenceInSmallestUnit !== 0 && <div className="manual-sum"><span>Difference</span><strong>{o.differenceInSmallestUnit > 0 ? '+' : ''}{money(o.differenceInSmallestUnit)}</strong></div>}
                          </div>
                          <div>
                            <h4>Details</h4>
                            <dl>
                              <dt>Entered</dt><dd>{when(o.enteredAt)} by {o.enteredBy ? `${o.enteredBy.name} (${o.enteredBy.email})` : 'unknown'}</dd>
                              <dt>Order</dt><dd>#{o.orderNumber} · {o.branchName} · Token {o.tokenNumber ?? '—'}</dd>
                              <dt>Kitchen ticket</dt><dd>{o.kotNumber != null ? `KOT ${o.kotNumber} · ${o.kotPrintedAt ? `printed ${when(o.kotPrintedAt)}` : 'not printed'}` : 'none'}</dd>
                              <dt>Payment</dt><dd>{paymentText(o)}{o.payment ? ` · ${money(o.payment.amountInSmallestUnit)} · ${when(o.payment.paidAt)}` : ''}</dd>
                              <dt>Customer</dt><dd>{o.customerName}{o.customerPhone ? ` · ${o.customerPhone}` : ''}</dd>
                              {o.specialInstructions && <><dt>Note</dt><dd>{o.specialInstructions}</dd></>}
                              {o.cancelledAt && <><dt>Cancelled</dt><dd>{when(o.cancelledAt)}{o.cancellationReason ? ` · ${o.cancellationReason}` : ''}</dd></>}
                            </dl>
                          </div>
                        </div>
                      </td></tr>
                    ),
                  ]
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>}
  </>
}
