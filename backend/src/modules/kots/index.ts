/**
 * KOT (Kitchen Order Ticket) routes, used by kitchen print stations.
 * Mounted at /api/restaurants/:restaurantId/kots
 *
 *   GET  /pending?branchId=     unprinted tickets (oldest first)       ORDER:READ
 *   POST /:kotId/claim          claim a ticket for printing (once)     ORDER:UPDATE
 *   POST /:kotId/reprint        print another copy (marked DUPLICATE)  ORDER:UPDATE
 *
 * Branch isolation matches the order list: staff only see their branches.
 */

import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { requireAuth, requirePermission, requireRestaurantAccess } from '../../middleware/auth.middleware.js';
import { AppError } from '../../middleware/errorHandler.js';
import { getAccessibleBranchIds } from '../../services/permission.service.js';
import { sendSuccess, sendValidationError } from '../../utils/response.js';
import { claimKot, listPendingKots, reprintKot } from './kot.service.js';

const router = Router({ mergeParams: true });

router.use(requireAuth);
router.use(requireRestaurantAccess);

const cuid = z.string().cuid();

/** Branches this user may see, narrowed to the requested one. */
function branchScope(req: Request, requested?: string): string | string[] | undefined {
  const allowed = getAccessibleBranchIds(req.user!, req.restaurantId!);
  if (allowed === null) return requested;
  if (requested && !allowed.includes(requested)) throw new AppError('Access denied', 403);
  return requested ?? allowed;
}

router.get('/pending', requirePermission('ORDER', 'READ'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const branchId = req.query.branchId;
    if (branchId !== undefined && !cuid.safeParse(branchId).success) {
      return sendValidationError(res, [{ field: 'branchId', message: 'Invalid branch id' }]);
    }
    const kots = await listPendingKots(req.restaurantId!, branchScope(req, branchId as string | undefined));
    res.setHeader('Cache-Control', 'no-store');
    sendSuccess(res, { kots });
  } catch (error) {
    next(error);
  }
});

router.post('/:kotId/claim', requirePermission('ORDER', 'UPDATE'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!cuid.safeParse(req.params.kotId).success) return sendValidationError(res, [{ field: 'kotId', message: 'Invalid ticket id' }]);
    sendSuccess(res, await claimKot(req.restaurantId!, branchScope(req), req.params.kotId as string));
  } catch (error) {
    next(error);
  }
});

router.post('/:kotId/reprint', requirePermission('ORDER', 'UPDATE'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!cuid.safeParse(req.params.kotId).success) return sendValidationError(res, [{ field: 'kotId', message: 'Invalid ticket id' }]);
    sendSuccess(res, { kot: await reprintKot(req.restaurantId!, branchScope(req), req.params.kotId as string) });
  } catch (error) {
    next(error);
  }
});

export { router as kotRoutes };
