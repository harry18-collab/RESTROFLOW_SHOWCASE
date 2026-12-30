/**
 * Menu Category Routes - Milestone 13
 */

import { Router } from 'express';
import { requireAuth, requirePermission, requireRestaurantAccess } from '../../middleware/auth.middleware.js';
import * as controller from './category.controller.js';

const router = Router({ mergeParams: true });

/**
 * All routes require authentication and restaurant access
 */
router.use(requireAuth);
router.use(requireRestaurantAccess);

/**
 * GET /api/restaurants/:restaurantId/categories
 * List categories
 */
router.get(
  '/',
  requirePermission('MENU', 'READ'),
  controller.listCategories
);

/**
 * PATCH /api/restaurants/:restaurantId/categories/reorder
 * Reorder categories (must be before :categoryId to avoid route conflict)
 */
router.patch(
  '/reorder',
  requirePermission('MENU', 'UPDATE'),
  controller.reorderCategories
);

/**
 * GET /api/restaurants/:restaurantId/categories/:categoryId
 * Get category details
 */
router.get(
  '/:categoryId',
  requirePermission('MENU', 'READ'),
  controller.getCategory
);

/**
 * POST /api/restaurants/:restaurantId/categories
 * Create category
 */
router.post(
  '/',
  requirePermission('MENU', 'CREATE'),
  controller.createCategory
);

/**
 * PATCH /api/restaurants/:restaurantId/categories/:categoryId
 * Update category
 */
router.patch(
  '/:categoryId',
  requirePermission('MENU', 'UPDATE'),
  controller.updateCategory
);

/**
 * DELETE /api/restaurants/:restaurantId/categories/:categoryId
 * Deactivate category
 */
router.delete(
  '/:categoryId',
  requirePermission('MENU', 'DELETE'),
  controller.deleteCategory
);

export default router;
