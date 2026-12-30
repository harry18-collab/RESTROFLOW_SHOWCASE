/**
 * Public Menu Routes - Milestone 13
 * Routes for public menu access (no authentication required)
 */

import { Router } from 'express';
import * as controller from './public-menu.controller.js';
import { publicMenuRateLimiter } from '../../middleware/rateLimit.middleware.js';

const router = Router();

/**
 * GET /api/public/restaurants/:slug/branches/:branchId/menu
 * Get public menu for a branch
 * This endpoint is public and does not require authentication
 * Rate limited to prevent abuse and enumeration attacks
 */
router.get(
  '/restaurants/:slug/branches/:branchId/menu',
  publicMenuRateLimiter,
  controller.getPublicMenu
);

export default router;
