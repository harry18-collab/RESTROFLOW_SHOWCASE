/**
 * Branch Routes - Milestone 13
 */

import { Router } from 'express';
import { requireAuth, requirePermission, requireRestaurantAccess } from '../../middleware/auth.middleware.js';
import * as controller from './branch.controller.js';
import { demoGuard, isChange } from '../demo/index.js';

const router = Router({ mergeParams: true });

/**
 * All routes require authentication and restaurant access
 */
router.use(requireAuth);
router.use(requireRestaurantAccess);
// Every demo login is assigned to the demo branch; changing it would lock the next visitor out.
router.use(demoGuard('Branches are locked in the live demo.', isChange));

/**
 * GET /api/restaurants/:restaurantId/branches
 * List branches
 */
router.get(
  '/',
  requirePermission('BRANCH', 'READ'),
  controller.listBranches
);

/**
 * GET /api/restaurants/:restaurantId/branches/:branchId
 * Get branch details
 */
router.get(
  '/:branchId',
  requirePermission('BRANCH', 'READ'),
  controller.getBranch
);

/**
 * POST /api/restaurants/:restaurantId/branches
 * Create branch
 */
router.post(
  '/',
  requirePermission('BRANCH', 'CREATE'),
  controller.createBranch
);

/**
 * PATCH /api/restaurants/:restaurantId/branches/:branchId
 * Update branch
 */
router.patch(
  '/:branchId',
  requirePermission('BRANCH', 'UPDATE'),
  controller.updateBranch
);

/**
 * DELETE /api/restaurants/:restaurantId/branches/:branchId
 * Soft delete branch
 */
router.delete(
  '/:branchId',
  requirePermission('BRANCH', 'DELETE'),
  controller.deleteBranch
);

export default router;
