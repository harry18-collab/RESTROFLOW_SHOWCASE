/**
 * Menu Item Routes - Milestone 13
 */

import { Router } from 'express';
import { requireAuth, requirePermission, requireRestaurantAccess } from '../../middleware/auth.middleware.js';
import * as controller from './item.controller.js';
import * as modifierController from '../modifiers/modifier.controller.js';

const router = Router({ mergeParams: true });

/**
 * All routes require authentication and restaurant access
 */
router.use(requireAuth);
router.use(requireRestaurantAccess);

/**
 * GET /api/restaurants/:restaurantId/items
 * List menu items
 */
router.get(
  '/',
  requirePermission('MENU', 'READ'),
  controller.listMenuItems
);

/**
 * GET /api/restaurants/:restaurantId/items/:itemId
 * Get menu item details
 */
router.get(
  '/:itemId',
  requirePermission('MENU', 'READ'),
  controller.getMenuItem
);

/**
 * POST /api/restaurants/:restaurantId/items
 * Create menu item
 */
router.post(
  '/',
  requirePermission('MENU', 'CREATE'),
  controller.createMenuItem
);

/**
 * PATCH /api/restaurants/:restaurantId/items/:itemId
 * Update menu item
 */
router.patch(
  '/:itemId',
  requirePermission('MENU', 'UPDATE'),
  controller.updateMenuItem
);

/**
 * DELETE /api/restaurants/:restaurantId/items/:itemId
 * Soft delete menu item
 */
router.delete(
  '/:itemId',
  requirePermission('MENU', 'DELETE'),
  controller.deleteMenuItem
);

/**
 * PATCH /api/restaurants/:restaurantId/items/:itemId/activate
 * Activate menu item
 */
router.patch(
  '/:itemId/activate',
  requirePermission('MENU', 'UPDATE'),
  controller.activateMenuItem
);

/**
 * PATCH /api/restaurants/:restaurantId/items/:itemId/deactivate
 * Deactivate menu item
 */
router.patch(
  '/:itemId/deactivate',
  requirePermission('MENU', 'UPDATE'),
  controller.deactivateMenuItem
);

// ============ Menu Item Modifiers ============

/**
 * GET /api/restaurants/:restaurantId/items/:itemId/modifier-groups
 * Get modifier groups attached to a menu item
 */
router.get(
  '/:itemId/modifier-groups',
  requirePermission('MENU', 'READ'),
  modifierController.getMenuItemModifiers
);

/**
 * POST /api/restaurants/:restaurantId/items/:itemId/modifier-groups
 * Attach a modifier group to a menu item
 */
router.post(
  '/:itemId/modifier-groups',
  requirePermission('MENU', 'UPDATE'),
  modifierController.attachModifierToItem
);

/**
 * DELETE /api/restaurants/:restaurantId/items/:itemId/modifier-groups/:groupId
 * Detach a modifier group from a menu item
 */
router.delete(
  '/:itemId/modifier-groups/:groupId',
  requirePermission('MENU', 'UPDATE'),
  modifierController.detachModifierFromItem
);

export default router;
