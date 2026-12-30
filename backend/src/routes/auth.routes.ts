/**
 * Authentication Routes - Milestone 12
 * API endpoints for authentication operations
 */

import { Router } from 'express';
import {
  loginHandler,
  refreshHandler,
  logoutHandler,
  meHandler,
  forgotPasswordHandler,
  checkPasswordTokenHandler,
  setPasswordHandler,
} from '../controllers/auth.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import {
  loginRateLimiter,
  refreshRateLimiter,
  passwordEmailRateLimiter,
  passwordTokenRateLimiter,
} from '../middleware/rateLimit.middleware.js';

const router = Router();

/**
 * POST /api/auth/login
 * Authenticate user with email and password
 * Rate limited: 5 attempts per 15 minutes
 */
router.post('/login', loginRateLimiter, loginHandler);

/**
 * POST /api/auth/refresh
 * Refresh authentication tokens
 * Rate limited: 10 attempts per minute
 */
router.post('/refresh', refreshRateLimiter, refreshHandler);

/**
 * POST /api/auth/logout
 * Revoke current session and clear cookies
 * No rate limit needed (benign operation)
 */
router.post('/logout', logoutHandler);

/**
 * GET /api/auth/me
 * Get current authenticated user info
 * Requires authentication
 */
router.get('/me', requireAuth, meHandler);

/** POST /api/auth/forgot-password { email } - emails a 30-minute reset link */
router.post('/forgot-password', passwordEmailRateLimiter, forgotPasswordHandler);

/** POST /api/auth/password-token { token } - check a set/reset link */
router.post('/password-token', passwordTokenRateLimiter, checkPasswordTokenHandler);

/** POST /api/auth/set-password { token, password } - use a set/reset link */
router.post('/set-password', passwordTokenRateLimiter, setPasswordHandler);

export default router;
