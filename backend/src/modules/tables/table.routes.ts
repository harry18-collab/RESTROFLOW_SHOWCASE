/**
 * Table Routes - Milestone 14
 * Routes for dining table management
 */

import { Router } from 'express';
import { requireAuth, requirePermission, requireBranchAccess } from '../../middleware/auth.middleware.js';
import * as controller from './table.controller.js';
import { boardHandler, clearHandler } from './table.board.js';

const router = Router({ mergeParams: true });

/**
 * All routes require authentication and branch access
 * Branch-level isolation ensures users can only access tables
 * in branches they are explicitly assigned to.
 */
router.use(requireAuth);
router.use(requireBranchAccess);

/**
 * GET /api/restaurants/:restaurantId/branches/:branchId/tables
 * List tables for a branch
 */
router.get(
  '/',
  requirePermission('TABLE', 'READ'),
  controller.listTables
);

/**
 * GET /api/restaurants/:restaurantId/branches/:branchId/tables/board
 * Live state of every table (empty, occupied, new order, preparing, ready, served, paid)
 */
router.get(
  '/board',
  requirePermission('TABLE', 'READ'),
  boardHandler
);

/**
 * POST /api/restaurants/:restaurantId/branches/:branchId/tables/:tableId/clear
 * Complete the table's served + paid orders and mark it free
 */
router.post(
  '/:tableId/clear',
  requirePermission('TABLE', 'UPDATE'),
  clearHandler
);

/**
 * GET /api/restaurants/:restaurantId/branches/:branchId/tables/:tableId
 * Get table details with QR info
 */
router.get(
  '/:tableId',
  requirePermission('TABLE', 'READ'),
  controller.getTable
);

/**
 * POST /api/restaurants/:restaurantId/branches/:branchId/tables
 * Create a new table
 */
router.post(
  '/',
  requirePermission('TABLE', 'CREATE'),
  controller.createTable
);

/**
 * PATCH /api/restaurants/:restaurantId/branches/:branchId/tables/:tableId
 * Update a table
 */
router.patch(
  '/:tableId',
  requirePermission('TABLE', 'UPDATE'),
  controller.updateTable
);

/**
 * PATCH /api/restaurants/:restaurantId/branches/:branchId/tables/:tableId/deactivate
 * Deactivate a table (and its QR codes)
 */
router.patch(
  '/:tableId/deactivate',
  requirePermission('TABLE', 'UPDATE'),
  controller.deactivateTable
);

export default router;
