/**
 * Order Controller - Milestone 15
 * HTTP request handlers for order endpoints
 */

import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendCreated, sendValidationError } from '../../utils/response.js';
import {
  validateCreateGuestOrder,
  validateCreatePOSOrder,
  validateUpdateOrderStatus,
  validateOrderListQuery,
  validateOrderFeedQuery,
} from './order.validation.js';
import * as orderService from './order.service.js';
import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { getAccessibleBranchIds } from '../../services/permission.service.js';
import { onOrderChanged } from './order.events.js';

/**
 * Branch isolation: staff may only act on orders of branches they are
 * assigned to. Restaurant admins may act on every branch of their restaurant.
 * Unknown or out-of-scope orders both return 404 so existence is not revealed.
 */
async function assertOrderInScope(req: Request, orderId: string): Promise<void> {
  const allowed = getAccessibleBranchIds(req.user!, req.restaurantId!);
  if (allowed === null) return;
  const order = await prisma.order.findFirst({
    where: { id: orderId, restaurantId: req.restaurantId! },
    select: { branchId: true },
  });
  if (!order || !allowed.includes(order.branchId)) {
    throw new AppError('Order not found', 404);
  }
}

/**
 * GET /api/restaurants/:restaurantId/orders/feed
 * Order change feed, branch-scoped exactly like the order list.
 */
export async function getOrderFeed(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const validation = validateOrderFeedQuery(req.query);
    if (!validation.success) {
      return sendValidationError(res, validation.errors!);
    }
    const { since, branchId: requestedBranch } = validation.data!;

    const allowed = getAccessibleBranchIds(req.user!, restaurantId);
    let branchFilter: string | string[] | undefined = requestedBranch;
    if (allowed !== null) {
      if (requestedBranch && !allowed.includes(requestedBranch)) {
        throw new AppError('Access denied', 403);
      }
      branchFilter = requestedBranch ?? allowed;
    }

    const feed = await orderService.getOrderFeed(restaurantId, branchFilter, since);
    res.setHeader('Cache-Control', 'no-store');
    sendSuccess(res, feed);
  } catch (error) {
    next(error);
  }
}

/** How long one stream stays open before the client reconnects (under the 30 s function limit). */
const STREAM_WINDOW_MS = Number(process.env.ORDER_STREAM_WINDOW_MS) || 25_000;
/** Database check interval, for changes made by other server instances. */
const STREAM_CHECK_MS = 1_500;
/** Comment line that keeps proxies from closing an idle connection. */
const STREAM_HEARTBEAT_MS = 10_000;

/**
 * GET /api/restaurants/:restaurantId/orders/stream?since=<ISO>&branchId=
 * Server-Sent Events stream of order changes, branch-scoped like the list.
 *
 * Events:
 *   ready  {serverTime}           sent once when the stream opens
 *   orders {serverTime, orders[]} whenever orders were created or changed
 *   end    {serverTime}           before the server closes the window
 * The client reconnects after `end` with the last serverTime as `since`.
 */
export async function streamOrders(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  let validated: { since?: Date; branchFilter: string | string[] | undefined };
  try {
    const restaurantId = req.restaurantId!;
    const validation = validateOrderFeedQuery(req.query);
    if (!validation.success) {
      return sendValidationError(res, validation.errors!);
    }
    const { since, branchId: requestedBranch } = validation.data!;
    const allowed = getAccessibleBranchIds(req.user!, restaurantId);
    let branchFilter: string | string[] | undefined = requestedBranch;
    if (allowed !== null) {
      if (requestedBranch && !allowed.includes(requestedBranch)) {
        throw new AppError('Access denied', 403);
      }
      branchFilter = requestedBranch ?? allowed;
    }
    validated = { since, branchFilter };
  } catch (error) {
    return next(error);
  }

  const restaurantId = req.restaurantId!;
  const { branchFilter } = validated;
  const inScope = (branchId: string) =>
    branchFilter === undefined || (Array.isArray(branchFilter) ? branchFilter.includes(branchId) : branchFilter === branchId);

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const send = (event: string, data: unknown) => {
    if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  let closed = false;
  let checking = false;
  let pending = false;
  let since: Date = validated.since ?? new Date();

  const check = async () => {
    if (closed) return;
    if (checking) { pending = true; return; }
    checking = true;
    try {
      do {
        pending = false;
        const feed = await orderService.getOrderFeed(restaurantId, branchFilter, since);
        if (closed) return;
        if (feed.orders.length > 0) send('orders', feed);
        // Overlap slightly so a change committed during the query is not missed;
        // the client de-duplicates by order id + updatedAt.
        since = new Date(Date.parse(feed.serverTime) - 2_000);
      } while (pending && !closed);
    } catch {
      /* transient DB error: the next tick retries */
    } finally {
      checking = false;
    }
  };

  // retry: how long the browser waits before reconnecting after a drop.
  res.write('retry: 1000\n\n');
  send('ready', { serverTime: new Date().toISOString() });
  if (validated.since) void check(); // catch up on changes since the last window

  const unsubscribe = onOrderChanged((event) => {
    if (event.restaurantId === restaurantId && inScope(event.branchId)) void check();
  });
  const ticker = setInterval(() => void check(), STREAM_CHECK_MS);
  const heartbeat = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, STREAM_HEARTBEAT_MS);

  const finish = () => {
    if (closed) return;
    closed = true;
    clearInterval(ticker);
    clearInterval(heartbeat);
    clearTimeout(windowTimer);
    unsubscribe();
  };
  const windowTimer = setTimeout(async () => {
    await check();
    send('end', { serverTime: since.toISOString() });
    finish();
    res.end();
  }, STREAM_WINDOW_MS);

  req.on('close', finish);
}

/**
 * POST /api/restaurants/:restaurantId/orders/:orderId/payment  { method: CASH | UPI | CARD }
 * Record that the order was paid at the counter.
 */
export async function recordPayment(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const orderId = req.params.orderId as string;
    const method = (req.body as { method?: unknown } | undefined)?.method;
    if (typeof method !== 'string' || !(orderService.COUNTER_PAYMENT_METHODS as readonly string[]).includes(method)) {
      return sendValidationError(res, [{ field: 'method', message: 'Choose CASH, UPI or CARD' }]);
    }
    await assertOrderInScope(req, orderId);
    const order = await orderService.recordOrderPayment(req.restaurantId!, orderId, method as orderService.CounterPaymentMethod, req.user!.id);
    sendSuccess(res, order);
  } catch (error) {
    next(error);
  }
}

// ============================================================================
// GUEST ORDER ENDPOINTS (Public)
// ============================================================================

/**
 * POST /api/public/orders
 * Create a guest QR order (no authentication required)
 */
export async function createGuestOrder(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const validation = validateCreateGuestOrder(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors!);
    }

    const result = await orderService.createGuestOrder(validation.data!);

    sendCreated(res, result);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/public/orders/track/:trackingToken
 * Get order status by tracking token (guest access)
 */
export async function trackGuestOrder(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const trackingToken = req.params.trackingToken as string;

    if (!trackingToken) {
      return sendValidationError(res, [{ field: 'trackingToken', message: 'Tracking token is required' }]);
    }

    const order = await orderService.getOrderByTrackingToken(trackingToken);

    sendSuccess(res, order);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/public/orders/track/:trackingToken/upi-paid
 * Customer says they paid by UPI. Flags the order for staff to check; never marks it paid.
 */
export async function claimUpiPayment(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const trackingToken = req.params.trackingToken as string;
    if (!trackingToken || trackingToken.length > 200) {
      return sendValidationError(res, [{ field: 'trackingToken', message: 'Tracking token is required' }]);
    }
    sendSuccess(res, await orderService.claimUpiPayment(trackingToken));
  } catch (error) {
    next(error);
  }
}

// ============================================================================
// STAFF ORDER ENDPOINTS (Authenticated)
// ============================================================================

/**
 * POST /api/restaurants/:restaurantId/branches/:branchId/orders
 * Create a POS order (staff only)
 */
export async function createPOSOrder(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;
    const staffUserId = req.user!.id;

    const validation = validateCreatePOSOrder(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors!);
    }

    const order = await orderService.createPOSOrder(
      restaurantId,
      branchId,
      validation.data!,
      staffUserId
    );

    sendCreated(res, order);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/restaurants/:restaurantId/orders
 * List orders for a restaurant (optionally filtered by branch)
 */
export async function listOrders(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;

    const validation = validateOrderListQuery(req.query);
    if (!validation.success) {
      return sendValidationError(res, validation.errors!);
    }
    const requestedBranch = validation.data!.branchId;

    // Staff only see their assigned branches; admins see the whole restaurant.
    const allowed = getAccessibleBranchIds(req.user!, restaurantId);
    let branchFilter: string | string[] | undefined = requestedBranch;
    if (allowed !== null) {
      if (requestedBranch && !allowed.includes(requestedBranch)) {
        throw new AppError('Access denied', 403);
      }
      branchFilter = requestedBranch ?? allowed;
    }

    const result = await orderService.listOrders(restaurantId, branchFilter, validation.data!);

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/restaurants/:restaurantId/orders/:orderId
 * Get order details
 */
export async function getOrder(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const orderId = req.params.orderId as string;
    await assertOrderInScope(req, orderId);

    const order = await orderService.getOrderById(restaurantId, orderId);

    sendSuccess(res, order);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId/orders/:orderId/status
 * Update order status
 */
export async function updateOrderStatus(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const orderId = req.params.orderId as string;
    await assertOrderInScope(req, orderId);
    const staffUserId = req.user!.id;

    const validation = validateUpdateOrderStatus(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors!);
    }

    const order = await orderService.updateOrderStatus(
      restaurantId,
      orderId,
      validation.data!,
      staffUserId
    );

    sendSuccess(res, order);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/restaurants/:restaurantId/orders/:orderId/accept
 * Accept an order
 */
export async function acceptOrder(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const orderId = req.params.orderId as string;
    await assertOrderInScope(req, orderId);
    const staffUserId = req.user!.id;

    const order = await orderService.acceptOrder(restaurantId, orderId, staffUserId);

    sendSuccess(res, order);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/restaurants/:restaurantId/orders/:orderId/reject
 * Reject an order
 */
export async function rejectOrder(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const orderId = req.params.orderId as string;
    await assertOrderInScope(req, orderId);
    const staffUserId = req.user!.id;
    const reason = req.body.reason as string | undefined;

    const order = await orderService.rejectOrder(restaurantId, orderId, reason, staffUserId);

    sendSuccess(res, order);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/restaurants/:restaurantId/orders/:orderId/cancel
 * Cancel an order
 */
export async function cancelOrder(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const orderId = req.params.orderId as string;
    await assertOrderInScope(req, orderId);
    const staffUserId = req.user!.id;
    const reason = req.body.reason as string | undefined;

    const order = await orderService.cancelOrder(restaurantId, orderId, reason, staffUserId);

    sendSuccess(res, order);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/restaurants/:restaurantId/orders/:orderId/history
 * Get order status history
 */
export async function getOrderHistory(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const orderId = req.params.orderId as string;
    await assertOrderInScope(req, orderId);

    const history = await orderService.getOrderStatusHistory(restaurantId, orderId);

    sendSuccess(res, history);
  } catch (error) {
    next(error);
  }
}
