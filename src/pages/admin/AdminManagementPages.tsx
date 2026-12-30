import { useMemo, useState, useCallback } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { AlertCircle, Bike, Camera, Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, Clock, CreditCard, Loader2, Plus, QrCode, RefreshCw, Save, Search, ShoppingBag, Store, Trash2, User, Utensils, X } from 'lucide-react'
import './admin-dashboard.css'
import { useOrders } from '../../context/OrderContext'
import { useMenu, toBackendFoodType } from '../../context/MenuContext'
import type { AdminMenuItem } from '../../context/MenuContext'
import { useTable } from '../../context/TableContext'
import { useRestaurant } from '../../context/RestaurantContext'
import { useAuth } from '../../context/AuthContext'
import type { ModifierOptionDTO, ModifierGroupDTO, OrderAcceptanceMode, OrderStatus, OrderSource, OrderListItem, OrderDTO, OrderStatusHistoryEntry } from '../../utils/api'
import { VALID_ORDER_STATUS_TRANSITIONS, updateRestaurant, ApiError } from '../../utils/api'
import { formatCurrency } from '../../utils/format'
import { formatPrintTime } from '../../utils/kotPrint'
import { GstBreakdownRows } from '../../components/common/GstBreakdown'
import { PaymentActions } from '../../components/orders/PaymentActions'
import { LiveTableBoard } from '../../components/tables/LiveTableBoard'
import { MenuImportModal } from './MenuImportModal'

function PortalPageHeader({ eyebrow, title, copy, action }: { eyebrow: string; title: string; copy: string; action?: ReactNode }) {
  return <header className="portal-page-heading"><div><span className="portal-page-eyebrow">{eyebrow}</span><h1>{title}</h1><p>{copy}</p></div>{action}</header>
}

function InfoCallout({ children }: { children: ReactNode }) { return <div className="portal-callout"><span className="portal-callout-dot"/>{children}</div> }
function LiveCallout({ children }: { children: ReactNode }) { return <div className="portal-callout portal-callout-live"><span className="portal-callout-dot portal-callout-dot-live"/>{children}</div> }

/** Honest placeholder for areas that have no backend yet. */
function NotAvailablePanel({ icon: Icon, title, copy }: { icon: typeof Store; title: string; copy: string }) {
  return <section className="portal-panel"><div className="portal-empty"><Icon /><strong>{title}</strong><span>{copy}</span></div></section>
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

/**
 * Safe fallback for unexpected source values
 */
function getSourceLabel(source: OrderSource | string): string {
  if (source in liveSourceLabels) {
    return liveSourceLabels[source as OrderSource]
  }
  // Fallback for any unexpected values - display as-is without modifying data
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

function LiveOrdersTable({ 
  orders, 
  onSelectOrder,
  isLoading 
}: { 
  orders: OrderListItem[]
  onSelectOrder: (orderId: string) => void
  isLoading: boolean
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
// ORDER DETAIL MODAL
// ============================================================================

interface OrderDetailModalProps {
  order: OrderDTO
  history: OrderStatusHistoryEntry[]
  isLoading: boolean
  isActionLoading: boolean
  onClose: () => void
  onAccept: () => void
  onReject: (reason: string) => void
  onCancel: (reason: string) => void
  onUpdateStatus: (status: OrderStatus, reason?: string) => void
}

function OrderDetailModal({
  order,
  history,
  isLoading,
  isActionLoading,
  onClose,
  onAccept,
  onReject,
  onCancel,
  onUpdateStatus,
}: OrderDetailModalProps) {
  const [showRejectConfirm, setShowRejectConfirm] = useState(false)
  const [showCancelConfirm, setShowCancelConfirm] = useState(false)
  const [reason, setReason] = useState('')

  const allowedTransitions = VALID_ORDER_STATUS_TRANSITIONS[order.status]
  const canAccept = allowedTransitions.includes('ACCEPTED')
  const canReject = allowedTransitions.includes('REJECTED')
  const canCancel = allowedTransitions.includes('CANCELLED')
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

function Pagination({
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

// ============================================================================
// ADMIN ORDERS PAGE
// ============================================================================

export function AdminOrdersPage() {
  const { isAuthenticated } = useAuth()
  const { activeRestaurant, activeBranch } = useRestaurant()
  
  // Live order state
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
    isLiveMode,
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
  
  const showLiveMode = isLiveMode && isAuthenticated && activeRestaurant
  
  // Live filter handlers
  const handleStatusFilter = useCallback((value: string) => {
    if (value === 'All') {
      setFilters({ ...filters, status: undefined })
    } else {
      setFilters({ ...filters, status: value as OrderStatus })
    }
  }, [filters, setFilters])
  
  const handleSourceFilter = useCallback((value: string) => {
    if (value === 'All') {
      setFilters({ ...filters, source: undefined })
    } else {
      setFilters({ ...filters, source: value as OrderSource })
    }
  }, [filters, setFilters])
  
  // Live order actions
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
  
  const handleUpdateStatus = useCallback(async (status: OrderStatus, reason?: string) => {
    if (selectedOrder) {
      await updateOrderStatus(selectedOrder.id, { status, reason })
    }
  }, [selectedOrder, updateOrderStatus])

  // Live mode UI
  if (showLiveMode) {
    return (
      <>
        <PortalPageHeader 
          eyebrow="ADMIN · OPERATIONS" 
          title="Restaurant orders" 
          copy={`Orders for ${activeBranch ? activeBranch.name : activeRestaurant.name}. Click an order to view details and manage status.`}
          action={
            <button 
              className="portal-secondary-button" 
              onClick={refreshOrders}
              disabled={isLoading}
            >
              <RefreshCw size={14} className={isLoading ? 'portal-spin' : ''} />
              Refresh
            </button>
          }
        />
        
        <LiveCallout>
          Connected to live order data. Changes are synced with the backend.
          {activeBranch && ` Showing orders for ${activeBranch.name}.`}
        </LiveCallout>
        
        {error && (
          <div className="portal-error-banner">
            <AlertCircle size={16} />
            <span>{error}</span>
            <button onClick={clearError} aria-label="Dismiss error">
              <X size={14} />
            </button>
          </div>
        )}
        
        <section className="portal-panel">
          <div className="portal-panel-toolbar">
            <div>
              <strong>Order activity</strong>
              <small>
                {pagination.total} order{pagination.total !== 1 ? 's' : ''} total
                {filters.status && ` · ${liveStatusLabels[filters.status]}`}
                {filters.source && ` · ${getSourceLabel(filters.source)}`}
              </small>
            </div>
            <div className="portal-filter-row">
              <select 
                value={filters.source ?? 'All'} 
                onChange={(e) => handleSourceFilter(e.target.value)} 
                aria-label="Filter order source"
              >
                <option value="All">All sources</option>
                <option value="QR">QR Order</option>
                <option value="POS">POS Order</option>
                <option value="ZOMATO">Zomato</option>
                <option value="SWIGGY">Swiggy</option>
                <option value="PHONE">Phone Order</option>
              </select>
              <select 
                value={filters.status ?? 'All'} 
                onChange={(e) => handleStatusFilter(e.target.value)} 
                aria-label="Filter order status"
              >
                <option value="All">All statuses</option>
                {(['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED', 'COMPLETED', 'REJECTED', 'CANCELLED'] as OrderStatus[]).map((value) => (
                  <option key={value} value={value}>{liveStatusLabels[value]}</option>
                ))}
              </select>
            </div>
          </div>
          
          {liveOrders.length > 0 ? (
            <>
              <LiveOrdersTable 
                orders={liveOrders} 
                onSelectOrder={selectOrder}
                isLoading={isLoading}
              />
              <Pagination 
                page={pagination.page} 
                totalPages={pagination.totalPages} 
                onPageChange={goToPage} 
              />
            </>
          ) : isLoading ? (
            <div className="portal-loading-state">
              <Loader2 className="portal-spin" size={24} />
              <span>Loading orders...</span>
            </div>
          ) : (
            <div className="portal-empty">
              <ClipboardList />
              <strong>No orders found</strong>
              <span>
                {filters.status || filters.source 
                  ? 'Try adjusting your filters.' 
                  : 'Orders will appear here when customers place them.'}
              </span>
            </div>
          )}
        </section>
        
        {/* Order Detail Modal */}
        {selectedOrder && (
          <OrderDetailModal
            order={selectedOrder}
            history={orderHistory}
            isLoading={isLoadingDetails}
            isActionLoading={isActionLoading}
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

  // Restaurant context still loading
  return (
    <>
      <PortalPageHeader 
        eyebrow="ADMIN · OPERATIONS" 
        title="Restaurant orders" 
        copy="Orders for your restaurant appear here once your restaurant and branch are loaded."
      />
      <div className="portal-loading-state">
        <Loader2 className="portal-spin" size={24} />
        <span>Loading restaurant...</span>
      </div>
    </>
  )
}

/** Category select value meaning "create a new category with this dish". */
const NEW_CATEGORY = '__new__'

/** Menu item editor state */
interface MenuItemEditorState {
  id: string
  /** An existing category id, or NEW_CATEGORY */
  categoryId: string
  /** Used when categoryId === NEW_CATEGORY */
  newCategoryName: string
  name: string
  description: string
  /** Kept as typed text (rupees) so the field can be cleared and edited freely */
  price: string
  foodType: 'veg' | 'non-veg'
  imageUrl: string
  available: boolean
  isActive: boolean
}

function blankEditorItem(categoryId: string): MenuItemEditorState {
  return { id: '', categoryId, newCategoryName: '', name: '', description: '', price: '', foodType: 'veg', imageUrl: '', available: true, isActive: true }
}

function fromAdminItem(item: AdminMenuItem): MenuItemEditorState {
  return {
    id: item.id,
    categoryId: item.categoryId,
    newCategoryName: '',
    name: item.name,
    description: item.description,
    price: String(item.price),
    foodType: item.foodType,
    imageUrl: item.imageUrl ?? '',
    available: item.available,
    isActive: item.isActive,
  }
}

/** Client-side checks that mirror the backend schema. Returns a message or null. */
function validateDishForm(editing: MenuItemEditorState): string | null {
  if (!editing.name.trim()) return 'Enter a dish name.'
  if (editing.name.trim().length > 255) return 'Dish name must be 255 characters or less.'
  if (editing.categoryId === NEW_CATEGORY && !editing.newCategoryName.trim()) return 'Enter a name for the new category.'
  if (!editing.categoryId) return 'Choose a category.'
  if (editing.description.length > 1000) return 'Description must be 1000 characters or less.'
  if (editing.price.trim() === '') return 'Enter a price.'
  const price = Number(editing.price)
  if (!Number.isFinite(price) || price < 0) return 'Price must be a number of 0 or more.'
  if (Math.round(price * 100) > 2_147_483_647) return 'Price is too large.'
  const image = editing.imageUrl.trim()
  if (image) {
    if (image.length > 500) return 'Image URL must be 500 characters or less.'
    try {
      const url = new URL(image)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'Image URL must start with http:// or https://.'
    } catch {
      return 'Image URL is not a valid URL.'
    }
  }
  return null
}

/** Turns an API failure into a message the admin can act on. */
function describeMenuError(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.isNetworkError) return 'Unable to reach the server. Check your connection and try again.'
    if (error.status === 401) return 'Your session has expired. Sign in again and retry.'
    if (error.status === 403) return 'Your account does not have permission to change the menu.'
    if (error.status === 409) return 'A dish or category with this name already exists. Use a different name.'
    if (error.details?.length) return error.details.map((d) => d.message).join('. ')
    return error.message || fallback
  }
  return fallback
}

export function AdminMenuPage() {
  const {
    categories: liveCategories,
    items: liveItems,
    modifierGroups: liveModifierGroups,
    isLoading,
    error,
    loadError,
    isLiveMode,
    createItem,
    updateItem,
    activateItem,
    deactivateItem,
    setItemAvailability,
    createCategory,
    updateCategory,
    deleteCategory,
    getModifierGroup,
    createModifierGroup,
    updateModifierGroup,
    deleteModifierGroup,
    createModifierOption,
    updateModifierOption,
    deleteModifierOption,
    getItemModifiers,
    attachModifierToItem,
    detachModifierFromItem,
    refreshMenu,
    clearError,
  } = useMenu()

  const [editing, setEditing] = useState<MenuItemEditorState | null>(null)
  const [editingCategory, setEditingCategory] = useState<{ id: string; name: string; sortOrder: number } | null>(null)
  const [editingModifierGroup, setEditingModifierGroup] = useState<{
    id: string
    name: string
    description: string
    isRequired: boolean
    minSelection: number
    maxSelection: number | null
  } | null>(null)
  const [editingModifierOption, setEditingModifierOption] = useState<{
    groupId: string
    id: string
    name: string
    priceInSmallestUnit: number
    sortOrder: number
    isActive: boolean
  } | null>(null)
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null)
  const [expandedGroupOptions, setExpandedGroupOptions] = useState<ModifierOptionDTO[]>([])
  const [loadingGroupOptions, setLoadingGroupOptions] = useState(false)
  // Item modifier assignment state
  const [editingItemModifiers, setEditingItemModifiers] = useState<{
    itemId: string
    itemName: string
    modifiers: ModifierGroupDTO[]
  } | null>(null)
  const [loadingItemModifiers, setLoadingItemModifiers] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [showCategories, setShowCategories] = useState(false)
  const [showModifiers, setShowModifiers] = useState(false)
  const [query, setQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [foodFilter, setFoodFilter] = useState<'all' | 'veg' | 'non-veg'>('all')
  const [includeArchived, setIncludeArchived] = useState(false)
  /** Error shown inside the dish editor; the editor stays open so nothing is lost */
  const [editorError, setEditorError] = useState<string | null>(null)
  /** Error shown inside the category editor */
  const [categoryError, setCategoryError] = useState<string | null>(null)
  /** Confirmation shown after a successful save */
  const [menuNotice, setMenuNotice] = useState<string | null>(null)
  const { activeBranch, activeRestaurant } = useRestaurant()
  const [showImport, setShowImport] = useState(false)

  const categories = liveCategories
  const activeCategories = useMemo(() => categories.filter((c) => c.isActive), [categories])
  const nextCategorySortOrder = categories.length > 0 ? Math.max(...categories.map((c) => c.sortOrder)) + 1 : 0

  const displayItems = useMemo(
    () => liveItems.map((item): AdminMenuItem & { category: string } => ({ ...item, category: item.categoryName })),
    [liveItems]
  )

  const filtered = displayItems.filter((item) => (includeArchived || item.isActive)
    && (categoryFilter === 'all' || item.categoryId === categoryFilter)
    && (foodFilter === 'all' || item.foodType === foodFilter)
    && `${item.name} ${item.description}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))

  const totalActive = displayItems.filter((item) => item.isActive).length

  async function saveItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editing) return
    if (!isLiveMode) {
      setEditorError('Your restaurant menu is still loading. Please wait a moment and try again.')
      return
    }
    const problem = validateDishForm(editing)
    if (problem) {
      setEditorError(problem)
      return
    }

    setIsSaving(true)
    setEditorError(null)
    const isEdit = Boolean(editing.id)
    try {
      // A brand-new restaurant has no categories, so the dish form can create
      // its category first. Remember the id so a retry does not create it twice.
      let categoryId = editing.categoryId
      if (categoryId === NEW_CATEGORY) {
        const category = await createCategory({ name: editing.newCategoryName.trim(), sortOrder: nextCategorySortOrder })
        categoryId = category.id
        setEditing((current) => current && { ...current, categoryId, newCategoryName: '' })
      }

      const payload = {
        categoryId,
        name: editing.name.trim(),
        description: editing.description.trim() || null,
        priceInSmallestUnit: Math.round(Number(editing.price) * 100),
        foodType: toBackendFoodType(editing.foodType),
        imageUrl: editing.imageUrl.trim() || null,
        isActive: editing.isActive,
      }
      const saved = isEdit ? await updateItem(editing.id, payload) : await createItem(payload)

      // Availability is per branch and stored separately from the dish.
      if (activeBranch && saved.isActive && saved.available !== editing.available) {
        const ok = await setItemAvailability(saved.id, editing.available)
        if (!ok) {
          setEditing(null)
          setMenuNotice(`"${saved.name}" was saved, but its availability at ${activeBranch.name} could not be updated. Use "Mark ${editing.available ? 'available' : 'unavailable'}" to retry.`)
          return
        }
      }

      setEditing(null)
      setMenuNotice(`"${saved.name}" was ${isEdit ? 'updated' : 'added to the menu'}.`)
    } catch (err) {
      setEditorError(describeMenuError(err, isEdit ? 'Failed to update the dish.' : 'Failed to add the dish.'))
    } finally {
      setIsSaving(false)
    }
  }

  async function toggleAvailability(itemId: string) {
    const item = displayItems.find((i) => i.id === itemId)
    if (!item || !isLiveMode) return
    setIsSaving(true)
    try {
      await setItemAvailability(itemId, !item.available)
    } finally {
      setIsSaving(false)
    }
  }

  async function toggleActive(item: { id: string; name: string; isActive: boolean }) {
    if (item.isActive && !window.confirm(`Archive ${item.name}? It will disappear from customer and POS ordering.`)) return
    if (!isLiveMode) return
    setIsSaving(true)
    try {
      if (item.isActive) {
        await deactivateItem(item.id)
      } else {
        await activateItem(item.id)
      }
    } finally {
      setIsSaving(false)
    }
  }

  function beginEdit(item: AdminMenuItem & { category: string }) {
    const liveItem = liveItems.find((i) => i.id === item.id)
    if (liveItem) {
      setEditorError(null)
      setEditing(fromAdminItem(liveItem))
    }
  }

  function beginAdd() {
    // Always open the editor. With no active categories, the form asks for a
    // new category name instead of silently doing nothing.
    setEditorError(null)
    setMenuNotice(null)
    setEditing(blankEditorItem(activeCategories[0]?.id ?? NEW_CATEGORY))
  }

  // Category management functions (live mode only)
  function beginAddCategory() {
    setCategoryError(null)
    setEditingCategory({ id: '', name: '', sortOrder: nextCategorySortOrder })
  }

  function beginEditCategory(cat: { id: string; name: string; sortOrder: number }) {
    setCategoryError(null)
    setEditingCategory({ id: cat.id, name: cat.name, sortOrder: cat.sortOrder })
  }

  async function saveCategory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingCategory) return
    if (!isLiveMode) {
      setCategoryError('Your restaurant menu is still loading. Please wait a moment and try again.')
      return
    }
    if (!editingCategory.name.trim()) {
      setCategoryError('Enter a category name.')
      return
    }

    setIsSaving(true)
    setCategoryError(null)
    try {
      if (editingCategory.id) {
        await updateCategory(editingCategory.id, {
          name: editingCategory.name.trim(),
          sortOrder: editingCategory.sortOrder,
        })
      } else {
        await createCategory({
          name: editingCategory.name.trim(),
          sortOrder: editingCategory.sortOrder,
        })
      }
      setEditingCategory(null)
    } catch (err) {
      setCategoryError(describeMenuError(err, 'Failed to save the category.'))
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDeleteCategory(cat: { id: string; name: string; itemCount: number }) {
    if (cat.itemCount > 0) {
      window.alert(`Cannot delete "${cat.name}" because it has ${cat.itemCount} items. Move or delete the items first.`)
      return
    }
    if (!window.confirm(`Delete category "${cat.name}"? This action cannot be undone.`)) return

    setIsSaving(true)
    try {
      await deleteCategory(cat.id)
    } finally {
      setIsSaving(false)
    }
  }

  // Modifier group management functions (live mode only)
  function beginAddModifierGroup() {
    setEditingModifierGroup({ id: '', name: '', description: '', isRequired: false, minSelection: 0, maxSelection: null })
  }

  function beginEditModifierGroup(group: { id: string; name: string; isRequired: boolean; minSelection: number; maxSelection: number | null }) {
    setEditingModifierGroup({ id: group.id, name: group.name, description: '', isRequired: group.isRequired, minSelection: group.minSelection, maxSelection: group.maxSelection })
  }

  async function saveModifierGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingModifierGroup || !isLiveMode) return

    setIsSaving(true)
    try {
      if (editingModifierGroup.id) {
        await updateModifierGroup(editingModifierGroup.id, {
          name: editingModifierGroup.name.trim(),
          description: editingModifierGroup.description.trim() || null,
          isRequired: editingModifierGroup.isRequired,
          minSelection: editingModifierGroup.minSelection,
          maxSelection: editingModifierGroup.maxSelection,
        })
      } else {
        await createModifierGroup({
          name: editingModifierGroup.name.trim(),
          description: editingModifierGroup.description.trim() || null,
          isRequired: editingModifierGroup.isRequired,
          minSelection: editingModifierGroup.minSelection,
          maxSelection: editingModifierGroup.maxSelection,
        })
      }
      setEditingModifierGroup(null)
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDeleteModifierGroup(group: { id: string; name: string; optionCount: number }) {
    if (group.optionCount > 0) {
      if (!window.confirm(`Delete "${group.name}" and all its ${group.optionCount} options? This cannot be undone.`)) return
    } else {
      if (!window.confirm(`Delete modifier group "${group.name}"? This cannot be undone.`)) return
    }

    setIsSaving(true)
    try {
      await deleteModifierGroup(group.id)
      // Close expanded group if it was deleted
      if (expandedGroupId === group.id) {
        setExpandedGroupId(null)
        setExpandedGroupOptions([])
      }
    } finally {
      setIsSaving(false)
    }
  }

  // Expand/collapse modifier group to show options
  async function toggleExpandGroup(groupId: string) {
    if (expandedGroupId === groupId) {
      setExpandedGroupId(null)
      setExpandedGroupOptions([])
      return
    }

    setLoadingGroupOptions(true)
    setExpandedGroupId(groupId)
    try {
      const groupWithOptions = await getModifierGroup(groupId)
      setExpandedGroupOptions(groupWithOptions?.options ?? [])
    } catch {
      setExpandedGroupOptions([])
    } finally {
      setLoadingGroupOptions(false)
    }
  }

  // Modifier option management functions
  function beginAddModifierOption(groupId: string) {
    const nextSortOrder = expandedGroupOptions.length > 0 
      ? Math.max(...expandedGroupOptions.map((o) => o.sortOrder)) + 1 
      : 0
    setEditingModifierOption({ groupId, id: '', name: '', priceInSmallestUnit: 0, sortOrder: nextSortOrder, isActive: true })
  }

  function beginEditModifierOption(groupId: string, option: ModifierOptionDTO) {
    setEditingModifierOption({
      groupId,
      id: option.id,
      name: option.name,
      priceInSmallestUnit: option.priceInSmallestUnit,
      sortOrder: option.sortOrder,
      isActive: option.isActive,
    })
  }

  async function saveModifierOption(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingModifierOption || !isLiveMode) return

    // Validate price is non-negative
    if (editingModifierOption.priceInSmallestUnit < 0) {
      window.alert('Price cannot be negative.')
      return
    }

    setIsSaving(true)
    try {
      if (editingModifierOption.id) {
        // Update existing option
        const updated = await updateModifierOption(editingModifierOption.groupId, editingModifierOption.id, {
          name: editingModifierOption.name.trim(),
          priceInSmallestUnit: editingModifierOption.priceInSmallestUnit,
          sortOrder: editingModifierOption.sortOrder,
          isActive: editingModifierOption.isActive,
        })
        if (updated) {
          setExpandedGroupOptions((prev) => prev.map((o) => o.id === updated.id ? updated : o))
        }
      } else {
        // Create new option
        const created = await createModifierOption(editingModifierOption.groupId, {
          name: editingModifierOption.name.trim(),
          priceInSmallestUnit: editingModifierOption.priceInSmallestUnit,
          sortOrder: editingModifierOption.sortOrder,
          isActive: editingModifierOption.isActive,
        })
        if (created) {
          setExpandedGroupOptions((prev) => [...prev, created])
        }
      }
      setEditingModifierOption(null)
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDeleteModifierOption(groupId: string, optionId: string, optionName: string) {
    if (!window.confirm(`Delete option "${optionName}"? This cannot be undone.`)) return

    setIsSaving(true)
    try {
      const success = await deleteModifierOption(groupId, optionId)
      if (success) {
        setExpandedGroupOptions((prev) => prev.filter((o) => o.id !== optionId))
      }
    } finally {
      setIsSaving(false)
    }
  }

  // Item modifier assignment functions
  async function openItemModifiers(item: { id: string; name: string }) {
    setLoadingItemModifiers(true)
    setEditingItemModifiers({ itemId: item.id, itemName: item.name, modifiers: [] })
    try {
      const modifiers = await getItemModifiers(item.id)
      setEditingItemModifiers({ itemId: item.id, itemName: item.name, modifiers })
    } catch {
      setEditingItemModifiers({ itemId: item.id, itemName: item.name, modifiers: [] })
    } finally {
      setLoadingItemModifiers(false)
    }
  }

  async function handleAttachModifier(itemId: string, groupId: string) {
    setIsSaving(true)
    try {
      const updatedModifiers = await attachModifierToItem(itemId, groupId)
      if (updatedModifiers && editingItemModifiers) {
        setEditingItemModifiers({ ...editingItemModifiers, modifiers: updatedModifiers })
      }
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDetachModifier(itemId: string, groupId: string, groupName: string) {
    if (!window.confirm(`Remove "${groupName}" from this item?`)) return

    setIsSaving(true)
    try {
      const success = await detachModifierFromItem(itemId, groupId)
      if (success && editingItemModifiers) {
        setEditingItemModifiers({
          ...editingItemModifiers,
          modifiers: editingItemModifiers.modifiers.filter((m) => m.id !== groupId),
        })
      }
    } finally {
      setIsSaving(false)
    }
  }

  // Get available modifier groups (not already assigned to the current item)
  const availableModifiersForItem = useMemo(() => {
    if (!editingItemModifiers) return []
    const assignedIds = new Set(editingItemModifiers.modifiers.map((m) => m.id))
    return liveModifierGroups.filter((g) => !assignedIds.has(g.id))
  }, [editingItemModifiers, liveModifierGroups])

  // Loading state
  if (isLiveMode && isLoading) {
    return <>
      <PortalPageHeader eyebrow="ADMIN · CATALOG" title="Menu management" copy="Loading menu data from your restaurant..." />
      <div className="admin-loading-state">
        <Loader2 className="admin-loading-spinner" size={24} />
        <span>Loading menu data...</span>
      </div>
    </>
  }

  // Load failure only. A failed action (e.g. a rejected save) must not replace
  // the whole page; those errors are shown in the editor or as a banner.
  if (isLiveMode && loadError) {
    return <>
      <PortalPageHeader eyebrow="ADMIN · CATALOG" title="Menu management" copy="Unable to load menu data." />
      <div className="admin-error-state">
        <AlertCircle size={24} />
        <strong>Failed to load menu</strong>
        <span>{loadError}</span>
        <div className="admin-error-actions">
          <button className="portal-secondary-button" onClick={() => { clearError(); refreshMenu(); }}>
            <RefreshCw size={14} /> Try again
          </button>
        </div>
      </div>
    </>
  }

  return <>
    <PortalPageHeader
      eyebrow="ADMIN · CATALOG"
      title="Menu management"
      copy={isLiveMode ? "Real menu data from your restaurant backend." : "One shared menu catalogue powers the customer QR menu and POS."}
      action={<div className="portal-header-actions">
        <button className="portal-secondary-button" onClick={() => setShowImport(true)} disabled={isSaving || !activeRestaurant}><Camera size={15}/> Import from photo</button>
        <button className="portal-primary-button" onClick={beginAdd} disabled={isSaving}><Plus size={15}/> Add dish</button>
      </div>}
    />
    {showImport && activeRestaurant && (
      <MenuImportModal
        restaurantId={activeRestaurant.id}
        existingCategories={activeCategories.map((c) => c.name)}
        existingDishNames={liveItems.map((i) => i.name)}
        onClose={() => setShowImport(false)}
        onImported={(result) => {
          setShowImport(false)
          const skipped = result.skipped.length ? ` ${result.skipped.length} skipped because they were already on the menu.` : ''
          const sections = result.categoriesCreated.length ? ` New sections: ${result.categoriesCreated.join(', ')}.` : ''
          setMenuNotice(`Added ${result.created} dish${result.created === 1 ? '' : 'es'} from your menu photos.${sections}${skipped}`)
          void refreshMenu()
        }}
      />
    )}
    {isLiveMode ? (
      <div className="portal-callout portal-callout-live">
        <span className="portal-callout-dot portal-callout-dot-live"/>
        Connected to your restaurant. Changes are saved to the backend.
      </div>
    ) : (
      <InfoCallout>Loading your restaurant menu…</InfoCallout>
    )}
    {menuNotice && (
      <div className="portal-callout" role="status">
        <span className="portal-callout-dot"/>
        <span>{menuNotice}</span>
        <button type="button" onClick={() => setMenuNotice(null)} aria-label="Dismiss" style={{ marginLeft: 'auto', padding: 4, border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer' }}><X size={14}/></button>
      </div>
    )}
    {error && (
      <div className="portal-error-banner" role="alert">
        <AlertCircle size={16}/>
        <span>{error}</span>
        <button onClick={clearError} aria-label="Dismiss error"><X size={14}/></button>
      </div>
    )}
    {isLiveMode && activeCategories.length === 0 && (
      <InfoCallout>Your menu has no categories yet. Click "Add dish" and name a category in the form, or add one under Categories below.</InfoCallout>
    )}
    <section className="portal-panel">
      <div className="portal-panel-toolbar">
        <div>
          <strong>Menu items</strong>
          <small>{displayItems.length} dishes · {categories.length} categories · {totalActive} active</small>
        </div>
        <div className="portal-filter-row">
          <label className="portal-search"><Search size={15}/><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search dishes" aria-label="Search menu items"/></label>
          <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} aria-label="Filter by category">
            <option value="all">All categories</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
          <select value={foodFilter} onChange={(event) => setFoodFilter(event.target.value as typeof foodFilter)} aria-label="Filter by food type">
            <option value="all">All food types</option>
            <option value="veg">Veg</option>
            <option value="non-veg">Non-veg</option>
          </select>
          <label className="portal-check"><input type="checkbox" checked={includeArchived} onChange={(event) => setIncludeArchived(event.target.checked)}/> Include archived</label>
        </div>
      </div>
      <div className="portal-menu-table">
        {filtered.length ? filtered.map((item) => (
          <article className={`portal-menu-row ${!item.isActive ? 'portal-menu-archived' : ''}`} key={item.id}>
            <span className={`portal-veg-mark ${item.foodType === 'veg' ? '' : 'portal-nonveg-mark'}`} title={item.foodType === 'veg' ? 'Vegetarian' : 'Non-vegetarian'}/>
            <div className="portal-menu-copy">
              <strong>{item.name}</strong>
              <small>{item.category} · {item.foodType === 'veg' ? 'Veg' : 'Non-veg'} · {item.isActive ? item.available ? 'Available' : 'Unavailable' : 'Archived'}</small>
            </div>
            <strong className="portal-menu-price">{formatCurrency(item.price)}</strong>
            <button className="portal-icon-action" onClick={() => beginEdit(item)} aria-label={`Edit ${item.name}`} disabled={isSaving}>Edit</button>
            {isLiveMode && item.isActive && (
              <button className="portal-icon-action" onClick={() => openItemModifiers(item)} aria-label={`Modifiers for ${item.name}`} disabled={isSaving}>Modifiers</button>
            )}
            {item.isActive && (
              <button className="portal-icon-action" onClick={() => toggleAvailability(item.id)} aria-label={`Toggle availability for ${item.name}`} disabled={isSaving}>
                {item.available ? 'Mark unavailable' : 'Mark available'}
              </button>
            )}
            <button
              className={`portal-icon-action ${item.isActive ? 'portal-danger-action' : ''}`}
              onClick={() => toggleActive(item)}
              aria-label={`${item.isActive ? 'Archive' : 'Restore'} ${item.name}`}
              disabled={isSaving}
            >
              {item.isActive ? 'Archive' : 'Restore'}
            </button>
          </article>
        )) : (
          <div className="portal-empty">
            <Utensils/>
            <strong>No menu items match</strong>
            <span>Adjust your search or filters.</span>
          </div>
        )}
      </div>
    </section>
    {isLiveMode && (
      <section className="portal-panel portal-category-panel">
        <div className="portal-panel-toolbar">
          <div>
            <strong>Categories</strong>
            <small>{categories.length} categories · {categories.filter((c) => c.isActive).length} active</small>
          </div>
          <div className="portal-filter-row">
            <button className="portal-secondary-button" onClick={() => setShowCategories(!showCategories)}>
              {showCategories ? 'Hide categories' : 'Manage categories'}
            </button>
            {showCategories && (
              <button className="portal-primary-button" onClick={beginAddCategory} disabled={isSaving}>
                <Plus size={15}/> Add category
              </button>
            )}
          </div>
        </div>
        {showCategories && (
          <div className="portal-menu-table">
            {categories.length ? categories.map((cat) => (
              <article className={`portal-menu-row ${!cat.isActive ? 'portal-menu-archived' : ''}`} key={cat.id}>
                <div className="portal-menu-copy">
                  <strong>{cat.name}</strong>
                  <small>Sort order: {cat.sortOrder} · {cat.itemCount} items · {cat.isActive ? 'Active' : 'Archived'}</small>
                </div>
                <button className="portal-icon-action" onClick={() => beginEditCategory(cat)} aria-label={`Edit ${cat.name}`} disabled={isSaving}>Edit</button>
                <button
                  className="portal-icon-action portal-danger-action"
                  onClick={() => handleDeleteCategory(cat)}
                  aria-label={`Delete ${cat.name}`}
                  disabled={isSaving || cat.itemCount > 0}
                  title={cat.itemCount > 0 ? 'Remove items first' : 'Delete category'}
                >
                  <Trash2 size={14}/>
                </button>
              </article>
            )) : (
              <div className="portal-empty">
                <Utensils/>
                <strong>No categories yet</strong>
                <span>Add a category to organize your menu.</span>
              </div>
            )}
          </div>
        )}
      </section>
    )}
    {isLiveMode && (
      <section className="portal-panel portal-modifier-panel">
        <div className="portal-panel-toolbar">
          <div>
            <strong>Modifier Groups</strong>
            <small>{liveModifierGroups.length} groups</small>
          </div>
          <div className="portal-filter-row">
            <button className="portal-secondary-button" onClick={() => setShowModifiers(!showModifiers)}>
              {showModifiers ? 'Hide modifiers' : 'Manage modifiers'}
            </button>
            {showModifiers && (
              <button className="portal-primary-button" onClick={beginAddModifierGroup} disabled={isSaving}>
                <Plus size={15}/> Add modifier group
              </button>
            )}
          </div>
        </div>
        {showModifiers && (
          <div className="portal-modifier-groups">
            {liveModifierGroups.length ? liveModifierGroups.map((group) => (
              <div className="portal-modifier-group-card" key={group.id}>
                <div className="portal-modifier-group-header">
                  <button
                    className="portal-modifier-expand-btn"
                    onClick={() => toggleExpandGroup(group.id)}
                    aria-label={expandedGroupId === group.id ? 'Collapse' : 'Expand'}
                    disabled={loadingGroupOptions && expandedGroupId === group.id}
                  >
                    {expandedGroupId === group.id ? <ChevronDown size={16}/> : <ChevronRight size={16}/>}
                  </button>
                  <div className="portal-menu-copy">
                    <strong>{group.name}</strong>
                    <small>
                      {group.isRequired ? 'Required' : 'Optional'}
                      {group.minSelection > 0 ? ` · Min: ${group.minSelection}` : ''}
                      {group.maxSelection ? ` · Max: ${group.maxSelection}` : ''}
                      {` · ${group.optionCount} options`}
                    </small>
                  </div>
                  <button className="portal-icon-action" onClick={() => beginEditModifierGroup(group)} aria-label={`Edit ${group.name}`} disabled={isSaving}>Edit</button>
                  <button
                    className="portal-icon-action portal-danger-action"
                    onClick={() => handleDeleteModifierGroup(group)}
                    aria-label={`Delete ${group.name}`}
                    disabled={isSaving}
                  >
                    <Trash2 size={14}/>
                  </button>
                </div>
                {expandedGroupId === group.id && (
                  <div className="portal-modifier-options-panel">
                    {loadingGroupOptions ? (
                      <div className="portal-modifier-options-loading">
                        <Loader2 size={16} className="admin-loading-spinner"/> Loading options...
                      </div>
                    ) : (
                      <>
                        <div className="portal-modifier-options-header">
                          <span>Options</span>
                          <button className="portal-secondary-button portal-btn-sm" onClick={() => beginAddModifierOption(group.id)} disabled={isSaving}>
                            <Plus size={12}/> Add option
                          </button>
                        </div>
                        {expandedGroupOptions.length ? (
                          <div className="portal-modifier-options-list">
                            {expandedGroupOptions.map((option) => (
                              <div className={`portal-modifier-option-row ${!option.isActive ? 'portal-modifier-option-inactive' : ''}`} key={option.id}>
                                <span className="portal-modifier-option-name">{option.name}</span>
                                <span className="portal-modifier-option-price">
                                  {option.priceInSmallestUnit > 0 ? `+${formatCurrency(option.priceInSmallestUnit / 100)}` : 'Free'}
                                </span>
                                <span className={`portal-status-pill portal-status-pill-sm ${option.isActive ? 'portal-status-served' : 'portal-status-cancelled'}`}>
                                  {option.isActive ? 'Active' : 'Inactive'}
                                </span>
                                <button className="portal-icon-action" onClick={() => beginEditModifierOption(group.id, option)} aria-label={`Edit ${option.name}`} disabled={isSaving}>Edit</button>
                                <button
                                  className="portal-icon-action portal-danger-action"
                                  onClick={() => handleDeleteModifierOption(group.id, option.id, option.name)}
                                  aria-label={`Delete ${option.name}`}
                                  disabled={isSaving}
                                >
                                  <Trash2 size={12}/>
                                </button>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="portal-modifier-options-empty">
                            No options yet. Add options for customers to select.
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )) : (
              <div className="portal-empty">
                <Utensils/>
                <strong>No modifier groups yet</strong>
                <span>Add modifier groups for customizations like sizes, toppings, or add-ons.</span>
              </div>
            )}
          </div>
        )}
      </section>
    )}
    {editing && (
      <div className="portal-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !isSaving && setEditing(null)}>
        <form className="portal-form-card portal-menu-editor" onSubmit={saveItem} noValidate>
          <button className="portal-modal-close" type="button" onClick={() => setEditing(null)} aria-label="Close editor" disabled={isSaving}><X size={17}/></button>
          <span className="portal-page-eyebrow">MENU ITEM · LIVE</span>
          <h2>{editing.id ? 'Edit dish' : 'Add a dish'}</h2>
          {editorError && (
            <div className="portal-error-banner" role="alert">
              <AlertCircle size={16}/>
              <span>{editorError}</span>
            </div>
          )}
          <label className="portal-field">
            Dish name
            <input required maxLength={255} value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} disabled={isSaving}/>
          </label>
          <label className="portal-field">
            Description
            <textarea maxLength={1000} value={editing.description} onChange={(event) => setEditing({ ...editing, description: event.target.value })} disabled={isSaving}/>
          </label>
          <label className="portal-field">
            Category
            <select value={editing.categoryId} onChange={(event) => setEditing({ ...editing, categoryId: event.target.value })} disabled={isSaving}>
              {activeCategories.map((category) => <option value={category.id} key={category.id}>{category.name}</option>)}
              {editing.categoryId !== NEW_CATEGORY && !activeCategories.some((c) => c.id === editing.categoryId) && (
                <option value={editing.categoryId}>
                  {(categories.find((c) => c.id === editing.categoryId)?.name ?? 'Current category')} (inactive)
                </option>
              )}
              <option value={NEW_CATEGORY}>+ New category…</option>
            </select>
          </label>
          {editing.categoryId === NEW_CATEGORY && (
            <label className="portal-field">
              New category name
              <input required maxLength={255} value={editing.newCategoryName} onChange={(event) => setEditing({ ...editing, newCategoryName: event.target.value })} placeholder="e.g., Starters" disabled={isSaving}/>
              <small>{activeCategories.length === 0 ? 'Your menu has no categories yet. This one is created when you save the dish.' : 'Created when you save the dish.'}</small>
            </label>
          )}
          <label className="portal-field">
            Price (in rupees)
            <input type="number" inputMode="decimal" min="0" step="0.01" required value={editing.price} onChange={(event) => setEditing({ ...editing, price: event.target.value })} placeholder="e.g., 249" disabled={isSaving}/>
          </label>
          <label className="portal-field">
            Food classification
            <select value={editing.foodType} onChange={(event) => setEditing({ ...editing, foodType: event.target.value as 'veg' | 'non-veg' })} disabled={isSaving}>
              <option value="veg">Veg</option>
              <option value="non-veg">Non-veg</option>
            </select>
          </label>
          <label className="portal-field">
            Image URL (optional)
            <input type="url" maxLength={500} value={editing.imageUrl} onChange={(event) => setEditing({ ...editing, imageUrl: event.target.value })} placeholder="https://…" disabled={isSaving}/>
          </label>
          <label className="portal-check">
            <input type="checkbox" checked={editing.available} onChange={(event) => setEditing({ ...editing, available: event.target.checked })} disabled={isSaving || !activeBranch}/>
            {activeBranch ? ` Available to order at ${activeBranch.name}` : ' Available to order (select a branch to change)'}
          </label>
          <button className="portal-primary-button" type="submit" disabled={isSaving}>
            {isSaving ? <><Loader2 size={15} className="admin-loading-spinner"/> Saving...</> : <><Save size={15}/> Save dish</>}
          </button>
        </form>
      </div>
    )}
    {editingCategory && (
      <div className="portal-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !isSaving && setEditingCategory(null)}>
        <form className="portal-form-card portal-category-editor" onSubmit={saveCategory}>
          <button className="portal-modal-close" type="button" onClick={() => setEditingCategory(null)} aria-label="Close editor" disabled={isSaving}><X size={17}/></button>
          <span className="portal-page-eyebrow">CATEGORY · LIVE</span>
          <h2>{editingCategory.id ? 'Edit category' : 'Add a category'}</h2>
          {categoryError && (
            <div className="portal-error-banner" role="alert">
              <AlertCircle size={16}/>
              <span>{categoryError}</span>
            </div>
          )}
          <label className="portal-field">
            Category name
            <input required value={editingCategory.name} onChange={(event) => setEditingCategory({ ...editingCategory, name: event.target.value })} disabled={isSaving}/>
          </label>
          <label className="portal-field">
            Sort order
            <input type="number" min="0" step="1" required value={editingCategory.sortOrder} onChange={(event) => setEditingCategory({ ...editingCategory, sortOrder: Number(event.target.value) })} disabled={isSaving}/>
            <small>Lower numbers appear first in the menu.</small>
          </label>
          <button className="portal-primary-button" type="submit" disabled={isSaving}>
            {isSaving ? <><Loader2 size={15} className="admin-loading-spinner"/> Saving...</> : <><Save size={15}/> Save category</>}
          </button>
        </form>
      </div>
    )}
    {editingModifierGroup && (
      <div className="portal-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !isSaving && setEditingModifierGroup(null)}>
        <form className="portal-form-card portal-modifier-editor" onSubmit={saveModifierGroup}>
          <button className="portal-modal-close" type="button" onClick={() => setEditingModifierGroup(null)} aria-label="Close editor" disabled={isSaving}><X size={17}/></button>
          <span className="portal-page-eyebrow">MODIFIER GROUP · LIVE</span>
          <h2>{editingModifierGroup.id ? 'Edit modifier group' : 'Add a modifier group'}</h2>
          <label className="portal-field">
            Group name
            <input required value={editingModifierGroup.name} onChange={(event) => setEditingModifierGroup({ ...editingModifierGroup, name: event.target.value })} placeholder="e.g., Size, Toppings, Spice Level" disabled={isSaving}/>
          </label>
          <label className="portal-field">
            Description (optional)
            <textarea value={editingModifierGroup.description} onChange={(event) => setEditingModifierGroup({ ...editingModifierGroup, description: event.target.value })} placeholder="e.g., Choose your preferred size" disabled={isSaving}/>
          </label>
          <label className="portal-check">
            <input type="checkbox" checked={editingModifierGroup.isRequired} onChange={(event) => setEditingModifierGroup({ ...editingModifierGroup, isRequired: event.target.checked })} disabled={isSaving}/> Required selection
          </label>
          <label className="portal-field">
            Minimum selections
            <input type="number" min="0" step="1" value={editingModifierGroup.minSelection} onChange={(event) => setEditingModifierGroup({ ...editingModifierGroup, minSelection: Number(event.target.value) })} disabled={isSaving}/>
          </label>
          <label className="portal-field">
            Maximum selections (leave 0 for unlimited)
            <input type="number" min="0" step="1" value={editingModifierGroup.maxSelection ?? 0} onChange={(event) => setEditingModifierGroup({ ...editingModifierGroup, maxSelection: Number(event.target.value) || null })} disabled={isSaving}/>
          </label>
          <button className="portal-primary-button" type="submit" disabled={isSaving}>
            {isSaving ? <><Loader2 size={15} className="admin-loading-spinner"/> Saving...</> : <><Save size={15}/> Save modifier group</>}
          </button>
        </form>
      </div>
    )}
    {editingModifierOption && (
      <div className="portal-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !isSaving && setEditingModifierOption(null)}>
        <form className="portal-form-card portal-option-editor" onSubmit={saveModifierOption}>
          <button className="portal-modal-close" type="button" onClick={() => setEditingModifierOption(null)} aria-label="Close editor" disabled={isSaving}><X size={17}/></button>
          <span className="portal-page-eyebrow">MODIFIER OPTION · LIVE</span>
          <h2>{editingModifierOption.id ? 'Edit option' : 'Add option'}</h2>
          <label className="portal-field">
            Option name
            <input
              required
              maxLength={100}
              value={editingModifierOption.name}
              onChange={(event) => setEditingModifierOption({ ...editingModifierOption, name: event.target.value })}
              placeholder="e.g., Regular, Large, Extra Cheese"
              disabled={isSaving}
            />
          </label>
          <label className="portal-field">
            Additional price (in paise)
            <input
              type="number"
              min="0"
              step="1"
              value={editingModifierOption.priceInSmallestUnit}
              onChange={(event) => setEditingModifierOption({ ...editingModifierOption, priceInSmallestUnit: Math.max(0, Number(event.target.value)) })}
              disabled={isSaving}
            />
            <small>{editingModifierOption.priceInSmallestUnit > 0 ? `Displays as +${formatCurrency(editingModifierOption.priceInSmallestUnit / 100)}` : 'No additional charge (free)'}</small>
          </label>
          <label className="portal-field">
            Sort order
            <input
              type="number"
              min="0"
              step="1"
              value={editingModifierOption.sortOrder}
              onChange={(event) => setEditingModifierOption({ ...editingModifierOption, sortOrder: Number(event.target.value) })}
              disabled={isSaving}
            />
            <small>Lower numbers appear first.</small>
          </label>
          <label className="portal-check">
            <input
              type="checkbox"
              checked={editingModifierOption.isActive}
              onChange={(event) => setEditingModifierOption({ ...editingModifierOption, isActive: event.target.checked })}
              disabled={isSaving}
            />
            Active (visible to customers)
          </label>
          <button className="portal-primary-button" type="submit" disabled={isSaving}>
            {isSaving ? <><Loader2 size={15} className="admin-loading-spinner"/> Saving...</> : <><Save size={15}/> Save option</>}
          </button>
        </form>
      </div>
    )}
    {editingItemModifiers && (
      <div className="portal-modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !isSaving && !loadingItemModifiers && setEditingItemModifiers(null)}>
        <div className="portal-form-card portal-item-modifiers-editor">
          <button className="portal-modal-close" type="button" onClick={() => setEditingItemModifiers(null)} aria-label="Close" disabled={isSaving || loadingItemModifiers}><X size={17}/></button>
          <span className="portal-page-eyebrow">MODIFIERS · LIVE</span>
          <h2>Modifiers for {editingItemModifiers.itemName}</h2>
          {loadingItemModifiers ? (
            <div className="portal-item-modifiers-loading">
              <Loader2 size={20} className="admin-loading-spinner"/>
              <span>Loading assigned modifiers...</span>
            </div>
          ) : (
            <>
              <div className="portal-item-modifiers-section">
                <h3>Assigned Modifier Groups</h3>
                {editingItemModifiers.modifiers.length > 0 ? (
                  <div className="portal-item-modifiers-list">
                    {editingItemModifiers.modifiers.map((group) => (
                      <div className="portal-item-modifier-row" key={group.id}>
                        <div className="portal-item-modifier-info">
                          <strong>{group.name}</strong>
                          <small>
                            {group.isRequired ? 'Required' : 'Optional'}
                            {group.options && group.options.length > 0 ? ` · ${group.options.length} options` : ' · No options'}
                          </small>
                        </div>
                        <button
                          className="portal-icon-action portal-danger-action"
                          onClick={() => handleDetachModifier(editingItemModifiers.itemId, group.id, group.name)}
                          aria-label={`Remove ${group.name}`}
                          disabled={isSaving}
                        >
                          <Trash2 size={14}/> Remove
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="portal-item-modifiers-empty">No modifier groups assigned to this item.</p>
                )}
              </div>
              <div className="portal-item-modifiers-section">
                <h3>Add Modifier Group</h3>
                {availableModifiersForItem.length > 0 ? (
                  <div className="portal-item-modifiers-add">
                    <select
                      id="add-modifier-select"
                      defaultValue=""
                      onChange={(event) => {
                        if (event.target.value) {
                          handleAttachModifier(editingItemModifiers.itemId, event.target.value)
                          event.target.value = ''
                        }
                      }}
                      disabled={isSaving}
                      aria-label="Select modifier group to add"
                    >
                      <option value="" disabled>Select a modifier group...</option>
                      {availableModifiersForItem.map((group) => (
                        <option key={group.id} value={group.id}>
                          {group.name} ({group.isRequired ? 'Required' : 'Optional'}, {group.optionCount} options)
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <p className="portal-item-modifiers-empty">
                    {liveModifierGroups.length === 0
                      ? 'No modifier groups created yet. Create modifier groups first.'
                      : 'All modifier groups are already assigned to this item.'}
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    )}
  </>
}
// Sales & analytics is implemented in AdminSalesPage.tsx (backend-backed).
export { AdminSalesPage } from './AdminSalesPage'

/** Tables & QR management. Also used by managers in the Staff portal (Tables → Manage tables & QR). */
export function AdminTablesPage({ eyebrow = 'ADMIN · FLOOR', tabs }: { eyebrow?: string; tabs?: ReactNode } = {}) {
  const {
    tables: liveTables,
    isLoading,
    error,
    isLiveMode,
    createTable,
    updateTable,
    toggleTableEnabled,
    deactivateTable,
    getTableWithQR,
    generateQRCode,
    regenerateQRCode,
    deactivateQRCode,
    refreshTables,
    clearError,
  } = useTable()
  const { activeRestaurant: liveRestaurant, activeBranch } = useRestaurant()
  
  // Form state for creating tables
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [newLabel, setNewLabel] = useState('')
  const [newCapacity, setNewCapacity] = useState<string>('')
  const [isSaving, setIsSaving] = useState(false)
  
  // Edit state
  const [editingTable, setEditingTable] = useState<string | null>(null)
  const [editLabel, setEditLabel] = useState('')
  const [editCapacity, setEditCapacity] = useState<string>('')
  
  // QR modal state
  const [qrModal, setQrModal] = useState<{
    tableId: string
    tableLabel: string
    qrCodeId: string | null
    qrUrl: string | null
    qrToken: string | null
    isActive: boolean
    isLoading: boolean
  } | null>(null)
  
  // QR deactivation confirmation state
  const [showDeactivateConfirm, setShowDeactivateConfirm] = useState(false)
  
  // Label validation regex (matches backend validation)
  const labelRegex = /^[a-zA-Z0-9\s\-_]+$/
  
  // Label validation helper
  function validateLabel(label: string): string | null {
    if (!label.trim()) return 'Table label is required'
    if (label.length > 50) return 'Label must be 50 characters or less'
    if (!labelRegex.test(label)) return 'Label can only contain letters, numbers, spaces, hyphens, and underscores'
    return null
  }
  
  // Label validation state
  const [labelError, setLabelError] = useState<string | null>(null)
  const [editLabelError, setEditLabelError] = useState<string | null>(null)
  
  const displayTables = liveTables
  
  // Create table handler
  async function handleCreateTable(event: FormEvent) {
    event.preventDefault()
    
    // Validate label
    const validationError = validateLabel(newLabel)
    if (validationError) {
      setLabelError(validationError)
      return
    }
    setLabelError(null)
    if (!isLiveMode) return
    setIsSaving(true)
    const result = await createTable({
      label: newLabel.trim(),
      capacity: newCapacity ? parseInt(newCapacity, 10) : null,
      isEnabled: true,
    })
    setIsSaving(false)
    if (result) {
      setNewLabel('')
      setNewCapacity('')
      setShowCreateForm(false)
    }
  }
  
  // Toggle enabled handler
  async function handleToggleEnabled(tableId: string) {
    if (!isLiveMode) return
    setIsSaving(true)
    await toggleTableEnabled(tableId)
    setIsSaving(false)
  }
  
  // Edit table handler
  async function handleSaveEdit() {
    if (!editingTable) return
    
    // Validate label
    const validationError = validateLabel(editLabel)
    if (validationError) {
      setEditLabelError(validationError)
      return
    }
    setEditLabelError(null)
    if (!isLiveMode) return
    setIsSaving(true)
    await updateTable(editingTable, {
      label: editLabel.trim(),
      capacity: editCapacity ? parseInt(editCapacity, 10) : null,
    })
    setIsSaving(false)
    setEditingTable(null)
    setEditLabelError(null)
  }
  
  // Delete table handler
  async function handleDeleteTable(tableId: string) {
    if (!isLiveMode) return
    setIsSaving(true)
    await deactivateTable(tableId)
    setIsSaving(false)
  }
  
  // Open QR modal
  async function handleOpenQRModal(tableId: string, tableLabel: string) {
    setShowDeactivateConfirm(false)
    setQrModal({
      tableId,
      tableLabel,
      qrCodeId: null,
      qrUrl: null,
      qrToken: null,
      isActive: false,
      isLoading: true,
    })
    
    {
      // Fetch table with QR info
      const tableWithQR = await getTableWithQR(tableId)
      if (tableWithQR?.qrCode) {
        const qrUrl = `${window.location.origin}/qr/${tableWithQR.qrCode.token}`
        setQrModal({
          tableId,
          tableLabel,
          qrCodeId: tableWithQR.qrCode.id,
          qrUrl,
          qrToken: tableWithQR.qrCode.token,
          isActive: tableWithQR.qrCode.isActive,
          isLoading: false,
        })
      } else {
        // No QR code exists yet
        setQrModal({
          tableId,
          tableLabel,
          qrCodeId: null,
          qrUrl: null,
          qrToken: null,
          isActive: false,
          isLoading: false,
        })
      }
    }
  }
  
  // Generate QR code
  async function handleGenerateQR() {
    if (!qrModal || !isLiveMode) return
    
    setQrModal({ ...qrModal, isLoading: true })
    const result = await generateQRCode(qrModal.tableId)
    
    if (result) {
      setQrModal({
        ...qrModal,
        qrCodeId: result.qrCode.id,
        qrUrl: result.qrUrl,
        qrToken: result.qrCode.token,
        isActive: result.qrCode.isActive,
        isLoading: false,
      })
    } else {
      setQrModal({ ...qrModal, isLoading: false })
    }
  }
  
  // Regenerate QR code
  async function handleRegenerateQR() {
    if (!qrModal || !isLiveMode) return
    
    setShowDeactivateConfirm(false)
    setQrModal({ ...qrModal, isLoading: true })
    const result = await regenerateQRCode(qrModal.tableId)
    
    if (result) {
      setQrModal({
        ...qrModal,
        qrCodeId: result.qrCode.id,
        qrUrl: result.qrUrl,
        qrToken: result.qrCode.token,
        isActive: result.qrCode.isActive,
        isLoading: false,
      })
    } else {
      setQrModal({ ...qrModal, isLoading: false })
    }
  }
  
  // Deactivate QR code
  async function handleDeactivateQR() {
    if (!qrModal || !qrModal.qrCodeId || !isLiveMode) return
    
    setQrModal({ ...qrModal, isLoading: true })
    const success = await deactivateQRCode(qrModal.qrCodeId)
    
    if (success) {
      setQrModal({
        ...qrModal,
        isActive: false,
        isLoading: false,
      })
      setShowDeactivateConfirm(false)
    } else {
      setQrModal({ ...qrModal, isLoading: false })
    }
  }
  
  // Start edit mode
  function startEdit(tableId: string, label: string, capacity: number | null) {
    setEditingTable(tableId)
    setEditLabel(label)
    setEditCapacity(capacity?.toString() ?? '')
    setEditLabelError(null)
  }
  
  // Print QR code
  function handlePrintQR() {
    if (!qrModal?.qrUrl) return
    
    const printWindow = window.open('', '_blank')
    if (!printWindow) return
    
    const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <title>QR Code - ${qrModal.tableLabel}</title>
        <style>
          @page { size: 100mm 100mm; margin: 5mm; }
          body {
            margin: 0;
            padding: 20px;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            min-height: 100vh;
            font-family: system-ui, -apple-system, sans-serif;
            text-align: center;
          }
          .qr-container {
            padding: 20px;
            border: 2px solid #000;
            border-radius: 12px;
            background: #fff;
          }
          .qr-code {
            width: 200px;
            height: 200px;
            background: #f0f0f0;
            display: flex;
            align-items: center;
            justify-content: center;
            margin-bottom: 15px;
            border-radius: 8px;
          }
          .qr-code img {
            max-width: 100%;
            max-height: 100%;
          }
          .table-label {
            font-size: 24px;
            font-weight: 700;
            margin-bottom: 8px;
          }
          .scan-text {
            font-size: 14px;
            color: #666;
          }
          .restaurant-name {
            font-size: 12px;
            color: #999;
            margin-top: 10px;
          }
        </style>
      </head>
      <body>
        <div class="qr-container">
          <div class="qr-code">
            <img src="https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(qrModal.qrUrl)}" alt="QR Code" />
          </div>
          <div class="table-label">${qrModal.tableLabel}</div>
          <div class="scan-text">Scan to view menu</div>
          <div class="restaurant-name">${liveRestaurant?.name ?? ''}</div>
        </div>
        <script>
          window.onload = function() {
            setTimeout(function() { window.print(); }, 500);
          };
        </script>
      </body>
      </html>
    `
    
    printWindow.document.write(html)
    printWindow.document.close()
  }
  
  return (
    <>
      <PortalPageHeader
        eyebrow={eyebrow}
        title="Tables & QR codes"
        copy={`Manage tables for ${activeBranch?.name ?? 'your branch'} and generate QR codes for ordering.`}
        action={
          <div className="portal-header-actions">
            {isLiveMode && (
              <button
                className="portal-secondary-button"
                onClick={() => refreshTables()}
                disabled={isLoading}
                aria-label="Refresh tables"
              >
                <RefreshCw size={14} className={isLoading ? 'portal-spin' : ''} />
              </button>
            )}
            <button
              className="portal-primary-button"
              onClick={() => setShowCreateForm(true)}
              disabled={isSaving}
            >
              <Plus size={15} /> Add table
            </button>
          </div>
        }
      />
      
      {tabs}
      <LiveCallout>
        Tables are scoped to {activeBranch?.name ?? 'the selected branch'}. Pausing a table stops QR ordering for it.
      </LiveCallout>

      {isLiveMode && displayTables.length > 0 && (
        <div style={{ marginBottom: 18 }}><LiveTableBoard /></div>
      )}

      {displayTables.length > 0 && (
        <div className="portal-panel-toolbar" style={{ marginBottom: 8 }}>
          <div><strong>Manage tables</strong><small>Edit, pause, and print QR codes</small></div>
        </div>
      )}
      
      {error && (
        <div className="portal-error-banner" role="alert">
          <AlertCircle size={16} />
          <span>{error}</span>
          <button onClick={clearError} aria-label="Dismiss error">
            <X size={14} />
          </button>
        </div>
      )}
      
      {isLoading && displayTables.length === 0 ? (
        <div className="portal-loading-state">
          <Loader2 className="portal-spin" size={24} />
          <span>Loading tables...</span>
        </div>
      ) : displayTables.length === 0 ? (
        <div className="portal-empty-state">
          <QrCode size={48} />
          <h3>No tables yet</h3>
          <p>Add tables to generate QR codes for customer ordering.</p>
          <button className="portal-primary-button" onClick={() => setShowCreateForm(true)}>
            <Plus size={15} /> Add your first table
          </button>
        </div>
      ) : (
        <div className="portal-table-grid">
          {displayTables.map((table) => {
            const isEditing = editingTable === table.id
            const tableEnabled = table.isEnabled
            const tableOccupied = table.isOccupied
            const tableCapacity = table.capacity
            
            return (
              <article
                className={`portal-table-card ${tableOccupied ? 'portal-table-occupied' : ''}`}
                key={table.id}
              >
                <div className="portal-table-card-top">
                  <span className="portal-table-number">{table.label}</span>
                  <span
                    className={`portal-status-pill ${tableEnabled ? 'portal-status-served' : 'portal-status-cancelled'}`}
                  >
                    {tableEnabled ? 'Enabled' : 'Paused'}
                  </span>
                </div>
                
                {isEditing ? (
                  <div className="portal-table-edit-form">
                    <label className="portal-field">
                      Label
                      <input
                        value={editLabel}
                        onChange={(e) => { setEditLabel(e.target.value); setEditLabelError(null); }}
                        placeholder="Table label"
                        disabled={isSaving}
                        className={editLabelError ? 'portal-input-error' : ''}
                      />
                      {editLabelError && <small className="portal-field-error">{editLabelError}</small>}
                    </label>
                    {isLiveMode && (
                      <label className="portal-field">
                        Capacity
                        <input
                          type="number"
                          min="1"
                          max="100"
                          value={editCapacity}
                          onChange={(e) => setEditCapacity(e.target.value)}
                          placeholder="Optional"
                          disabled={isSaving}
                        />
                      </label>
                    )}
                    <div className="portal-table-edit-actions">
                      <button
                        className="portal-secondary-button"
                        onClick={() => { setEditingTable(null); setEditLabelError(null); }}
                        disabled={isSaving}
                      >
                        Cancel
                      </button>
                      <button
                        className="portal-primary-button"
                        onClick={handleSaveEdit}
                        disabled={isSaving || !editLabel.trim()}
                      >
                        {isSaving ? <Loader2 size={14} className="portal-spin" /> : <Save size={14} />}
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <strong>{table.label}</strong>
                    <small>
                      {tableOccupied ? 'Occupied' : 'Available'}
                      {tableCapacity != null && ` · ${tableCapacity} seats`}
                    </small>
                    
                    <div className="portal-table-actions">
                      <button
                        className="portal-secondary-button"
                        onClick={() => handleToggleEnabled(table.id)}
                        disabled={isSaving}
                      >
                        {tableEnabled ? 'Pause QR' : 'Enable QR'}
                      </button>
                      
                      {tableEnabled ? (
                        <button
                          className="portal-secondary-button"
                          onClick={() => handleOpenQRModal(table.id, table.label)}
                        >
                          <QrCode size={14} /> View QR
                        </button>
                      ) : (
                        <span className="portal-secondary-button" aria-disabled="true">
                          QR paused
                        </span>
                      )}
                      
                      <button
                        className="portal-icon-action"
                        onClick={() => startEdit(table.id, table.label, tableCapacity)}
                        disabled={isSaving}
                        aria-label={`Edit ${table.label}`}
                      >
                        Edit
                      </button>
                      
                      <button
                        className="portal-icon-action portal-danger-action"
                        onClick={() => handleDeleteTable(table.id)}
                        disabled={isSaving}
                        aria-label={`Delete ${table.label}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </>
                )}
              </article>
            )
          })}
        </div>
      )}
      
      {/* Create Table Modal */}
      {showCreateForm && (
        <div className="portal-modal-overlay" onClick={() => setShowCreateForm(false)}>
          <div className="portal-modal" onClick={(e) => e.stopPropagation()}>
            <div className="portal-modal-header">
              <h2>Add table</h2>
              <button
                className="portal-modal-close"
                onClick={() => setShowCreateForm(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateTable}>
              <div className="portal-modal-body">
                <label className="portal-field">
                  Table label *
                  <input
                    value={newLabel}
                    onChange={(e) => { setNewLabel(e.target.value); setLabelError(null); }}
                    placeholder="e.g., Table 1, Patio A, Booth 5"
                    required
                    maxLength={50}
                    disabled={isSaving}
                    autoFocus
                    className={labelError ? 'portal-input-error' : ''}
                  />
                  {labelError ? (
                    <small className="portal-field-error">{labelError}</small>
                  ) : (
                    <small>Alphanumeric characters, spaces, hyphens, and underscores allowed.</small>
                  )}
                </label>
                {isLiveMode && (
                  <label className="portal-field">
                    Capacity (optional)
                    <input
                      type="number"
                      min="1"
                      max="100"
                      value={newCapacity}
                      onChange={(e) => setNewCapacity(e.target.value)}
                      placeholder="Number of seats"
                      disabled={isSaving}
                    />
                  </label>
                )}
              </div>
              <div className="portal-modal-footer">
                <button
                  type="button"
                  className="portal-secondary-button"
                  onClick={() => { setShowCreateForm(false); setLabelError(null); }}
                  disabled={isSaving}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="portal-primary-button"
                  disabled={isSaving || !newLabel.trim()}
                >
                  {isSaving ? (
                    <>
                      <Loader2 size={14} className="portal-spin" />
                      Creating...
                    </>
                  ) : (
                    <>
                      <Plus size={14} />
                      Add table
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      
      {/* QR Code Modal */}
      {qrModal && (
        <div className="portal-modal-overlay" onClick={() => { setQrModal(null); setShowDeactivateConfirm(false); }}>
          <div className="portal-modal portal-qr-modal" onClick={(e) => e.stopPropagation()}>
            <div className="portal-modal-header">
              <h2>QR Code - {qrModal.tableLabel}</h2>
              <button
                className="portal-modal-close"
                onClick={() => { setQrModal(null); setShowDeactivateConfirm(false); }}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <div className="portal-modal-body portal-qr-body">
              {qrModal.isLoading ? (
                <div className="portal-qr-loading">
                  <Loader2 className="portal-spin" size={32} />
                  <span>Loading QR code...</span>
                </div>
              ) : qrModal.qrUrl ? (
                <>
                  <div className="portal-qr-display">
                    <img
                      src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(qrModal.qrUrl)}`}
                      alt={`QR code for ${qrModal.tableLabel}`}
                      width={200}
                      height={200}
                    />
                  </div>
                  <div className="portal-qr-info">
                    <p className="portal-qr-label">{qrModal.tableLabel}</p>
                    <p className="portal-qr-status">
                      <span className={`portal-status-pill ${qrModal.isActive ? 'portal-status-served' : 'portal-status-cancelled'}`}>
                        {qrModal.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </p>
                    <p className="portal-qr-url">
                      <small>{qrModal.qrUrl}</small>
                    </p>
                  </div>
                  
                  {/* Deactivation confirmation */}
                  {showDeactivateConfirm && qrModal.isActive && isLiveMode && (
                    <div className="portal-qr-confirm">
                      <p>Deactivate this QR code? Customers will no longer be able to scan it.</p>
                      <div className="portal-qr-confirm-actions">
                        <button
                          className="portal-secondary-button"
                          onClick={() => setShowDeactivateConfirm(false)}
                          disabled={qrModal.isLoading}
                        >
                          Cancel
                        </button>
                        <button
                          className="portal-danger-button"
                          onClick={handleDeactivateQR}
                          disabled={qrModal.isLoading}
                        >
                          {qrModal.isLoading ? <Loader2 size={14} className="portal-spin" /> : null}
                          Deactivate
                        </button>
                      </div>
                    </div>
                  )}
                  
                  <div className="portal-qr-actions">
                    {qrModal.isActive && (
                      <>
                        <button
                          className="portal-secondary-button"
                          onClick={handlePrintQR}
                        >
                          Print QR
                        </button>
                        <a
                          className="portal-secondary-button"
                          href={qrModal.qrUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Open menu
                        </a>
                      </>
                    )}
                    {isLiveMode && qrModal.isActive && !showDeactivateConfirm && (
                      <>
                        <button
                          className="portal-secondary-button"
                          onClick={handleRegenerateQR}
                          disabled={qrModal.isLoading}
                        >
                          <RefreshCw size={14} />
                          Regenerate
                        </button>
                        <button
                          className="portal-secondary-button portal-danger-action"
                          onClick={() => setShowDeactivateConfirm(true)}
                          disabled={qrModal.isLoading}
                        >
                          Deactivate
                        </button>
                      </>
                    )}
                    {isLiveMode && !qrModal.isActive && (
                      <button
                        className="portal-primary-button"
                        onClick={handleRegenerateQR}
                        disabled={qrModal.isLoading}
                      >
                        <RefreshCw size={14} />
                        Generate new QR
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <div className="portal-qr-empty">
                  <QrCode size={48} />
                  <p>No QR code generated yet</p>
                  <button
                    className="portal-primary-button"
                    onClick={handleGenerateQR}
                    disabled={qrModal.isLoading}
                  >
                    <QrCode size={14} />
                    Generate QR code
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// Staff & permissions is implemented in AdminStaffPage.tsx (backend-backed).
export { AdminStaffPage } from './AdminStaffPage'

export function AdminIntegrationsPage() {
  const rows = [{ name: 'Zomato', icon: ShoppingBag }, { name: 'Swiggy', icon: Bike }]
  return <><PortalPageHeader eyebrow="ADMIN · CONNECTIONS" title="Integrations" copy="External order channels for your restaurant."/><InfoCallout>Zomato and Swiggy orders are entered by staff: Staff portal → Point of sale → Order from: Zomato / Swiggy. Enter the platform order ID and the items; the KOT prints in the kitchen and the order appears in Sales under that channel. An automatic connection is not set up yet, so no credentials are collected and no data is sent to these platforms.</InfoCallout><div className="portal-card-grid">{rows.map(({ name, icon: Icon }) => <article className="portal-panel portal-integration-card" key={name}><span className="portal-feature-icon"><Icon size={19}/></span><div><span className="portal-page-eyebrow">DELIVERY CHANNEL</span><h2>{name}</h2><p>Manual entry in the POS is on. Automatic order sync is not connected.</p></div><span className="portal-status-pill portal-status-preparing">Manual entry</span></article>)}</div></>
}

export function AdminPaymentsPage() {
  return <>
    <PortalPageHeader eyebrow="ADMIN · BILLING" title="Payments & billing" copy="Payment collection and checkout configuration."/>
    <NotAvailablePanel icon={CreditCard} title="Payments are not available yet" copy="No payment gateway is connected. Orders are created with a pending payment status and settled at the counter." />
  </>
}

export function AdminSettingsPage() {
  const { activeRestaurant, activeBranch, branches, selectRestaurant } = useRestaurant()
  const { hasPermission } = useAuth()
  const canEdit = hasPermission('RESTAURANT', 'UPDATE')
  const [form, setForm] = useState<{ name: string; location: string; description: string } | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [status, setStatus] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null)
  const [modeSaving, setModeSaving] = useState<OrderAcceptanceMode | null>(null)
  const [modeStatus, setModeStatus] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null)

  const [upiForm, setUpiForm] = useState<{ upiId: string; upiPayeeName: string } | null>(null)
  const [upiSaving, setUpiSaving] = useState(false)
  const [upiStatus, setUpiStatus] = useState<{ kind: 'ok' | 'error'; message: string } | null>(null)
  const upiValues = upiForm ?? { upiId: activeRestaurant?.upiId ?? '', upiPayeeName: activeRestaurant?.upiPayeeName ?? '' }
  const upiDirty = upiForm !== null && (upiForm.upiId.trim().toLowerCase() !== (activeRestaurant?.upiId ?? '') || upiForm.upiPayeeName.trim() !== (activeRestaurant?.upiPayeeName ?? ''))

  async function saveUpi(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!activeRestaurant || !canEdit || !upiForm) return
    setUpiSaving(true)
    setUpiStatus(null)
    try {
      await updateRestaurant(activeRestaurant.id, { upiId: upiForm.upiId.trim(), upiPayeeName: upiForm.upiPayeeName.trim() })
      await selectRestaurant(activeRestaurant.id)
      setUpiForm(null)
      setUpiStatus({ kind: 'ok', message: upiForm.upiId.trim() ? 'Saved. Customers can now pay by UPI from their order page.' : 'Saved. UPI pay is off.' })
    } catch (error) {
      const details = error instanceof ApiError ? error.details?.map((d) => d.message).join(' ') : ''
      setUpiStatus({ kind: 'error', message: details || (error instanceof ApiError ? error.message : 'Could not save UPI settings') })
    } finally {
      setUpiSaving(false)
    }
  }

  async function changeAcceptanceMode(mode: OrderAcceptanceMode) {
    if (!activeRestaurant || !canEdit || mode === activeRestaurant.orderAcceptanceMode || modeSaving) return
    setModeSaving(mode)
    setModeStatus(null)
    try {
      await updateRestaurant(activeRestaurant.id, { orderAcceptanceMode: mode })
      await selectRestaurant(activeRestaurant.id)
      setModeStatus({ kind: 'ok', message: mode === 'AUTO_ACCEPT' ? 'New QR orders now go straight to the kitchen' : 'Staff will now accept each QR order' })
    } catch (error) {
      setModeStatus({ kind: 'error', message: error instanceof ApiError ? error.message : 'Could not change order acceptance' })
    } finally {
      setModeSaving(null)
    }
  }

  if (!activeRestaurant) {
    return <>
      <PortalPageHeader eyebrow="ADMIN · WORKSPACE" title="Restaurant settings" copy="Your restaurant profile."/>
      <div className="portal-loading-state"><Loader2 className="portal-spin" size={24} /><span>Loading restaurant...</span></div>
    </>
  }

  const values = form ?? { name: activeRestaurant.name, location: activeRestaurant.location ?? '', description: activeRestaurant.description ?? '' }
  const dirty = form !== null && (form.name !== activeRestaurant.name || form.location !== (activeRestaurant.location ?? '') || form.description !== (activeRestaurant.description ?? ''))

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!activeRestaurant || !form || !form.name.trim()) return
    setIsSaving(true)
    setStatus(null)
    try {
      await updateRestaurant(activeRestaurant.id, {
        name: form.name.trim(),
        location: form.location.trim() || null,
        description: form.description.trim() || null,
      })
      await selectRestaurant(activeRestaurant.id)
      setForm(null)
      setStatus({ kind: 'ok', message: 'Saved' })
    } catch (error) {
      setStatus({ kind: 'error', message: error instanceof ApiError ? error.message : 'Could not save settings' })
    } finally {
      setIsSaving(false)
    }
  }

  return <>
    <PortalPageHeader eyebrow="ADMIN · WORKSPACE" title="Restaurant settings" copy="Your restaurant profile as stored in RestroFlow."/>
    <section className="portal-card-grid">
      <form className="portal-panel portal-settings-card" onSubmit={save}>
        <span className="portal-feature-icon"><Utensils size={19}/></span>
        <span className="portal-page-eyebrow">RESTAURANT PROFILE</span>
        <h2>Public details</h2>
        <label className="portal-field">Restaurant name<input value={values.name} maxLength={120} required disabled={!canEdit || isSaving} onChange={(event) => setForm({ ...values, name: event.target.value })}/></label>
        <label className="portal-field">Location<input value={values.location} maxLength={255} disabled={!canEdit || isSaving} placeholder="Not set" onChange={(event) => setForm({ ...values, location: event.target.value })}/></label>
        <label className="portal-field">Description<textarea value={values.description} maxLength={1000} disabled={!canEdit || isSaving} placeholder="Not set" onChange={(event) => setForm({ ...values, description: event.target.value })}/></label>
        {canEdit ? (
          <button className="portal-primary-button" type="submit" disabled={!dirty || isSaving || !values.name.trim()}>
            {isSaving ? <Loader2 size={14} className="portal-spin" /> : <Save size={14} />} Save changes
          </button>
        ) : (
          <span className="portal-config-status">You do not have permission to edit restaurant settings.</span>
        )}
        {status && <span className={status.kind === 'ok' ? 'portal-config-status' : 'portal-field-error'}>{status.kind === 'ok' && <Check size={14}/>} {status.message}</span>}
      </form>
      <article className="portal-panel portal-settings-card">
        <span className="portal-feature-icon"><Store size={19}/></span>
        <span className="portal-page-eyebrow">WORKSPACE</span>
        <h2>Restaurant details</h2>
        <div className="portal-setting-line"><span>Public menu address</span><strong>/{activeRestaurant.slug}</strong></div>
        <div className="portal-setting-line"><span>Currency</span><strong>{activeRestaurant.currency}</strong></div>
        <div className="portal-setting-line"><span>Branches</span><strong>{branches.length}</strong></div>
        <div className="portal-setting-line"><span>Current branch</span><strong>{activeBranch?.name ?? 'None selected'}</strong></div>
      </article>
      <article className="portal-panel portal-settings-card acceptance-card">
        <span className="portal-feature-icon"><ClipboardList size={19}/></span>
        <span className="portal-page-eyebrow">ORDERS &amp; KITCHEN</span>
        <h2>Accepting QR orders</h2>
        <p className="acceptance-copy">Choose what happens when a customer places an order from the table QR code. The kitchen ticket (KOT) is printed as soon as an order is accepted. Counter (POS) orders are always accepted straight away.</p>
        <div className="acceptance-options" role="radiogroup" aria-label="Order acceptance">
          {([
            ['MANUAL_ACCEPT', 'Manual accept', 'Staff check each new order and press Accept. Then the KOT prints in the kitchen.'],
            ['AUTO_ACCEPT', 'Auto accept', 'Orders are accepted at once and the KOT prints in the kitchen immediately. No staff action needed.'],
          ] as const).map(([mode, label, hint]) => {
            const selected = activeRestaurant.orderAcceptanceMode === mode
            return <button key={mode} type="button" role="radio" aria-checked={selected} disabled={!canEdit || modeSaving !== null} className={`acceptance-option${selected ? ' acceptance-option-active' : ''}`} onClick={() => void changeAcceptanceMode(mode)}>
              <span className="acceptance-radio">{modeSaving === mode ? <Loader2 size={12} className="portal-spin"/> : selected ? <Check size={12}/> : null}</span>
              <span><strong>{label}</strong><small>{hint}</small></span>
            </button>
          })}
        </div>
        {!canEdit && <span className="portal-config-status">Only the restaurant admin can change this.</span>}
        {modeStatus && <span className={modeStatus.kind === 'ok' ? 'portal-config-status' : 'portal-field-error'}>{modeStatus.kind === 'ok' && <Check size={14}/>} {modeStatus.message}</span>}
      </article>
      <form className="portal-panel portal-settings-card acceptance-card" onSubmit={saveUpi}>
        <span className="portal-feature-icon"><CreditCard size={19}/></span>
        <span className="portal-page-eyebrow">PAYMENTS</span>
        <h2>UPI payments from the customer&apos;s phone</h2>
        <p className="acceptance-copy">Customers see a <strong>Pay by UPI</strong> button and QR code on their order page, with the exact amount and their token number filled in. The money goes straight to this UPI ID. RestroFlow cannot see your bank, so when a customer taps &quot;I have paid&quot;, staff check the payment in your UPI business app or sound box and then press <strong>Confirm UPI received</strong>. Leave the UPI ID empty to turn this off.</p>
        <div className="upi-settings-grid">
          <label className="portal-field">Merchant UPI ID<input value={upiValues.upiId} maxLength={100} placeholder="myhotel@ybl" autoComplete="off" spellCheck={false} disabled={!canEdit || upiSaving} onChange={(event) => setUpiForm({ ...upiValues, upiId: event.target.value })}/></label>
          <label className="portal-field">Name shown in the UPI app<input value={upiValues.upiPayeeName} maxLength={60} placeholder={activeRestaurant.name} disabled={!canEdit || upiSaving} onChange={(event) => setUpiForm({ ...upiValues, upiPayeeName: event.target.value })}/></label>
        </div>
        <div className="upi-claim-notice" role="note">
          <strong>Use a merchant (business) UPI ID, not a personal one.</strong>
          <span>Google Pay, PhonePe and Paytm often refuse payments opened from a link or app button to a <em>personal</em> UPI ID. The customer sees &quot;Something went wrong&quot; or a limit error and no money moves. Get a free merchant UPI ID from PhonePe Business, Paytm for Business, Google Pay for Business or your bank&apos;s merchant QR. It usually starts with letters like <code>paytmqr…</code>, <code>q…@ybl</code> or ends in <code>@okbizaxis</code>. Customers can still pay a personal ID by typing it in their UPI app (the order page explains how). Never accept a screenshot as proof.</span>
        </div>
        {canEdit ? (
          <button className="portal-primary-button" type="submit" disabled={!upiDirty || upiSaving}>
            {upiSaving ? <Loader2 size={14} className="portal-spin" /> : <Save size={14} />} Save UPI settings
          </button>
        ) : (
          <span className="portal-config-status">Only the restaurant admin can change this.</span>
        )}
        <span className="portal-config-status">{activeRestaurant.upiId ? <>UPI pay is <strong>on</strong>: {activeRestaurant.upiId}</> : <>UPI pay is <strong>off</strong></>}</span>
        {upiStatus && <span className={upiStatus.kind === 'ok' ? 'portal-config-status' : 'portal-field-error'}>{upiStatus.kind === 'ok' && <Check size={14}/>} {upiStatus.message}</span>}
      </form>
    </section>
  </>
}
