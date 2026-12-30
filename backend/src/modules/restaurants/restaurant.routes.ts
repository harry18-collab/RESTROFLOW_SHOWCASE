/**
 * Restaurant Routes - Milestone 13
 */

import { Router } from 'express';
import { requireAuth, requirePermission, requireRestaurantAccess } from '../../middleware/auth.middleware.js';
import * as controller from './restaurant.controller.js';
import { demoGuard } from '../demo/index.js';

const router = Router();

/**
 * GET /api/restaurants
 * List user's restaurants (auth only, no specific permission needed)
 */
router.get(
  '/',
  requireAuth,
  controller.listRestaurants
);

/**
 * GET /api/restaurants/:restaurantId
 * Get restaurant details
 */
router.get(
  '/:restaurantId',
  requireAuth,
  requireRestaurantAccess,
  requirePermission('RESTAURANT', 'READ'),
  controller.getRestaurant
);

/**
 * PATCH /api/restaurants/:restaurantId
 * Update restaurant
 */
router.patch(
  '/:restaurantId',
  requireAuth,
  requireRestaurantAccess,
  requirePermission('RESTAURANT', 'UPDATE'),
  // Demo: only the QR order acceptance mode may change (name, UPI ID etc. are shared by every visitor).
  demoGuard(
    'Restaurant details and UPI settings are locked in the live demo. You can still switch how QR orders are accepted.',
    (req) => Object.keys(req.body ?? {}).some((key) => key !== 'orderAcceptanceMode')
  ),
  controller.updateRestaurant
);

export default router;
