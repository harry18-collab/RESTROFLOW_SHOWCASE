/**
 * Recruiter demo routes, mounted at /api/demo.
 *
 *   GET  /info    -> { enabled } (landing page decides whether to show the demo)
 *   POST /login   -> { role } one-click sign-in as a demo staff member
 *   POST /guest   -> { path } QR link of a free demo table (customer view)
 *   GET  /reset   -> nightly rebuild (Vercel Cron, Authorization: Bearer CRON_SECRET)
 */

import { Router } from 'express';
import { z } from 'zod';
import { setSessionCookies } from '../../controllers/auth.controller.js';
import { buildLoginResponse } from '../../services/auth.service.js';
import { demoRateLimiter } from '../../middleware/rateLimit.middleware.js';
import { DEMO_ROLE_KEYS, type DemoRoleKey } from './demo.data.js';
import { demoGuestPath, demoLogin, isDemoEnabled, isValidCronRequest, resetDemo } from './demo.service.js';

const router = Router();

const loginSchema = z.object({ role: z.enum(DEMO_ROLE_KEYS as [DemoRoleKey, ...DemoRoleKey[]]) });

router.get('/info', (_req, res) => {
  res.json({ success: true, data: { enabled: isDemoEnabled(), roles: DEMO_ROLE_KEYS } });
});

router.post('/login', demoRateLimiter, async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: { message: 'Choose a demo role' } });
      return;
    }
    const { tokens, user } = await demoLogin(parsed.data.role, {
      userAgent: req.headers['user-agent'],
      ipAddress: req.ip || req.socket.remoteAddress,
    });
    setSessionCookies(res, tokens);
    res.json({ success: true, data: buildLoginResponse(user) });
  } catch (error) {
    next(error);
  }
});

router.post('/guest', demoRateLimiter, async (_req, res, next) => {
  try {
    res.json({ success: true, data: { path: await demoGuestPath() } });
  } catch (error) {
    next(error);
  }
});

// Vercel Cron calls this with GET. Disabled unless CRON_SECRET is set.
router.get('/reset', async (req, res, next) => {
  try {
    if (!isValidCronRequest(req.headers.authorization)) {
      res.status(401).json({ success: false, error: { message: 'Unauthorized' } });
      return;
    }
    if (!isDemoEnabled()) {
      res.json({ success: true, data: { skipped: 'DEMO_ENABLED is not true' } });
      return;
    }
    const result = await resetDemo();
    console.log(`[demo] nightly reset: ${result.orders} sample orders`);
    res.json({ success: true, data: { orders: result.orders } });
  } catch (error) {
    next(error);
  }
});

export default router;
