/**
 * Menu Item Controller - Milestone 13
 * HTTP request handlers for menu item endpoints
 */

import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendCreated, sendNoContent, sendValidationError } from '../../utils/response.js';
import { validateCreateMenuItem, validateUpdateMenuItem } from './item.validation.js';
import * as itemService from './item.service.js';

/**
 * GET /api/restaurants/:restaurantId/items
 * List menu items for a restaurant
 */
export async function listMenuItems(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const result = await itemService.listMenuItems(restaurantId, req.query as Record<string, unknown>);

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/restaurants/:restaurantId/items/:itemId
 * Get a single menu item
 */
export async function getMenuItem(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const itemId = req.params.itemId as string;
    const item = await itemService.getMenuItemById(restaurantId, itemId);

    sendSuccess(res, item);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/restaurants/:restaurantId/items
 * Create a new menu item
 */
export async function createMenuItem(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;

    // Validate input
    const validation = validateCreateMenuItem(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const item = await itemService.createMenuItem(restaurantId, validation.data);

    sendCreated(res, item);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId/items/:itemId
 * Update a menu item
 */
export async function updateMenuItem(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const itemId = req.params.itemId as string;

    // Validate input
    const validation = validateUpdateMenuItem(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const item = await itemService.updateMenuItem(restaurantId, itemId, validation.data);

    sendSuccess(res, item);
  } catch (error) {
    next(error);
  }
}

/**
 * DELETE /api/restaurants/:restaurantId/items/:itemId
 * Soft delete a menu item
 */
export async function deleteMenuItem(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const itemId = req.params.itemId as string;

    await itemService.deleteMenuItem(restaurantId, itemId);

    sendNoContent(res);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId/items/:itemId/activate
 * Activate a menu item
 */
export async function activateMenuItem(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const itemId = req.params.itemId as string;
    const item = await itemService.activateMenuItem(restaurantId, itemId);

    sendSuccess(res, item);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId/items/:itemId/deactivate
 * Deactivate a menu item
 */
export async function deactivateMenuItem(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const itemId = req.params.itemId as string;
    const item = await itemService.deactivateMenuItem(restaurantId, itemId);

    sendSuccess(res, item);
  } catch (error) {
    next(error);
  }
}
