/**
 * Menu photo import routes.
 * Mounted at /api/restaurants/:restaurantId/menu-import (requires MENU:CREATE).
 *
 *   GET  /status   -> { enabled } whether an AI provider is configured
 *   POST /extract  -> { items: DraftMenuItem[] } read ONE photo; saves nothing
 *   POST /commit   -> save the dishes the admin approved
 */

import express, { Router, Request, Response, NextFunction } from 'express';
import { requireAuth, requirePermission, requireRestaurantAccess } from '../../middleware/auth.middleware.js';
import { menuImportRateLimiter } from '../../middleware/rateLimit.middleware.js';
import { sendSuccess, sendCreated, sendValidationError } from '../../utils/response.js';
import { validateCommit, validateExtract } from './menu-import.validation.js';
import { extractMenuItemsFromImage, menuAiProvider } from './menu-import.ai.js';
import { commitImport, toDraftItems } from './menu-import.service.js';
import { demoGuard } from '../demo/index.js';

const router = Router({ mergeParams: true });

router.use(requireAuth);
router.use(requireRestaurantAccess);
router.use(requirePermission('MENU', 'CREATE'));
// Each photo is a paid AI call, and the demo is open to anyone.
router.use(demoGuard('Reading menu photos uses a paid AI service, so it is turned off in the live demo. Add dishes by hand instead.'));

router.get('/status', (_req: Request, res: Response) => {
  sendSuccess(res, { enabled: menuAiProvider() !== null });
});

// Photos are larger than the app-wide 100 kB JSON limit (and stay under Vercel's 4.5 MB body limit).
router.post(
  '/extract',
  express.json({ limit: '4.2mb' }),
  menuImportRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const validation = validateExtract(req.body);
      if (!validation.success) return sendValidationError(res, validation.errors);
      const raw = await extractMenuItemsFromImage(validation.data.image);
      const items = await toDraftItems(req.restaurantId!, raw);
      sendSuccess(res, { items });
    } catch (error) {
      next(error);
    }
  }
);

router.post(
  '/commit',
  express.json({ limit: '1mb' }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const validation = validateCommit(req.body);
      if (!validation.success) return sendValidationError(res, validation.errors);
      const result = await commitImport(req.restaurantId!, validation.data);
      sendCreated(res, result);
    } catch (error) {
      next(error);
    }
  }
);

export { router as menuImportRoutes };
