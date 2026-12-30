/**
 * Order Types - Milestone 15
 * Type definitions for order management
 */

import {
  Order,
  OrderItem,
  OrderItemModifier,
  OrderStatus,
  OrderSource,
  OrderType,
  PaymentStatus,
  PaymentMethod,
  OrderAcceptanceMode,
} from '@prisma/client';
import { KotSummary, toKotSummary } from '../kots/kot.service.js';

/** KOT fields as loaded with `include: { kot: true }`. */
type KotRow = { id: string; kotNumber: number; printedAt: Date | null; printCount: number } | null;

// ============================================================================
// INPUT TYPES
// ============================================================================

/**
 * Modifier selection in order item
 */
export interface OrderItemModifierInput {
  modifierOptionId: string;
}

/**
 * Order item input from client
 * Note: Price is NOT trusted - server calculates from database
 */
export interface OrderItemInput {
  menuItemId: string;
  quantity: number;
  modifiers?: OrderItemModifierInput[];
  specialInstructions?: string;
}

/**
 * Customer information for order
 */
export interface OrderCustomerInput {
  name: string;
  phone: string;
  email?: string;
}

/**
 * Base order creation input
 */
export interface CreateOrderBaseInput {
  branchId: string;
  tableId?: string;
  orderType?: OrderType;
  items: OrderItemInput[];
  customer: OrderCustomerInput;
  specialInstructions?: string;
}

/**
 * Guest QR order creation input
 */
export interface CreateGuestOrderInput extends CreateOrderBaseInput {
  qrToken: string;
  submissionToken: string; // Idempotency key
}

/**
 * Staff POS order creation input
 */
export interface CreatePOSOrderInput extends CreateOrderBaseInput {
  // No QR token needed - staff is authenticated
  // No submission token required for POS (optional)
  submissionToken?: string;
}

/**
 * Order status update input
 */
export interface UpdateOrderStatusInput {
  status: OrderStatus;
  reason?: string;
}

// ============================================================================
// OUTPUT TYPES (DTOs)
// ============================================================================

/**
 * Order item modifier DTO
 */
export interface OrderItemModifierDTO {
  id: string;
  snapshotName: string;
  priceInSmallestUnit: number;
}

/**
 * Order item DTO
 */
export interface OrderItemDTO {
  id: string;
  menuItemId: string | null;
  snapshotName: string;
  snapshotDescription: string | null;
  priceInSmallestUnit: number;
  quantity: number;
  lineSubtotalInSmallestUnit: number;
  specialInstructions: string | null;
  modifiers: OrderItemModifierDTO[];
}

/**
 * Order status history entry DTO
 */
export interface OrderStatusHistoryDTO {
  id: string;
  status: OrderStatus;
  changedBy: string | null;
  reason: string | null;
  createdAt: Date;
}

/**
 * Full order DTO for authenticated users
 */
export interface OrderDTO {
  id: string;
  restaurantId: string;
  branchId: string;
  tableId: string | null;
  source: OrderSource;
  orderType: OrderType;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  acceptanceMode: OrderAcceptanceMode | null;
  tokenNumber: number | null;
  kot: KotSummary | null;
  /** Table label when loaded with the order (null for no table) */
  tableLabel: string | null;
  /** Customer pressed "I have paid" (UPI); staff must check before confirming */
  upiClaimedAt: Date | null;
  /** Set once paid: method, time and the staff member who confirmed it */
  payment: PaymentConfirmationDTO | null;
  /** Zomato/Swiggy order number for orders typed in by staff */
  externalOrderId: string | null;
  /** Staff member who entered the order (null for customer QR orders) */
  createdBy: { id: string; name: string } | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  customerId: string | null;
  specialInstructions: string | null;
  subtotalInSmallestUnit: number;
  discountInSmallestUnit: number;
  taxInSmallestUnit: number;
  totalInSmallestUnit: number;
  createdAt: Date;
  updatedAt: Date;
  acceptedAt: Date | null;
  preparingAt: Date | null;
  readyAt: Date | null;
  servedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
  items: OrderItemDTO[];
}

/**
 * Order list item (summary)
 */
export interface OrderListItem {
  id: string;
  source: OrderSource;
  orderType: OrderType;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  customerName: string;
  customerPhone: string;
  totalInSmallestUnit: number;
  itemCount: number;
  createdAt: Date;
  tableLabel?: string;
  tokenNumber: number | null;
  kot: KotSummary | null;
  upiClaimedAt: Date | null;
  externalOrderId: string | null;
}

/**
 * Public order tracking response (for guests)
 */
export interface PublicOrderTrackingDTO {
  orderId: string;
  orderNumber: string;
  tokenNumber: number | null;
  status: OrderStatus;
  orderType: OrderType;
  acceptanceMode: OrderAcceptanceMode | null;
  /** PENDING until staff confirm the money arrived */
  paymentStatus: PaymentStatus;
  /** When the customer pressed "I have paid" (UPI), or null */
  upiClaimedAt: Date | null;
  /** Where to pay by UPI; null when the restaurant has not set a UPI ID */
  upi: { payeeAddress: string; payeeName: string } | null;
  restaurantName: string;
  branchName: string;
  tableLabel: string | null;
  items: {
    name: string;
    quantity: number;
    priceInSmallestUnit: number;
  }[];
  subtotalInSmallestUnit: number;
  totalInSmallestUnit: number;
  createdAt: Date;
  acceptedAt: Date | null;
  preparingAt: Date | null;
  readyAt: Date | null;
  servedAt: Date | null;
}

/**
 * Guest order creation response
 */
export interface GuestOrderCreatedResponse {
  order: PublicOrderTrackingDTO;
  trackingToken: string; // Raw token returned only once
}

// ============================================================================
// INTERNAL TYPES
// ============================================================================

/**
 * Validated menu item with modifiers (internal use)
 */
export interface ValidatedMenuItem {
  id: string;
  name: string;
  description: string | null;
  priceInSmallestUnit: number;
  restaurantId: string;
  isActive: boolean;
}

/**
 * Validated modifier option (internal use)
 */
export interface ValidatedModifierOption {
  id: string;
  name: string;
  priceInSmallestUnit: number;
  modifierGroupId: string;
  isActive: boolean;
}

/**
 * Calculated order totals (internal use)
 */
export interface OrderTotals {
  subtotalInSmallestUnit: number;
  discountInSmallestUnit: number;
  taxInSmallestUnit: number;
  totalInSmallestUnit: number;
}

/**
 * Order with full relations for DTO mapping
 */
export type OrderWithRelations = Order & {
  orderItems: (OrderItem & {
    modifiers: OrderItemModifier[];
  })[];
  table?: { label: string } | null;
  branch?: { name: string } | null;
  restaurant?: { name: string; upiId?: string | null; upiPayeeName?: string | null } | null;
  kot?: KotRow;
  /** Latest confirmed payment, when loaded */
  payments?: PaymentRow[];
  /** Staff member who entered the order, when loaded */
  createdBy?: { name: string } | null;
};

/** Payment fields as loaded for the order detail view. */
type PaymentRow = { method: PaymentMethod; status: PaymentStatus; paidAt: Date | null; recordedBy?: { name: string } | null };

/** How and when an order was paid, and who confirmed it. */
export interface PaymentConfirmationDTO {
  method: PaymentMethod;
  paidAt: Date | null;
  confirmedBy: string | null;
}

function toPaymentConfirmation(payments: PaymentRow[] | undefined): PaymentConfirmationDTO | null {
  const paid = payments?.find((p) => p.status === 'PAID');
  return paid ? { method: paid.method, paidAt: paid.paidAt, confirmedBy: paid.recordedBy?.name ?? null } : null;
}

// ============================================================================
// MAPPING FUNCTIONS
// ============================================================================

/**
 * Map OrderItemModifier to DTO
 */
export function toOrderItemModifierDTO(modifier: OrderItemModifier): OrderItemModifierDTO {
  return {
    id: modifier.id,
    snapshotName: modifier.snapshotName,
    priceInSmallestUnit: modifier.priceInSmallestUnit,
  };
}

/**
 * Map OrderItem with modifiers to DTO
 */
export function toOrderItemDTO(
  item: OrderItem & { modifiers: OrderItemModifier[] }
): OrderItemDTO {
  return {
    id: item.id,
    menuItemId: item.menuItemId,
    snapshotName: item.snapshotName,
    snapshotDescription: item.snapshotDescription,
    priceInSmallestUnit: item.priceInSmallestUnit,
    quantity: item.quantity,
    lineSubtotalInSmallestUnit: item.lineSubtotalInSmallestUnit,
    specialInstructions: item.specialInstructions,
    modifiers: item.modifiers.map(toOrderItemModifierDTO),
  };
}

/**
 * Map Order with relations to full DTO
 */
export function toOrderDTO(order: OrderWithRelations): OrderDTO {
  return {
    id: order.id,
    restaurantId: order.restaurantId,
    branchId: order.branchId,
    tableId: order.tableId,
    source: order.source,
    orderType: order.orderType,
    status: order.status,
    paymentStatus: order.paymentStatus,
    acceptanceMode: order.acceptanceMode,
    tokenNumber: order.tokenNumber,
    kot: toKotSummary(order.kot),
    tableLabel: order.table?.label ?? null,
    upiClaimedAt: order.upiClaimedAt,
    payment: toPaymentConfirmation(order.payments),
    externalOrderId: order.externalOrderId,
    createdBy: order.createdById ? { id: order.createdById, name: order.createdBy?.name ?? 'Former staff member' } : null,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    customerEmail: order.customerEmail,
    customerId: order.customerId,
    specialInstructions: order.specialInstructions,
    subtotalInSmallestUnit: order.subtotalInSmallestUnit,
    discountInSmallestUnit: order.discountInSmallestUnit,
    taxInSmallestUnit: order.taxInSmallestUnit,
    totalInSmallestUnit: order.totalInSmallestUnit,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    acceptedAt: order.acceptedAt,
    preparingAt: order.preparingAt,
    readyAt: order.readyAt,
    servedAt: order.servedAt,
    completedAt: order.completedAt,
    cancelledAt: order.cancelledAt,
    cancellationReason: order.cancellationReason,
    items: order.orderItems.map(toOrderItemDTO),
  };
}

/**
 * Map Order to list item
 */
export function toOrderListItem(
  order: Order & { orderItems: OrderItem[]; table?: { label: string } | null; kot?: KotRow }
): OrderListItem {
  return {
    id: order.id,
    source: order.source,
    orderType: order.orderType,
    status: order.status,
    paymentStatus: order.paymentStatus,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    totalInSmallestUnit: order.totalInSmallestUnit,
    itemCount: order.orderItems.length,
    createdAt: order.createdAt,
    tableLabel: order.table?.label,
    tokenNumber: order.tokenNumber,
    kot: toKotSummary(order.kot),
    upiClaimedAt: order.upiClaimedAt,
    externalOrderId: order.externalOrderId,
  };
}

/**
 * Map Order to public tracking DTO
 */
export function toPublicOrderTrackingDTO(order: OrderWithRelations): PublicOrderTrackingDTO {
  return {
    orderId: order.id,
    orderNumber: order.id.slice(-8).toUpperCase(), // Last 8 chars of CUID as order reference
    tokenNumber: order.tokenNumber,
    status: order.status,
    orderType: order.orderType,
    acceptanceMode: order.acceptanceMode,
    paymentStatus: order.paymentStatus,
    upiClaimedAt: order.upiClaimedAt,
    upi: order.restaurant?.upiId
      ? { payeeAddress: order.restaurant.upiId, payeeName: order.restaurant.upiPayeeName || order.restaurant.name }
      : null,
    restaurantName: order.restaurant?.name ?? '',
    branchName: order.branch?.name ?? '',
    tableLabel: order.table?.label ?? null,
    items: order.orderItems.map((item) => ({
      name: item.snapshotName,
      quantity: item.quantity,
      priceInSmallestUnit: item.lineSubtotalInSmallestUnit,
    })),
    subtotalInSmallestUnit: order.subtotalInSmallestUnit,
    totalInSmallestUnit: order.totalInSmallestUnit,
    createdAt: order.createdAt,
    acceptedAt: order.acceptedAt,
    preparingAt: order.preparingAt,
    readyAt: order.readyAt,
    servedAt: order.servedAt,
  };
}
