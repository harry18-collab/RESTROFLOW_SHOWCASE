/**
 * Order Validation - Milestone 15
 * Zod schemas for order input validation
 */

import { z } from 'zod';
import { OrderType, OrderStatus, OrderSource } from '@prisma/client';

// ============================================================================
// PHONE NORMALIZATION
// ============================================================================

/**
 * Normalize phone number to E.164 format
 * Handles common Indian phone number formats
 * @param phone - Raw phone number input
 * @param defaultCountryCode - Default country code (default: +91 for India)
 * @returns Normalized E.164 phone number
 */
export function normalizePhoneToE164(phone: string, defaultCountryCode: string = '+91'): string {
  // Remove all non-digit characters except leading +
  let normalized = phone.replace(/[^\d+]/g, '');
  
  // If starts with +, keep it
  if (normalized.startsWith('+')) {
    // Remove any additional + signs
    normalized = '+' + normalized.slice(1).replace(/\+/g, '');
  } else {
    // Remove leading zeros
    normalized = normalized.replace(/^0+/, '');
    
    // If it's a 10-digit number (Indian mobile), add country code
    if (normalized.length === 10) {
      normalized = defaultCountryCode + normalized;
    } else if (normalized.length > 10) {
      // Might already have country code without +
      normalized = '+' + normalized;
    } else {
      // Add default country code
      normalized = defaultCountryCode + normalized;
    }
  }
  
  return normalized;
}

/**
 * Validate E.164 phone number format
 */
export function isValidE164(phone: string): boolean {
  // E.164: + followed by 1-15 digits
  return /^\+[1-9]\d{1,14}$/.test(phone);
}

// ============================================================================
// SHARED SCHEMAS
// ============================================================================

/**
 * Customer input schema
 */
const customerSchema = z.object({
  name: z
    .string()
    .min(1, 'Customer name is required')
    .max(100, 'Customer name too long')
    .trim(),
  phone: z
    .string()
    .min(1, 'Phone number is required')
    .max(20, 'Phone number too long')
    .transform((val) => normalizePhoneToE164(val))
    .refine(isValidE164, 'Invalid phone number format'),
  email: z
    .string()
    .email('Invalid email format')
    .max(255, 'Email too long')
    .optional()
    .nullable()
    .transform((v) => v || undefined),
});

/**
 * Modifier selection schema
 */
const modifierSchema = z.object({
  modifierOptionId: z.string().cuid('Invalid modifier option ID'),
});

/**
 * Order item input schema
 * Note: We do NOT accept price from client - it's calculated server-side
 */
const orderItemSchema = z.object({
  menuItemId: z.string().cuid('Invalid menu item ID'),
  quantity: z
    .number()
    .int('Quantity must be a whole number')
    .min(1, 'Quantity must be at least 1')
    .max(100, 'Quantity cannot exceed 100'),
  modifiers: z.array(modifierSchema).optional().default([]),
  specialInstructions: z
    .string()
    .max(500, 'Special instructions too long')
    .optional()
    .nullable()
    .transform((v) => v || undefined),
});

/**
 * Order type enum schema
 */
const orderTypeSchema = z.nativeEnum(OrderType).optional().default('DINE_IN');

// ============================================================================
// GUEST QR ORDER SCHEMA
// ============================================================================

const createGuestOrderSchema = z.object({
  qrToken: z
    .string()
    .min(1, 'QR token is required')
    .max(100, 'QR token too long'),
  submissionToken: z
    .string()
    .uuid('Submission token must be a valid UUID'),
  branchId: z.string().cuid('Invalid branch ID'),
  tableId: z.string().cuid('Invalid table ID').optional(),
  orderType: orderTypeSchema,
  items: z
    .array(orderItemSchema)
    .min(1, 'Order must have at least one item')
    .max(50, 'Order cannot exceed 50 items'),
  customer: customerSchema,
  specialInstructions: z
    .string()
    .max(1000, 'Special instructions too long')
    .optional()
    .nullable()
    .transform((v) => v || undefined),
});

// ============================================================================
// POS ORDER SCHEMA
// ============================================================================

/** Where a staff-entered order came from. Zomato/Swiggy orders are typed in by staff. */
export const POS_ORDER_SOURCES = ['POS', 'ZOMATO', 'SWIGGY', 'PHONE'] as const;
export const AGGREGATOR_SOURCES = ['ZOMATO', 'SWIGGY'] as const;
export const isAggregatorSource = (source: string): source is (typeof AGGREGATOR_SOURCES)[number] =>
  (AGGREGATOR_SOURCES as readonly string[]).includes(source);

/** Customer details for staff-entered orders: required at the counter, optional for Zomato/Swiggy. */
const staffCustomerSchema = z.object({
  name: z
    .string()
    .max(100, 'Customer name too long')
    .trim()
    .optional()
    .transform((v) => v || undefined),
  phone: z
    .string()
    .max(20, 'Phone number too long')
    .optional()
    .transform((v) => (v && v.trim() ? normalizePhoneToE164(v) : undefined))
    .refine((v) => v === undefined || isValidE164(v), 'Invalid phone number format'),
  email: z
    .string()
    .email('Invalid email format')
    .max(255, 'Email too long')
    .optional()
    .nullable()
    .transform((v) => v || undefined),
});

const createPOSOrderSchema = z.object({
  branchId: z.string().cuid('Invalid branch ID'),
  tableId: z.string().cuid('Invalid table ID').optional(),
  orderType: orderTypeSchema,
  /** POS (counter), ZOMATO, SWIGGY or PHONE */
  source: z.enum(POS_ORDER_SOURCES).optional().default('POS'),
  /** Order number shown in the Zomato/Swiggy partner app */
  externalOrderId: z
    .string()
    .trim()
    .max(40, 'Order ID must be 40 characters or less')
    .optional()
    .transform((v) => v || undefined)
    .refine((v) => v === undefined || /^[A-Za-z0-9][A-Za-z0-9#\-/ ]{1,39}$/.test(v), 'Use letters, numbers, # - / only for the order ID'),
  /** Zomato/Swiggy: customer already paid online on the platform (default) or pays cash on delivery */
  paidOnPlatform: z.boolean().optional().default(true),
  /** Zomato/Swiggy: order value on the platform bill, when it differs from menu prices (paise) */
  platformTotalInSmallestUnit: z
    .number()
    .int('Amount must be in whole paise')
    .min(100, 'Amount must be at least ₹1')
    .max(50_000_000, 'Amount is too large')
    .optional(),
  items: z
    .array(orderItemSchema)
    .min(1, 'Order must have at least one item')
    .max(50, 'Order cannot exceed 50 items'),
  customer: staffCustomerSchema,
  specialInstructions: z
    .string()
    .max(1000, 'Special instructions too long')
    .optional()
    .nullable()
    .transform((v) => v || undefined),
  submissionToken: z
    .string()
    .uuid('Submission token must be a valid UUID')
    .optional(),
}).superRefine((data, ctx) => {
  if (isAggregatorSource(data.source)) {
    const platform = data.source === 'ZOMATO' ? 'Zomato' : 'Swiggy';
    if (!data.externalOrderId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['externalOrderId'], message: `Enter the ${platform} order ID` });
    }
    if (data.orderType === 'DINE_IN') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['orderType'], message: `${platform} orders are Delivery or Pickup` });
    }
    if (data.tableId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['tableId'], message: `${platform} orders do not use a table` });
    }
  } else {
    if (!data.customer.name) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['customer', 'name'], message: 'Customer name is required' });
    if (!data.customer.phone) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['customer', 'phone'], message: 'Phone number is required' });
    if (data.platformTotalInSmallestUnit !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['platformTotalInSmallestUnit'], message: 'Only Zomato/Swiggy orders can set a platform amount' });
    }
  }
});

// ============================================================================
// ORDER STATUS UPDATE SCHEMA
// ============================================================================

/**
 * Valid status transitions
 */
export const VALID_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  NEW: ['ACCEPTED', 'REJECTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED', 'CANCELLED'],
  SERVED: ['COMPLETED'],
  COMPLETED: [], // Terminal state
  CANCELLED: [], // Terminal state
  REJECTED: [], // Terminal state
};

const updateOrderStatusSchema = z.object({
  status: z.nativeEnum(OrderStatus),
  reason: z
    .string()
    .max(500, 'Reason too long')
    .optional()
    .nullable()
    .transform((v) => v || undefined),
});

// ============================================================================
// ORDER LIST QUERY SCHEMA
// ============================================================================

const orderListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
  status: z.nativeEnum(OrderStatus).optional(),
  source: z.nativeEnum(OrderSource).optional(),
  branchId: z.string().cuid().optional(),
  startDate: z.coerce.date().optional(),
  endDate: z.coerce.date().optional(),
});

/** Order change feed: orders created or updated after `since`. */
const orderFeedQuerySchema = z.object({
  since: z.coerce.date().optional(),
  branchId: z.string().cuid().optional(),
});

export type OrderFeedQuery = z.infer<typeof orderFeedQuerySchema>;

export function validateOrderFeedQuery(input: unknown): ValidationResult<OrderFeedQuery> {
  const result = orderFeedQuerySchema.safeParse(input);
  if (result.success) return { success: true, data: result.data };
  return { success: false, errors: zodIssuesToValidationErrors(result.error.issues) };
}

// ============================================================================
// VALIDATION FUNCTIONS
// ============================================================================

export type CreateGuestOrderInput = z.infer<typeof createGuestOrderSchema>;
export type CreatePOSOrderInput = z.infer<typeof createPOSOrderSchema>;
export type UpdateOrderStatusInput = z.infer<typeof updateOrderStatusSchema>;
export type OrderListQuery = z.infer<typeof orderListQuerySchema>;

export interface ValidationError {
  field: string;
  message: string;
}

export interface ValidationResult<T> {
  success: boolean;
  data?: T;
  errors?: ValidationError[];
}

/**
 * Convert Zod issues to ValidationError array
 */
function zodIssuesToValidationErrors(issues: z.ZodIssue[]): ValidationError[] {
  return issues.map((issue) => ({
    field: issue.path.join('.') || 'root',
    message: issue.message,
  }));
}

/**
 * Validate guest QR order creation input
 */
export function validateCreateGuestOrder(
  input: unknown
): ValidationResult<CreateGuestOrderInput> {
  const result = createGuestOrderSchema.safeParse(input);
  
  if (result.success) {
    return { success: true, data: result.data };
  }
  
  return {
    success: false,
    errors: zodIssuesToValidationErrors(result.error.issues),
  };
}

/**
 * Validate POS order creation input
 */
export function validateCreatePOSOrder(
  input: unknown
): ValidationResult<CreatePOSOrderInput> {
  const result = createPOSOrderSchema.safeParse(input);
  
  if (result.success) {
    return { success: true, data: result.data };
  }
  
  return {
    success: false,
    errors: zodIssuesToValidationErrors(result.error.issues),
  };
}

/**
 * Validate order status update input
 */
export function validateUpdateOrderStatus(
  input: unknown
): ValidationResult<UpdateOrderStatusInput> {
  const result = updateOrderStatusSchema.safeParse(input);
  
  if (result.success) {
    return { success: true, data: result.data };
  }
  
  return {
    success: false,
    errors: zodIssuesToValidationErrors(result.error.issues),
  };
}

/**
 * Validate order list query parameters
 */
export function validateOrderListQuery(
  input: unknown
): ValidationResult<OrderListQuery> {
  const result = orderListQuerySchema.safeParse(input);
  
  if (result.success) {
    return { success: true, data: result.data };
  }
  
  return {
    success: false,
    errors: zodIssuesToValidationErrors(result.error.issues),
  };
}

/**
 * Validate status transition
 */
export function isValidStatusTransition(
  currentStatus: OrderStatus,
  newStatus: OrderStatus
): boolean {
  const allowedTransitions = VALID_STATUS_TRANSITIONS[currentStatus];
  return allowedTransitions.includes(newStatus);
}
