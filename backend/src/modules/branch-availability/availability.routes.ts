/**
 * Branch Menu Availability Routes - Milestone 13
 */

import { Router } from 'express';
import { requireAuth, requirePermission, requireRestaurantAccess } from '../../middleware/auth.middleware.js';
import * as controller from './availability.controller.js';

const router = Router({ mergeParams: true });

/**
 * All routes require authentication and restaurant access
 */
router.use(requireAuth);
router.use(requireRestaurantAccess);

/**
 * GET /api/restaurants/:restaurantId/branches/:branchId/availability
 * Get availability for all menu items at a branch
 */
router.get(
  '/',
  requirePermission('MENU', 'READ'),
  controller.getBranchAvailability
);

/**
 * PATCH /api/restaurants/:restaurantId/branches/:branchId/availability/bulk
 * Bulk update availability (must be before :itemId to avoid route conflict)
 */
router.patch(
  '/bulk',
  requirePermission('MENU', 'UPDATE'),
  controller.bulkUpdateAvailability
);

/**
 * PUT /api/restaurants/:restaurantId/branches/:branchId/availability/:itemId
 * Set availability for a single item
 */
router.put(
  '/:itemId',
  requirePermission('MENU', 'UPDATE'),
  controller.setItemAvailability
);

export default router;
