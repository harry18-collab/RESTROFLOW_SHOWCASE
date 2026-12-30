/**
 * Menu Category Controller - Milestone 13
 * HTTP request handlers for menu category endpoints
 */

import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendCreated, sendNoContent, sendValidationError } from '../../utils/response.js';
import {
  validateCreateCategory,
  validateUpdateCategory,
  validateReorderCategories,
} from './category.validation.js';
import * as categoryService from './category.service.js';

/**
 * GET /api/restaurants/:restaurantId/categories
 * List categories for a restaurant
 */
export async function listCategories(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const result = await categoryService.listCategories(restaurantId, req.query as Record<string, unknown>);

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/restaurants/:restaurantId/categories/:categoryId
 * Get a single category
 */
export async function getCategory(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const categoryId = req.params.categoryId as string;
    const category = await categoryService.getCategoryById(restaurantId, categoryId);

    sendSuccess(res, category);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/restaurants/:restaurantId/categories
 * Create a new category
 */
export async function createCategory(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;

    // Validate input
    const validation = validateCreateCategory(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const category = await categoryService.createCategory(restaurantId, validation.data);

    sendCreated(res, category);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId/categories/:categoryId
 * Update a category
 */
export async function updateCategory(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const categoryId = req.params.categoryId as string;

    // Validate input
    const validation = validateUpdateCategory(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const category = await categoryService.updateCategory(restaurantId, categoryId, validation.data);

    sendSuccess(res, category);
  } catch (error) {
    next(error);
  }
}

/**
 * DELETE /api/restaurants/:restaurantId/categories/:categoryId
 * Deactivate a category
 */
export async function deleteCategory(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const categoryId = req.params.categoryId as string;

    await categoryService.deactivateCategory(restaurantId, categoryId);

    sendNoContent(res);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId/categories/reorder
 * Reorder categories
 */
export async function reorderCategories(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;

    // Validate input
    const validation = validateReorderCategories(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const categories = await categoryService.reorderCategories(restaurantId, validation.data);

    sendSuccess(res, categories);
  } catch (error) {
    next(error);
  }
}
