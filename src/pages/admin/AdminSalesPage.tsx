import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, FileSpreadsheet, Loader2, RefreshCw } from 'lucide-react'
import { useRestaurant } from '../../context/RestaurantContext'
import { ApiError, getOrdersForExport, getSalesReport } from '../../utils/api'
import type { SalesReport } from '../../utils/api'
import { formatCurrency } from '../../utils/format'
import { ORDERS_CHANGED_EVENT } from '../../components/common/OrderLiveUpdates'
import './sales.css'

type Preset = 'today' | '7d' | '30d' | 'week' | 'month' | 'custom'

const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata' } catch { return 'Asia/Kolkata' } })()

const money = (paise: number) => formatCurrency(paise / 100)

/** Calendar day (YYYY-MM-DD) in the browser's time zone. */
function localDay(d: Date): string {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function rangeFor(preset: Exclude<Preset, 'custom'>): { from: string; to: string } {
  const today = new Date()
  const back = (n: number) => { const d = new Date(today); d.setDate(d.getDate() - n); return localDay(d) }
  switch (preset) {
    case 'today': return { from: localDay(today), to: localDay(today) }
    case '7d': return { from: back(6), to: localDay(today) }
    case '30d': return { from: back(29), to: localDay(today) }
    case 'week': { const offset = (today.getDay() + 6) % 7; return { from: back(offset), to: localDay(today) } }
    case 'month': return { from: localDay(new Date(today.getFullYear(), today.getMonth(), 1)), to: localDay(today) }
  }
}

function shortDate(day: string, withWeekday = false) {
  const d = new Date(`${day}T00:00:00`)
  return new Intl.DateTimeFormat('en-IN', withWeekday ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short' }).format(d)
}

function hourLabel(h: number) {
  const suffix = h < 12 ? 'am' : 'pm'
  return `${h % 12 === 0 ? 12 : h % 12}${suffix}`
}

const sourceLabels: Record<string, string> = { QR: 'QR (customer)', POS: 'POS (staff)', ZOMATO: 'Zomato', SWIGGY: 'Swiggy', PHONE: 'Phone' }
const statusLabels: Record<string, string> = { NEW: 'Waiting to accept', ACCEPTED: 'Accepted', PREPARING: 'Preparing', READY: 'Ready', SERVED: 'Served', COMPLETED: 'Completed', CANCELLED: 'Cancelled', REJECTED: 'Rejected' }
const typeLabels: Record<string, string> = { DINE_IN: 'Dine-in', TAKEAWAY: 'Takeaway', DELIVERY: 'Delivery' }

export function AdminSalesPage() {
  const { activeRestaurant, branches } = useRestaurant()
  const restaurantId = activeRestaurant?.id ?? null

  const [preset, setPreset] = useState<Preset>('7d')
  const [range, setRange] = useState(() => rangeFor('7d'))
  const [branchId, setBranchId] = useState<string>('')
  const [report, setReport] = useState<SalesReport | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestGen = useRef(0)

  const load = useCallback(async (silent = false) => {
    if (!restaurantId) return
    const gen = ++requestGen.current
    if (!silent) { setIsLoading(true); setError(null) }
    try {
      const data = await getSalesReport(restaurantId, { ...range, tz: TZ, branchId: branchId || undefined })
      if (gen !== requestGen.current) return
      setReport(data)
      setError(null)
    } catch (err) {
      if (gen !== requestGen.current || silent) return
      setError(err instanceof ApiError ? (err.details?.map((d) => d.message).join('. ') || err.message) : 'Failed to load sales report')
    } finally {
      if (gen === requestGen.current) setIsLoading(false)
    }
  }, [restaurantId, range, branchId])

  useEffect(() => { void load() }, [load])

  // New or changed orders update the figures automatically.
  useEffect(() => {
    let timer: number | undefined
    const onChanged = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void load(true), 800) }
    window.addEventListener(ORDERS_CHANGED_EVENT, onChanged)
    return () => { window.clearTimeout(timer); window.removeEventListener(ORDERS_CHANGED_EVENT, onChanged) }
  }, [load])

  function choose(p: Exclude<Preset, 'custom'>) { setPreset(p); setRange(rangeFor(p)) }

  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  /** Download the current range (and branch) as an Excel workbook. */
  async function exportExcel() {
    if (!restaurantId || !report) return
    setExporting(true)
    setExportError(null)
    try {
      const { orders, truncated } = await getOrdersForExport(restaurantId, { ...range, tz: TZ, branchId: branchId || undefined })
      const { buildSalesWorkbook } = await import('./salesExcel')
      const branchName = branchId ? branches.find((b) => b.id === branchId)?.name ?? 'Branch' : branches.length > 1 ? 'All branches' : branches[0]?.name ?? ''
      const blob = await buildSalesWorkbook({ restaurantName: activeRestaurant?.name ?? 'Restaurant', branchName, report, orders, truncated })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      const safe = (activeRestaurant?.name ?? 'restaurant').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'restaurant'
      a.download = `${safe}-sales-${range.from}-to-${range.to}.xlsx`
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    } catch (err) {
      setExportError(err instanceof ApiError ? err.message : 'Could not create the Excel file. Please try again.')
    } finally {
      setExporting(false)
    }
  }

  const s = report?.summary
  const change = useMemo(() => {
    if (!report) return null
    const prev = report.previous.totalSales
    if (prev === 0) return report.summary.totalSales > 0 ? { text: 'No sales in the previous period', cls: '' } : null
    const pct = Math.round(((report.summary.totalSales - prev) / prev) * 100)
    return { text: `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct)}% vs previous ${report.range.days} day${report.range.days === 1 ? '' : 's'} (${money(prev)})`, cls: pct >= 0 ? 'up' : 'down' }
  }, [report])

  const soldItems = report?.items.filter((i) => i.quantity > 0) ?? []
  const topItems = soldItems.slice(0, 5)
  // Least ordered: current dishes, fewest sold first (includes dishes with no orders).
  const leastItems = report ? [...report.items].filter((i) => i.isActive).sort((a, b) => a.quantity - b.quantity || a.sales - b.sales).slice(0, 5) : []
  const maxItemQty = Math.max(1, ...(report?.items.map((i) => i.quantity) ?? [1]))
  const maxDaily = Math.max(1, ...(report?.daily.map((d) => d.sales) ?? [1]))
  const maxWeekly = Math.max(1, ...(report?.weekly.map((w) => w.sales) ?? [1]))
  const hours = useMemo(() => {
    const map = new Map(report?.hourly.map((h) => [h.hour, h]) ?? [])
    return Array.from({ length: 24 }, (_, hour) => map.get(hour) ?? { hour, orders: 0, sales: 0 })
  }, [report])
  const maxHour = Math.max(1, ...hours.map((h) => h.orders))
  const busiest = [...hours].sort((a, b) => b.orders - a.orders)[0]
  const labelEvery = (report?.daily.length ?? 0) > 16 ? Math.ceil((report?.daily.length ?? 1) / 10) : 1

  return <>
    <header className="portal-page-heading">
      <div><span className="portal-page-eyebrow">ADMIN · FINANCE</span><h1>Sales & analytics</h1><p>Figures from real orders in your restaurant. They update automatically when orders change.</p></div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="portal-primary-button" onClick={() => void exportExcel()} disabled={!report || exporting}>{exporting ? <Loader2 size={14} className="portal-spin"/> : <FileSpreadsheet size={14}/>} {exporting ? 'Preparing…' : 'Export to Excel'}</button>
        <button className="portal-secondary-button" onClick={() => void load()} disabled={isLoading || !restaurantId}><RefreshCw size={14} className={isLoading ? 'portal-spin' : ''}/> Refresh</button>
      </div>
    </header>
    {exportError && <div className="portal-error-banner" role="alert"><AlertCircle size={16}/><span>{exportError}</span></div>}

    <div className="sales-toolbar" role="group" aria-label="Report range">
      {([['today', 'Today'], ['7d', 'Last 7 days'], ['week', 'This week'], ['30d', 'Last 30 days'], ['month', 'This month']] as const).map(([p, label]) => (
        <button key={p} type="button" className={`portal-secondary-button ${preset === p ? 'active' : ''}`} onClick={() => choose(p)}>{label}</button>
      ))}
      <input type="date" aria-label="From" value={range.from} max={range.to} onChange={(e) => { if (e.target.value) { setPreset('custom'); setRange((r) => ({ ...r, from: e.target.value })) } }}/>
      <span style={{ color: 'var(--rf-muted)', fontSize: 11 }}>to</span>
      <input type="date" aria-label="To" value={range.to} min={range.from} onChange={(e) => { if (e.target.value) { setPreset('custom'); setRange((r) => ({ ...r, to: e.target.value })) } }}/>
      {branches.length > 1 && (
        <select aria-label="Branch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
          <option value="">All branches</option>
          {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      )}
    </div>

    <p className="sales-note">Sales count orders that were accepted, prepared, served or completed. Orders still waiting for acceptance, and cancelled or rejected orders, are shown separately. Cash and online collected count payments recorded by staff ("Collect payment") on the day they were paid. Menu prices include GST (2.5% CGST + 2.5% SGST).</p>

    {error && <div className="portal-error-banner" role="alert"><AlertCircle size={16}/><span>{error}</span></div>}

    {!report && isLoading && <div className="portal-loading-state"><Loader2 className="portal-spin" size={24}/><span>Loading sales…</span></div>}

    {report && s && <>
      <div className="sales-kpis">
        <div className="sales-kpi"><small>Total sales</small><strong>{money(s.totalSales)}</strong>{change && <span className={change.cls}>{change.text}</span>}</div>
        <div className="sales-kpi"><small>Orders</small><strong>{s.orders}</strong><span>{report.previous.orders} in the previous period</span></div>
        <div className="sales-kpi"><small>Average order</small><strong>{money(s.averageOrderValue)}</strong><span>per sold order</span></div>
        <div className="sales-kpi"><small>Items sold</small><strong>{s.itemsSold}</strong><span>{soldItems.length} different dish{soldItems.length === 1 ? '' : 'es'}</span></div>
        <div className="sales-kpi"><small>Waiting to accept</small><strong>{s.pendingOrders}</strong><span>{money(s.pendingValue)} not yet counted</span></div>
        <div className="sales-kpi"><small>Cancelled / rejected</small><strong>{s.lostOrders}</strong><span>{money(s.lostValue)} lost</span></div>
        <div className="sales-kpi"><small>Cash collected</small><strong>{money(report.collected.cash)}</strong><span>payments marked "cash"</span></div>
        <div className="sales-kpi"><small>Online collected</small><strong>{money(report.collected.online)}</strong><span>UPI, card, Zomato/Swiggy · {report.collected.payments} payment{report.collected.payments === 1 ? '' : 's'} in total</span></div>
      </div>

      <div className="sales-grid">
        <section className="sales-panel">
          <h3>Daily sales</h3>
          <p>{shortDate(report.range.from)} – {shortDate(report.range.to)}</p>
          {s.totalSales === 0 ? <div className="sales-empty">No sales in this period yet.</div> : <>
            <div className="sales-bars" role="img" aria-label="Daily sales chart">
              {report.daily.map((d) => (
                <div key={d.date} className={`sales-bar ${d.sales === 0 ? 'zero' : ''}`} title={`${shortDate(d.date, true)}: ${money(d.sales)} · ${d.orders} order${d.orders === 1 ? '' : 's'}`}>
                  <i style={{ height: `${Math.max(1, (d.sales / maxDaily) * 100)}%` }}/>
                </div>
              ))}
            </div>
            <div className="sales-bar-labels">{report.daily.map((d, i) => <span key={d.date}>{i % labelEvery === 0 ? shortDate(d.date) : ''}</span>)}</div>
          </>}
        </section>
        <section className="sales-panel">
          <h3>Weekly sales</h3>
          <p>Weeks start on Monday</p>
          {report.weekly.length === 0 ? <div className="sales-empty">No sales in this period yet.</div> : (
            <ul className="sales-list">
              {report.weekly.map((w) => (
                <li key={w.weekStart}>
                  <span>Week of {shortDate(w.weekStart)}</span><strong>{money(w.sales)}</strong>
                  <div className="sales-meter"><i style={{ width: `${(w.sales / maxWeekly) * 100}%` }}/></div>
                  <small>{w.orders} order{w.orders === 1 ? '' : 's'}</small>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="sales-grid sales-grid-even">
        <section className="sales-panel">
          <h3>Most ordered dishes</h3>
          <p>By quantity sold</p>
          {topItems.length === 0 ? <div className="sales-empty">No dishes sold in this period.</div> : (
            <ul className="sales-list">
              {topItems.map((i, idx) => (
                <li key={i.menuItemId ?? i.name}>
                  <span>{idx + 1}. {i.name}</span><strong>{i.quantity} sold</strong>
                  <div className="sales-meter"><i style={{ width: `${(i.quantity / maxItemQty) * 100}%` }}/></div>
                  <small>{money(i.sales)} · in {i.orders} order{i.orders === 1 ? '' : 's'}</small>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="sales-panel">
          <h3>Least ordered dishes</h3>
          <p>Active dishes with the fewest sales, including dishes never ordered</p>
          {leastItems.length === 0 ? <div className="sales-empty">No active dishes on the menu.</div> : (
            <ul className="sales-list">
              {leastItems.map((i) => (
                <li key={i.menuItemId ?? i.name}>
                  <span>{i.name}</span><strong>{i.quantity === 0 ? 'Not ordered' : `${i.quantity} sold`}</strong>
                  <div className="sales-meter warn"><i style={{ width: `${(i.quantity / maxItemQty) * 100}%` }}/></div>
                  <small>{i.category ?? 'No category'} · {money(i.sales)}</small>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="sales-panel">
          <h3>Busiest hours</h3>
          <p>{busiest && busiest.orders > 0 ? `Busiest: ${hourLabel(busiest.hour)}–${hourLabel((busiest.hour + 1) % 24)} (${busiest.orders} order${busiest.orders === 1 ? '' : 's'})` : 'Orders by hour of day'}</p>
          {s.orders === 0 ? <div className="sales-empty">No sales in this period yet.</div> : <>
            <div className="sales-bars" style={{ height: 110 }} role="img" aria-label="Orders by hour">
              {hours.map((h) => (
                <div key={h.hour} className={`sales-bar ${h.orders === 0 ? 'zero' : ''}`} title={`${hourLabel(h.hour)}: ${h.orders} order${h.orders === 1 ? '' : 's'} · ${money(h.sales)}`}>
                  <i style={{ height: `${Math.max(1, (h.orders / maxHour) * 100)}%` }}/>
                </div>
              ))}
            </div>
            <div className="sales-bar-labels">{hours.map((h) => <span key={h.hour}>{h.hour % 6 === 0 ? hourLabel(h.hour) : ''}</span>)}</div>
          </>}
        </section>
      </div>

      <div className="sales-grid sales-grid-even">
        <BreakdownPanel title="By order source" rows={report.bySource.map((r) => ({ key: r.source, label: sourceLabels[r.source] ?? r.source, value: r.sales, sub: `${r.orders} order${r.orders === 1 ? '' : 's'}` }))}/>
        <BreakdownPanel title="By order type" rows={report.byOrderType.map((r) => ({ key: r.orderType, label: typeLabels[r.orderType] ?? r.orderType, value: r.sales, sub: `${r.orders} order${r.orders === 1 ? '' : 's'}` }))}/>
        <BreakdownPanel title="All orders by status" note="Includes waiting, cancelled and rejected" countOnly rows={report.byStatus.map((r) => ({ key: r.status, label: statusLabels[r.status] ?? r.status, value: r.orders, sub: money(r.value) }))}/>
      </div>

      <section className="portal-panel">
        <div className="portal-panel-toolbar"><div><strong>All dishes</strong><small>{report.items.length} dish{report.items.length === 1 ? '' : 'es'} · sorted by quantity sold</small></div></div>
        {report.items.length === 0 ? <div className="portal-empty"><strong>No dishes yet</strong><span>Add dishes under Menu management.</span></div> : (
          <div className="portal-table-scroll">
            <table className="portal-data-table">
              <thead><tr><th>DISH</th><th>CATEGORY</th><th>QTY SOLD</th><th>ORDERS</th><th>SALES</th><th>SHARE</th></tr></thead>
              <tbody>
                {report.items.map((i) => (
                  <tr key={i.menuItemId ?? i.name}>
                    <td><strong>{i.name}</strong>{!i.isActive && <small>Archived or removed</small>}</td>
                    <td>{i.category ?? '—'}</td>
                    <td>{i.quantity}</td>
                    <td>{i.orders}</td>
                    <td>{money(i.sales)}</td>
                    <td>{s.totalSales > 0 ? `${Math.round((i.sales / s.totalSales) * 100)}%` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>}
  </>
}

function BreakdownPanel({ title, note, rows, countOnly = false }: { title: string; note?: string; rows: Array<{ key: string; label: string; value: number; sub: string }>; countOnly?: boolean }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <section className="sales-panel">
      <h3>{title}</h3>
      <p>{note ?? 'Sold orders'}</p>
      {rows.length === 0 ? <div className="sales-empty">Nothing in this period.</div> : (
        <ul className="sales-list">
          {rows.map((r) => (
            <li key={r.key}>
              <span>{r.label}</span><strong>{countOnly ? r.value : money(r.value)}</strong>
              <div className="sales-meter"><i style={{ width: `${(r.value / max) * 100}%` }}/></div>
              <small>{r.sub}</small>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
