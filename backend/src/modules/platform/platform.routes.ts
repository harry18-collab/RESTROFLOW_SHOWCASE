/**
 * Platform owner routes, mounted at /api/platform.
 * Only accounts with User.isPlatformAdmin may use them.
 */

import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.middleware.js';
import { AppError } from '../../middleware/errorHandler.js';
import { isMailConfigured } from '../../services/mail.service.js';
import * as service from './platform.service.js';
import { demoStatus, resetDemo } from '../demo/index.js';

const router = Router();

function requirePlatformAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user?.isPlatformAdmin) {
    next(new AppError('Only the RestroFlow owner can use this page', 403));
    return;
  }
  next();
}

router.use(requireAuth, requirePlatformAdmin);

const createSchema = z.object({
  restaurantName: z.string().trim().min(2, 'Restaurant name must be at least 2 characters').max(120),
  ownerName: z.string().trim().min(1, 'Owner name is required').max(100),
  ownerEmail: z.string().trim().toLowerCase().email('Enter a valid owner email').max(254),
});

/** GET /api/platform/restaurants */
router.get('/restaurants', async (_req, res, next) => {
  try {
    const [restaurants, demo] = await Promise.all([service.listRestaurants(), demoStatus()]);
    res.json({ success: true, data: { restaurants, emailConfigured: isMailConfigured(), demo } });
  } catch (error) {
    next(error);
  }
});

/** POST /api/platform/restaurants/:restaurantId/pause and /resume */
for (const action of ['pause', 'resume'] as const) {
  router.post(`/restaurants/:restaurantId/${action}`, async (req, res, next) => {
    try {
      const restaurant = await service.setRestaurantPaused(req.params.restaurantId!, action === 'pause', {
        userId: req.user!.id,
        ipAddress: req.ip || req.socket.remoteAddress,
        userAgent: req.headers['user-agent'],
      });
      res.json({ success: true, data: { restaurant } });
    } catch (error) {
      next(error);
    }
  });
}

/** POST /api/platform/demo/reset - rebuild the recruiter demo now */
router.post('/demo/reset', async (_req, res, next) => {
  try {
    const result = await resetDemo();
    res.json({ success: true, data: { orders: result.orders, demo: await demoStatus() } });
  } catch (error) {
    next(error);
  }
});

/** POST /api/platform/restaurants { restaurantName, ownerName, ownerEmail } */
router.post('/restaurants', async (req, res, next) => {
  try {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: { message: parsed.error.issues[0]?.message ?? 'Invalid input' } });
      return;
    }
    const result = await service.createRestaurant(parsed.data, {
      userId: req.user!.id,
      ipAddress: req.ip || req.socket.remoteAddress,
      userAgent: req.headers['user-agent'],
    });
    res.status(201).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

/** POST /api/platform/restaurants/:restaurantId/resend-welcome */
router.post('/restaurants/:restaurantId/resend-welcome', async (req, res, next) => {
  try {
    res.json({ success: true, data: await service.resendWelcome(req.params.restaurantId!) });
  } catch (error) {
    next(error);
  }
});

export default router;
