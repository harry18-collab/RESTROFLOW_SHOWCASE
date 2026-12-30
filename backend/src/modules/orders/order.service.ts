/**
 * Order Service - Milestone 15
 * Core business logic for order management
 * 
 * Key responsibilities:
 * - Server-side menu item and modifier validation
 * - Server-side price calculation (never trust client prices)
 * - Restaurant-scoped customer find/create with E.164 normalization
 * - Order item and modifier snapshot creation
 * - Transactional order creation
 * - Restaurant-dependent QR acceptance logic
 * - Order status management with history
 * - Idempotency and duplicate prevention
 */

import { randomBytes, createHash } from 'crypto';
import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { buildPaginatedResponse, PaginatedResponse } from '../../utils/pagination.js';
import { RESTAURANT_PAUSED_MESSAGE } from '../public-qr/public-qr.service.js';
import {
  OrderStatus,
  OrderAcceptanceMode,
  Prisma,
} from '@prisma/client';
import {
  OrderDTO,
  OrderListItem,
  OrderItemInput,
  OrderCustomerInput,
  PublicOrderTrackingDTO,
  GuestOrderCreatedResponse,
  OrderTotals,
  toOrderDTO,
  toOrderListItem,
  toPublicOrderTrackingDTO,
  OrderWithRelations,
} from './order.types.js';
import {
  CreateGuestOrderInput,
  CreatePOSOrderInput,
  UpdateOrderStatusInput,
  OrderListQuery,
  isValidStatusTransition,
  isAggregatorSource,
  VALID_STATUS_TRANSITIONS,
} from './order.validation.js';
import { createKotForOrder, nextTokenNumber } from '../kots/kot.service.js';
import { emitOrderChanged } from './order.events.js';

// ============================================================================
// CONSTANTS
// ============================================================================

const SUBMISSION_TOKEN_EXPIRY_MINUTES = 15;
const ACCESS_TOKEN_EXPIRY_DAYS = 7;

/**
 * Interactive transaction limits for order writes.
 * Prisma's defaults (2 s to start, 5 s total) are too short when each query
 * pays a long network round trip, e.g. a Vercel function far from the Neon
 * region: creating one order runs ~10-15 queries inside the transaction and
 * exceeded 5 s, so Prisma rolled it back and the API answered 500.
 * Stays below the 30 s Vercel function limit (vercel.json maxDuration).
 */
const ORDER_TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Generate cryptographically secure access token
 */
function generateAccessToken(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Hash token for secure storage (SHA-256)
 */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * Generate a stable cryptographic hash of normalized order payload for idempotency validation.
 * Includes: restaurant/branch/table context, customer details, order type, items with quantities and modifiers.
 * The hash ensures that even with the same idempotency key, different payloads are rejected.
 */
function generatePayloadHash(params: {
  restaurantId: string;
  branchId: string;
  tableId?: string;
  customer: OrderCustomerInput;
  orderType?: string;
  items: OrderItemInput[];
  specialInstructions?: string;
}): string {
  // Normalize and sort items for consistent hashing
  const normalizedItems = params.items
    .map((item) => ({
      menuItemId: item.menuItemId,
      quantity: item.quantity,
      modifiers: (item.modifiers ?? [])
        .map((m) => m.modifierOptionId)
        .sort(), // Sort modifier IDs for consistency
      specialInstructions: item.specialInstructions ?? null,
    }))
    .sort((a, b) => a.menuItemId.localeCompare(b.menuItemId)); // Sort by menu item ID

  // Build canonical payload object
  const payload = {
    restaurantId: params.restaurantId,
    branchId: params.branchId,
    tableId: params.tableId ?? null,
    customer: {
      name: params.customer.name.trim().toLowerCase(),
      phone: params.customer.phone.trim(),
      email: params.customer.email?.trim().toLowerCase() ?? null,
    },
    orderType: params.orderType ?? 'DINE_IN',
    items: normalizedItems,
    specialInstructions: params.specialInstructions?.trim() ?? null,
  };

  // Create deterministic JSON string and hash it
  const canonicalJson = JSON.stringify(payload);
  return createHash('sha256').update(canonicalJson).digest('hex');
}

/**
 * Calculate expiry date
 */
function calculateExpiry(minutes?: number, days?: number): Date {
  const now = new Date();
  if (minutes) {
    now.setMinutes(now.getMinutes() + minutes);
  }
  if (days) {
    now.setDate(now.getDate() + days);
  }
  return now;
}

// ============================================================================
// VALIDATION FUNCTIONS
// ============================================================================

/**
 * Validate QR token and return restaurant/branch/table context
 */
async function validateQRToken(qrToken: string): Promise<{
  restaurantId: string;
  branchId: string;
  tableId: string;
  orderAcceptanceMode: OrderAcceptanceMode;
}> {
  const qrCode = await prisma.qRCode.findUnique({
    where: { token: qrToken },
    include: {
      restaurant: {
        select: {
          id: true,
          orderAcceptanceMode: true,
          deletedAt: true,
          pausedAt: true,
        },
      },
      table: {
        select: {
          id: true,
          branchId: true,
          isEnabled: true,
          branch: {
            select: {
              id: true,
              isActive: true,
              deletedAt: true,
            },
          },
        },
      },
    },
  });

  if (!qrCode) {
    throw new AppError('Invalid or expired QR code', 404);
  }

  if (!qrCode.isActive) {
    throw new AppError('Invalid or expired QR code', 404);
  }

  if (qrCode.expiresAt && qrCode.expiresAt < new Date()) {
    throw new AppError('Invalid or expired QR code', 404);
  }

  if (qrCode.restaurant.deletedAt) {
    throw new AppError('Invalid or expired QR code', 404);
  }

  if (qrCode.restaurant.pausedAt) {
    throw new AppError(RESTAURANT_PAUSED_MESSAGE, 403);
  }

  if (!qrCode.table.branch.isActive || qrCode.table.branch.deletedAt) {
    throw new AppError('Invalid or expired QR code', 404);
  }

  if (!qrCode.table.isEnabled) {
    throw new AppError('Table is not available for ordering', 400);
  }

  return {
    restaurantId: qrCode.restaurant.id,
    branchId: qrCode.table.branchId,
    tableId: qrCode.table.id,
    orderAcceptanceMode: qrCode.restaurant.orderAcceptanceMode,
  };
}

/**
 * Validate menu items belong to restaurant and are active
 */
async function validateMenuItems(
  restaurantId: string,
  branchId: string,
  items: OrderItemInput[]
): Promise<Map<string, {
  id: string;
  name: string;
  description: string | null;
  priceInSmallestUnit: number;
  modifierGroups: { modifierGroupId: string }[];
}>> {
  const menuItemIds = items.map((i) => i.menuItemId);
  
  // Fetch menu items with their modifier groups
  const menuItems = await prisma.menuItem.findMany({
    where: {
      id: { in: menuItemIds },
      restaurantId,
      isActive: true,
      deletedAt: null,
    },
    include: {
      modifierGroups: {
        select: { modifierGroupId: true },
      },
      branchAvailability: {
        where: { branchId },
        select: { isAvailable: true },
      },
    },
  });

  // Create lookup map
  const itemMap = new Map<string, typeof menuItems[0]>();
  for (const item of menuItems) {
    itemMap.set(item.id, item);
  }

  // Validate each requested item
  for (const requestedItem of items) {
    const menuItem = itemMap.get(requestedItem.menuItemId);
    
    if (!menuItem) {
      throw new AppError(`Menu item not found or unavailable: ${requestedItem.menuItemId}`, 400);
    }

    // Check branch availability (default is available if no record)
    const branchAvail = menuItem.branchAvailability[0];
    if (branchAvail && !branchAvail.isAvailable) {
      throw new AppError(`Menu item "${menuItem.name}" is not available at this branch`, 400);
    }
  }

  return itemMap as Map<string, {
    id: string;
    name: string;
    description: string | null;
    priceInSmallestUnit: number;
    modifierGroups: { modifierGroupId: string }[];
  }>;
}

/**
 * Validate modifier options and return lookup map
 */
async function validateModifiers(
  restaurantId: string,
  items: OrderItemInput[],
  menuItemMap: Map<string, { modifierGroups: { modifierGroupId: string }[] }>
): Promise<Map<string, {
  id: string;
  name: string;
  priceInSmallestUnit: number;
  modifierGroupId: string;
}>> {
  // Collect all modifier option IDs
  const modifierOptionIds: string[] = [];
  for (const item of items) {
    if (item.modifiers) {
      for (const mod of item.modifiers) {
        modifierOptionIds.push(mod.modifierOptionId);
      }
    }
  }

  if (modifierOptionIds.length === 0) {
    return new Map();
  }

  // Fetch modifier options with their groups
  const modifierOptions = await prisma.modifierOption.findMany({
    where: {
      id: { in: modifierOptionIds },
      isActive: true,
      modifierGroup: {
        restaurantId,
      },
    },
    select: {
      id: true,
      name: true,
      priceInSmallestUnit: true,
      modifierGroupId: true,
    },
  });

  // Create lookup map
  const modifierMap = new Map<string, typeof modifierOptions[0]>();
  for (const opt of modifierOptions) {
    modifierMap.set(opt.id, opt);
  }

  // Validate each requested modifier belongs to valid modifier group for the item
  for (const item of items) {
    if (!item.modifiers) continue;
    
    const menuItem = menuItemMap.get(item.menuItemId);
    if (!menuItem) continue;
    
    const validGroupIds = new Set(menuItem.modifierGroups.map((mg) => mg.modifierGroupId));
    
    for (const mod of item.modifiers) {
      const modOption = modifierMap.get(mod.modifierOptionId);
      
      if (!modOption) {
        throw new AppError(`Modifier option not found: ${mod.modifierOptionId}`, 400);
      }
      
      if (!validGroupIds.has(modOption.modifierGroupId)) {
        throw new AppError(
          `Modifier "${modOption.name}" is not valid for this menu item`,
          400
        );
      }
    }
  }

  return modifierMap;
}

/**
 * Calculate order totals from validated items
 * Server-side calculation - never trust client prices
 */
function calculateOrderTotals(
  items: OrderItemInput[],
  menuItemMap: Map<string, { priceInSmallestUnit: number }>,
  modifierMap: Map<string, { priceInSmallestUnit: number }>
): OrderTotals {
  let subtotal = 0;

  for (const item of items) {
    const menuItem = menuItemMap.get(item.menuItemId);
    if (!menuItem) continue;

    // Base item price * quantity
    let lineTotal = menuItem.priceInSmallestUnit * item.quantity;

    // Add modifier prices
    if (item.modifiers) {
      for (const mod of item.modifiers) {
        const modOption = modifierMap.get(mod.modifierOptionId);
        if (modOption) {
          lineTotal += modOption.priceInSmallestUnit * item.quantity;
        }
      }
    }

    subtotal += lineTotal;
  }

  // For now, no discount or tax calculation
  // These would be implemented based on business rules
  const discount = 0;
  const tax = 0;
  const total = subtotal - discount + tax;

  return {
    subtotalInSmallestUnit: subtotal,
    discountInSmallestUnit: discount,
    taxInSmallestUnit: tax,
    totalInSmallestUnit: total,
  };
}

/**
 * Find or create customer for restaurant
 * Uses E.164 normalized phone as unique identifier within restaurant
 */
async function findOrCreateCustomer(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  customer: OrderCustomerInput
): Promise<string> {
  // Phone is already normalized by validation layer.
  // One atomic upsert (INSERT ... ON CONFLICT): two simultaneous first orders
  // from the same phone no longer collide on the unique (restaurantId, phone).
  // Name/email are refreshed; an omitted email keeps the stored one.
  const row = await tx.customer.upsert({
    where: {
      restaurantId_phone: {
        restaurantId,
        phone: customer.phone,
      },
    },
    update: {
      name: customer.name,
      ...(customer.email ? { email: customer.email } : {}),
    },
    create: {
      restaurantId,
      name: customer.name,
      phone: customer.phone,
      email: customer.email,
    },
    select: { id: true },
  });

  return row.id;
}

/**
 * Check submission token for idempotency
 * Returns existing order ID if duplicate with matching payload, null if new submission
 * Throws error if same token used with different payload (H2 fix)
 */
async function checkIdempotency(
  tx: Prisma.TransactionClient,
  submissionToken: string,
  payloadHash: string
): Promise<string | null> {
  const existing = await tx.orderSubmissionToken.findUnique({
    where: { token: submissionToken },
  });

  if (!existing) {
    return null;
  }

  // Token exists - check if expired
  if (existing.expiresAt < new Date()) {
    // Expired token - allow new submission
    // Delete the expired token
    await tx.orderSubmissionToken.delete({
      where: { id: existing.id },
    });
    return null;
  }

  // H2 Fix: Reject legacy tokens with empty payloadHash
  if (!existing.payloadHash || existing.payloadHash === '') {
    throw new AppError(
      'Legacy idempotency token detected. Please generate a new submission token.',
      409
    );
  }

  // H2 Fix: Validate payload hash matches
  if (existing.payloadHash !== payloadHash) {
    throw new AppError(
      'Idempotency key reused with different order payload. Each order submission requires a unique idempotency key.',
      409
    );
  }

  // Token exists, not expired, and payload matches - return existing order ID
  return existing.orderId;
}

/**
 * Create submission token record for idempotency
 * Note: payloadHash must be provided for proper idempotency validation
 */
async function createSubmissionToken(
  tx: Prisma.TransactionClient,
  submissionToken: string,
  orderId: string,
  payloadHash: string
): Promise<void> {
  await tx.orderSubmissionToken.create({
    data: {
      token: submissionToken,
      payloadHash,
      orderId,
      expiresAt: calculateExpiry(SUBMISSION_TOKEN_EXPIRY_MINUTES),
    },
  });
}

/**
 * Create access token for guest order tracking
 * Returns raw token (store only hash in DB)
 */
async function createAccessToken(
  tx: Prisma.TransactionClient,
  orderId: string
): Promise<string> {
  const rawToken = generateAccessToken();
  const tokenHash = hashToken(rawToken);

  await tx.orderAccessToken.create({
    data: {
      orderId,
      tokenHash,
      expiresAt: calculateExpiry(undefined, ACCESS_TOKEN_EXPIRY_DAYS),
    },
  });

  return rawToken; // Return raw token to send to client (only once)
}

/**
 * Create order status history entry
 */
async function createStatusHistory(
  tx: Prisma.TransactionClient,
  orderId: string,
  status: OrderStatus,
  changedBy?: string,
  reason?: string
): Promise<void> {
  await tx.orderStatusHistory.create({
    data: {
      orderId,
      status,
      changedBy,
      reason,
    },
  });
}

// ============================================================================
// MAIN SERVICE FUNCTIONS
// ============================================================================

/**
 * Create guest QR order
 * - Validates QR token
 * - Validates menu items and modifiers
 * - Calculates prices server-side
 * - Applies restaurant acceptance mode
 * - Creates order with snapshots
 * - Returns tracking token
 */
export async function createGuestOrder(
  input: CreateGuestOrderInput
): Promise<GuestOrderCreatedResponse> {
  // Validate QR token and get context
  const qrContext = await validateQRToken(input.qrToken);

  // Verify branchId matches QR context
  if (input.branchId !== qrContext.branchId) {
    throw new AppError('Branch mismatch with QR code', 400);
  }

  // Use tableId from QR context
  const tableId = qrContext.tableId;

  // Validate menu items
  const menuItemMap = await validateMenuItems(
    qrContext.restaurantId,
    qrContext.branchId,
    input.items
  );

  // Validate modifiers
  const modifierMap = await validateModifiers(
    qrContext.restaurantId,
    input.items,
    menuItemMap
  );

  // Calculate totals server-side
  const totals = calculateOrderTotals(input.items, menuItemMap, modifierMap);

  // Determine initial status based on acceptance mode
  const initialStatus: OrderStatus =
    qrContext.orderAcceptanceMode === 'AUTO_ACCEPT' ? 'ACCEPTED' : 'NEW';

  // Generate payload hash for idempotency validation (H2 fix)
  const payloadHash = generatePayloadHash({
    restaurantId: qrContext.restaurantId,
    branchId: qrContext.branchId,
    tableId,
    customer: input.customer,
    orderType: input.orderType,
    items: input.items,
    specialInstructions: input.specialInstructions,
  });

  // Execute in transaction
  const result = await prisma.$transaction(async (tx) => {
    // Check idempotency with payload validation
    const existingOrderId = await checkIdempotency(tx, input.submissionToken, payloadHash);
    if (existingOrderId) {
      // Return existing order
      const existingOrder = await tx.order.findUnique({
        where: { id: existingOrderId },
        include: {
          orderItems: { include: { modifiers: true } },
          table: { select: { label: true } },
          branch: { select: { name: true } },
          restaurant: { select: { name: true, upiId: true, upiPayeeName: true } },
          accessToken: true,
        },
      });

      if (!existingOrder) {
        throw new AppError('Order not found', 404);
      }

      // We can't return the original access token since it's hashed
      // For idempotent response, we need to handle this case
      // The client should have saved the token from the first response
      throw new AppError(
        'Duplicate submission - please use the tracking token from your original order',
        409
      );
    }

    // Find or create customer
    const customerId = await findOrCreateCustomer(
      tx,
      qrContext.restaurantId,
      input.customer
    );

    const tokenNumber = await nextTokenNumber(tx, qrContext.branchId);

    // Create order
    const order = await tx.order.create({
      data: {
        restaurantId: qrContext.restaurantId,
        branchId: qrContext.branchId,
        tableId,
        source: 'QR',
        orderType: input.orderType ?? 'DINE_IN',
        status: initialStatus,
        acceptanceMode: qrContext.orderAcceptanceMode,
        tokenNumber,
        customerName: input.customer.name,
        customerPhone: input.customer.phone,
        customerEmail: input.customer.email,
        customerId,
        specialInstructions: input.specialInstructions,
        subtotalInSmallestUnit: totals.subtotalInSmallestUnit,
        discountInSmallestUnit: totals.discountInSmallestUnit,
        taxInSmallestUnit: totals.taxInSmallestUnit,
        totalInSmallestUnit: totals.totalInSmallestUnit,
        acceptedAt: initialStatus === 'ACCEPTED' ? new Date() : null,
      },
    });

    // Create order items with snapshots
    for (const item of input.items) {
      const menuItem = menuItemMap.get(item.menuItemId)!;
      
      // Calculate line subtotal including modifiers
      let lineSubtotal = menuItem.priceInSmallestUnit * item.quantity;
      if (item.modifiers) {
        for (const mod of item.modifiers) {
          const modOption = modifierMap.get(mod.modifierOptionId);
          if (modOption) {
            lineSubtotal += modOption.priceInSmallestUnit * item.quantity;
          }
        }
      }

      const orderItem = await tx.orderItem.create({
        data: {
          orderId: order.id,
          menuItemId: item.menuItemId,
          snapshotName: menuItem.name,
          snapshotDescription: menuItem.description,
          priceInSmallestUnit: menuItem.priceInSmallestUnit,
          quantity: item.quantity,
          lineSubtotalInSmallestUnit: lineSubtotal,
          specialInstructions: item.specialInstructions,
        },
      });

      // Create modifier snapshots
      if (item.modifiers) {
        for (const mod of item.modifiers) {
          const modOption = modifierMap.get(mod.modifierOptionId)!;
          await tx.orderItemModifier.create({
            data: {
              orderItemId: orderItem.id,
              modifierOptionId: mod.modifierOptionId,
              snapshotName: modOption.name,
              priceInSmallestUnit: modOption.priceInSmallestUnit,
            },
          });
        }
      }
    }

    // Create initial status history
    await createStatusHistory(tx, order.id, initialStatus, undefined, 
      initialStatus === 'ACCEPTED' ? 'Auto-accepted' : undefined);

    // Auto-accepted orders go straight to the kitchen
    if (initialStatus === 'ACCEPTED') await createKotForOrder(tx, order);

    // Create submission token for idempotency with payload hash
    await createSubmissionToken(tx, input.submissionToken, order.id, payloadHash);

    // Create access token for guest tracking
    const accessToken = await createAccessToken(tx, order.id);

    // Fetch complete order for response
    const completeOrder = await tx.order.findUnique({
      where: { id: order.id },
      include: {
        orderItems: { include: { modifiers: true } },
        table: { select: { label: true } },
        branch: { select: { name: true } },
        restaurant: { select: { name: true, upiId: true, upiPayeeName: true } },
      },
    });

    return {
      order: completeOrder as OrderWithRelations,
      accessToken,
    };
  }, ORDER_TRANSACTION_OPTIONS);

  emitOrderChanged({
    restaurantId: qrContext.restaurantId,
    branchId: qrContext.branchId,
    orderId: result.order.id,
  });
  return {
    order: toPublicOrderTrackingDTO(result.order),
    trackingToken: result.accessToken,
  };
}

/**
 * Create POS order (staff-initiated)
 * - Requires authenticated staff with branch access
 * - Does NOT use QR acceptance mode
 * - Staff controls the workflow
 */
export async function createPOSOrder(
  restaurantId: string,
  branchId: string,
  input: CreatePOSOrderInput,
  staffUserId: string
): Promise<OrderDTO> {
  // Verify branch belongs to restaurant
  const branch = await prisma.branch.findFirst({
    where: {
      id: branchId,
      restaurantId,
      isActive: true,
      deletedAt: null,
    },
  });

  if (!branch) {
    throw new AppError('Branch not found', 404);
  }

  // Verify input branchId matches
  if (input.branchId !== branchId) {
    throw new AppError('Branch ID mismatch', 400);
  }

  // Validate table if provided
  if (input.tableId) {
    const table = await prisma.diningTable.findFirst({
      where: {
        id: input.tableId,
        branchId,
        isEnabled: true,
      },
    });

    if (!table) {
      throw new AppError('Table not found or disabled', 404);
    }
  }

  // Validate menu items
  const menuItemMap = await validateMenuItems(restaurantId, branchId, input.items);

  // Validate modifiers
  const modifierMap = await validateModifiers(restaurantId, input.items, menuItemMap);

  // Calculate totals server-side
  const totals = calculateOrderTotals(input.items, menuItemMap, modifierMap);

  // POS orders start as ACCEPTED - staff creates directly, no approval needed
  const initialStatus: OrderStatus = 'ACCEPTED';

  // Generate payload hash if submission token provided (H2 fix for consistent POS idempotency)
  const payloadHash = input.submissionToken
    ? generatePayloadHash({
        restaurantId,
        branchId,
        tableId: input.tableId,
        customer: { name: input.customer.name ?? '', phone: input.customer.phone ?? '', email: input.customer.email },
        // Source and platform order ID are part of what makes two submissions "the same order"
        orderType: `${input.orderType}|${input.source ?? 'POS'}|${input.externalOrderId ?? ''}|${input.platformTotalInSmallestUnit ?? ''}|${input.paidOnPlatform ?? ''}`,
        items: input.items,
        specialInstructions: input.specialInstructions,
      })
    : '';

  // Execute in transaction
  const result = await prisma.$transaction(async (tx) => {
    // H3 Fix: Check idempotency if token provided - return 409 like guest QR (consistent behavior)
    if (input.submissionToken) {
      const existingOrderId = await checkIdempotency(tx, input.submissionToken, payloadHash);
      if (existingOrderId) {
        // H3 Fix: Return 409 Conflict like guest QR orders instead of silently returning existing
        throw new AppError(
          'Duplicate submission detected. This order has already been submitted.',
          409
        );
      }
    }

    const source = input.source ?? 'POS';
    const aggregator = isAggregatorSource(source);
    const platformName = source === 'ZOMATO' ? 'Zomato' : source === 'SWIGGY' ? 'Swiggy' : null;

    // Find or create customer (Zomato/Swiggy usually hide the customer's phone)
    const customerId = input.customer.phone
      ? await findOrCreateCustomer(tx, restaurantId, { name: input.customer.name ?? `${platformName ?? 'Walk-in'} customer`, phone: input.customer.phone, email: input.customer.email })
      : null;

    const tokenNumber = await nextTokenNumber(tx, branchId);

    // Zomato/Swiggy can bill a different amount than the menu (platform prices/offers)
    const total = aggregator && input.platformTotalInSmallestUnit !== undefined ? input.platformTotalInSmallestUnit : totals.totalInSmallestUnit;
    const discount = total < totals.subtotalInSmallestUnit ? totals.subtotalInSmallestUnit - total : totals.discountInSmallestUnit;
    const prepaid = aggregator && input.paidOnPlatform !== false;

    // Create order - POS orders do NOT have acceptanceMode set
    const order = await tx.order.create({
      data: {
        restaurantId,
        branchId,
        tableId: input.tableId,
        source,
        externalOrderId: aggregator ? input.externalOrderId : null,
        createdById: staffUserId,
        orderType: input.orderType ?? 'DINE_IN',
        status: initialStatus,
        acceptanceMode: null, // POS orders are independent of QR acceptance
        tokenNumber,
        paymentStatus: prepaid ? 'PAID' : 'PENDING',
        customerName: input.customer.name ?? `${platformName ?? 'Walk-in'} customer`,
        customerPhone: input.customer.phone ?? '',
        customerEmail: input.customer.email,
        customerId,
        specialInstructions: input.specialInstructions,
        subtotalInSmallestUnit: totals.subtotalInSmallestUnit,
        discountInSmallestUnit: discount,
        taxInSmallestUnit: totals.taxInSmallestUnit,
        totalInSmallestUnit: total,
      },
    });

    // Paid online on Zomato/Swiggy: record it now so Sales counts it as online
    if (prepaid) {
      await tx.payment.create({
        data: {
          orderId: order.id,
          restaurantId,
          method: 'PLATFORM',
          status: 'PAID',
          amountInSmallestUnit: total,
          paidAt: new Date(),
          recordedById: staffUserId,
          transactionId: `${source}:${input.externalOrderId}`,
        },
      });
    }

    // Create order items with snapshots
    for (const item of input.items) {
      const menuItem = menuItemMap.get(item.menuItemId)!;
      
      let lineSubtotal = menuItem.priceInSmallestUnit * item.quantity;
      if (item.modifiers) {
        for (const mod of item.modifiers) {
          const modOption = modifierMap.get(mod.modifierOptionId);
          if (modOption) {
            lineSubtotal += modOption.priceInSmallestUnit * item.quantity;
          }
        }
      }

      const orderItem = await tx.orderItem.create({
        data: {
          orderId: order.id,
          menuItemId: item.menuItemId,
          snapshotName: menuItem.name,
          snapshotDescription: menuItem.description,
          priceInSmallestUnit: menuItem.priceInSmallestUnit,
          quantity: item.quantity,
          lineSubtotalInSmallestUnit: lineSubtotal,
          specialInstructions: item.specialInstructions,
        },
      });

      // Create modifier snapshots
      if (item.modifiers) {
        for (const mod of item.modifiers) {
          const modOption = modifierMap.get(mod.modifierOptionId)!;
          await tx.orderItemModifier.create({
            data: {
              orderItemId: orderItem.id,
              modifierOptionId: mod.modifierOptionId,
              snapshotName: modOption.name,
              priceInSmallestUnit: modOption.priceInSmallestUnit,
            },
          });
        }
      }
    }

    // Create initial status history
    await createStatusHistory(tx, order.id, initialStatus, staffUserId, 'Created via POS');

    // POS orders are accepted on creation, so the kitchen ticket is created now
    await createKotForOrder(tx, order);

    // Create submission token if provided with payload hash
    if (input.submissionToken) {
      await createSubmissionToken(tx, input.submissionToken, order.id, payloadHash);
    }

    // Fetch complete order
    const completeOrder = await tx.order.findUnique({
      where: { id: order.id },
      include: {
        orderItems: { include: { modifiers: true } },
        kot: true,
        table: { select: { label: true } },
        createdBy: { select: { name: true } },
      },
    });

    return completeOrder as OrderWithRelations;
  }, ORDER_TRANSACTION_OPTIONS).catch((error: unknown) => {
    // Same Zomato/Swiggy order number entered twice
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && String(error.meta?.target ?? '').includes('externalOrderId')) {
      const platform = input.source === 'ZOMATO' ? 'Zomato' : 'Swiggy';
      throw new AppError(`${platform} order ${input.externalOrderId} has already been entered`, 409);
    }
    throw error;
  });

  emitOrderChanged({ restaurantId, branchId, orderId: result.id });
  return toOrderDTO(result);
}

/**
 * Get order by ID (authenticated staff)
 */
export async function getOrderById(
  restaurantId: string,
  orderId: string
): Promise<OrderDTO> {
  const order = await prisma.order.findFirst({
    where: {
      id: orderId,
      restaurantId,
    },
    include: {
      orderItems: { include: { modifiers: true } },
      kot: true,
      table: { select: { label: true } },
      payments: PAID_PAYMENT_INCLUDE, createdBy: { select: { name: true } },
    },
  });

  if (!order) {
    throw new AppError('Order not found', 404);
  }

  return toOrderDTO(order as OrderWithRelations);
}

/**
 * List orders with filters (authenticated staff)
 */
export async function listOrders(
  restaurantId: string,
  branchId: string | string[] | undefined,
  query: OrderListQuery
): Promise<PaginatedResponse<OrderListItem>> {
  const { page, pageSize } = query;
  const skip = (page - 1) * pageSize;
  const take = pageSize;

  const branchFilter: Prisma.OrderWhereInput = Array.isArray(branchId)
    ? { branchId: { in: branchId } }
    : branchId
      ? { branchId }
      : {};

  const where: Prisma.OrderWhereInput = {
    restaurantId,
    ...branchFilter,
    ...(query.status && { status: query.status }),
    ...(query.source && { source: query.source }),
  };

  // Handle date range
  if (query.startDate && query.endDate) {
    where.createdAt = {
      gte: query.startDate,
      lte: query.endDate,
    };
  } else if (query.startDate) {
    where.createdAt = { gte: query.startDate };
  } else if (query.endDate) {
    where.createdAt = { lte: query.endDate };
  }

  const [orders, total] = await Promise.all([
    prisma.order.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take,
      include: {
        orderItems: true,
        table: { select: { label: true } },
        kot: true,
      },
    }),
    prisma.order.count({ where }),
  ]);

  return buildPaginatedResponse(
    orders.map(toOrderListItem),
    page,
    pageSize,
    total
  );
}

/** Most changes returned by one feed call; clients poll again for the rest. */
const ORDER_FEED_LIMIT = 50;

export type OrderFeedItem = OrderListItem & { branchId: string; updatedAt: Date };

/**
 * Order change feed for the Admin/Staff portals (polled every few seconds).
 * Returns orders created or updated after `since`, oldest change first.
 * Without `since` it only returns the server time, so a client can start
 * watching without being flooded with existing orders.
 * When nothing changed this is a single indexed query.
 */
export async function getOrderFeed(
  restaurantId: string,
  branchId: string | string[] | undefined,
  since: Date | undefined
): Promise<{ serverTime: string; orders: OrderFeedItem[] }> {
  const serverTime = new Date();
  if (!since) return { serverTime: serverTime.toISOString(), orders: [] };

  const branchFilter: Prisma.OrderWhereInput = Array.isArray(branchId)
    ? { branchId: { in: branchId } }
    : branchId
      ? { branchId }
      : {};

  const orders = await prisma.order.findMany({
    where: { restaurantId, ...branchFilter, updatedAt: { gt: since } },
    orderBy: { updatedAt: 'asc' },
    take: ORDER_FEED_LIMIT,
    include: {
      orderItems: true,
      table: { select: { label: true } },
      kot: true,
    },
  });

  return {
    serverTime: serverTime.toISOString(),
    orders: orders.map((order) => ({
      ...toOrderListItem(order),
      branchId: order.branchId,
      updatedAt: order.updatedAt,
    })),
  };
}

/** The confirmed payment shown in order details (method, time, who confirmed). */
const PAID_PAYMENT_INCLUDE = {
  where: { status: 'PAID' as const },
  orderBy: { paidAt: 'desc' as const },
  take: 1,
  select: { method: true, status: true, paidAt: true, recordedBy: { select: { name: true } } },
};

/**
 * Customer pressed "I have paid" for a UPI-link payment on their tracking page.
 * This only flags the order for staff; it never marks it paid (no gateway can
 * confirm the money arrived). Idempotent; refused once paid, cancelled or
 * rejected, or when the restaurant has no UPI ID.
 */
export async function claimUpiPayment(trackingToken: string): Promise<PublicOrderTrackingDTO> {
  const accessToken = await prisma.orderAccessToken.findUnique({
    where: { tokenHash: hashToken(trackingToken) },
    include: { order: { include: { restaurant: { select: { upiId: true } } } } },
  });
  if (!accessToken || accessToken.expiresAt < new Date()) throw new AppError('Invalid tracking token', 404);
  const { order } = accessToken;
  if (!order.restaurant.upiId) throw new AppError('This restaurant does not take UPI payments online', 400);
  if (order.paymentStatus === 'PAID') throw new AppError('This order is already paid', 409);
  if (order.status === 'CANCELLED' || order.status === 'REJECTED') {
    throw new AppError(`A ${order.status.toLowerCase()} order cannot be paid`, 400);
  }

  if (!order.upiClaimedAt) {
    // Conditional update: a double tap only records the first claim.
    const changed = await prisma.order.updateMany({
      where: { id: order.id, upiClaimedAt: null, paymentStatus: { not: 'PAID' } },
      data: { upiClaimedAt: new Date() },
    });
    if (changed.count > 0) emitOrderChanged({ restaurantId: order.restaurantId, branchId: order.branchId, orderId: order.id });
  }
  return getOrderByTrackingToken(trackingToken);
}

/** Ways a payment can be recorded at the counter. Everything except CASH counts as online. */
export const COUNTER_PAYMENT_METHODS = ['CASH', 'UPI', 'CARD'] as const;
export type CounterPaymentMethod = (typeof COUNTER_PAYMENT_METHODS)[number];

/**
 * Record that an order was paid in full (cash, UPI or card), as collected by
 * staff. Creates a Payment and marks the order PAID. Idempotency: an order can
 * only be paid once (409 afterwards).
 */
export async function recordOrderPayment(
  restaurantId: string,
  orderId: string,
  method: CounterPaymentMethod,
  staffUserId?: string
): Promise<OrderDTO> {
  const updated = await prisma.$transaction(async (tx) => {
    const order = await tx.order.findFirst({ where: { id: orderId, restaurantId } });
    if (!order) throw new AppError('Order not found', 404);
    if (order.status === 'CANCELLED' || order.status === 'REJECTED') {
      throw new AppError(`A ${order.status.toLowerCase()} order cannot be paid`, 400);
    }
    // Conditional update: a second, concurrent "mark paid" changes 0 rows.
    const changed = await tx.order.updateMany({
      where: { id: orderId, paymentStatus: { not: 'PAID' } },
      data: { paymentStatus: 'PAID' },
    });
    if (changed.count === 0) throw new AppError('This order is already paid', 409);

    const now = new Date();
    await tx.payment.create({
      data: {
        orderId,
        restaurantId,
        method,
        status: 'PAID',
        amountInSmallestUnit: order.totalInSmallestUnit,
        paidAt: now,
        recordedById: staffUserId ?? null,
        // A UPI-link payment the customer had flagged: keep that in the record
        ...(method === 'UPI' && order.upiClaimedAt ? { transactionId: `customer-claimed:${order.upiClaimedAt.toISOString()}` } : {}),
      },
    });
    return tx.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { orderItems: { include: { modifiers: true } }, kot: true, table: { select: { label: true } }, payments: PAID_PAYMENT_INCLUDE, createdBy: { select: { name: true } } },
    });
  }, ORDER_TRANSACTION_OPTIONS);

  emitOrderChanged({ restaurantId, branchId: updated.branchId, orderId });
  return toOrderDTO(updated as OrderWithRelations);
}

/**
 * Update order status with validation
 */
export async function updateOrderStatus(
  restaurantId: string,
  orderId: string,
  input: UpdateOrderStatusInput,
  staffUserId: string
): Promise<OrderDTO> {
  const order = await prisma.order.findFirst({
    where: {
      id: orderId,
      restaurantId,
    },
  });

  if (!order) {
    throw new AppError('Order not found', 404);
  }

  // Validate transition
  if (!isValidStatusTransition(order.status, input.status)) {
    throw new AppError(
      `Invalid status transition from ${order.status} to ${input.status}. ` +
      `Allowed: ${VALID_STATUS_TRANSITIONS[order.status].join(', ') || 'none'}`,
      400
    );
  }

  // Build update data with timestamps
  const updateData: Prisma.OrderUpdateInput = {
    status: input.status,
  };

  // Set appropriate timestamp
  switch (input.status) {
    case 'ACCEPTED':
      updateData.acceptedAt = new Date();
      break;
    case 'PREPARING':
      updateData.preparingAt = new Date();
      break;
    case 'READY':
      updateData.readyAt = new Date();
      break;
    case 'SERVED':
      updateData.servedAt = new Date();
      break;
    case 'COMPLETED':
      updateData.completedAt = new Date();
      break;
    case 'CANCELLED':
      updateData.cancelledAt = new Date();
      updateData.cancellationReason = input.reason;
      break;
    case 'REJECTED':
      updateData.cancelledAt = new Date();
      updateData.cancellationReason = input.reason;
      break;
  }

  // Execute in transaction with optimistic locking (H1 fix for race conditions)
  const updatedOrder = await prisma.$transaction(async (tx) => {
    // H1 Fix: Use optimistic locking - only update if status hasn't changed
    // This prevents race conditions where concurrent requests both validate
    // the same starting state but one wins the update
    const updated = await tx.order.updateMany({
      where: { 
        id: orderId,
        status: order.status, // Only update if status hasn't changed (optimistic lock)
      },
      data: updateData as Prisma.OrderUpdateManyMutationInput,
    });

    // Check if update was successful (count > 0)
    if (updated.count === 0) {
      throw new AppError(
        'Order status was modified by another request. Please refresh and try again.',
        409
      );
    }

    // Accepted orders get their kitchen ticket in the same transaction
    if (input.status === 'ACCEPTED') {
      await createKotForOrder(tx, { id: orderId, restaurantId, branchId: order.branchId });
    }

    // Fetch the updated order for response
    const refreshedOrder = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        orderItems: { include: { modifiers: true } },
        kot: true,
        table: { select: { label: true } },
        createdBy: { select: { name: true } },
      },
    });

    if (!refreshedOrder) {
      throw new AppError('Order not found after update', 500);
    }

    // Create status history
    await createStatusHistory(tx, orderId, input.status, staffUserId, input.reason);

    return refreshedOrder;
  }, ORDER_TRANSACTION_OPTIONS);

  emitOrderChanged({ restaurantId, branchId: updatedOrder.branchId, orderId });
  return toOrderDTO(updatedOrder as OrderWithRelations);
}

/**
 * Accept order (convenience function)
 */
export async function acceptOrder(
  restaurantId: string,
  orderId: string,
  staffUserId: string
): Promise<OrderDTO> {
  return updateOrderStatus(restaurantId, orderId, { status: 'ACCEPTED', reason: undefined }, staffUserId);
}

/**
 * Reject order (convenience function)
 */
export async function rejectOrder(
  restaurantId: string,
  orderId: string,
  reason: string | undefined,
  staffUserId: string
): Promise<OrderDTO> {
  return updateOrderStatus(
    restaurantId,
    orderId,
    { status: 'REJECTED', reason },
    staffUserId
  );
}

/**
 * Cancel order (convenience function)
 */
export async function cancelOrder(
  restaurantId: string,
  orderId: string,
  reason: string | undefined,
  staffUserId: string
): Promise<OrderDTO> {
  return updateOrderStatus(
    restaurantId,
    orderId,
    { status: 'CANCELLED', reason },
    staffUserId
  );
}

/**
 * Get order status history
 */
export async function getOrderStatusHistory(
  restaurantId: string,
  orderId: string
): Promise<{ status: OrderStatus; changedBy: string | null; reason: string | null; createdAt: Date }[]> {
  // Ownership check and history read run in parallel (one round trip instead
  // of two). History is only returned when the order belongs to the restaurant.
  const [order, history] = await Promise.all([
    prisma.order.findFirst({
      where: { id: orderId, restaurantId },
      select: { id: true },
    }),
    prisma.orderStatusHistory.findMany({
      where: { orderId, order: { restaurantId } },
      orderBy: { createdAt: 'asc' },
      select: {
        status: true,
        changedBy: true,
        reason: true,
        createdAt: true,
      },
    }),
  ]);

  if (!order) {
    throw new AppError('Order not found', 404);
  }

  return history;
}

/**
 * Get order by tracking token (guest access)
 */
export async function getOrderByTrackingToken(
  trackingToken: string
): Promise<PublicOrderTrackingDTO> {
  const tokenHash = hashToken(trackingToken);

  const accessToken = await prisma.orderAccessToken.findUnique({
    where: { tokenHash },
    include: {
      order: {
        include: {
          orderItems: { include: { modifiers: true } },
          table: { select: { label: true } },
          branch: { select: { name: true } },
          restaurant: { select: { name: true, upiId: true, upiPayeeName: true } },
        },
      },
    },
  });

  if (!accessToken) {
    throw new AppError('Invalid tracking token', 404);
  }

  if (accessToken.expiresAt < new Date()) {
    throw new AppError('Tracking token expired', 404);
  }

  return toPublicOrderTrackingDTO(accessToken.order as OrderWithRelations);
}
