/**
 * Modifier Routes - Milestone 13
 */

import { Router } from 'express';
import { requireAuth, requirePermission, requireRestaurantAccess } from '../../middleware/auth.middleware.js';
import * as controller from './modifier.controller.js';

const router = Router({ mergeParams: true });

/**
 * All routes require authentication and restaurant access
 */
router.use(requireAuth);
router.use(requireRestaurantAccess);

// ============ Modifier Groups ============

/**
 * GET /api/restaurants/:restaurantId/modifier-groups
 * List modifier groups
 */
router.get(
  '/',
  requirePermission('MENU', 'READ'),
  controller.listModifierGroups
);

/**
 * GET /api/restaurants/:restaurantId/modifier-groups/:groupId
 * Get modifier group with options
 */
router.get(
  '/:groupId',
  requirePermission('MENU', 'READ'),
  controller.getModifierGroup
);

/**
 * POST /api/restaurants/:restaurantId/modifier-groups
 * Create modifier group
 */
router.post(
  '/',
  requirePermission('MENU', 'CREATE'),
  controller.createModifierGroup
);

/**
 * PATCH /api/restaurants/:restaurantId/modifier-groups/:groupId
 * Update modifier group
 */
router.patch(
  '/:groupId',
  requirePermission('MENU', 'UPDATE'),
  controller.updateModifierGroup
);

/**
 * DELETE /api/restaurants/:restaurantId/modifier-groups/:groupId
 * Delete modifier group
 */
router.delete(
  '/:groupId',
  requirePermission('MENU', 'DELETE'),
  controller.deleteModifierGroup
);

// ============ Modifier Options ============

/**
 * POST /api/restaurants/:restaurantId/modifier-groups/:groupId/options
 * Add option to modifier group
 */
router.post(
  '/:groupId/options',
  requirePermission('MENU', 'CREATE'),
  controller.createModifierOption
);

/**
 * PATCH /api/restaurants/:restaurantId/modifier-groups/:groupId/options/:optionId
 * Update modifier option
 */
router.patch(
  '/:groupId/options/:optionId',
  requirePermission('MENU', 'UPDATE'),
  controller.updateModifierOption
);

/**
 * DELETE /api/restaurants/:restaurantId/modifier-groups/:groupId/options/:optionId
 * Delete modifier option
 */
router.delete(
  '/:groupId/options/:optionId',
  requirePermission('MENU', 'DELETE'),
  controller.deleteModifierOption
);

export default router;
