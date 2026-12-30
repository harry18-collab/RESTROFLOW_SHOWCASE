/**
 * LiveKitchenPage - Milestone 16 Phase 7B
 * Live kitchen display system using backend APIs
 * 
 * Features:
 * - Fetches orders from backend via OrderContext patterns
 * - Shows active kitchen orders (ACCEPTED, PREPARING, READY)
 * - Supports status progression workflow
 * - Branch isolation and permission enforcement
 * - No demo fallback for authenticated users
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { 
  AlarmClock, AlertCircle, Ban, BellRing, Bike, ChefHat, CheckCheck, ChevronDown, 
  CircleCheckBig, CircleX, ClipboardList, Clock3, Filter, Flame, 
  Loader2, PackageCheck, Printer, QrCode, RefreshCw, RotateCcw, ShoppingBag, Store, 
  TriangleAlert, UtensilsCrossed, X 
} from 'lucide-react'
import { KotPrinterPanel, useKotPrinterEnabled } from '../../components/kitchen/KotPrinterPanel'
import { audioReady, playKitchenBell, unlockAudio } from '../../utils/alerts'
import { KOT_STATUS_EVENT, formatPrintTime, printKotSlip, readKotSettings, tableText } from '../../utils/kotPrint'
import type { KotStationStatus } from '../../utils/kotPrint'
import type { LucideIcon } from 'lucide-react'
import { useAuth } from '../../context/AuthContext'
import { useRestaurant } from '../../context/RestaurantContext'
import { 
  getOrders, 
  getOrder, 
  updateOrderStatus as apiUpdateOrderStatus,
  cancelOrder as apiCancelOrder,
  reprintKot as apiReprintKot,
  ApiError 
} from '../../utils/api'
import type { 
  OrderDTO, 
  OrderStatus, 
  OrderSource,
  OrderListQuery
} from '../../utils/api'
import { ORDERS_CHANGED_EVENT } from '../../components/common/OrderLiveUpdates'
import './kitchen.css'

// ============================================================================
// TYPES
// ============================================================================

type KitchenStatusFilter = 'active' | 'all' | OrderStatus
type KitchenSourceFilter = 'all' | OrderSource

// Active kitchen statuses - orders that need attention
const ACTIVE_KITCHEN_STATUSES: OrderStatus[] = ['ACCEPTED', 'PREPARING', 'READY']
// All statuses that can appear in kitchen (excluding NEW - that's for order acceptance)
const KITCHEN_VISIBLE_STATUSES: OrderStatus[] = ['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED', 'CANCELLED', 'REJECTED']

// ============================================================================
// CONSTANTS
// ============================================================================

const sourceFilters: { id: KitchenSourceFilter; label: string; icon?: LucideIcon }[] = [
  { id: 'all', label: 'All orders' },
  { id: 'QR', label: 'QR', icon: QrCode },
  { id: 'POS', label: 'POS', icon: Store },
  { id: 'ZOMATO', label: 'Zomato', icon: ShoppingBag },
  { id: 'SWIGGY', label: 'Swiggy', icon: Bike },
  { id: 'PHONE', label: 'Phone', icon: ShoppingBag },
]

const statusOptions: { id: KitchenStatusFilter; label: string }[] = [
  { id: 'active', label: 'Active orders' },
  { id: 'all', label: 'All statuses' },
  { id: 'NEW', label: 'New' },
  { id: 'ACCEPTED', label: 'Accepted' },
  { id: 'PREPARING', label: 'Preparing' },
  { id: 'READY', label: 'Ready' },
  { id: 'SERVED', label: 'Served' },
  { id: 'CANCELLED', label: 'Cancelled' },
]

const sourceDetails: Record<OrderSource, { label: string; icon: LucideIcon; className: string }> = {
  QR: { label: 'QR order', icon: QrCode, className: 'kds-source-qr' },
  POS: { label: 'POS', icon: Store, className: 'kds-source-walkin' },
  ZOMATO: { label: 'Zomato', icon: ShoppingBag, className: 'kds-source-zomato' },
  SWIGGY: { label: 'Swiggy', icon: Bike, className: 'kds-source-swiggy' },
  PHONE: { label: 'Phone', icon: ShoppingBag, className: 'kds-source-walkin' },
}

const statusLabels: Record<OrderStatus, string> = {
  NEW: 'New order',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  READY: 'Ready to serve',
  SERVED: 'Served',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  REJECTED: 'Rejected',
}

const summaryCards: { label: string; status: OrderStatus; icon: LucideIcon; className: string }[] = [
  { label: 'Accepted', status: 'ACCEPTED', icon: ClipboardList, className: 'kds-summary-new' },
  { label: 'Preparing', status: 'PREPARING', icon: Flame, className: 'kds-summary-preparing' },
  { label: 'Ready', status: 'READY', icon: CircleCheckBig, className: 'kds-summary-ready' },
  { label: 'Cancelled', status: 'CANCELLED', icon: Ban, className: 'kds-summary-cancelled' },
]

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

function elapsedLabel(createdAt: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - new Date(createdAt).getTime()) / 60_000))
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

function clockLabel(date: string) {
  return new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' }).format(new Date(date))
}

function formatOrderNumber(id: string) {
  return id.slice(-8).toUpperCase()
}

// ============================================================================
// RESTAURANT SETUP REQUIRED STATE
// ============================================================================

function RestaurantSetupRequired() {
  return (
    <div className="kds-setup-required">
      <div className="kds-setup-required-content">
        <Store size={48} className="kds-setup-required-icon" />
        <h2>Restaurant Setup Required</h2>
        <p>
          To use the kitchen display, you need to be assigned to a restaurant and branch.
          Please contact your administrator to complete your account setup.
        </p>
        <div className="kds-setup-required-info">
          <AlertCircle size={16} />
          <span>Your account is authenticated but not yet configured for kitchen operations.</span>
        </div>
      </div>
    </div>
  )
}

// ============================================================================
// LIVE KITCHEN ORDER CARD
// ============================================================================

interface LiveKitchenOrderCardProps {
  order: OrderDTO
  now: number
  canUpdateOrders: boolean
  isActionLoading: boolean
  isPrinting: boolean
  onProgressStatus: (orderId: string, newStatus: OrderStatus) => void
  onCancel: (orderId: string) => void
  onPrintKot: (order: OrderDTO) => void
}

function LiveKitchenOrderCard({ 
  order, 
  now, 
  canUpdateOrders,
  isActionLoading,
  isPrinting,
  onProgressStatus, 
  onCancel,
  onPrintKot,
}: LiveKitchenOrderCardProps) {
  const source = sourceDetails[order.source]
  const SourceIcon = source.icon
  const isTerminal = order.status === 'SERVED' || order.status === 'COMPLETED' || order.status === 'REJECTED' || order.status === 'CANCELLED'
  
  // Determine main action based on status
  const mainAction: { label: string; newStatus: OrderStatus; icon: LucideIcon } | null = 
    order.status === 'ACCEPTED'
      ? { label: 'Start preparing', newStatus: 'PREPARING', icon: ChefHat }
      : order.status === 'PREPARING'
        ? { label: 'Mark as ready', newStatus: 'READY', icon: PackageCheck }
        : order.status === 'READY'
          ? { label: 'Mark as served', newStatus: 'SERVED', icon: CheckCheck }
          : null
  const MainIcon = mainAction?.icon

  const totalItems = order.items.reduce((sum, item) => sum + item.quantity, 0)

  return (
    <article className={`kds-order-card kds-card-${order.status.toLowerCase()}`}>
      <div className="kds-ticket-top">
        <div className="kds-ticket-id-wrap">
          <span className="kds-ticket-label">{order.kot ? 'KOT' : 'ORDER'}</span>
          <strong className="kds-ticket-id">{order.kot ? order.kot.kotNumber : `#${formatOrderNumber(order.id)}`}</strong>
        </div>
        {order.tokenNumber != null && (
          <div className="kds-ticket-id-wrap kds-token-wrap">
            <span className="kds-ticket-label">TOKEN</span>
            <strong className="kds-ticket-id">{order.tokenNumber}</strong>
          </div>
        )}
        <span className={`kds-order-status kds-status-${order.status.toLowerCase()}`}>
          <i />{statusLabels[order.status]}
        </span>
      </div>
      
      <div className="kds-ticket-context">
        <span className={`kds-source-badge ${source.className}`}>
          <SourceIcon size={14} />{source.label}{order.externalOrderId ? ` #${order.externalOrderId}` : ''}
        </span>
        {order.orderType === 'TAKEAWAY' ? (
          <span className="kds-table-badge kds-pack-badge"><ShoppingBag size={11} /> Pack</span>
        ) : order.orderType === 'DELIVERY' ? (
          <span className="kds-table-badge kds-pack-badge"><Bike size={11} /> Delivery</span>
        ) : (
          <span className="kds-table-badge">Dine-in</span>
        )}
        {order.tableId && (
          <span className="kds-table-badge">{order.tableLabel ? tableText(order.tableLabel) : 'Table assigned'}</span>
        )}
        <span className={`kds-ticket-timer ${elapsedLabel(order.createdAt, now).startsWith('1h') || elapsedLabel(order.createdAt, now).startsWith('2h') ? 'kds-timer-long' : ''}`}>
          <Clock3 size={13} />{elapsedLabel(order.createdAt, now)}
        </span>
      </div>
      
      <div className="kds-received-time">Placed at {clockLabel(order.createdAt)}</div>
      
      <div className="kds-items-list">
        <div className="kds-items-heading">
          <span>ITEMS</span>
          <span>{totalItems} total</span>
        </div>
        {order.items.map((item) => (
          <div className="kds-item" key={item.id}>
            <span className="kds-item-qty">{item.quantity}<span>×</span></span>
            <span className="kds-item-copy">
              <strong>{item.snapshotName}</strong>
              {item.modifiers.length > 0 && (
                <small>
                  <RotateCcw size={11} />
                  {item.modifiers.map(m => m.snapshotName).join(', ')}
                </small>
              )}
              {item.specialInstructions && (
                <small className="kds-item-note">
                  <TriangleAlert size={11} />{item.specialInstructions}
                </small>
              )}
            </span>
          </div>
        ))}
      </div>
      
      {order.specialInstructions && (
        <div className="kds-special-instructions">
          <TriangleAlert size={15} />
          <div>
            <strong>Special instructions</strong>
            <p>{order.specialInstructions}</p>
          </div>
        </div>
      )}
      
      {order.status === 'CANCELLED' && order.cancellationReason && (
        <div className="kds-closed-reason kds-cancellation-reason">
          <span>Cancellation reason</span>
          <p>{order.cancellationReason}</p>
          {order.cancelledAt && <small>Cancelled {clockLabel(order.cancelledAt)}</small>}
        </div>
      )}
      
      <div className="kds-ticket-meta">
        <span className="kds-payment-label">PAYMENT</span>
        <span className={`kds-payment-status kds-payment-${order.paymentStatus.toLowerCase()}`}>
          <i />{order.paymentStatus}
        </span>
        {order.status === 'CANCELLED' && <span className="kds-payment-note">unchanged</span>}
      </div>
      
      <div className="kds-ticket-footer">
        <span>Customer: {order.customerName}</span>
        {order.kot && canUpdateOrders && (
          <button
            type="button"
            className="kds-text-action kds-print-action"
            onClick={() => onPrintKot(order)}
            disabled={isPrinting}
            title={order.kot.printedAt ? `Printed ${order.kot.printCount} time${order.kot.printCount === 1 ? '' : 's'}` : 'Not printed yet'}
          >
            {isPrinting ? <Loader2 size={13} className="kds-spin" /> : <Printer size={13} />}
            {order.kot.printedAt ? 'Reprint KOT' : 'Print KOT'}
          </button>
        )}
        {order.kot && (
          <span className={`kds-printed-at kot-badge ${order.kot.printedAt ? 'kot-badge-ok' : 'kot-badge-wait'}`}>
            {order.kot.printedAt
              ? `✓ Printed ${formatPrintTime(order.kot.printedAt)}${order.kot.printCount > 1 ? ` · ${order.kot.printCount} copies` : ''}`
              : '⏳ Not printed yet. Check the KOT printer or press Print KOT'}
          </span>
        )}
      </div>
      
      {!isTerminal && canUpdateOrders && (
        <div className="kds-card-actions">
          {mainAction && MainIcon && (
            <button 
              type="button" 
              className="kds-primary-action" 
              onClick={() => onProgressStatus(order.id, mainAction.newStatus)}
              disabled={isActionLoading}
            >
              {isActionLoading ? <Loader2 size={16} className="kds-spin" /> : <MainIcon size={16} />}
              {mainAction.label}
            </button>
          )}
          <button 
            type="button" 
            className="kds-text-action kds-cancel-action" 
            onClick={() => onCancel(order.id)}
            disabled={isActionLoading}
          >
            <CircleX size={15} />Cancel
          </button>
        </div>
      )}
      
      {order.status === 'SERVED' && (
        <div className="kds-complete-note"><CheckCheck size={14} /> Served to guest</div>
      )}
    </article>
  )
}

// ============================================================================
// CANCEL DIALOG
// ============================================================================

interface CancelDialogProps {
  order: OrderDTO
  isLoading: boolean
  onClose: () => void
  onConfirm: (reason: string) => void
}

function CancelDialog({ order, isLoading, onClose, onConfirm }: CancelDialogProps) {
  const [reason, setReason] = useState('')

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (reason.trim()) {
      onConfirm(reason.trim())
    }
  }

  return (
    <div 
      className="kds-modal-backdrop" 
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
      onKeyDown={(e) => { if (e.key === 'Escape') onClose() }}
    >
      <section className="kds-reason-dialog" role="dialog" aria-modal="true">
        <button type="button" className="kds-dialog-close" onClick={onClose} aria-label="Close dialog">
          <X size={18} />
        </button>
        <span className="kds-dialog-icon dialog-icon-cancel">
          <Ban size={20} />
        </span>
        <div className="kds-dialog-eyebrow">ORDER #{formatOrderNumber(order.id)}</div>
        <h2>Cancel this order?</h2>
        <p>This will close the ticket and move it to Cancelled orders. Its current payment status will remain unchanged.</p>
        <form onSubmit={handleSubmit}>
          <label htmlFor="kds-reason-input">
            Cancellation reason <span>Required</span>
          </label>
          <textarea
            id="kds-reason-input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={280}
            placeholder="Tell the team why this order is being cancelled…"
            required
            autoFocus
          />
          <div className="kds-reason-hint">{reason.trim().length}/280 characters</div>
          <div className="kds-dialog-actions">
            <button type="button" className="kds-dialog-back" onClick={onClose} disabled={isLoading}>
              Go back
            </button>
            <button 
              type="submit" 
              className="kds-dialog-confirm confirm-cancel" 
              disabled={!reason.trim() || isLoading}
            >
              {isLoading ? <Loader2 size={15} className="kds-spin" /> : <Ban size={15} />}
              Cancel order
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export function LiveKitchenPage() {
  const { isAuthenticated, hasPermission, user } = useAuth()
  const { activeRestaurant, activeBranch, isLoadingRestaurants } = useRestaurant()
  const activeContextKey = activeRestaurant ? `${activeRestaurant.id}:${activeBranch?.id ?? ''}` : ''
  const activeContextKeyRef = useRef(activeContextKey)
  activeContextKeyRef.current = activeContextKey

  // Local state for kitchen orders (full details)
  const [kitchenOrders, setKitchenOrders] = useState<OrderDTO[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [isActionLoading, setIsActionLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  
  // Filter state
  const [sourceFilter, setSourceFilter] = useState<KitchenSourceFilter>('all')
  const [statusFilter, setStatusFilter] = useState<KitchenStatusFilter>('active')
  
  // Timer for order age
  const [now, setNow] = useState(Date.now())
  
  // Cancel dialog state
  const [cancelingOrder, setCancelingOrder] = useState<OrderDTO | null>(null)

  // KOT printing
  const [printingOrderId, setPrintingOrderId] = useState<string | null>(null)
  const [showPrinterPanel, setShowPrinterPanel] = useState(false)
  const printerEnabled = useKotPrinterEnabled(activeRestaurant?.id, activeBranch?.id)
  // Last result of this device's KOT printer (shown on the header button)
  const [stationStatus, setStationStatus] = useState<KotStationStatus | null>(null)
  useEffect(() => {
    const onStatus = (event: Event) => setStationStatus((event as CustomEvent<KotStationStatus>).detail ?? null)
    window.addEventListener(KOT_STATUS_EVENT, onStatus)
    return () => window.removeEventListener(KOT_STATUS_EVENT, onStatus)
  }, [])
  // Browsers may block sound until the page is tapped; show a banner while blocked.
  const [soundOn, setSoundOn] = useState(audioReady())
  useEffect(() => {
    unlockAudio() // starts at once when Chrome allows sound without a tap
    const timer = window.setInterval(() => setSoundOn(audioReady()), 1_000)
    return () => window.clearInterval(timer)
  }, [])
  
  // Request generation counter for race condition protection
  const requestGenRef = useRef(0)
  const actionGenRef = useRef(0)
  const previousContextKeyRef = useRef(activeContextKey)
  const isMountedRef = useRef(true)

  // Check permissions
  const canUpdateOrders = hasPermission('ORDER', 'UPDATE')
  
  // Determine mode
  const needsSetup = isAuthenticated && !activeRestaurant && !isLoadingRestaurants
  const isLive = isAuthenticated && !!activeRestaurant

  // Track mounted state
  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  // Timer for order age updates
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  /**
   * Fetch kitchen orders with full details
   * Kitchen needs item details, so we fetch the list then get full details for each
   */
  const fetchKitchenOrders = useCallback(async (silent = false) => {
    if (!isLive || !activeRestaurant) return

    const currentGen = ++requestGenRef.current
    const currentBranchId = activeBranch?.id
    const contextKey = `${activeRestaurant.id}:${currentBranchId ?? ''}`

    // Live-update refreshes keep the board on screen (no spinner, no error swap).
    if (!silent) {
      setIsLoading(true)
      setError(null)
    }

    try {
      // Build query - kitchen primarily cares about active orders
      const query: OrderListQuery = {
        page: 1,
        pageSize: 100, // Fetch more orders for kitchen view
      }
      
      if (currentBranchId) {
        query.branchId = currentBranchId
      }

      // Get order list
      const response = await getOrders(activeRestaurant.id, query)

      // Check for stale request
      if (requestGenRef.current !== currentGen || activeContextKeyRef.current !== contextKey || !isMountedRef.current) return

      // Filter to kitchen-relevant statuses
      const kitchenOrderIds = response.data
        .filter(o => KITCHEN_VISIBLE_STATUSES.includes(o.status))
        .map(o => o.id)

      // Fetch full details for each order (kitchen needs items)
      const fullOrders = await Promise.all(
        kitchenOrderIds.slice(0, 50).map(id => getOrder(activeRestaurant.id, id).catch(() => null))
      )

      // Check for stale request again
      if (requestGenRef.current !== currentGen || activeContextKeyRef.current !== contextKey || !isMountedRef.current) return

      // Filter out failed fetches and sort by created time
      const validOrders = fullOrders
        .filter((o): o is OrderDTO => o !== null)
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())

      setKitchenOrders(validOrders)
      setIsLoading(false)
    } catch (err) {
      if (requestGenRef.current !== currentGen || activeContextKeyRef.current !== contextKey || !isMountedRef.current) return
      if (silent) return

      const message = err instanceof ApiError ? err.message : 'Failed to load kitchen orders'
      setError(message)
      setIsLoading(false)
    }
  }, [isLive, activeRestaurant, activeBranch])

  // Clear data when branch changes
  useEffect(() => {
    if (previousContextKeyRef.current !== activeContextKey) {
      previousContextKeyRef.current = activeContextKey
      requestGenRef.current++
      actionGenRef.current++
      setKitchenOrders([])
      setCancelingOrder(null)
      setError(null)
      setIsLoading(Boolean(activeContextKey))
      setIsActionLoading(false)
    }
  }, [activeContextKey])

  // Fetch after invalidating requests and clearing data for a changed branch.
  useEffect(() => {
    if (isLive) {
      fetchKitchenOrders()
    }
  }, [isLive, activeRestaurant?.id, activeBranch?.id])

  // Live updates: refresh quietly whenever the portal's order feed reports a change.
  useEffect(() => {
    if (!isLive) return
    const onChanged = () => { void fetchKitchenOrders(true) }
    // The print station marks tickets printed without changing the order, so
    // update that card in place instead of reloading every order.
    const onPrinted = (event: Event) => {
      const status = (event as CustomEvent<KotStationStatus>).detail
      if (!status?.lastPrintedOrderId || !status.lastPrintedAt) return
      setKitchenOrders(prev => prev.map(o => o.id === status.lastPrintedOrderId && o.kot
        ? { ...o, kot: { ...o.kot, printedAt: status.lastPrintedAt!, printCount: Math.max(1, o.kot.printCount) } }
        : o))
    }
    window.addEventListener(ORDERS_CHANGED_EVENT, onChanged)
    window.addEventListener(KOT_STATUS_EVENT, onPrinted)
    return () => {
      window.removeEventListener(ORDERS_CHANGED_EVENT, onChanged)
      window.removeEventListener(KOT_STATUS_EVENT, onPrinted)
    }
  }, [isLive, fetchKitchenOrders])

  useEffect(() => {
    if (!isLive) {
      requestGenRef.current++
      actionGenRef.current++
      setKitchenOrders([])
      setError(null)
      setIsLoading(false)
      setIsActionLoading(false)
      setCancelingOrder(null)
    }
  }, [isLive])

  /**
   * Progress order status
   */
  const handleProgressStatus = useCallback(async (orderId: string, newStatus: OrderStatus) => {
    if (!activeRestaurant) return

    const contextKey = `${activeRestaurant.id}:${activeBranch?.id ?? ''}`
    const actionGeneration = ++actionGenRef.current
    setIsActionLoading(true)
    setError(null)

    try {
      const updatedOrder = await apiUpdateOrderStatus(activeRestaurant.id, orderId, { status: newStatus })
      if (actionGenRef.current !== actionGeneration || activeContextKeyRef.current !== contextKey) return
      
      // Update local state
      setKitchenOrders(prev => 
        prev.map(o => o.id === orderId ? updatedOrder : o)
      )
    } catch (err) {
      if (actionGenRef.current !== actionGeneration || activeContextKeyRef.current !== contextKey) return
      const message = err instanceof ApiError ? err.message : 'Failed to update order status'
      setError(message)
    } finally {
      if (actionGenRef.current === actionGeneration && activeContextKeyRef.current === contextKey) setIsActionLoading(false)
    }
  }, [activeRestaurant, activeBranch?.id])

  /**
   * Cancel order
   */
  const handleCancelOrder = useCallback(async (reason: string) => {
    if (!activeRestaurant || !cancelingOrder) return

    const contextKey = `${activeRestaurant.id}:${activeBranch?.id ?? ''}`
    const actionGeneration = ++actionGenRef.current
    setIsActionLoading(true)

    try {
      const updatedOrder = await apiCancelOrder(activeRestaurant.id, cancelingOrder.id, reason)
      if (actionGenRef.current !== actionGeneration || activeContextKeyRef.current !== contextKey) return
      
      // Update local state
      setKitchenOrders(prev => 
        prev.map(o => o.id === cancelingOrder.id ? updatedOrder : o)
      )
      
      setCancelingOrder(null)
    } catch (err) {
      if (actionGenRef.current !== actionGeneration || activeContextKeyRef.current !== contextKey) return
      const message = err instanceof ApiError ? err.message : 'Failed to cancel order'
      setError(message)
    } finally {
      if (actionGenRef.current === actionGeneration && activeContextKeyRef.current === contextKey) setIsActionLoading(false)
    }
  }, [activeRestaurant, activeBranch?.id, cancelingOrder])

  /**
   * Print (or reprint) an order's KOT on this device. Reprints are counted by
   * the server and marked DUPLICATE on the slip.
   */
  const handlePrintKot = useCallback(async (order: OrderDTO) => {
    if (!activeRestaurant || !order.kot) return
    setPrintingOrderId(order.id)
    try {
      const { kot } = await apiReprintKot(activeRestaurant.id, order.kot.id)
      await printKotSlip(kot, readKotSettings(activeRestaurant.id, activeBranch?.id).paper)
      setKitchenOrders(prev => prev.map(o => o.id === order.id && o.kot
        ? { ...o, kot: { ...o.kot, printedAt: kot.printedAt, printCount: kot.printCount } }
        : o))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : 'Could not print the KOT')
    } finally {
      setPrintingOrderId(null)
    }
  }, [activeRestaurant, activeBranch?.id])

  // Filter orders
  const filteredOrders = useMemo(() => {
    return kitchenOrders.filter(order => {
      // Source filter
      const sourceMatches = sourceFilter === 'all' || order.source === sourceFilter
      
      // Status filter
      const statusMatches = statusFilter === 'all' 
        || (statusFilter === 'active' ? ACTIVE_KITCHEN_STATUSES.includes(order.status) : order.status === statusFilter)
      
      return sourceMatches && statusMatches
    })
  }, [kitchenOrders, sourceFilter, statusFilter])

  // Separate cancelled orders
  const cancelledOrders = filteredOrders.filter(o => o.status === 'CANCELLED')
  const kitchenTickets = filteredOrders.filter(o => o.status !== 'CANCELLED')

  // Status counts for summary
  const statusCounts = useMemo(() => {
    const counts: Record<OrderStatus, number> = {
      NEW: 0, ACCEPTED: 0, PREPARING: 0, READY: 0, SERVED: 0, COMPLETED: 0, CANCELLED: 0, REJECTED: 0
    }
    kitchenOrders.forEach(o => counts[o.status]++)
    return counts
  }, [kitchenOrders])

  // Source counts for filter badges
  const sourceCounts = useMemo(() => {
    const counts: Record<OrderSource, number> = { QR: 0, POS: 0, ZOMATO: 0, SWIGGY: 0, PHONE: 0 }
    kitchenOrders.forEach(o => counts[o.source]++)
    return counts
  }, [kitchenOrders])

  const cancellationsVisible = statusFilter === 'active' || statusFilter === 'all' || statusFilter === 'CANCELLED'

  // Show setup required state
  if (needsSetup) {
    return (
      <div className="kds-page">
        <header className="kds-page-heading">
          <div>
            <div className="kds-eyebrow">
              <span className="kds-live-dot" /> KITCHEN DISPLAY SYSTEM
            </div>
            <h1>Kitchen order board</h1>
            <p>Your account needs to be configured before you can use the kitchen display.</p>
          </div>
        </header>
        <RestaurantSetupRequired />
      </div>
    )
  }

  // Show loading state
  if (isLoadingRestaurants) {
    return (
      <div className="kds-page">
        <header className="kds-page-heading">
          <div>
            <div className="kds-eyebrow">
              <span className="kds-live-dot" /> KITCHEN DISPLAY SYSTEM
            </div>
            <h1>Kitchen order board</h1>
            <p>Checking your restaurant access...</p>
          </div>
        </header>
        <div className="kds-loading-state">
          <Loader2 size={32} className="kds-spin" />
          <span>Loading kitchen...</span>
        </div>
      </div>
    )
  }

  return (
    <div className="kds-page">
      <header className="kds-page-heading">
        <div>
          <div className="kds-eyebrow">
            <span className="kds-live-dot kds-live-dot-active" /> KITCHEN DISPLAY SYSTEM
            <span className="kds-live-label">LIVE</span>
          </div>
          <h1>Kitchen order board</h1>
          <p>Stay in sync, keep the pass moving, and get every plate out right.</p>
        </div>
        <div className="kds-station-pill">
          <span className="kds-station-icon"><ChefHat size={16} /></span>
          <span>
            <strong>{activeBranch?.name ?? 'Kitchen'}</strong>
            <small>{user?.highestRole?.replace('_', ' ') ?? 'Staff'}</small>
          </span>
          <span className="kds-station-dot kds-station-dot-live" />
        </div>
        {activeRestaurant && (
          <button
            type="button"
            className={`kds-refresh-btn kot-toggle-btn ${printerEnabled ? 'kot-toggle-on' : ''}`}
            onClick={() => setShowPrinterPanel((open) => !open)}
            aria-expanded={showPrinterPanel}
          >
            <Printer size={14} /> KOT printer: {printerEnabled ? 'On' : 'Off'}
            {printerEnabled && stationStatus?.error && <span className="kot-badge kot-badge-wait">⚠ Last print failed</span>}
            {printerEnabled && !stationStatus?.error && stationStatus?.lastPrintedKot !== undefined && (
              <span className="kot-badge kot-badge-ok">✓ KOT {stationStatus.lastPrintedKot} printed {stationStatus.lastPrintedAt ? formatPrintTime(stationStatus.lastPrintedAt) : ''}</span>
            )}
          </button>
        )}
      </header>

      {!soundOn && (
        <button type="button" className="kds-sound-banner" onClick={() => { unlockAudio(); playKitchenBell(); window.setTimeout(() => setSoundOn(audioReady()), 200) }}>
          <BellRing size={16} />
          <span><strong>Order bell is off.</strong> Tap here to turn it on. To make it ring on its own every time, open Chrome from the kitchen shortcut (KOT printer → setup).</span>
        </button>
      )}

      {showPrinterPanel && activeRestaurant && (
        <KotPrinterPanel
          restaurantId={activeRestaurant.id}
          restaurantName={activeRestaurant.name}
          branchId={activeBranch?.id}
          branchName={activeBranch?.name ?? 'All branches'}
          onClose={() => setShowPrinterPanel(false)}
        />
      )}

      {/* Error banner */}
      {error && (
        <div className="kds-error-banner">
          <AlertCircle size={16} />
          <span>{error}</span>
          <button onClick={() => setError(null)} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Summary cards */}
      <section className="kds-summary-grid" aria-label="Kitchen order overview">
        {summaryCards.map(({ label, status, icon: Icon, className }) => (
          <article className={`kds-summary-card ${className}`} key={status}>
            <span className="kds-summary-icon"><Icon size={17} /></span>
            <span className="kds-summary-copy">
              <small>{label}</small>
              <strong>{statusCounts[status]}</strong>
            </span>
            <span className="kds-summary-caption">
              {status === 'CANCELLED' ? 'closed orders' : 'in queue'}
            </span>
          </article>
        ))}
      </section>

      {/* Orders section */}
      <section className="kds-orders-section" aria-labelledby="kds-orders-heading">
        <div className="kds-board-heading">
          <div>
            <div className="kds-board-title-line">
              <h2 id="kds-orders-heading">Order tickets</h2>
              <span className="kds-ticket-count">{kitchenTickets.length}</span>
            </div>
            <p>Progress orders through the kitchen workflow.</p>
          </div>
          <div className="kds-board-actions">
            <button 
              type="button" 
              className="kds-refresh-btn"
              onClick={() => void fetchKitchenOrders()}
              disabled={isLoading}
            >
              <RefreshCw size={14} className={isLoading ? 'kds-spin' : ''} />
              Refresh
            </button>
          </div>
        </div>

        <div className="kds-board-key">
          <span><i className="key-accepted" />Accepted</span>
          <span><i className="key-preparing" />In progress</span>
          <span><i className="key-ready" />Ready to serve</span>
        </div>

        {/* Filters */}
        <div className="kds-filter-bar">
          <div className="kds-source-filters" role="group" aria-label="Filter by order source">
            {sourceFilters.map(({ id, label, icon: Icon }) => (
              <button
                type="button"
                key={id}
                aria-pressed={sourceFilter === id}
                className={`kds-filter-chip ${sourceFilter === id ? 'kds-filter-chip-active' : ''}`}
                onClick={() => setSourceFilter(id)}
              >
                {Icon && <Icon size={14} />}
                {label}
                {id !== 'all' && <span>{sourceCounts[id as OrderSource]}</span>}
              </button>
            ))}
          </div>
          <label className="kds-status-select">
            <Filter size={15} />
            <span className="kds-status-select-label">Status</span>
            <select
              aria-label="Filter orders by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as KitchenStatusFilter)}
            >
              {statusOptions.map(({ id, label }) => (
                <option value={id} key={id}>{label}</option>
              ))}
            </select>
            <ChevronDown size={14} />
          </label>
        </div>

        {/* Order grid */}
        {isLoading ? (
          <div className="kds-loading-state">
            <Loader2 size={24} className="kds-spin" />
            <span>Loading orders...</span>
          </div>
        ) : kitchenTickets.length === 0 ? (
          <div className="kds-empty-state">
            <span><UtensilsCrossed size={22} /></span>
            <strong>No orders match these filters</strong>
            <p>Try another source or status to see kitchen tickets.</p>
          </div>
        ) : (
          <div className="kds-ticket-grid">
            {kitchenTickets.map(order => (
              <LiveKitchenOrderCard
                key={order.id}
                order={order}
                now={now}
                canUpdateOrders={canUpdateOrders}
                isActionLoading={isActionLoading}
                onProgressStatus={handleProgressStatus}
                onCancel={() => setCancelingOrder(order)}
                isPrinting={printingOrderId === order.id}
                onPrintKot={(o) => void handlePrintKot(o)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Cancelled orders section */}
      {cancellationsVisible && (
        <section className="kds-cancelled-section" aria-labelledby="cancelled-orders-heading">
          <div className="kds-cancelled-heading">
            <div className="kds-cancelled-icon"><Ban size={16} /></div>
            <div>
              <div className="kds-board-title-line">
                <h2 id="cancelled-orders-heading">Cancelled orders</h2>
                <span className="kds-cancelled-count">{cancelledOrders.length}</span>
              </div>
              <p>Closed tickets stay here for the shift record.</p>
            </div>
          </div>
          {cancelledOrders.length === 0 ? (
            <div className="kds-cancelled-empty">No cancelled orders for the selected filters.</div>
          ) : (
            <div className="kds-ticket-grid kds-cancelled-grid">
              {cancelledOrders.map(order => (
                <LiveKitchenOrderCard
                  key={order.id}
                  order={order}
                  now={now}
                  canUpdateOrders={canUpdateOrders}
                  isActionLoading={isActionLoading}
                  onProgressStatus={handleProgressStatus}
                  onCancel={() => setCancelingOrder(order)}
                  isPrinting={printingOrderId === order.id}
                  onPrintKot={(o) => void handlePrintKot(o)}
                />
              ))}
            </div>
          )}
        </section>
      )}

      <footer className="kds-footer">
        <span><AlarmClock size={14} /> Order timers update every 30 seconds</span>
        <span>Live orders from {activeRestaurant?.name}</span>
      </footer>

      {/* Cancel dialog */}
      {cancelingOrder && (
        <CancelDialog
          order={cancelingOrder}
          isLoading={isActionLoading}
          onClose={() => setCancelingOrder(null)}
          onConfirm={handleCancelOrder}
        />
      )}
    </div>
  )
}
