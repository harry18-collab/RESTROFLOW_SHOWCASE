/**
 * Order Routes - Milestone 15
 * Route definitions for order management
 */

import { Router } from 'express';
import { requireAuth, requirePermission, requireRestaurantAccess, requireBranchAccess } from '../../middleware/auth.middleware.js';
import * as controller from './order.controller.js';

// ============================================================================
// PUBLIC ROUTES (Guest Order Creation & Tracking)
// ============================================================================

export const publicOrderRoutes = Router();

/**
 * POST /api/public/orders
 * Create a guest QR order
 * - No authentication required
 * - Validates QR token for restaurant/branch/table context
 * - Rate limited (applied at app level)
 */
publicOrderRoutes.post('/', controller.createGuestOrder);

/**
 * GET /api/public/orders/track/:trackingToken
 * Track a guest order by token
 * - No authentication required
 * - Returns limited public information
 */
publicOrderRoutes.get('/track/:trackingToken', controller.trackGuestOrder);

/**
 * POST /api/public/orders/track/:trackingToken/upi-paid
 * Guest says they paid by UPI (flag for staff; does not mark the order paid)
 */
publicOrderRoutes.post('/track/:trackingToken/upi-paid', controller.claimUpiPayment);

// ============================================================================
// AUTHENTICATED ROUTES (Staff Operations)
// ============================================================================

export const orderRoutes = Router({ mergeParams: true });

/**
 * All routes require authentication and restaurant access
 */
orderRoutes.use(requireAuth);
orderRoutes.use(requireRestaurantAccess);

/**
 * GET /api/restaurants/:restaurantId/orders
 * List orders for a restaurant
 * - Optionally filter by branchId query param
 */
orderRoutes.get(
  '/',
  requirePermission('ORDER', 'READ'),
  controller.listOrders
);

/**
 * GET /api/restaurants/:restaurantId/orders/feed?since=<ISO>&branchId=
 * Orders created or updated since a timestamp (polled by the portals for
 * live updates and notifications). Must be registered before /:orderId.
 */
orderRoutes.get(
  '/feed',
  requirePermission('ORDER', 'READ'),
  controller.getOrderFeed
);

/**
 * GET /api/restaurants/:restaurantId/orders/stream?since=<ISO>&branchId=
 * Server-Sent Events stream of order changes (instant live updates).
 */
orderRoutes.get(
  '/stream',
  requirePermission('ORDER', 'READ'),
  controller.streamOrders
);

/**
 * GET /api/restaurants/:restaurantId/orders/:orderId
 * Get order details
 */
orderRoutes.get(
  '/:orderId',
  requirePermission('ORDER', 'READ'),
  controller.getOrder
);

/**
 * PATCH /api/restaurants/:restaurantId/orders/:orderId/status
 * Update order status
 */
orderRoutes.patch(
  '/:orderId/status',
  requirePermission('ORDER', 'UPDATE'),
  controller.updateOrderStatus
);

/**
 * POST /api/restaurants/:restaurantId/orders/:orderId/accept
 * Accept an order
 */
orderRoutes.post(
  '/:orderId/accept',
  requirePermission('ORDER', 'UPDATE'),
  controller.acceptOrder
);

/**
 * POST /api/restaurants/:restaurantId/orders/:orderId/reject
 * Reject an order
 */
orderRoutes.post(
  '/:orderId/reject',
  requirePermission('ORDER', 'UPDATE'),
  controller.rejectOrder
);

/**
 * POST /api/restaurants/:restaurantId/orders/:orderId/cancel
 * Cancel an order
 */
orderRoutes.post(
  '/:orderId/cancel',
  requirePermission('ORDER', 'UPDATE'),
  controller.cancelOrder
);

/**
 * POST /api/restaurants/:restaurantId/orders/:orderId/payment
 * Record a counter payment (cash / UPI / card)
 */
orderRoutes.post(
  '/:orderId/payment',
  requirePermission('PAYMENT', 'UPDATE'),
  controller.recordPayment
);

/**
 * GET /api/restaurants/:restaurantId/orders/:orderId/history
 * Get order status history
 */
orderRoutes.get(
  '/:orderId/history',
  requirePermission('ORDER', 'READ'),
  controller.getOrderHistory
);

// ============================================================================
// BRANCH-SCOPED ROUTES (POS Operations)
// ============================================================================

export const branchOrderRoutes = Router({ mergeParams: true });

/**
 * All routes require authentication and branch access
 */
branchOrderRoutes.use(requireAuth);
branchOrderRoutes.use(requireBranchAccess);

/**
 * POST /api/restaurants/:restaurantId/branches/:branchId/orders
 * Create a POS order
 */
branchOrderRoutes.post(
  '/',
  requirePermission('ORDER', 'CREATE'),
  controller.createPOSOrder
);
