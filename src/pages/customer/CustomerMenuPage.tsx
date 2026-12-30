import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowLeft, LoaderCircle, Minus, Plus, ReceiptText, RefreshCw, Search, ShoppingBag, Trash2, UtensilsCrossed, X } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { CustomerLayout } from '../../layouts/CustomerLayout'
import { MenuItemCard } from '../../components/customer/MenuItemCard'
import { CustomerOrderTracking } from './GuestOrderTracking'
import {
  ApiError,
  createGuestOrder,
  getPublicMenu,
  resolvePublicQR,
} from '../../utils/api'
import type {
  CreateGuestOrderInput,
  PublicMenuCategory,
  PublicMenuItem,
  PublicMenuModifierGroup,
  PublicMenuResponse,
  PublicQRResolution,
} from '../../utils/api'
import type { CustomerMenuItem } from '../../types'
import { formatCurrency } from '../../utils/format'
import { GstBreakdownRows } from '../../components/common/GstBreakdown'
import { ThemeToggle } from '../../components/common/ThemeToggle'
import { MyOrdersPanel } from './MyOrdersPanel'
import { addMyOrder, readMyOrders } from './myOrders'
import type { MyOrder } from './myOrders'
import './customer-menu.css'
import './customer-live.css'

type ChosenModifier = { groupId: string; optionId: string; groupName: string; optionName: string; priceInSmallestUnit: number }
type CartLine = { lineId: string; item: PublicMenuItem; quantity: number; modifiers: ChosenModifier[]; instructions: string }
type Customizer = { item: PublicMenuItem; lineId?: string; quantity: number; selectedIds: string[]; instructions: string }
type PageStage = 'menu' | 'checkout' | 'tracking'
type LiveMenuItem = CustomerMenuItem & { source: PublicMenuItem }

const trackingStoragePrefix = 'restroflow:guest-tracking:'
const submissionStoragePrefix = 'restroflow:guest-submit:'
function uuid() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  const bytes = new Uint8Array(16)
  globalThis.crypto?.getRandomValues?.(bytes)
  if (!bytes.some(Boolean)) for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.random() * 256
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  return [...bytes].map((value, index) => `${index === 4 || index === 6 || index === 8 || index === 10 ? '-' : ''}${value.toString(16).padStart(2, '0')}`).join('')
}

function mapItem(item: PublicMenuItem, category: PublicMenuCategory): LiveMenuItem {
  const veg = item.foodType === 'VEG' || item.foodType === 'VEGAN'
  return {
    id: item.id, categoryId: category.id, category: category.name, name: item.name,
    description: item.description ?? '', imageUrl: item.imageUrl ?? undefined,
    price: item.priceInSmallestUnit / 100, foodType: veg ? 'veg' : 'non-veg',
    isVegetarian: veg, available: true, isActive: true, popular: item.isPopular, addons: [], source: item,
  }
}

function validPublicMenu(menu: PublicMenuResponse, branchId: string) {
  return Boolean(menu && menu.restaurant && menu.branch &&
    typeof menu.restaurant.id === 'string' && typeof menu.restaurant.name === 'string' &&
    typeof menu.branch.id === 'string' && menu.branch.id === branchId &&
    Array.isArray(menu.categories) && menu.categories.every(category => typeof category.id === 'string' &&
      typeof category.name === 'string' && Array.isArray(category.items)))
}

function sessionRead(key: string): string | null {
  try { return window.sessionStorage.getItem(key) } catch { return null }
}
function sessionWrite(key: string, value: string) {
  try { window.sessionStorage.setItem(key, value); return true } catch { return false }
}
function sessionRemove(key: string) {
  try { window.sessionStorage.removeItem(key) } catch { /* storage can be disabled */ }
}

function itemCurrency(value: number) { return formatCurrency(value / 100) }
function detailError(cause: unknown) {
  if (!(cause instanceof ApiError)) return 'The restaurant service could not be reached. Please retry.'
  if (cause.status === 404) return 'This QR code, restaurant, branch, or menu is no longer available. Scan the current table QR code.'
  if (cause.status === 429) return 'Too many menu requests were made. Please wait a moment and try again.'
  return cause.message || 'The restaurant service could not complete the request.'
}

export function CustomerMenuPage() {
  const { restaurantSlug = '', tableId: branchId = '' } = useParams<{ restaurantSlug: string; tableId: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const qrToken = searchParams.get('qrToken') ?? ''
  const trackingSessionId = searchParams.get('tracking')
  const [stage, setStage] = useState<PageStage>(() => trackingSessionId ? 'tracking' : 'menu')
  const [menu, setMenu] = useState<PublicMenuResponse | null>(null)
  const [tableLabel, setTableLabel] = useState('')
  const [loading, setLoading] = useState(true)
  const [menuReload, setMenuReload] = useState(0)
  const [error, setError] = useState('')
  const [categoryId, setCategoryId] = useState('all')
  const [foodFilter, setFoodFilter] = useState<'all' | 'veg' | 'non-veg'>('all')
  const [search, setSearch] = useState('')
  const [cart, setCart] = useState<CartLine[]>([])
  const [customizer, setCustomizer] = useState<Customizer | null>(null)
  const [cartOpen, setCartOpen] = useState(false)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [orderInstructions, setOrderInstructions] = useState('')
  // Eat here or take it packed (sent to the kitchen on the KOT)
  const [orderType, setOrderType] = useState<'DINE_IN' | 'TAKEAWAY'>('DINE_IN')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [submissionBlocked, setSubmissionBlocked] = useState(false)
  const [trackingTokenFallback, setTrackingTokenFallback] = useState<string | null>(null)
  const submitLock = useRef(false)
  const submissionAttempt = useRef<{ fingerprint: string; token: string } | null>(null)
  const visibleCategories = menu?.categories ?? []
  const allItems = useMemo(() => visibleCategories.flatMap(category => category.items.map(item => mapItem(item, category))), [visibleCategories])
  const subtotalEstimate = cart.reduce((sum, line) => sum + line.quantity * (line.item.priceInSmallestUnit + line.modifiers.reduce((amount, modifier) => amount + modifier.priceInSmallestUnit, 0)), 0)
  const itemCount = cart.reduce((sum, line) => sum + line.quantity, 0)
  const categoriesWithItems = visibleCategories.filter(category => category.items.length > 0)

  useEffect(() => {
    let active = true
    setMenu(null); setTableLabel(''); setCart([]); setError(''); setLoading(true)
    if (trackingSessionId) { setStage('tracking'); setLoading(false); return () => { active = false } }
    setStage('menu')
    if (!restaurantSlug || !branchId || !qrToken) {
      setError('A current table QR code is required to place an order. Scan the QR code at your table.')
      setLoading(false)
      return () => { active = false }
    }
    const load = async () => {
      try {
        const resolution: PublicQRResolution = await resolvePublicQR(qrToken)
        if (!active) return
        if (resolution.restaurant.slug !== restaurantSlug || resolution.branch.id !== branchId ||
          !resolution.table.label || !resolution.menuUrl) {
          setError('The QR code does not match this restaurant and branch. Scan the QR code at your table again.')
          setLoading(false)
          return
        }
        const publicMenu = await getPublicMenu(resolution.restaurant.slug, resolution.branch.id)
        if (!active) return
        if (!validPublicMenu(publicMenu, branchId) || publicMenu.restaurant.name !== resolution.restaurant.name) {
          setError('The live menu did not match the restaurant and branch resolved from this QR code.')
          setLoading(false)
          return
        }
        // Labels are often already "Table 1"; keep just "1" so the page reads "Table 1", not "Table Table 1"
        setTableLabel(resolution.table.label.trim().replace(/^table\s*/i, '') || resolution.table.label)
        setMenu(publicMenu)
        setLoading(false)
      } catch (cause) {
        if (!active) return
        setError(detailError(cause))
        setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [restaurantSlug, branchId, qrToken, trackingSessionId, menuReload])

  const filteredItems = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    return allItems.filter(item => {
      const matchesCategory = categoryId === 'all' || item.categoryId === categoryId
      const matchesFood = foodFilter === 'all' || item.foodType === foodFilter
      const matchesSearch = !query || `${item.name} ${item.description} ${item.category}`.toLocaleLowerCase().includes(query)
      return matchesCategory && matchesFood && matchesSearch
    })
  }, [allItems, categoryId, foodFilter, search])

  function beginAdd(item: CustomerMenuItem) {
    const liveItem = (item as LiveMenuItem).source
    setSubmitError('')
    setCustomizer({ item: liveItem, quantity: 1, selectedIds: [], instructions: '' })
  }
  function beginEdit(line: CartLine) {
    setCustomizer({ item: line.item, lineId: line.lineId, quantity: line.quantity, selectedIds: line.modifiers.map(modifier => modifier.optionId), instructions: line.instructions })
    setCartOpen(false)
  }
  function saveCustomization(selection: { quantity: number; selectedIds: string[]; instructions: string }) {
    if (!customizer) return
    const modifierGroups = customizer.item.modifiers ?? []
    const modifiers = modifierGroups.flatMap(group => group.options
      .filter(option => selection.selectedIds.includes(option.id))
      .map(option => ({ groupId: group.id, optionId: option.id, groupName: group.name, optionName: option.name, priceInSmallestUnit: option.priceInSmallestUnit })))
    const line: CartLine = { lineId: customizer.lineId ?? uuid(), item: customizer.item, quantity: selection.quantity, modifiers, instructions: selection.instructions.trim() }
    setCart(current => customizer.lineId ? current.map(existing => existing.lineId === customizer.lineId ? line : existing) : [...current, line])
    setCustomizer(null)
  }
  function updateQuantity(lineId: string, quantity: number) {
    setCart(current => quantity <= 0 ? current.filter(line => line.lineId !== lineId) : current.map(line => line.lineId === lineId ? { ...line, quantity: Math.min(100, quantity) } : line))
  }
  function backToMenu() {
    setSearchParams(qrToken ? { qrToken } : {}, { replace: true })
    setStage('menu')
  }
  /** Open one of "Your orders" again (status, pay by UPI). */
  function openMyOrder(order: MyOrder) {
    sessionWrite(`${trackingStoragePrefix}${order.trackingSessionId}`, order.token)
    setTrackingTokenFallback(order.token)
    setStage('tracking')
    setSearchParams(qrToken ? { tracking: order.trackingSessionId, qrToken } : { tracking: order.trackingSessionId }, { replace: false })
    window.scrollTo({ top: 0 })
  }
  const myOrderCount = useMemo(() => (restaurantSlug ? readMyOrders(restaurantSlug).length : 0), [restaurantSlug, stage])
  function checkout() {
    if (!cart.length || !menu || !qrToken) return
    setSubmitError('')
    setStage('checkout')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function placeOrder() {
    if (submitLock.current || submitting || submissionBlocked) return
    setSubmitError('')
    if (!menu || !qrToken || !cart.length) { setSubmitError('Your QR session or cart is missing. Rescan the table QR code and try again.'); return }
    if (!customerName.trim()) { setSubmitError('Enter your name to place this order.'); return }
    if (!customerPhone.trim()) { setSubmitError('Enter a phone number with country code, such as +919876543210.'); return }
    const payload: Omit<CreateGuestOrderInput, 'submissionToken'> = {
      qrToken, branchId, orderType,
      items: cart.map(line => ({
        menuItemId: line.item.id, quantity: line.quantity,
        ...(line.modifiers.length ? { modifiers: line.modifiers.map(modifier => ({ modifierOptionId: modifier.optionId })) } : {}),
        ...(line.instructions.trim() ? { specialInstructions: line.instructions.trim() } : {}),
      })),
      customer: { name: customerName.trim(), phone: customerPhone.trim() },
      ...(orderInstructions.trim() ? { specialInstructions: orderInstructions.trim() } : {}),
    }
    const fingerprint = JSON.stringify(payload)
    const attemptKey = `${submissionStoragePrefix}${qrToken}`
    let submissionToken = submissionAttempt.current?.fingerprint === fingerprint ? submissionAttempt.current.token : ''
    try {
      const existing = sessionRead(attemptKey)
      if (existing) {
        const record = JSON.parse(existing) as { fingerprint?: string; submissionToken?: string }
        if (record.fingerprint === fingerprint && record.submissionToken) submissionToken = record.submissionToken
      }
    } catch { /* ignore an incomplete prior browser record */ }
    if (!submissionToken) {
      submissionToken = uuid()
      submissionAttempt.current = { fingerprint, token: submissionToken }
      sessionWrite(attemptKey, JSON.stringify({ fingerprint, submissionToken }))
    }
    submitLock.current = true
    setSubmitting(true)
    try {
      const created = await createGuestOrder({ ...payload, submissionToken })
      sessionRemove(attemptKey)
      submissionAttempt.current = null
      const trackingSessionId = uuid()
      const trackingStored = sessionWrite(`${trackingStoragePrefix}${trackingSessionId}`, created.trackingToken)
      // Remember it under "My orders" so it stays reachable after going back to the menu
      addMyOrder(restaurantSlug, {
        trackingSessionId,
        token: created.trackingToken,
        placedAt: new Date().toISOString(),
        orderNumber: created.order.orderNumber,
        tokenNumber: created.order.tokenNumber,
        totalInSmallestUnit: created.order.totalInSmallestUnit,
      })
      setTrackingTokenFallback(trackingStored ? null : created.trackingToken)
      setCart([])
      setStage('tracking')
      setSearchParams({ tracking: trackingSessionId, qrToken }, { replace: true })
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) {
        setSubmissionBlocked(true)
        setSubmitError('The server detected this submission token as already used. Your order may already exist. This screen will not send it again; check with restaurant staff if you did not receive a confirmation.')
      } else if (cause instanceof ApiError && cause.status === 400) {
        const details = cause.details?.map(detail => detail.message).join(' ')
        setSubmitError(details || cause.message || 'Please review your customer details and selected items.')
      } else if (cause instanceof ApiError && cause.status === 404) {
        setSubmitError('The QR code or one of the selected menu items is no longer available. Rescan the current table QR code and review the menu.')
      } else if (cause instanceof ApiError && cause.status === 429) {
        setSubmitError('Too many order requests were made. Wait briefly before trying again.')
      } else setSubmitError(cause instanceof ApiError ? cause.message : 'Order submission failed. Your cart is retained; retrying will use the same idempotency token.')
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  const lineTotal = (line: CartLine) => (line.item.priceInSmallestUnit + line.modifiers.reduce((sum, modifier) => sum + modifier.priceInSmallestUnit, 0)) * line.quantity
  return <CustomerLayout><div className="customer-menu-app customer-live-app">
    <header className="menu-topbar"><Link className="menu-brand" to={qrToken ? `/menu/${encodeURIComponent(restaurantSlug)}/${encodeURIComponent(branchId)}?qrToken=${encodeURIComponent(qrToken)}` : '/'}><span className="menu-brand-mark"><UtensilsCrossed size={18}/></span><span className="menu-brand-name">{menu?.restaurant.name ?? 'RestroFlow'}<small>LIVE RESTAURANT MENU</small></span></Link><span className="menu-table-pill"><span className="table-pill-dot"/> {orderType === 'TAKEAWAY' ? 'PACK' : 'DINE IN'} <i/> TABLE {tableLabel || '...'}</span>{stage === 'menu' && menu && <button className="customer-live-refresh" type="button" onClick={() => setMenuReload(value => value + 1)} disabled={loading} aria-label="Refresh live menu"><RefreshCw size={14}/><span>Refresh</span></button>}<ThemeToggle className="customer-live-refresh" />{myOrderCount > 0 && <button type="button" className="customer-live-refresh my-orders-header-button" onClick={() => { if (stage !== 'menu') backToMenu(); window.setTimeout(() => document.getElementById('my-orders')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60) }} aria-label={`My orders (${myOrderCount})`}><ReceiptText size={14}/><span>My orders</span><i>{myOrderCount}</i></button>}{stage !== 'tracking' && <button className="menu-header-cart" type="button" onClick={() => setCartOpen(true)}><ShoppingBag size={17}/><span>Order</span>{itemCount > 0 && <i>{itemCount}</i>}</button>}</header>

    {stage === 'tracking' ? <CustomerOrderTracking trackingSessionId={trackingSessionId} tokenFallback={trackingTokenFallback} onBack={backToMenu}/> : loading ? <main className="customer-live-state"><LoaderCircle size={22} className="customer-qr-spin"/><h1>Loading your live menu</h1><p>Checking the QR code and retrieving available branch items…</p></main> : error ? <main className="customer-live-state" role="alert"><span className="customer-live-error-icon"><AlertCircle size={20}/></span><h1>We could not open this table menu</h1><p>{error}</p><Link className="tracking-menu-button" to="/">Return to RestroFlow</Link></main> : !menu ? null : stage === 'checkout' ? <main className="customer-checkout-page customer-live-checkout"><button className="checkout-back-button" type="button" onClick={backToMenu}><ArrowLeft size={15}/> Back to menu</button><div className="checkout-heading"><span className="checkout-kicker">GUEST QR ORDER</span><h1>Review your order</h1><p>Your order is linked to {menu.restaurant.name}, table {tableLabel}.</p></div>{submitError && <div className="customer-live-error" role="alert"><AlertCircle size={16}/>{submitError}</div>}<div className="checkout-layout"><section className="checkout-main-column"><section className="checkout-info-card"><div className="checkout-card-heading"><span className="checkout-step-number">01</span><div><h2>Dine in or pack?</h2><p>Tell the kitchen how to serve your order.</p></div></div><div className="order-type-choice" role="radiogroup" aria-label="Dine in or pack">{([['DINE_IN', 'Dine in', `Served at ${tableLabel ? `table ${tableLabel}` : 'your table'}`, UtensilsCrossed], ['TAKEAWAY', 'Pack', 'Packed to take away (parcel)', ShoppingBag]] as const).map(([value, label, hint, Icon]) => <button key={value} type="button" role="radio" aria-checked={orderType === value} className={`order-type-option${orderType === value ? ' order-type-option-active' : ''}`} onClick={() => setOrderType(value)}><Icon size={18}/><span><strong>{label}</strong><small>{hint}</small></span></button>)}</div></section><section className="checkout-info-card"><div className="checkout-card-heading"><span className="checkout-step-number">02</span><div><h2>Your details</h2><p>No account required. These details identify your order.</p></div></div><label className="customer-live-field">Name<input value={customerName} maxLength={100} autoComplete="name" onChange={event => setCustomerName(event.target.value)} placeholder="Your name"/></label><label className="customer-live-field">Phone<input value={customerPhone} maxLength={20} inputMode="tel" autoComplete="tel" onChange={event => setCustomerPhone(event.target.value)} placeholder="+919876543210"/></label></section><section className="checkout-info-card"><div className="checkout-card-heading"><span className="checkout-step-number">03</span><div><h2>Kitchen instructions</h2><p>Optional note for the restaurant team.</p></div></div><textarea className="customer-live-order-note" value={orderInstructions} maxLength={1000} onChange={event => setOrderInstructions(event.target.value)} placeholder="Anything the team should know?"/></section></section><aside className="checkout-summary-card"><div className="checkout-summary-heading"><div><span className="checkout-step-number">04</span><h2>Order summary</h2></div><span>{itemCount} {itemCount === 1 ? 'item' : 'items'}</span></div><div className="checkout-lines">{cart.map(line => <div className="checkout-line" key={line.lineId}><div><strong><span>{line.quantity} ×</span> {line.item.name}</strong>{line.modifiers.map(modifier => <small key={modifier.optionId}>+ {modifier.optionName}</small>)}{line.instructions && <small>Note: {line.instructions}</small>}</div><span>{itemCurrency(lineTotal(line))}</span></div>)}</div><div className="checkout-totals"><GstBreakdownRows totalPaise={subtotalEstimate} rowClass="" totalClass="checkout-total" totalLabel="Total to pay"/></div><p className="customer-live-price-note">The server validates current menu prices and calculates the final total. No payment is collected here.</p><button className="checkout-place-button" type="button" disabled={submitting || submissionBlocked || !cart.length || !customerName.trim() || !customerPhone.trim()} onClick={() => void placeOrder()}>{submitting ? <><LoaderCircle size={16} className="customer-qr-spin"/> Sending order…</> : 'Place order'} </button></aside></div></main> : <main className="menu-page-content"><MyOrdersPanel key={`${restaurantSlug}:${stage}`} restaurantSlug={restaurantSlug} onOpen={openMyOrder}/><section className="menu-welcome-banner"><div className="menu-banner-copy"><span className="menu-banner-kicker"><UtensilsCrossed size={12}/> LIVE RESTAURANT MENU</span><h1>Welcome to the table<br/><em>{menu.restaurant.name}.</em></h1><p>Browse the current menu and send your order to the restaurant.</p><span className="menu-banner-table"><span className="banner-table-icon">{tableLabel}</span> Table {tableLabel} · {menu.branch.name}</span></div><div className="menu-banner-art"><div className="menu-art-disc menu-art-disc-back"/><div className="menu-art-disc menu-art-disc-front"><UtensilsCrossed size={42}/></div></div></section><div className="menu-and-cart-layout"><div className="menu-catalog-column"><div className="menu-tools-row"><div><span className="menu-section-eyebrow">AVAILABLE AT THIS BRANCH</span><h2>Explore the menu</h2></div><label className="menu-search"><Search size={16}/><input value={search} onChange={event => setSearch(event.target.value)} aria-label="Search menu" placeholder="Search dishes"/>{search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={14}/></button>}</label></div><div className="menu-food-filters" aria-label="Filter by food type">{(['all', 'veg', 'non-veg'] as const).map(filter => <button type="button" key={filter} aria-pressed={foodFilter === filter} className={foodFilter === filter ? 'menu-food-filter-active' : ''} onClick={() => setFoodFilter(filter)}>{filter === 'all' ? 'All' : filter === 'veg' ? 'Veg' : 'Non-Veg'}</button>)}</div><nav className="menu-category-nav" aria-label="Menu categories"><button className={categoryId === 'all' ? 'menu-category-active' : ''} type="button" aria-pressed={categoryId === 'all'} onClick={() => setCategoryId('all')}>All categories <span>{allItems.length}</span></button>{categoriesWithItems.map(category => <button key={category.id} className={categoryId === category.id ? 'menu-category-active' : ''} type="button" aria-pressed={categoryId === category.id} onClick={() => setCategoryId(category.id)}>{category.name}<span>{category.items.length}</span></button>)}</nav>{filteredItems.length ? <section className="menu-category-section"><div className="menu-category-heading"><div><span className="menu-category-count">{filteredItems.length} AVAILABLE</span><h2>{categoryId === 'all' ? 'All dishes' : categoriesWithItems.find(category => category.id === categoryId)?.name}</h2></div></div><div className="menu-item-grid">{filteredItems.map(item => <MenuItemCard key={item.id} item={item} quantityInCart={cart.filter(line => line.item.id === item.id).reduce((sum, line) => sum + line.quantity, 0)} onAdd={beginAdd}/>)}</div></section> : <div className="menu-search-empty"><span><Search size={19}/></span><strong>{allItems.length ? 'No dishes found' : 'The live menu is empty'}</strong><p>{allItems.length ? 'Try another category, search term, or food type.' : 'There are no available dishes for this branch right now.'}</p>{allItems.length > 0 && <button type="button" onClick={() => { setSearch(''); setCategoryId('all'); setFoodFilter('all') }}>Show all dishes</button>}</div>}<div className="menu-bottom-note"><span><UtensilsCrossed size={14}/> Live menu for {menu.branch.name}</span><span>Prices in {menu.restaurant.currency}</span><small>Final prices are validated by the restaurant when the order is submitted.</small></div></div><aside className="menu-cart-aside"><LiveCart lines={cart} count={itemCount} subtotal={subtotalEstimate} tableLabel={tableLabel} orderType={orderType} onQuantity={updateQuantity} onRemove={id => setCart(current => current.filter(line => line.lineId !== id))} onEdit={beginEdit} onCheckout={checkout}/></aside></div>{itemCount > 0 && <button type="button" className="mobile-cart-dock" onClick={() => setCartOpen(true)}><span className="mobile-cart-count"><ShoppingBag size={16}/>{itemCount}</span><span>Review your order</span><strong>{itemCurrency(subtotalEstimate)}</strong></button>}{cartOpen && <div className="mobile-cart-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setCartOpen(false) }}><div className="mobile-cart-drawer"><div className="mobile-drawer-heading"><span><strong>Your order</strong><small>Table {tableLabel}</small></span><button type="button" onClick={() => setCartOpen(false)} aria-label="Close cart"><X size={18}/></button></div><LiveCart lines={cart} count={itemCount} subtotal={subtotalEstimate} tableLabel={tableLabel} orderType={orderType} onQuantity={updateQuantity} onRemove={id => setCart(current => current.filter(line => line.lineId !== id))} onEdit={beginEdit} onCheckout={() => { setCartOpen(false); checkout() }}/></div></div>}{customizer && <ModifierCustomizer item={customizer.item} initial={customizer} editing={Boolean(customizer.lineId)} onClose={() => setCustomizer(null)} onSave={saveCustomization}/>}</main>}
    {stage === 'tracking' && menu && <footer className="menu-footer"><span>{menu.restaurant.name}</span><i>·</i><span>Powered by RestroFlow</span><span className="menu-footer-live">LIVE ORDER</span></footer>}
    {stage !== 'tracking' && menu && <footer className="menu-footer"><span>{menu.restaurant.name}</span><i>·</i><span>Powered by RestroFlow</span><span className="menu-footer-live">LIVE MENU</span></footer>}
  </div></CustomerLayout>
}

function LiveCart({ lines, count, subtotal, tableLabel, orderType, onQuantity, onRemove, onEdit, onCheckout }: {
  lines: CartLine[]; count: number; subtotal: number; tableLabel: string; orderType: 'DINE_IN' | 'TAKEAWAY'
  onQuantity: (id: string, quantity: number) => void; onRemove: (id: string) => void
  onEdit: (line: CartLine) => void; onCheckout: () => void
}) {
  return <section className="customer-cart-panel" aria-label="Your order"><div className="cart-panel-heading"><div><span className="cart-heading-icon"><ShoppingBag size={16}/></span><div><h2>Your order</h2><small>{count} {count === 1 ? 'item' : 'items'}</small></div></div><span className="cart-table-label">{orderType === 'TAKEAWAY' ? 'PACK' : 'DINE IN'} · TABLE {tableLabel}</span></div>{!lines.length ? <div className="cart-empty"><span className="cart-empty-illustration"><ShoppingBag size={22}/></span><strong>Your order is waiting</strong><p>Add an available dish to get started.</p></div> : <><div className="cart-lines">{lines.map(line => <article className="cart-line" key={line.lineId}><div className="cart-line-top"><div><strong>{line.item.name}</strong><span>{itemCurrency(line.item.priceInSmallestUnit + line.modifiers.reduce((sum, modifier) => sum + modifier.priceInSmallestUnit, 0))} each</span></div><button type="button" className="cart-remove-button" onClick={() => onRemove(line.lineId)} aria-label={`Remove ${line.item.name}`}><Trash2 size={14}/></button></div>{(line.modifiers.length > 0 || line.instructions) && <div className="cart-line-options">{line.modifiers.map(modifier => <span key={modifier.optionId}>+ {modifier.optionName}</span>)}{line.instructions && <span>Note: {line.instructions}</span>}</div>}<div className="cart-line-bottom"><div className="cart-quantity-stepper"><button type="button" onClick={() => onQuantity(line.lineId, line.quantity - 1)} aria-label="Decrease quantity"><Minus size={12}/></button><strong>{line.quantity}</strong><button type="button" onClick={() => onQuantity(line.lineId, line.quantity + 1)} aria-label="Increase quantity"><Plus size={12}/></button></div><button type="button" className="cart-edit-button" onClick={() => onEdit(line)}>Edit</button><strong className="cart-line-total">{itemCurrency((line.item.priceInSmallestUnit + line.modifiers.reduce((sum, modifier) => sum + modifier.priceInSmallestUnit, 0)) * line.quantity)}</strong></div></article>)}</div><div className="cart-price-breakdown"><GstBreakdownRows totalPaise={subtotal} rowClass="" totalLabel="Total (incl. GST)"/></div><button type="button" className="cart-checkout-button" onClick={onCheckout}>Review order <span>·</span> {itemCurrency(subtotal)}</button><div className="cart-demo-note">Guest QR order · no payment collected</div></>}</section>
}

function ModifierCustomizer({ item, initial, editing, onClose, onSave }: {
  item: PublicMenuItem; initial: Customizer; editing: boolean
  onClose: () => void; onSave: (selection: { quantity: number; selectedIds: string[]; instructions: string }) => void
}) {
  const [quantity, setQuantity] = useState(initial.quantity)
  const [selectedIds, setSelectedIds] = useState(initial.selectedIds)
  const [instructions, setInstructions] = useState(initial.instructions)
  const [validation, setValidation] = useState('')
  const groups = (item.modifiers ?? []).filter(group => group.options.length > 0)
  const totalUnit = item.priceInSmallestUnit + groups.flatMap(group => group.options).filter(option => selectedIds.includes(option.id)).reduce((sum, option) => sum + option.priceInSmallestUnit, 0)
  function toggle(group: PublicMenuModifierGroup, optionId: string) {
    setSelectedIds(current => {
      const has = current.includes(optionId)
      const next = has ? current.filter(id => id !== optionId) : [...current, optionId]
      if (!has && group.maxSelection === 1) return [...current.filter(id => !group.options.some(option => option.id === id)), optionId]
      return next
    })
    setValidation('')
  }
  function save() {
    for (const group of groups) {
      const count = group.options.filter(option => selectedIds.includes(option.id)).length
      const minimum = group.isRequired ? Math.max(1, group.minSelection) : group.minSelection
      if (count < minimum || (group.maxSelection !== null && count > group.maxSelection)) {
        setValidation(`Choose ${minimum > 0 ? `at least ${minimum}` : 'valid'} option(s) for ${group.name}${group.maxSelection !== null ? ` (up to ${group.maxSelection})` : ''}.`)
        return
      }
    }
    onSave({ quantity, selectedIds, instructions })
  }
  return <div className="customer-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className="customer-customizer customer-live-customizer" role="dialog" aria-modal="true" aria-labelledby="live-customizer-title"><button className="customer-modal-close" type="button" onClick={onClose} aria-label="Close customisation"><X size={18}/></button><div className="customizer-body"><div className="customizer-title-row"><div><h2 id="live-customizer-title">{item.name}</h2><p>{item.description}</p></div><strong>{itemCurrency(item.priceInSmallestUnit)}</strong></div>{groups.map(group => <fieldset className="customer-live-modifier-group" key={group.id}><legend>{group.name}<small>{group.isRequired ? `Required · min ${Math.max(1, group.minSelection)}` : 'Optional'}{group.maxSelection !== null ? ` · max ${group.maxSelection}` : ''}</small></legend>{group.options.map(option => <label className="addon-option" key={option.id}><span><strong>{option.name}</strong><small>{option.priceInSmallestUnit === 0 ? 'Included' : `+ ${itemCurrency(option.priceInSmallestUnit)}`}</small></span><input type={group.maxSelection === 1 ? 'radio' : 'checkbox'} name={`modifier-${group.id}`} checked={selectedIds.includes(option.id)} onChange={() => toggle(group, option.id)}/></label>)}</fieldset>)}<label className="customizer-notes-label">Special instructions <span>OPTIONAL</span></label><textarea className="customizer-notes" value={instructions} maxLength={500} onChange={event => setInstructions(event.target.value)} placeholder="e.g. mild spice, sauce on the side"/><div className="customizer-bottom"><div className="quantity-stepper"><button type="button" aria-label="Decrease quantity" disabled={quantity <= 1} onClick={() => setQuantity(value => Math.max(1, value - 1))}><Minus size={15}/></button><strong>{quantity}</strong><button type="button" aria-label="Increase quantity" disabled={quantity >= 100} onClick={() => setQuantity(value => Math.min(100, value + 1))}><Plus size={15}/></button></div><button type="button" className="add-customized-button" onClick={save}><span>{editing ? 'Save changes' : 'Add to order'}</span><strong>{itemCurrency(totalUnit * quantity)}</strong></button></div>{validation && <p className="customer-live-error" role="alert">{validation}</p>}</div></section></div>
}
