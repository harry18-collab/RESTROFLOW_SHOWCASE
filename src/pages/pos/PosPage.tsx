import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, ChevronDown, LoaderCircle, Minus, Plus, RefreshCw, Search, ShoppingBag, Store, Table2, Trash2, X } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useMenu } from '../../context/MenuContext'
import { useOrders } from '../../context/OrderContext'
import { useRestaurant } from '../../context/RestaurantContext'
import { useTable } from '../../context/TableContext'
import type { AdminMenuItem } from '../../context/MenuContext'
import type { CreatePOSOrderInput, ModifierGroupDTO, OrderDTO } from '../../utils/api'
import { ApiError, createPOSOrder, getMenuItemModifiers } from '../../utils/api'
import { formatCurrency } from '../../utils/format'
import { GstBreakdownRows } from '../../components/common/GstBreakdown'
import './pos.css'

type PosSource = NonNullable<CreatePOSOrderInput['source']>
const SOURCE_OPTIONS: Array<{ id: PosSource; label: string }> = [
  { id: 'POS', label: 'Counter' },
  { id: 'PHONE', label: 'Phone' },
  { id: 'ZOMATO', label: 'Zomato' },
  { id: 'SWIGGY', label: 'Swiggy' },
]
type CartLine = { key: string; item: AdminMenuItem; quantity: number; modifiers: Array<{ id: string; name: string; priceInSmallestUnit: number }>; instructions: string }
const freshToken = () => globalThis.crypto?.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16) })

export function PosPage() {
  const { isAuthenticated, hasPermission } = useAuth()
  const { activeRestaurant, activeBranch } = useRestaurant()
  const menu = useMenu()
  const tables = useTable()
  const orders = useOrders()
  const contextKey = activeRestaurant && activeBranch ? `${activeRestaurant.id}:${activeBranch.id}` : ''
  const menuReady = menu.isLiveMode && menu.currentRestaurantId === activeRestaurant?.id && menu.currentBranchId === activeBranch?.id
  const tablesReady = tables.isLiveMode && tables.currentRestaurantId === activeRestaurant?.id && tables.currentBranchId === activeBranch?.id
  const canCreate = hasPermission('ORDER', 'CREATE')
  const [tab, setTab] = useState<'create' | 'orders'>('create')
  const [category, setCategory] = useState('all')
  const [search, setSearch] = useState('')
  const [orderType, setOrderType] = useState<CreatePOSOrderInput['orderType']>('DINE_IN')
  // Where the order came from; Zomato/Swiggy orders are typed in from the partner app
  const [source, setSource] = useState<PosSource>('POS')
  const [externalOrderId, setExternalOrderId] = useState('')
  const [paidOnPlatform, setPaidOnPlatform] = useState(true)
  const [platformAmount, setPlatformAmount] = useState('')
  const aggregator = source === 'ZOMATO' || source === 'SWIGGY'
  const platformName = source === 'ZOMATO' ? 'Zomato' : 'Swiggy'
  const platformPaise = platformAmount.trim() ? Math.round(Number(platformAmount) * 100) : undefined
  const platformAmountValid = platformPaise === undefined || (Number.isFinite(platformPaise) && platformPaise >= 100 && platformPaise <= 50_000_000)
  const externalIdValid = /^[A-Za-z0-9][A-Za-z0-9#\-/ ]{1,39}$/.test(externalOrderId.trim())
  const chooseSource = (next: PosSource) => {
    setSource(next)
    setError('')
    if (next === 'ZOMATO' || next === 'SWIGGY') {
      setOrderType(type => (type === 'DINE_IN' ? 'DELIVERY' : type))
    }
  }
  const [tableId, setTableId] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [specialInstructions, setSpecialInstructions] = useState('')
  const [cart, setCart] = useState<CartLine[]>([])
  const [modifying, setModifying] = useState<AdminMenuItem | null>(null)
  const [modifierGroups, setModifierGroups] = useState<ModifierGroupDTO[]>([])
  const [selectedModifiers, setSelectedModifiers] = useState<string[]>([])
  const [itemInstructions, setItemInstructions] = useState('')
  const [modifierLoading, setModifierLoading] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [created, setCreated] = useState<OrderDTO | null>(null)
  const tokenRef = useRef<{ fingerprint: string; token: string } | null>(null)
  const submitLock = useRef(false)
  const priorContext = useRef(contextKey)

  useEffect(() => {
    if (priorContext.current !== contextKey) {
      priorContext.current = contextKey
      setCart([])
      setCreated(null)
      setTableId('')
      setError('')
      setModifierGroups([])
      setModifying(null)
      tokenRef.current = null
    }
  }, [contextKey])

  useEffect(() => {
    setTableId('')
  }, [orderType, contextKey])

  const visibleItems = useMemo(() => menu.items.filter(item =>
    item.isActive && item.available &&
    (category === 'all' || item.categoryId === category) &&
    (!search.trim() || `${item.name} ${item.categoryName}`.toLowerCase().includes(search.trim().toLowerCase()))
  ), [menu.items, category, search])

  const cartQty = (id: string) => cart.filter(line => line.item.id === id).reduce((n, line) => n + line.quantity, 0)
  const subtotalEstimate = cart.reduce((sum, line) => sum + line.quantity * (line.item.priceInSmallestUnit + line.modifiers.reduce((s, modifier) => s + modifier.priceInSmallestUnit, 0)), 0)

  const openModifiers = async (item: AdminMenuItem) => {
    if (!activeRestaurant || !menuReady) return
    setModifying(item); setModifierLoading(true); setError(''); setSelectedModifiers([]); setItemInstructions('')
    try {
      const groups = await getMenuItemModifiers(activeRestaurant.id, item.id)
      if (priorContext.current !== contextKey) return
      setModifierGroups(groups.filter(group => (group.options ?? []).some(option => option.isActive)))
      const activeGroups = groups.filter(group => (group.options ?? []).some(option => option.isActive))
      if (!activeGroups.length) {
        setCart(current => [...current, { key: freshToken(), item, quantity: 1, modifiers: [], instructions: '' }])
        setModifying(null)
      }
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Could not load item options. Refresh and try again.')
      setModifying(null)
    } finally { setModifierLoading(false) }
  }

  const addConfiguredItem = () => {
    if (!modifying) return
    for (const group of modifierGroups) {
      const count = selectedModifiers.filter(id => (group.options ?? []).some(option => option.id === id && option.isActive)).length
      if (count < group.minSelection || (group.isRequired && count === 0) || (group.maxSelection !== null && count > group.maxSelection)) {
        setError(`Choose valid options for ${group.name}.`); return
      }
    }
    const modifiers = modifierGroups.flatMap(group => (group.options ?? []).filter(option => selectedModifiers.includes(option.id)).map(option => ({ id: option.id, name: option.name, priceInSmallestUnit: option.priceInSmallestUnit })))
    setCart(current => [...current, { key: freshToken(), item: modifying, quantity: 1, modifiers, instructions: itemInstructions.trim() }])
    setModifying(null); setError('')
  }

  const changeQuantity = (key: string, change: number) => setCart(current => current.flatMap(line => line.key !== key ? [line] : line.quantity + change <= 0 ? [] : [{ ...line, quantity: line.quantity + change }]))
  const lineAmount = (line: CartLine) => (line.item.priceInSmallestUnit + line.modifiers.reduce((sum, modifier) => sum + modifier.priceInSmallestUnit, 0)) * line.quantity

  const createOrder = async () => {
    if (submitLock.current) return
    setError('')
    if (!isAuthenticated || !canCreate) { setError('Your account does not have permission to create POS orders.'); return }
    if (!activeRestaurant || !activeBranch || !menuReady || !tablesReady) { setError('Live restaurant, branch, menu and table data must finish loading before you can create an order.'); return }
    if (!cart.length) { setError('Add at least one available menu item.'); return }
    if (aggregator) {
      if (!externalIdValid) { setError(`Enter the ${platformName} order ID exactly as shown in the ${platformName} partner app (letters, numbers, # - /).`); return }
      if (!platformAmountValid) { setError(`Enter the ${platformName} bill amount in rupees, for example 455 or 455.50, or leave it empty.`); return }
    } else {
      if (!customerName.trim()) { setError('Enter the customer name.'); return }
      if (!customerPhone.trim()) { setError('Enter the customer phone number.'); return }
    }
    if (orderType === 'DINE_IN' && !tables.tables.some(table => table.id === tableId && table.isEnabled)) { setError('Select an enabled table for this dine-in order.'); return }
    const payload: CreatePOSOrderInput = {
      branchId: activeBranch.id,
      ...(orderType === 'DINE_IN' ? { tableId } : {}),
      orderType,
      source,
      ...(aggregator ? { externalOrderId: externalOrderId.trim(), paidOnPlatform, ...(platformPaise !== undefined ? { platformTotalInSmallestUnit: platformPaise } : {}) } : {}),
      items: cart.map(line => ({ menuItemId: line.item.id, quantity: line.quantity, ...(line.modifiers.length ? { modifiers: line.modifiers.map(modifier => ({ modifierOptionId: modifier.id })) } : {}), ...(line.instructions ? { specialInstructions: line.instructions } : {}) })),
      customer: { ...(customerName.trim() ? { name: customerName.trim() } : {}), ...(customerPhone.trim() ? { phone: customerPhone.trim() } : {}) },
      ...(specialInstructions.trim() ? { specialInstructions: specialInstructions.trim() } : {}),
    }
    const fingerprint = JSON.stringify(payload)
    if (tokenRef.current?.fingerprint !== fingerprint) tokenRef.current = { fingerprint, token: freshToken() }
    submitLock.current = true; setSubmitting(true)
    try {
      const result = await createPOSOrder(activeRestaurant.id, activeBranch.id, { ...payload, submissionToken: tokenRef.current.token })
      if (priorContext.current !== contextKey) return
      setCreated(result); setCart([]); tokenRef.current = null
      setExternalOrderId(''); setPlatformAmount(''); setPaidOnPlatform(true)
      if (aggregator) { setCustomerName(''); setCustomerPhone(''); setSpecialInstructions('') }
      orders.setFilters({ source: result.source })
      await orders.refreshOrders()
      setTab('orders')
    } catch (cause) {
      if (cause instanceof ApiError) {
        if (cause.status === 401) setError('Your session has expired. Sign in again and retry.')
        else if (cause.status === 403) setError('You are not authorised to create orders for this branch.')
        else if (cause.status === 404) setError('A selected table, item, restaurant or branch is no longer available. Refresh live data and review the order.')
        else if (cause.status === 409) { setError(/already been entered/.test(cause.message) ? `${cause.message}. Check the Orders tab instead of entering it again.` : 'The server detected a duplicate submission. Refresh orders before retrying; this request may already have created an order.'); await orders.refreshOrders() }
        else if (cause.status === 400 || cause.status === 422) setError(cause.details?.length ? `Please check: ${cause.details.map(detail => detail.message).join(' · ')}` : cause.message)
        else setError(cause.message)
      } else setError('Order submission failed. Your cart is retained; check the order list before retrying.')
    } finally { submitLock.current = false; setSubmitting(false) }
  }

  const refresh = useCallback(async () => {
    setError('')
    await Promise.all([menu.refreshMenu(), tables.refreshTables(), orders.refreshOrders()])
  }, [menu.refreshMenu, tables.refreshTables, orders.refreshOrders])

  const currentDataReady = menuReady && tablesReady && !menu.error && !tables.error
  const liveOrdersReady = orders.isLiveMode && orders.loadedForBranchId === (activeBranch?.id ?? null)

  return <section className="pos-page">
    <header className="pos-page-heading"><div><span className="pos-page-kicker">STAFF <span>/</span> POINT OF SALE</span><h1>Point of Sale</h1><p>{activeRestaurant?.name ?? 'Restaurant'}{activeBranch ? ` · ${activeBranch.name}` : ''} · Authenticated live orders</p></div><button type="button" className="pos-source-action" onClick={() => void refresh()} disabled={menu.isLoading || tables.isLoading || orders.isLoading}><RefreshCw size={14}/> Refresh live data</button></header>
    {!canCreate && isAuthenticated && <div className="pos-platform-notice"><AlertCircle size={16}/><span><strong>Order creation is not available to your role.</strong><small>Ask a restaurant administrator to grant ORDER:CREATE.</small></span></div>}
    <nav className="pos-workspace-tabs"><button className={tab === 'create' ? 'pos-tab-active' : ''} onClick={() => setTab('create')}><ShoppingBag size={14}/> New order</button><button className={tab === 'orders' ? 'pos-tab-active' : ''} onClick={() => setTab('orders')}>Orders <span>{orders.pagination.total}</span></button><span className="pos-tab-caption"><i className="pos-sync-dot"/> LIVE BACKEND</span></nav>
    {created && <div className="pos-success-banner"><CheckCircle2 size={16}/><span>Created by backend: <strong>{created.id}</strong> · {created.status} · {formatCurrency(created.totalInSmallestUnit / 100)} · Payment {created.paymentStatus}</span><button type="button" aria-label="Dismiss confirmation" onClick={() => setCreated(null)}><X size={14}/></button></div>}
    {error && <div className="pos-platform-notice" role="alert"><AlertCircle size={16}/><span><strong>Could not complete the action</strong><small>{error}</small></span><button type="button" onClick={() => setError('')} aria-label="Dismiss"><X size={14}/></button></div>}
    {tab === 'create' ? <div className="pos-builder-layout"><div className="pos-menu-panel">
      <div className="pos-menu-toolbar"><div><span className="pos-section-overline">LIVE BRANCH MENU</span><h2>Choose items</h2></div><label className="pos-search"><Search size={14}/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search menu"/></label></div>
      {menu.isLoading || tables.isLoading ? <div className="pos-menu-empty"><LoaderCircle className="pos-spin"/><strong>Loading live menu and tables…</strong></div> : !currentDataReady ? <div className="pos-menu-empty"><AlertCircle size={20}/><strong>{activeBranch ? 'Live branch data is not ready' : 'Select an active branch'}</strong><span>{menu.error ?? tables.error ?? 'Menu and table data must match the current restaurant and branch.'}</span><button className="pos-source-action" onClick={() => void refresh()}>Retry</button></div> : <>
        {menu.error && <p className="pos-inline-error">Menu: {menu.error}</p>}
        <div className="pos-category-nav"><button className={category === 'all' ? 'pos-category-active' : ''} onClick={() => setCategory('all')}>All <span>{menu.items.filter(i => i.isActive && i.available).length}</span></button>{menu.categories.filter(item => item.isActive).map(item => <button key={item.id} className={category === item.id ? 'pos-category-active' : ''} onClick={() => setCategory(item.id)}>{item.name}</button>)}</div>
        {menu.isLoadingAvailability && <p className="pos-inline-error">Refreshing branch item availability…</p>}
        <div className="pos-menu-grid">{visibleItems.map(item => <article className="pos-live-menu-item" key={item.id}><div className="pos-live-food-mark" data-food={item.foodType}>{item.foodType === 'veg' ? 'V' : 'N'}</div><div className="pos-live-menu-copy"><strong>{item.name}</strong><small>{item.categoryName}</small><b>{formatCurrency(item.priceInSmallestUnit / 100)}</b></div><button type="button" aria-label={`Configure ${item.name}`} onClick={() => void openModifiers(item)} disabled={!canCreate || modifierLoading}><Plus size={15}/></button>{cartQty(item.id) > 0 && <span className="pos-live-quantity">{cartQty(item.id)} in order</span>}</article>)}</div>
        {!visibleItems.length && <div className="pos-menu-empty"><Store size={20}/><strong>{menu.items.length ? 'No active available items match' : 'This branch menu is empty'}</strong><span>Unavailable and inactive items cannot be added.</span></div>}
      </>}
    </div>
    <aside className="pos-ticket-panel"><div className="pos-ticket-heading"><div><span className="pos-ticket-icon"><ShoppingBag size={15}/></span><span><h2>Current order</h2><small>POS · backend-priced</small></span></div><span className="pos-source-mini">{cart.reduce((n, l) => n + l.quantity, 0)} ITEMS</span></div>
      <div className="pos-source-switch" role="radiogroup" aria-label="Order from">
        <span>Order from</span>
        <div>{SOURCE_OPTIONS.map(option => <button key={option.id} type="button" role="radio" aria-checked={source === option.id} className={`pos-source-option pos-source-option-${option.id.toLowerCase()}${source === option.id ? ' pos-source-option-active' : ''}`} onClick={() => chooseSource(option.id)}>{option.label}</button>)}</div>
      </div>
      <div className="pos-table-selector"><label htmlFor="pos-type">Order type</label><div className="pos-select-wrap"><select id="pos-type" value={orderType} onChange={event => setOrderType(event.target.value as CreatePOSOrderInput['orderType'])}>{aggregator ? <><option value="DELIVERY">Delivery (rider picks up)</option><option value="TAKEAWAY">Pickup by customer</option></> : <><option value="DINE_IN">Dine in</option><option value="TAKEAWAY">Pack / takeaway</option><option value="DELIVERY">Delivery</option></>}</select><ChevronDown size={13}/></div></div>
      {orderType === 'DINE_IN' && <div className="pos-table-selector"><label htmlFor="pos-table"><Table2 size={13}/> Table</label><div className="pos-select-wrap"><select id="pos-table" value={tableId} onChange={event => setTableId(event.target.value)} disabled={!tablesReady}><option value="">Select enabled table</option>{tables.tables.filter(table => table.isEnabled).map(table => <option key={table.id} value={table.id}>{table.label}{table.capacity ? ` · ${table.capacity} seats` : ''}{table.isOccupied ? ' · Occupied' : ''}</option>)}</select><ChevronDown size={13}/></div></div>}
      {aggregator && <div className="pos-aggregator-fields">
        <label className="pos-special-note">{platformName} order ID<input value={externalOrderId} onChange={event => setExternalOrderId(event.target.value)} maxLength={40} placeholder={`As shown in the ${platformName} partner app`} autoComplete="off" spellCheck={false} aria-invalid={externalOrderId.trim() !== '' && !externalIdValid}/></label>
        <div className="pos-paid-choice" role="radiogroup" aria-label="Payment">
          <button type="button" role="radio" aria-checked={paidOnPlatform} className={paidOnPlatform ? 'pos-paid-active' : ''} onClick={() => setPaidOnPlatform(true)}>Paid online on {platformName}</button>
          <button type="button" role="radio" aria-checked={!paidOnPlatform} className={!paidOnPlatform ? 'pos-paid-active' : ''} onClick={() => setPaidOnPlatform(false)}>Cash on delivery</button>
        </div>
        <label className="pos-special-note">{platformName} bill amount (₹) <small>optional, if it differs from your menu prices</small><input value={platformAmount} onChange={event => setPlatformAmount(event.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" maxLength={10} placeholder={formatCurrency(subtotalEstimate / 100)} aria-invalid={!platformAmountValid}/></label>
      </div>}
      <label className="pos-special-note">Customer name{aggregator && <small> optional</small>}<input value={customerName} onChange={event => setCustomerName(event.target.value)} maxLength={100} placeholder={aggregator ? `${platformName} customer` : 'Required for POS order'}/></label>
      <label className="pos-special-note">Customer phone{aggregator && <small> optional</small>}<input value={customerPhone} onChange={event => setCustomerPhone(event.target.value)} maxLength={20} placeholder={aggregator ? 'Not shared by most platforms' : 'Required · include country code'}/></label>
      <div className="pos-ticket-lines">{!cart.length ? <div className="pos-ticket-empty"><span><ShoppingBag size={17}/></span><strong>Your order is empty</strong><small>Add an available item from the live menu.</small></div> : cart.map(line => <div className="pos-ticket-line" key={line.key}><div className="pos-line-main"><div><strong>{line.item.name}</strong><small>{line.modifiers.map(modifier => modifier.name).join(' , ') || 'No modifiers'}{line.instructions ? ` · ${line.instructions}` : ''}</small></div><button className="pos-remove-line" aria-label={`Remove ${line.item.name}`} onClick={() => setCart(value => value.filter(entry => entry.key !== line.key))}><Trash2 size={13}/></button></div><div className="pos-line-bottom"><div className="pos-line-stepper"><button aria-label="Decrease" onClick={() => changeQuantity(line.key, -1)}><Minus size={11}/></button><strong>{line.quantity}</strong><button aria-label="Increase" onClick={() => changeQuantity(line.key, 1)}><Plus size={11}/></button></div><strong>{formatCurrency(lineAmount(line) / 100)}</strong></div></div>)}</div>
      <label className="pos-special-note">Order instructions<textarea value={specialInstructions} onChange={event => setSpecialInstructions(event.target.value)} maxLength={1000} placeholder="Optional kitchen instructions"/></label>
      <div className="pos-bill-lines"><GstBreakdownRows totalPaise={subtotalEstimate} rowClass="" totalClass="pos-final-total" totalLabel="Total (incl. GST)" note={false}/></div>
      <p className="pos-payment-disclaimer">{aggregator
        ? (paidOnPlatform ? `Recorded as paid online on ${platformName}${platformPaise ? ` · ${formatCurrency(platformPaise / 100)}` : ''}. The KOT prints in the kitchen as soon as you add it.` : `Cash on delivery: collect ${platformPaise ? formatCurrency(platformPaise / 100) : 'the amount'} from the rider or customer, then mark it paid.`)
        : 'Collect payment from the order details after the meal. The KOT prints in the kitchen as soon as you create it.'}</p>
      <button className="pos-create-order" onClick={() => void createOrder()} disabled={!canCreate || submitting || !cart.length || !currentDataReady || (aggregator ? !externalIdValid || !platformAmountValid : !customerName.trim() || !customerPhone.trim()) || (orderType === 'DINE_IN' && !tableId)}>{submitting ? <><LoaderCircle size={14} className="pos-spin"/> Creating order…</> : aggregator ? `Add ${platformName} order` : 'Create POS order'}<span>{submitting ? '' : '→'}</span></button>
    </aside></div> : <section className="pos-orders-panel"><div className="pos-orders-heading"><div><span className="pos-section-overline">BRANCH ORDER API</span><h2>Live orders</h2><p>Branch orders returned by the authenticated backend.</p></div><button className="pos-source-action" onClick={() => void orders.refreshOrders()} disabled={orders.isLoading}><RefreshCw size={13}/> Refresh</button></div>{!liveOrdersReady || orders.isLoading ? <div className="pos-menu-empty"><LoaderCircle size={20} className="pos-spin"/><strong>Loading branch orders…</strong></div> : orders.error ? <div className="pos-menu-empty"><AlertCircle size={20}/><strong>Could not load orders</strong><span>{orders.error}</span><button className="pos-source-action" onClick={() => void orders.refreshOrders()}>Retry</button></div> : !orders.orders.length ? <div className="pos-orders-empty"><span><ShoppingBag size={17}/></span><strong>No orders on this page</strong><small>New backend-created orders will appear here.</small></div> : <div className="pos-order-table-wrap"><table className="pos-order-table"><thead><tr><th>ORDER</th><th>SOURCE</th><th>TYPE / TABLE</th><th>AMOUNT</th><th>PAYMENT</th><th>STATUS</th><th>TIME</th></tr></thead><tbody>{orders.orders.map(order => <tr key={order.id}><td><strong className="pos-order-id">{order.id}</strong><small>{order.customerName}</small></td><td><span className={`pos-source-badge pos-source-${order.source.toLowerCase()}`}>{order.source}</span>{order.externalOrderId && <small className="pos-external-id">#{order.externalOrderId}</small>}</td><td>{order.orderType}{order.tableLabel ? ` · ${order.tableLabel}` : ''}</td><td className="pos-table-amount">{formatCurrency(order.totalInSmallestUnit / 100)}</td><td><span className={`pos-payment-status pos-payment-${order.paymentStatus.toLowerCase()}`}>{order.paymentStatus}</span></td><td><span className={`pos-status-badge pos-status-${order.status.toLowerCase()}`}>{order.status}</span></td><td className="pos-table-time">{new Date(order.createdAt).toLocaleString()}</td></tr>)}</tbody></table></div>}<footer className="pos-orders-footer"><span><i className="pos-sync-dot"/> Backend order list · {orders.pagination.total} total</span>{orders.pagination.totalPages > 1 && <span>Page {orders.pagination.page} of {orders.pagination.totalPages} <button disabled={orders.pagination.page <= 1} onClick={() => orders.goToPage(orders.pagination.page - 1)}>‹</button> <button disabled={orders.pagination.page >= orders.pagination.totalPages} onClick={() => orders.goToPage(orders.pagination.page + 1)}>›</button></span>}</footer></section>}
    {modifying && <div className="pos-modal-backdrop" role="presentation"><section className="pos-modifier-dialog" role="dialog" aria-modal="true" aria-labelledby="pos-modifier-title"><header><div><span className="pos-section-overline">ITEM OPTIONS</span><h2 id="pos-modifier-title">{modifying.name}</h2></div><button onClick={() => setModifying(null)} aria-label="Close"><X size={17}/></button></header>{modifierLoading ? <p className="pos-modifier-loading"><LoaderCircle className="pos-spin"/> Loading options…</p> : <>{modifierGroups.map(group => <fieldset className="pos-modifier-group" key={group.id}><legend>{group.name} {group.isRequired && <small>Required · choose at least {group.minSelection}</small>}{!group.isRequired && <small>Optional</small>}</legend>{(group.options ?? []).filter(option => option.isActive).map(option => <label key={option.id}><input type="checkbox" checked={selectedModifiers.includes(option.id)} onChange={event => setSelectedModifiers(current => event.target.checked ? [...current, option.id] : current.filter(id => id !== option.id))}/><span>{option.name}</span><b>{option.priceInSmallestUnit ? `+${formatCurrency(option.priceInSmallestUnit / 100)}` : 'Included'}</b></label>)}</fieldset>)}<label className="pos-special-note">Item instructions<textarea value={itemInstructions} onChange={event => setItemInstructions(event.target.value)} maxLength={500}/></label><div className="pos-modifier-actions"><button className="pos-source-action" onClick={() => setModifying(null)}>Cancel</button><button className="pos-create-order" onClick={addConfiguredItem}>Add item</button></div></>}</section></div>}
  </section>
}
