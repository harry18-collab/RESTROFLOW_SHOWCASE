import { useMemo, useState, useCallback } from 'react'
import type { ReactNode } from 'react'
import { AlertCircle, ArrowRight, Check, ChevronLeft, ChevronRight, Clock, Clock3, ClipboardList, ChefHat, Loader2, QrCode, RefreshCw, ShoppingBag, Store, Table2, User, UserRound, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useOrders } from '../../context/OrderContext'
import { useRestaurant } from '../../context/RestaurantContext'
import { useAuth, useRoleDisplayName, useStaffRole } from '../../context/AuthContext'
import { useTable } from '../../context/TableContext'
import type { OrderStatus, OrderSource, OrderListItem, OrderDTO, OrderStatusHistoryEntry } from '../../utils/api'
import { VALID_ORDER_STATUS_TRANSITIONS } from '../../utils/api'
import { formatCurrency } from '../../utils/format'
import { formatPrintTime } from '../../utils/kotPrint'
import { GstBreakdownRows } from '../../components/common/GstBreakdown'
import { LiveTableBoard } from '../../components/tables/LiveTableBoard'
import { PaymentActions } from '../../components/orders/PaymentActions'
import { TodaySalesCard } from '../../components/orders/TodaySalesCard'
import { AdminTablesPage } from '../admin/AdminManagementPages'

// ============================================================================
// SHARED COMPONENTS
// ============================================================================

function StaffHeading({ kicker = 'STAFF WORKSPACE', title, detail, action }: { kicker?: string; title: string; detail: string; action?: ReactNode }) { 
  return (
    <header className="portal-page-heading">
      <div>
        <span className="portal-page-eyebrow">{kicker}</span>
        <h1>{title}</h1>
        <p>{detail}</p>
      </div>
      {action}
    </header>
  )
}

function LiveCallout({ children }: { children: ReactNode }) { 
  return <div className="portal-callout portal-callout-live"><span className="portal-callout-dot portal-callout-dot-live"/>{children}</div> 
}

// ============================================================================
// RESTAURANT SETUP REQUIRED STATE (C1 fix)
// ============================================================================

/**
 * Shown when user is authenticated but no restaurant context is available.
 * This replaces the previous demo fallback behavior.
 */
function RestaurantSetupRequired() {
  return (
    <div className="portal-setup-required">
      <div className="portal-setup-required-content">
        <Store size={48} className="portal-setup-required-icon" />
        <h2>Restaurant Setup Required</h2>
        <p>
          To manage orders, you need to be assigned to a restaurant and branch.
          Please contact your administrator to complete your account setup.
        </p>
        <div className="portal-setup-required-info">
          <AlertCircle size={16} />
          <span>Your account is authenticated but not yet configured for order management.</span>
        </div>
      </div>
    </div>
  )
}

// ============================================================================
// LIVE MODE COMPONENTS
// ============================================================================

const liveSourceLabels: Record<OrderSource, string> = { 
  QR: 'QR Order', 
  POS: 'POS Order',
  ZOMATO: 'Zomato',
  SWIGGY: 'Swiggy',
  PHONE: 'Phone Order',
}

function getSourceLabel(source: OrderSource | string): string {
  if (source in liveSourceLabels) {
    return liveSourceLabels[source as OrderSource]
  }
  return String(source)
}

const liveStatusLabels: Record<OrderStatus, string> = { 
  NEW: 'New', 
  ACCEPTED: 'Accepted', 
  PREPARING: 'Preparing', 
  READY: 'Ready', 
  SERVED: 'Served', 
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled', 
  REJECTED: 'Rejected' 
}

function formatOrderTime(dateString: string) {
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(dateString))
}

function formatOrderNumber(id: string) {
  return id.slice(-8).toUpperCase()
}

/** One-tap next step shown in the orders list, for every staff role that can update orders. */
const QUICK_NEXT: Partial<Record<OrderStatus, { status: OrderStatus; label: string }>> = {
  ACCEPTED: { status: 'PREPARING', label: 'Start preparing' },
  PREPARING: { status: 'READY', label: 'Ready to serve' },
  READY: { status: 'SERVED', label: 'Mark served' },
  SERVED: { status: 'COMPLETED', label: 'Complete' },
}

function LiveStaffOrdersTable({
  orders,
  onSelectOrder,
  isLoading,
  onQuickStatus,
  busyOrderId,
}: {
  orders: OrderListItem[]
  onSelectOrder: (orderId: string) => void
  isLoading: boolean
  /** When set, rows show a one-tap next-step button (Ready to serve, Mark served...) */
  onQuickStatus?: (orderId: string, status: OrderStatus) => void
  busyOrderId?: string | null
}) {
  if (isLoading) {
    return (
      <div className="portal-loading-state">
        <Loader2 className="portal-spin" size={24} />
        <span>Loading orders...</span>
      </div>
    )
  }

  return (
    <div className="portal-table-scroll">
      <table className="portal-data-table portal-data-table-clickable">
        <thead>
          <tr>
            <th>ORDER</th>
            <th>SOURCE</th>
            <th>TABLE</th>
            <th>CUSTOMER</th>
            <th>AMOUNT</th>
            <th>STATUS</th>
            <th>TIME</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr 
              key={order.id} 
              onClick={() => onSelectOrder(order.id)}
              className="portal-row-clickable"
            >
              <td>
                <strong>#{formatOrderNumber(order.id)}</strong>
                <small>{order.itemCount} item{order.itemCount !== 1 ? 's' : ''}</small>
                {onQuickStatus && QUICK_NEXT[order.status] && (
                  <button
                    type="button"
                    className="portal-secondary-button staff-quick-status"
                    disabled={busyOrderId === order.id}
                    onClick={(event) => { event.stopPropagation(); onQuickStatus(order.id, QUICK_NEXT[order.status]!.status) }}
                  >
                    {busyOrderId === order.id ? <Loader2 size={12} className="portal-spin" /> : <Check size={12} />} {QUICK_NEXT[order.status]!.label}
                  </button>
                )}
              </td>
              <td>{getSourceLabel(order.source)}{order.externalOrderId && <small className="portal-order-token">#{order.externalOrderId}</small>}</td>
              <td>{[order.tableLabel, order.orderType === 'TAKEAWAY' ? 'Pack' : order.orderType === 'DELIVERY' ? 'Delivery' : null].filter(Boolean).join(' · ') || '—'}{order.tokenNumber != null && <small className="portal-order-token"> Token {order.tokenNumber}</small>}{order.kot && <small className={`kot-badge ${order.kot.printedAt ? 'kot-badge-ok' : 'kot-badge-wait'}`} title={order.kot.printedAt ? `Printed ${formatPrintTime(order.kot.printedAt)}` : 'Waiting for the kitchen printer'}>{order.kot.printedAt ? '✓' : '⏳'} KOT {order.kot.kotNumber} · {order.kot.printedAt ? formatPrintTime(order.kot.printedAt) : 'not printed'}</small>}{order.upiClaimedAt && order.paymentStatus !== 'PAID' && <small className="kot-badge kot-badge-upi" title="Check your UPI business app, then confirm in the order">₹ Says paid by UPI · check</small>}</td>
              <td>
                <span>{order.customerName}</span>
              </td>
              <td>{formatCurrency(order.totalInSmallestUnit / 100)}</td>
              <td>
                <span className={`portal-status-pill portal-status-${order.status.toLowerCase()}`}>
                  {liveStatusLabels[order.status]}
                </span>
              </td>
              <td>{formatOrderTime(order.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ============================================================================
// STAFF ORDER DETAIL MODAL
// ============================================================================

interface StaffOrderDetailModalProps {
  order: OrderDTO
  history: OrderStatusHistoryEntry[]
  isLoading: boolean
  isActionLoading: boolean
  canUpdateOrders: boolean // C3 fix: Changed from canManageOrders - uses ORDER:UPDATE permission
  onClose: () => void
  onAccept: () => void
  onReject: (reason: string) => void
  onCancel: (reason: string) => void
  onUpdateStatus: (status: OrderStatus, reason?: string) => void
}

function StaffOrderDetailModal({
  order,
  history,
  isLoading,
  isActionLoading,
  canUpdateOrders,
  onClose,
  onAccept,
  onReject,
  onCancel,
  onUpdateStatus,
}: StaffOrderDetailModalProps) {
  const [showRejectConfirm, setShowRejectConfirm] = useState(false)
  const [showCancelConfirm, setShowCancelConfirm] = useState(false)
  const [reason, setReason] = useState('')

  const allowedTransitions = VALID_ORDER_STATUS_TRANSITIONS[order.status]
  const canAccept = allowedTransitions.includes('ACCEPTED')
  // C3 fix: Use ORDER:UPDATE permission for reject/cancel (matches backend)
  const canReject = canUpdateOrders && allowedTransitions.includes('REJECTED')
  const canCancel = canUpdateOrders && allowedTransitions.includes('CANCELLED')
  const canProgress = allowedTransitions.filter(s => !['ACCEPTED', 'REJECTED', 'CANCELLED'].includes(s))

  const handleReject = () => {
    if (reason.trim()) {
      onReject(reason.trim())
      setShowRejectConfirm(false)
      setReason('')
    }
  }

  const handleCancel = () => {
    if (reason.trim()) {
      onCancel(reason.trim())
      setShowCancelConfirm(false)
      setReason('')
    }
  }

  if (isLoading) {
    return (
      <div className="portal-modal-overlay" onClick={onClose}>
        <div className="portal-modal portal-modal-lg" onClick={(e) => e.stopPropagation()}>
          <div className="portal-modal-header">
            <h2>Loading order...</h2>
            <button className="portal-modal-close" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          </div>
          <div className="portal-modal-body">
            <div className="portal-loading-state">
              <Loader2 className="portal-spin" size={32} />
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="portal-modal-overlay" onClick={onClose}>
      <div className="portal-modal portal-modal-lg" onClick={(e) => e.stopPropagation()}>
        <div className="portal-modal-header">
          <h2>Order #{formatOrderNumber(order.id)}</h2>
          <button className="portal-modal-close" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        
        <div className="portal-modal-body portal-order-detail">
          {/* Order Header Info */}
          <div className="portal-order-info-grid">
            <div className="portal-order-info-item">
              <small>Status</small>
              <span className={`portal-status-pill portal-status-${order.status.toLowerCase()}`}>
                {liveStatusLabels[order.status]}
              </span>
            </div>
            <div className="portal-order-info-item">
              <small>Source</small>
              <span>{getSourceLabel(order.source)}{order.externalOrderId ? ` · #${order.externalOrderId}` : ''}</span>
            </div>
            <div className="portal-order-info-item">
              <small>Type</small>
              <span>{order.orderType === 'DINE_IN' ? 'Dine-in' : order.orderType === 'TAKEAWAY' ? 'Pack (takeaway)' : 'Delivery'}</span>
            </div>
            <div className="portal-order-info-item">
              <small>Entered by</small>
              <span>{order.createdBy ? `${order.createdBy.name} · ${new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(order.createdAt))}` : order.source === 'QR' ? 'Customer (QR)' : '—'}</span>
            </div>
            <div className="portal-order-info-item">
              <small>Token · KOT</small>
              <span>Token {order.tokenNumber ?? '—'} {order.kot ? <small className={`kot-badge ${order.kot.printedAt ? 'kot-badge-ok' : 'kot-badge-wait'}`}>{order.kot.printedAt ? `✓ KOT ${order.kot.kotNumber} printed ${formatPrintTime(order.kot.printedAt)}${order.kot.printCount > 1 ? ` (${order.kot.printCount} copies)` : ''}` : `⏳ KOT ${order.kot.kotNumber} not printed yet`}</small> : <small className="kot-badge">Not sent to kitchen (accept the order)</small>}</span>
            </div>
            <div className="portal-order-info-item">
              <small>Table</small>
              <span>{order.tableLabel ?? (order.tableId ? 'Assigned' : 'No table')}</span>
            </div>
            <div className="portal-order-info-item">
              <small>Created</small>
              <span>{formatOrderTime(order.createdAt)}</span>
            </div>
            <div className="portal-order-info-item">
              <small>Payment</small>
              <span className="portal-status-pill">{order.paymentStatus}</span>
            </div>
          </div>

          {/* Customer Info */}
          <div className="portal-order-section">
            <h4><User size={16} /> Customer</h4>
            <div className="portal-order-customer">
              <span><strong>{order.customerName}</strong></span>
              <span>{order.customerPhone}</span>
              {order.customerEmail && <span>{order.customerEmail}</span>}
            </div>
          </div>

          {/* Order Items */}
          <div className="portal-order-section">
            <h4><ShoppingBag size={16} /> Items ({order.items.length})</h4>
            <div className="portal-order-items">
              {order.items.map((item) => (
                <div key={item.id} className="portal-order-item">
                  <div className="portal-order-item-main">
                    <span className="portal-order-item-qty">{item.quantity}×</span>
                    <span className="portal-order-item-name">{item.snapshotName}</span>
                    <span className="portal-order-item-price">
                      {formatCurrency(item.lineSubtotalInSmallestUnit / 100)}
                    </span>
                  </div>
                  {item.modifiers.length > 0 && (
                    <div className="portal-order-item-modifiers">
                      {item.modifiers.map((mod) => (
                        <span key={mod.id} className="portal-order-modifier">
                          + {mod.snapshotName} ({formatCurrency(mod.priceInSmallestUnit / 100)})
                        </span>
                      ))}
                    </div>
                  )}
                  {item.specialInstructions && (
                    <div className="portal-order-item-instructions">
                      <em>Note: {item.specialInstructions}</em>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Order Special Instructions */}
          {order.specialInstructions && (
            <div className="portal-order-section">
              <h4>Special Instructions</h4>
              <p className="portal-order-instructions">{order.specialInstructions}</p>
            </div>
          )}

          {/* Order Totals */}
          <div className="portal-order-section portal-order-totals">
            {order.discountInSmallestUnit > 0 && (
              <div className="portal-order-total-row portal-order-discount">
                <span>Discount</span>
                <span>-{formatCurrency(order.discountInSmallestUnit / 100)}</span>
              </div>
            )}
            <GstBreakdownRows totalPaise={order.totalInSmallestUnit} rowClass="portal-order-total-row" totalClass="portal-order-total-row portal-order-total-final" note={false}/>
          </div>

          <PaymentActions order={order} />

          {/* Status History */}
          {history.length > 0 && (
            <div className="portal-order-section">
              <h4><Clock size={16} /> Status History</h4>
              <div className="portal-order-history">
                {history.map((entry, idx) => (
                  <div key={idx} className="portal-order-history-entry">
                    <span className={`portal-status-pill portal-status-${entry.status.toLowerCase()}`}>
                      {liveStatusLabels[entry.status]}
                    </span>
                    <span className="portal-order-history-time">
                      {formatOrderTime(entry.createdAt)}
                    </span>
                    {entry.reason && (
                      <span className="portal-order-history-reason">{entry.reason}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Cancellation/Rejection Reason */}
          {order.cancellationReason && (
            <div className="portal-order-section portal-order-cancellation">
              <h4>Cancellation Reason</h4>
              <p>{order.cancellationReason}</p>
            </div>
          )}

          {/* Reject Confirmation */}
          {showRejectConfirm && (
            <div className="portal-order-confirm">
              <p>Provide a reason for rejection:</p>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason for rejection (required)"
                rows={2}
              />
              <div className="portal-order-confirm-actions">
                <button 
                  className="portal-secondary-button" 
                  onClick={() => { setShowRejectConfirm(false); setReason(''); }}
                  disabled={isActionLoading}
                >
                  Cancel
                </button>
                <button 
                  className="portal-danger-button" 
                  onClick={handleReject}
                  disabled={isActionLoading || !reason.trim()}
                >
                  {isActionLoading ? <Loader2 size={14} className="portal-spin" /> : null}
                  Reject Order
                </button>
              </div>
            </div>
          )}

          {/* Cancel Confirmation */}
          {showCancelConfirm && (
            <div className="portal-order-confirm">
              <p>Provide a reason for cancellation:</p>
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason for cancellation (required)"
                rows={2}
              />
              <div className="portal-order-confirm-actions">
                <button 
                  className="portal-secondary-button" 
                  onClick={() => { setShowCancelConfirm(false); setReason(''); }}
                  disabled={isActionLoading}
                >
                  Back
                </button>
                <button 
                  className="portal-danger-button" 
                  onClick={handleCancel}
                  disabled={isActionLoading || !reason.trim()}
                >
                  {isActionLoading ? <Loader2 size={14} className="portal-spin" /> : null}
                  Cancel Order
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        {!showRejectConfirm && !showCancelConfirm && (canAccept || canReject || canCancel || canProgress.length > 0) && (
          <div className="portal-modal-footer portal-order-actions">
            {canAccept && (
              <button 
                className="portal-primary-button"
                onClick={onAccept}
                disabled={isActionLoading}
              >
                {isActionLoading ? <Loader2 size={14} className="portal-spin" /> : <Check size={14} />}
                Accept Order
              </button>
            )}
            
            {canProgress.map((status) => (
              <button
                key={status}
                className="portal-secondary-button"
                onClick={() => onUpdateStatus(status)}
                disabled={isActionLoading}
              >
                {isActionLoading ? <Loader2 size={14} className="portal-spin" /> : null}
                Mark as {liveStatusLabels[status]}
              </button>
            ))}
            
            {canReject && (
              <button 
                className="portal-secondary-button portal-danger-action"
                onClick={() => setShowRejectConfirm(true)}
                disabled={isActionLoading}
              >
                Reject
              </button>
            )}
            
            {canCancel && (
              <button 
                className="portal-secondary-button portal-danger-action"
                onClick={() => setShowCancelConfirm(true)}
                disabled={isActionLoading}
              >
                Cancel Order
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// ============================================================================
// PAGINATION COMPONENT
// ============================================================================

function StaffPagination({
  page,
  totalPages,
  onPageChange,
}: {
  page: number
  totalPages: number
  onPageChange: (page: number) => void
}) {
  if (totalPages <= 1) return null

  return (
    <div className="portal-pagination">
      <button
        className="portal-pagination-btn"
        onClick={() => onPageChange(page - 1)}
        disabled={page <= 1}
        aria-label="Previous page"
      >
        <ChevronLeft size={16} />
      </button>
      <span className="portal-pagination-info">
        Page {page} of {totalPages}
      </span>
      <button
        className="portal-pagination-btn"
        onClick={() => onPageChange(page + 1)}
        disabled={page >= totalPages}
        aria-label="Next page"
      >
        <ChevronRight size={16} />
      </button>
    </div>
  )
}

export function StaffDashboardPage() {
  const { tables, isLoading: tablesLoading } = useTable()
  const { isAuthenticated, user } = useAuth()
  const { activeBranch: dashboardBranch } = useRestaurant()
  const staffRole = useStaffRole(dashboardBranch?.id)
  const { activeRestaurant, isLoadingRestaurants } = useRestaurant()
  const { orders: liveOrders, isLoading: liveLoading } = useOrders()

  // C1/C2 fix: Authenticated users MUST have restaurant context for live mode
  // No demo fallback - show setup required state instead
  const needsSetup = isAuthenticated && !activeRestaurant && !isLoadingRestaurants

  // Live mode stats (from OrderContext)
  const liveOpen = useMemo(() => liveOrders.filter((order) => ['NEW', 'ACCEPTED', 'PREPARING', 'READY'].includes(order.status)), [liveOrders])
  const liveReady = useMemo(() => liveOrders.filter((order) => order.status === 'READY').length, [liveOrders])

  // Get display name
  const displayName = user ? user.name.split(' ')[0] : 'team'

  // C1 fix: Show setup required state instead of demo fallback
  if (needsSetup) {
    return (
      <>
        <StaffHeading 
          title={`Welcome, ${displayName}.`} 
          detail="Your account needs to be configured before you can manage orders."
        />
        <RestaurantSetupRequired />
      </>
    )
  }

  // Show loading while checking restaurant context
  if (isLoadingRestaurants) {
    return (
      <>
        <StaffHeading 
          title={`Loading workspace...`} 
          detail="Checking your restaurant access."
        />
        <div className="portal-loading-state">
          <Loader2 className="portal-spin" size={32} />
          <span>Loading restaurant context...</span>
        </div>
      </>
    )
  }

  return (
    <>
      <StaffHeading 
        title={`Good shift, ${displayName}.`} 
        detail={`Connected to ${activeRestaurant?.name}. Live order management active.`}
      />

      {/* Takings for the day: staff who handle bills (not kitchen) */}
      {staffRole !== 'Kitchen Staff' && <TodaySalesCard />}
      
      <div className="staff-kpi-grid">
        <article className="portal-panel">
          <span className="portal-feature-icon"><ClipboardList/></span>
          <strong>{liveLoading ? '—' : liveOpen.length}</strong>
          <small>Open kitchen orders</small>
        </article>
        <article className="portal-panel">
          <span className="portal-feature-icon"><Table2/></span>
          <strong>{tablesLoading ? '—' : `${tables.filter((table) => table.isOccupied).length}/${tables.length}`}</strong>
          <small>Occupied tables</small>
        </article>
        <article className="portal-panel">
          <span className="portal-feature-icon"><Clock3/></span>
          <strong>{liveLoading ? '—' : liveReady}</strong>
          <small>Orders ready to serve</small>
        </article>
      </div>

      <section className="portal-panel">
        <div className="portal-panel-toolbar">
          <div>
            <strong>Recent orders</strong>
            <small>Live order stream</small>
          </div>
          <Link className="portal-text-link" to="/staff/orders">View all <ArrowRight size={14}/></Link>
        </div>
        
        {liveLoading ? (
          <div className="portal-loading-state">
            <Loader2 className="portal-spin" size={24} />
            <span>Loading orders...</span>
          </div>
        ) : liveOrders.length === 0 ? (
          <div className="portal-empty-state">
            <ShoppingBag size={32} />
            <p>No orders yet</p>
          </div>
        ) : (
          <div className="portal-table-scroll">
            <table className="portal-data-table">
              <thead>
                <tr>
                  <th>ORDER</th>
                  <th>SOURCE</th>
                  <th>CUSTOMER</th>
                  <th>TOTAL</th>
                  <th>STATUS</th>
                </tr>
              </thead>
              <tbody>
                {liveOrders.slice(0, 5).map((order) => (
                  <tr key={order.id}>
                    <td>
                      <strong>#{formatOrderNumber(order.id)}</strong>
                      <small>{order.itemCount} item{order.itemCount !== 1 ? 's' : ''}</small>
                    </td>
                    <td>{getSourceLabel(order.source)}{order.externalOrderId && <small className="portal-order-token">#{order.externalOrderId}</small>}</td>
                    <td>{order.customerName}</td>
                    <td>{formatCurrency(order.totalInSmallestUnit / 100)}</td>
                    <td>
                      <span className={`portal-status-pill portal-status-${order.status.toLowerCase()}`}>
                        {liveStatusLabels[order.status]}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="staff-quick-actions">
        <Link to="/staff/pos">
          <ShoppingBag size={17}/>
          <span>
            <strong>Open POS</strong>
            <small>Create a new order</small>
          </span>
          <ArrowRight size={15}/>
        </Link>
        <Link to="/staff/kitchen">
          <ChefHat size={17}/>
          <span>
            <strong>Kitchen board</strong>
            <small>Move orders through preparation</small>
          </span>
          <ArrowRight size={15}/>
        </Link>
      </div>
    </>
  )
}

export function StaffOrdersPage() {
  const { isAuthenticated, hasPermission, user } = useAuth()
  const { activeRestaurant, isLoadingRestaurants } = useRestaurant()
  const {
    orders: liveOrders,
    selectedOrder,
    orderHistory,
    filters,
    pagination,
    isLoading,
    isLoadingDetails,
    isActionLoading,
    error,
    setFilters,
    goToPage,
    selectOrder,
    clearSelectedOrder,
    acceptOrder,
    rejectOrder,
    cancelOrder,
    updateOrderStatus,
    refreshOrders,
    clearError,
  } = useOrders()

  // State for filter controls
  const [statusFilter, setStatusFilter] = useState<OrderStatus | ''>('')
  const [sourceFilter, setSourceFilter] = useState<OrderSource | ''>('')

  // C1/C2 fix: Authenticated users MUST have restaurant context for live mode
  // No demo fallback - show setup required state instead
  const needsSetup = isAuthenticated && !activeRestaurant && !isLoadingRestaurants

  // C3 fix: Use ORDER:UPDATE for reject/cancel permissions (matches backend)
  const canUpdateOrders = hasPermission('ORDER', 'UPDATE')

  // Handle filter changes
  const handleStatusFilterChange = useCallback((value: string) => {
    setStatusFilter(value as OrderStatus | '')
    setFilters({
      ...filters,
      status: value ? (value as OrderStatus) : undefined,
    })
  }, [filters, setFilters])

  const handleSourceFilterChange = useCallback((value: string) => {
    setSourceFilter(value as OrderSource | '')
    setFilters({
      ...filters,
      source: value ? (value as OrderSource) : undefined,
    })
  }, [filters, setFilters])

  // Handle order actions
  const handleAccept = useCallback(async () => {
    if (selectedOrder) {
      await acceptOrder(selectedOrder.id)
    }
  }, [selectedOrder, acceptOrder])

  const handleReject = useCallback(async (reason: string) => {
    if (selectedOrder) {
      await rejectOrder(selectedOrder.id, reason)
    }
  }, [selectedOrder, rejectOrder])

  const handleCancel = useCallback(async (reason: string) => {
    if (selectedOrder) {
      await cancelOrder(selectedOrder.id, reason)
    }
  }, [selectedOrder, cancelOrder])

  // One-tap status from the list (any staff role with ORDER:UPDATE)
  const [quickBusy, setQuickBusy] = useState<string | null>(null)
  const quickStatus = useCallback(async (orderId: string, status: OrderStatus) => {
    setQuickBusy(orderId)
    try { await updateOrderStatus(orderId, { status }) } finally { setQuickBusy(null) }
  }, [updateOrderStatus])

  const handleUpdateStatus = useCallback(async (status: OrderStatus, reason?: string) => {
    if (selectedOrder) {
      await updateOrderStatus(selectedOrder.id, { status, reason })
    }
  }, [selectedOrder, updateOrderStatus])

  // C1 fix: Show setup required state instead of demo fallback
  if (needsSetup) {
    return (
      <>
        <StaffHeading 
          title="Service orders" 
          detail="Your account needs to be configured before you can manage orders."
        />
        <RestaurantSetupRequired />
      </>
    )
  }

  // Show loading while checking restaurant context
  if (isLoadingRestaurants) {
    return (
      <>
        <StaffHeading 
          title="Service orders" 
          detail="Checking your restaurant access."
        />
        <div className="portal-loading-state">
          <Loader2 className="portal-spin" size={32} />
          <span>Loading restaurant context...</span>
        </div>
      </>
    )
  }

  return (
    <>
      <StaffHeading 
        title="Service orders" 
        detail={`Managing orders for ${activeRestaurant?.name}`}
        action={(
          <button 
            className="portal-secondary-button" 
            onClick={() => refreshOrders()}
            disabled={isLoading}
          >
            <RefreshCw size={14} className={isLoading ? 'portal-spin' : ''} />
            Refresh
          </button>
        )}
      />
      
      <LiveCallout>
        Live mode — managing real orders from {activeRestaurant?.name}
        {user?.highestRole && <span className="portal-callout-role"> ({user.highestRole.replace('_', ' ')})</span>}
      </LiveCallout>

      {/* Error display */}
      {error && (
        <div className="portal-error-banner">
          <AlertCircle size={16} />
          <span>{error}</span>
          <button onClick={clearError} aria-label="Dismiss">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Live mode filters */}
      <div className="portal-filters">
        <div className="portal-filter-group">
          <label htmlFor="status-filter">Status</label>
          <select 
            id="status-filter"
            value={statusFilter} 
            onChange={(e) => handleStatusFilterChange(e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="NEW">New</option>
            <option value="ACCEPTED">Accepted</option>
            <option value="PREPARING">Preparing</option>
            <option value="READY">Ready</option>
            <option value="SERVED">Served</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
            <option value="REJECTED">Rejected</option>
          </select>
        </div>

        <div className="portal-filter-group">
          <label htmlFor="source-filter">Source</label>
          <select 
            id="source-filter"
            value={sourceFilter} 
            onChange={(e) => handleSourceFilterChange(e.target.value)}
          >
            <option value="">All sources</option>
            <option value="QR">QR Order</option>
            <option value="POS">POS Order</option>
            <option value="ZOMATO">Zomato</option>
            <option value="SWIGGY">Swiggy</option>
            <option value="PHONE">Phone Order</option>
          </select>
        </div>
      </div>

      {/* Live mode table */}
      <section className="portal-panel">
        <div className="portal-panel-toolbar">
          <div>
            <strong>Orders</strong>
            <small>
              {isLoading ? 'Loading...' : `${pagination.total} order${pagination.total !== 1 ? 's' : ''}`}
            </small>
          </div>
        </div>

        {liveOrders.length === 0 && !isLoading ? (
          <div className="portal-empty-state">
            <ShoppingBag size={32} />
            <p>{filters.status || filters.source ? 'No orders match your filters' : 'No orders yet'}</p>
          </div>
        ) : (
          <LiveStaffOrdersTable
            orders={liveOrders}
            onSelectOrder={selectOrder}
            isLoading={isLoading}
            onQuickStatus={canUpdateOrders ? (id, status) => void quickStatus(id, status) : undefined}
            busyOrderId={quickBusy}
          />
        )}

        <StaffPagination
          page={pagination.page}
          totalPages={pagination.totalPages}
          onPageChange={goToPage}
        />
      </section>

      {/* Order detail modal */}
      {selectedOrder && (
        <StaffOrderDetailModal
          order={selectedOrder}
          history={orderHistory}
          isLoading={isLoadingDetails}
          isActionLoading={isActionLoading}
          canUpdateOrders={canUpdateOrders}
          onClose={clearSelectedOrder}
          onAccept={handleAccept}
          onReject={handleReject}
          onCancel={handleCancel}
          onUpdateStatus={handleUpdateStatus}
        />
      )}
    </>
  )
}

export function StaffTablesPage() {
  const { isAuthenticated, hasPermission } = useAuth()
  const {
    activeRestaurant,
    activeBranch,
    isLoadingRestaurants,
    isLoadingBranches,
    error: restaurantError,
  } = useRestaurant()
  const {
    tables,
    currentRestaurantId,
    currentBranchId,
    isLiveMode,
    isLoading,
    error,
    refreshTables,
    clearError,
  } = useTable()
  const canUpdateTables = hasPermission('TABLE', 'UPDATE')
  // Managers (TABLE:CREATE via TABLE:MANAGE) can add tables and print QR codes here too
  const canManageTables = hasPermission('TABLE', 'CREATE')
  const [view, setView] = useState<'floor' | 'manage'>('floor')
  const tabs = canManageTables ? (
    <div className="staff-tables-tabs" role="tablist" aria-label="Tables view">
      <button type="button" role="tab" aria-selected={view === 'floor'} className={view === 'floor' ? 'active' : ''} onClick={() => setView('floor')}><Table2 size={14}/> Floor status</button>
      <button type="button" role="tab" aria-selected={view === 'manage'} className={view === 'manage' ? 'active' : ''} onClick={() => setView('manage')}><QrCode size={14}/> Manage tables &amp; QR</button>
    </div>
  ) : null
  const contextMatches = isLiveMode
    && currentRestaurantId === activeRestaurant?.id
    && currentBranchId === activeBranch?.id
  const isResolvingContext = isLoadingRestaurants || (!!activeRestaurant && isLoadingBranches)

  if (isResolvingContext) {
    return <>
      <StaffHeading title="Floor & tables" detail="Loading tables for your assigned restaurant and branch." />
      <div className="portal-loading-state" role="status"><Loader2 className="portal-spin" size={28} /><span>Loading table access...</span></div>
    </>
  }

  if (!isAuthenticated || !activeRestaurant) {
    return <>
      <StaffHeading title="Floor & tables" detail="Your staff account needs a restaurant assignment before tables can be shown." />
      <div className="portal-setup-required">
        <div className="portal-setup-required-content">
          <Store size={42} className="portal-setup-required-icon" />
          <h2>Restaurant Setup Required</h2>
          <p>Ask your administrator to assign your account to a restaurant and branch.</p>
        </div>
      </div>
    </>
  }

  if (!activeBranch) {
    return <>
      <StaffHeading title="Floor & tables" detail={`Choose an active branch for ${activeRestaurant.name} to view its tables.`} />
      {restaurantError && <div className="portal-error-banner" role="alert"><AlertCircle size={16} /><span>{restaurantError}</span></div>}
      <div className="portal-panel portal-empty-state"><Table2 size={22} /><strong>No active branch selected</strong><p>Table data is scoped to the selected branch.</p></div>
    </>
  }

  if (!contextMatches) {
    return <>
      <StaffHeading title="Floor & tables" detail={`Loading tables for ${activeBranch.name}.`} />
      <div className="portal-loading-state" role="status"><Loader2 className="portal-spin" size={28} /><span>Loading branch tables...</span></div>
    </>
  }

  if (canManageTables && view === 'manage') {
    return <AdminTablesPage eyebrow="STAFF · FLOOR" tabs={tabs} />
  }

  return <>
    <StaffHeading
      title="Floor & tables"
      detail={`Table status for ${activeBranch.name} · ${activeRestaurant.name}.`}
      action={(
        <button className="portal-secondary-button" type="button" onClick={() => void refreshTables()} disabled={isLoading}>
          <RefreshCw size={14} className={isLoading ? 'portal-spin' : ''} />
          Refresh
        </button>
      )}
    />

    {tabs}
    <LiveCallout>Live table data from {activeBranch.name}. Availability and occupancy are managed by the restaurant backend.</LiveCallout>

    {error && (
      <div className="portal-error-banner" role="alert">
        <AlertCircle size={16} />
        <span>{error}</span>
        <button type="button" onClick={clearError} aria-label="Dismiss error"><X size={14} /></button>
      </div>
    )}

    {isLoading && tables.length === 0 ? (
      <div className="portal-loading-state" role="status"><Loader2 className="portal-spin" size={28} /><span>Loading tables...</span></div>
    ) : error && tables.length === 0 ? (
      <div className="portal-panel portal-empty-state">
        <AlertCircle size={22} />
        <strong>Unable to load branch tables</strong>
        <p>Check your connection or permissions, then refresh to try again.</p>
      </div>
    ) : tables.length === 0 ? (
      <div className="portal-panel portal-empty-state">
        <Table2 size={22} />
        <strong>No tables configured for this branch</strong>
        <p>Contact a restaurant administrator if this branch should have dining tables.</p>
      </div>
    ) : (
      <>
        <LiveTableBoard />
        {!canUpdateTables && <p className="portal-muted-note">You have read-only access to table status.</p>}
      </>
    )}
  </>
}

export function StaffProfilePage() {
  const { user } = useAuth()
  const { activeRestaurant, activeBranch } = useRestaurant()
  const branchRole = user?.branchAssignments.find((a) => a.branchId === activeBranch?.id)?.systemRole
  const roleLabel = useRoleDisplayName()
  const role = branchRole ? branchRole.replace('_', ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : roleLabel
  return <><StaffHeading title="My profile" detail="Your staff account details."/><section className="portal-panel portal-profile-card"><span className="portal-profile-mark"><UserRound size={24}/></span><span className="portal-page-eyebrow">STAFF PROFILE</span><h2>{user?.name}</h2><span className="portal-status-pill">{role ?? '—'}</span><p>{user?.email}</p><p>{activeRestaurant?.name ?? 'No restaurant'}{activeBranch ? ` · ${activeBranch.name}` : ''}</p><p>To change your password or role, contact your restaurant administrator.</p></section></>
}
