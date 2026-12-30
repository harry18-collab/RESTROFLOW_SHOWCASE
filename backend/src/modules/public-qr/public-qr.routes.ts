/**
 * Public QR Routes - Milestone 14
 * Routes for public QR code resolution (no authentication required)
 */

import { Router } from 'express';
import * as controller from './public-qr.controller.js';
import { publicQRRateLimiter } from '../../middleware/rateLimit.middleware.js';

const router = Router();

/**
 * GET /api/public/qr/:token
 * Resolve a QR token to restaurant, branch, and table information
 * 
 * This endpoint is PUBLIC and does not require authentication.
 * Rate limited to prevent abuse and enumeration attacks.
 */
router.get(
  '/:token',
  publicQRRateLimiter,
  controller.resolveQRToken
);

export default router;
