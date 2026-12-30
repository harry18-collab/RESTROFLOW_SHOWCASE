/**
 * Branch Menu Availability Controller - Milestone 13
 * HTTP request handlers for branch-specific menu availability
 */

import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendValidationError } from '../../utils/response.js';
import { validateSetAvailability, validateBulkAvailability } from './availability.validation.js';
import * as availabilityService from './availability.service.js';

/**
 * GET /api/restaurants/:restaurantId/branches/:branchId/availability
 * Get availability for all menu items at a branch
 */
export async function getBranchAvailability(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;
    const result = await availabilityService.getBranchAvailability(
      restaurantId,
      branchId,
      req.query as Record<string, unknown>
    );

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * PUT /api/restaurants/:restaurantId/branches/:branchId/availability/:itemId
 * Set availability for a single menu item
 */
export async function setItemAvailability(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;
    const itemId = req.params.itemId as string;

    const validation = validateSetAvailability(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const availability = await availabilityService.setItemAvailability(
      restaurantId,
      branchId,
      itemId,
      validation.data
    );

    sendSuccess(res, availability);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId/branches/:branchId/availability/bulk
 * Bulk update availability for multiple items
 */
export async function bulkUpdateAvailability(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;

    const validation = validateBulkAvailability(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const items = await availabilityService.bulkUpdateAvailability(
      restaurantId,
      branchId,
      validation.data
    );

    sendSuccess(res, items);
  } catch (error) {
    next(error);
  }
}
