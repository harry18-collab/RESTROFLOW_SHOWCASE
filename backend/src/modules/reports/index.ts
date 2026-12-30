/**
 * Reports Module
 * Mounted at /api/restaurants/:restaurantId/reports
 */

import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth, requirePermission, requireRestaurantAccess } from '../../middleware/auth.middleware.js';
import { sendSuccess, sendValidationError } from '../../utils/response.js';
import { AppError } from '../../middleware/errorHandler.js';
import { getAccessibleBranchIds } from '../../services/permission.service.js';
import { validateDaySummaryQuery, validateManualOrdersQuery, validateSalesReportQuery } from './report.validation.js';
import { getDaySummary, getSalesReport } from './report.service.js';
import { getManualOrders } from './manual-orders.service.js';
import { getOrdersForExport } from './order-export.service.js';

const router = Router({ mergeParams: true });

router.use(requireAuth);
router.use(requireRestaurantAccess);

/**
 * GET /api/restaurants/:restaurantId/reports/sales?from=YYYY-MM-DD&to=YYYY-MM-DD&tz=&branchId=
 * Sales & analytics for a date range. Branch-scoped: staff with REPORT:READ
 * (managers) only see their own branches.
 */
router.get(
  '/sales',
  requirePermission('REPORT', 'READ'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const restaurantId = req.restaurantId!;
      const validation = validateSalesReportQuery(req.query);
      if (!validation.success) return sendValidationError(res, validation.errors);
      const { branchId } = validation.data;

      const allowed = getAccessibleBranchIds(req.user!, restaurantId);
      let branchIds: string[] | null = branchId ? [branchId] : null;
      if (allowed !== null) {
        if (branchId && !allowed.includes(branchId)) throw new AppError('Access denied', 403);
        branchIds = branchId ? [branchId] : allowed;
        if (branchIds.length === 0) throw new AppError('Access denied', 403);
      }

      const report = await getSalesReport(restaurantId, branchIds, validation.data);
      res.setHeader('Cache-Control', 'no-store');
      sendSuccess(res, report);
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/restaurants/:restaurantId/reports/today?tz=&branchId=&date=YYYY-MM-DD
 * Today's sales, cash and online collected, and unpaid — for every staff role
 * that can see orders (ORDER:READ), limited to their own branches.
 */
router.get(
  '/today',
  requirePermission('ORDER', 'READ'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const restaurantId = req.restaurantId!;
      const validation = validateDaySummaryQuery(req.query);
      if (!validation.success) return sendValidationError(res, validation.errors);
      const { branchId, tz } = validation.data;
      const date = validation.data.date ?? localToday(tz);

      const allowed = getAccessibleBranchIds(req.user!, restaurantId);
      let branchIds: string[] | null = branchId ? [branchId] : null;
      if (allowed !== null) {
        if (branchId && !allowed.includes(branchId)) throw new AppError('Access denied', 403);
        branchIds = branchId ? [branchId] : allowed;
        if (branchIds.length === 0) throw new AppError('Access denied', 403);
      }

      res.setHeader('Cache-Control', 'no-store');
      sendSuccess(res, await getDaySummary(restaurantId, branchIds, date, tz));
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/restaurants/:restaurantId/reports/manual-orders?from=&to=&tz=&branchId=&source=ZOMATO|SWIGGY
 * Zomato/Swiggy orders entered by staff: who entered each, when, items,
 * menu value vs platform bill, payment and status. REPORT:READ, branch-scoped.
 */
router.get(
  '/manual-orders',
  requirePermission('REPORT', 'READ'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const restaurantId = req.restaurantId!;
      const validation = validateManualOrdersQuery(req.query);
      if (!validation.success) return sendValidationError(res, validation.errors);
      const { branchId } = validation.data;
      const allowed = getAccessibleBranchIds(req.user!, restaurantId);
      let branchIds: string[] | null = branchId ? [branchId] : null;
      if (allowed !== null) {
        if (branchId && !allowed.includes(branchId)) throw new AppError('Access denied', 403);
        branchIds = branchId ? [branchId] : allowed;
        if (branchIds.length === 0) throw new AppError('Access denied', 403);
      }
      res.setHeader('Cache-Control', 'no-store');
      sendSuccess(res, await getManualOrders(restaurantId, branchIds, validation.data));
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/restaurants/:restaurantId/reports/orders?from=&to=&tz=&branchId=
 * Every order in the range with items and payment, for the Excel export.
 */
router.get(
  '/orders',
  requirePermission('REPORT', 'READ'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const restaurantId = req.restaurantId!;
      const validation = validateSalesReportQuery(req.query);
      if (!validation.success) return sendValidationError(res, validation.errors);
      const { branchId } = validation.data;
      const allowed = getAccessibleBranchIds(req.user!, restaurantId);
      let branchIds: string[] | null = branchId ? [branchId] : null;
      if (allowed !== null) {
        if (branchId && !allowed.includes(branchId)) throw new AppError('Access denied', 403);
        branchIds = branchId ? [branchId] : allowed;
        if (branchIds.length === 0) throw new AppError('Access denied', 403);
      }
      res.setHeader('Cache-Control', 'no-store');
      sendSuccess(res, await getOrdersForExport(restaurantId, branchIds, validation.data));
    } catch (error) {
      next(error);
    }
  }
);

/** Calendar day (YYYY-MM-DD) right now in a time zone. */
function localToday(tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export { router as reportRoutes };
