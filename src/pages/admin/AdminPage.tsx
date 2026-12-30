import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowRight, Banknote, ClipboardList, IndianRupee, QrCode, ReceiptText, Smartphone, Utensils } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { useRestaurant } from '../../context/RestaurantContext'
import { useMenu } from '../../context/MenuContext'
import { useTable } from '../../context/TableContext'
import { getDaySummary, getSalesReport } from '../../utils/api'
import type { DaySummary, SalesReport } from '../../utils/api'
import { ORDERS_CHANGED_EVENT } from '../../components/common/OrderLiveUpdates'
import { currentGreeting } from '../../utils/greeting'
import { formatCurrency, formatToday } from '../../utils/format'
import './admin-dashboard.css'
import './sales.css'

const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata' } catch { return 'Asia/Kolkata' } })()
const money = (paise: number) => formatCurrency(paise / 100)

function localDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function shortDate(day: string) {
  return new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric' }).format(new Date(`${day}T00:00:00`))
}

function MetricCard({ label, icon: Icon, value, caption, to, isLoading }: { label: string; icon: LucideIcon; value: string; caption: string; to: string; isLoading?: boolean }) {
  return <Link to={to} className="admin-metric-card" style={{ textDecoration: 'none', color: 'inherit' }}>
    <div className="admin-metric-top"><span className="admin-metric-label">{label}</span><span className="admin-metric-icon"><Icon size={17} strokeWidth={1.8} /></span></div>
    <strong className="admin-metric-value">{isLoading ? '…' : value}</strong>
    <div className="admin-metric-foot"><span>{caption}</span><ArrowRight size={13} /></div>
  </Link>
}

export function AdminPage() {
  const { user } = useAuth()
  const { activeRestaurant, activeBranch, isLoadingRestaurants, error: restaurantError } = useRestaurant()
  const { items, isLoading: isLoadingMenu } = useMenu()
  const { tables, isLoading: isLoadingTables } = useTable()

  const [today, setToday] = useState<DaySummary | null>(null)
  const [week, setWeek] = useState<SalesReport | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const gen = useRef(0)
  const restaurantId = activeRestaurant?.id
  const branchId = activeBranch?.id

  const load = useCallback(async () => {
    if (!restaurantId) return
    const g = ++gen.current
    const now = new Date()
    const from = new Date(now); from.setDate(from.getDate() - 6)
    try {
      const [day, report] = await Promise.all([
        getDaySummary(restaurantId, { tz: TZ, branchId }),
        getSalesReport(restaurantId, { from: localDay(from), to: localDay(now), tz: TZ, branchId }),
      ])
      if (g !== gen.current) return
      setToday(day)
      setWeek(report)
      setLoadError(null)
    } catch {
      if (g === gen.current) setLoadError('Sales figures could not be loaded right now. They will retry when orders change.')
    }
  }, [restaurantId, branchId])

  useEffect(() => { setToday(null); setWeek(null); void load() }, [load])
  // New or changed orders and payments update the figures automatically.
  useEffect(() => {
    let t: number | undefined
    const onChanged = () => { window.clearTimeout(t); t = window.setTimeout(() => void load(), 800) }
    window.addEventListener(ORDERS_CHANGED_EVENT, onChanged)
    return () => { window.clearTimeout(t); window.removeEventListener(ORDERS_CHANGED_EVENT, onChanged) }
  }, [load])

  const greeting = currentGreeting(user?.name?.split(' ')[0])
  const hour = new Date().getHours()
  const greetingEmoji = hour >= 5 && hour < 17 ? '☀' : '🌙'
  const maxDaily = useMemo(() => Math.max(1, ...(week?.daily.map((d) => d.sales) ?? [1])), [week])

  if (isLoadingRestaurants) {
    return <div className="admin-dashboard"><div className="admin-loading-state"><span className="admin-loading-spinner" /><p>Loading restaurant data...</p></div></div>
  }
  if (restaurantError) {
    return <div className="admin-dashboard"><div className="admin-error-state"><AlertCircle size={24} /><p>{restaurantError}</p></div></div>
  }
  if (!activeRestaurant) {
    return <div className="admin-dashboard"><div className="admin-empty-state"><AlertCircle size={24} /><h2>No restaurant access</h2><p>Your account is not linked to a restaurant yet. Contact your platform administrator.</p></div></div>
  }

  const locationDisplay = activeBranch ? `${activeBranch.name} · ${activeRestaurant.name}` : activeRestaurant.name
  const activeItems = items.filter((item) => item.isActive).length
  const enabledTables = tables.filter((table) => table.isEnabled).length
  const loadingSales = !today && !loadError
  const avgToday = today && today.orders > 0 ? Math.round(today.totalSales / today.orders) : 0
  const topDishes = (week?.items ?? []).filter((i) => i.quantity > 0).slice(0, 5)
  const maxQty = Math.max(1, ...topDishes.map((i) => i.quantity))

  return <div className="admin-dashboard">
    <div className="admin-page-heading">
      <div>
        <div className="admin-heading-eyebrow">{formatToday(new Date(), 'en-IN').toUpperCase()}</div>
        <h1>{greeting} <span aria-hidden="true">{greetingEmoji}</span></h1>
        <p>A clear picture of your restaurant, all in one place. Figures update automatically.</p>
      </div>
      <div className="admin-location-note"><span className="admin-location-dot admin-location-live" /> {locationDisplay}</div>
    </div>

    {loadError && <div className="admin-data-notice"><AlertCircle size={16} /><span>{loadError}</span></div>}

    <section className="admin-metric-grid" aria-label="Today">
      <MetricCard label="Today's sales" icon={IndianRupee} isLoading={loadingSales} value={today ? money(today.totalSales) : '—'} caption={today ? `${today.orders} order${today.orders === 1 ? '' : 's'} today` : 'Sales & analytics'} to="/admin/sales" />
      <MetricCard label="Average order today" icon={ReceiptText} isLoading={loadingSales} value={today ? money(avgToday) : '—'} caption={week ? `7-day average ${money(week.summary.averageOrderValue)}` : 'Per sold order'} to="/admin/sales" />
      <MetricCard label="Cash collected today" icon={Banknote} isLoading={loadingSales} value={today ? money(today.collected.cash) : '—'} caption={today ? `${money(today.unpaid)} not paid yet` : 'Counter payments'} to="/admin/sales" />
      <MetricCard label="Online collected today" icon={Smartphone} isLoading={loadingSales} value={today ? money(today.collected.online) : '—'} caption="UPI, card, Zomato/Swiggy" to="/admin/sales" />
    </section>

    <section className="admin-metric-grid" aria-label="Restaurant">
      <MetricCard label="Active menu items" icon={Utensils} isLoading={isLoadingMenu} value={new Intl.NumberFormat('en-IN').format(activeItems)} caption="Manage menu" to="/admin/menu" />
      <MetricCard label="Enabled tables" icon={QrCode} isLoading={isLoadingTables} value={new Intl.NumberFormat('en-IN').format(enabledTables)} caption={activeBranch ? `In ${activeBranch.name}` : 'Manage tables'} to="/admin/tables" />
      <MetricCard label="Sales · last 7 days" icon={IndianRupee} isLoading={!week && !loadError} value={week ? money(week.summary.totalSales) : '—'} caption={week ? `${week.summary.orders} orders` : 'Sales & analytics'} to="/admin/sales" />
      <MetricCard label="Orders" icon={ClipboardList} value="Open" caption="View live orders" to="/admin/orders" />
    </section>

    <div className="sales-grid" style={{ marginTop: 4 }}>
      <section className="sales-panel">
        <h3>Sales trend · last 7 days</h3>
        <p><Link to="/admin/sales" className="portal-text-link">Full sales & analytics →</Link></p>
        {!week ? (
          <div className="sales-empty">{loadError ? 'Not available right now.' : 'Loading…'}</div>
        ) : week.summary.totalSales === 0 ? (
          <div className="sales-empty">No sales in the last 7 days yet. Accepted orders will appear here.</div>
        ) : <>
          <div className="sales-bars" role="img" aria-label="Daily sales, last 7 days">
            {week.daily.map((d) => (
              <div key={d.date} className={`sales-bar ${d.sales === 0 ? 'zero' : ''}`} title={`${shortDate(d.date)}: ${money(d.sales)} · ${d.orders} order${d.orders === 1 ? '' : 's'}`}>
                <i style={{ height: `${Math.max(1, (d.sales / maxDaily) * 100)}%` }} />
              </div>
            ))}
          </div>
          <div className="sales-bar-labels">{week.daily.map((d) => <span key={d.date}>{shortDate(d.date)}</span>)}</div>
        </>}
      </section>
      <section className="sales-panel">
        <h3>Top dishes · last 7 days</h3>
        <p>By quantity sold</p>
        {topDishes.length === 0 ? (
          <div className="sales-empty">{week ? 'No dishes sold yet.' : 'Loading…'}</div>
        ) : (
          <ul className="sales-list">
            {topDishes.map((i, idx) => (
              <li key={i.menuItemId ?? i.name}>
                <span>{idx + 1}. {i.name}</span><strong>{i.quantity} sold</strong>
                <div className="sales-meter"><i style={{ width: `${(i.quantity / maxQty) * 100}%` }} /></div>
                <small>{money(i.sales)}</small>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>

    <div className="admin-dashboard-footer">
      <span>RestroFlow overview</span>
      <span>{activeRestaurant.name}</span>
    </div>
  </div>
}
