/**
 * Branch Controller - Milestone 13
 * HTTP request handlers for branch endpoints
 */

import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendCreated, sendNoContent, sendValidationError } from '../../utils/response.js';
import { validateCreateBranch, validateUpdateBranch } from './branch.validation.js';
import * as branchService from './branch.service.js';
import { getAccessibleBranchIds } from '../../services/permission.service.js';
import { AppError } from '../../middleware/errorHandler.js';

/**
 * GET /api/restaurants/:restaurantId/branches
 * List branches for a restaurant
 */
export async function listBranches(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const result = await branchService.listBranches(
      restaurantId,
      req.query as Record<string, unknown>,
      getAccessibleBranchIds(req.user!, restaurantId)
    );

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/restaurants/:restaurantId/branches/:branchId
 * Get a single branch
 */
export async function getBranch(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;
    const allowed = getAccessibleBranchIds(req.user!, restaurantId);
    if (allowed !== null && !allowed.includes(branchId)) {
      throw new AppError('Branch not found', 404);
    }
    const branch = await branchService.getBranchById(restaurantId, branchId);

    sendSuccess(res, branch);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/restaurants/:restaurantId/branches
 * Create a new branch
 */
export async function createBranch(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;

    // Validate input
    const validation = validateCreateBranch(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const branch = await branchService.createBranch(restaurantId, validation.data);

    sendCreated(res, branch);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId/branches/:branchId
 * Update a branch
 */
export async function updateBranch(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;

    // Validate input
    const validation = validateUpdateBranch(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const branch = await branchService.updateBranch(restaurantId, branchId, validation.data);

    sendSuccess(res, branch);
  } catch (error) {
    next(error);
  }
}

/**
 * DELETE /api/restaurants/:restaurantId/branches/:branchId
 * Soft delete a branch
 */
export async function deleteBranch(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;

    await branchService.deleteBranch(restaurantId, branchId);

    sendNoContent(res);
  } catch (error) {
    next(error);
  }
}
