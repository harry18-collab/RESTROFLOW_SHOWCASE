/**
 * QR Code Routes - Milestone 14
 * Routes for QR code management
 */

import { Router } from 'express';
import { requireAuth, requirePermission, requireBranchAccess } from '../../middleware/auth.middleware.js';
import * as controller from './qr.controller.js';

const router = Router({ mergeParams: true });

/**
 * All routes require authentication and branch access
 * Branch-level isolation ensures users can only access QR codes
 * in branches they are explicitly assigned to.
 */
router.use(requireAuth);
router.use(requireBranchAccess);

/**
 * GET /api/restaurants/:restaurantId/branches/:branchId/qr-codes
 * List QR codes for a branch
 */
router.get(
  '/',
  requirePermission('TABLE', 'READ'),
  controller.listQRCodes
);

/**
 * GET /api/restaurants/:restaurantId/branches/:branchId/qr-codes/:qrCodeId
 * Get QR code details
 */
router.get(
  '/:qrCodeId',
  requirePermission('TABLE', 'READ'),
  controller.getQRCode
);

/**
 * POST /api/restaurants/:restaurantId/branches/:branchId/qr-codes
 * Generate a new QR code for a table
 */
router.post(
  '/',
  requirePermission('TABLE', 'CREATE'),
  controller.generateQRCode
);

/**
 * PATCH /api/restaurants/:restaurantId/branches/:branchId/qr-codes/:qrCodeId/deactivate
 * Deactivate a QR code
 */
router.patch(
  '/:qrCodeId/deactivate',
  requirePermission('TABLE', 'UPDATE'),
  controller.deactivateQRCode
);

export default router;

/**
 * Additional routes for table-scoped QR operations
 * These are mounted separately at /tables/:tableId/qr-codes
 */
export const tableQRRoutes = Router({ mergeParams: true });

tableQRRoutes.use(requireAuth);
tableQRRoutes.use(requireBranchAccess);

/**
 * POST /api/restaurants/:restaurantId/branches/:branchId/tables/:tableId/qr-codes/regenerate
 * Regenerate QR code for a specific table
 */
tableQRRoutes.post(
  '/regenerate',
  requirePermission('TABLE', 'UPDATE'),
  controller.regenerateQRCode
);
