/**
 * Modifier Controller - Milestone 13
 * HTTP request handlers for modifier endpoints
 */

import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendCreated, sendNoContent, sendValidationError } from '../../utils/response.js';
import {
  validateCreateModifierGroup,
  validateUpdateModifierGroup,
  validateCreateModifierOption,
  validateUpdateModifierOption,
} from './modifier.validation.js';
import * as modifierService from './modifier.service.js';

// ============ Modifier Groups ============

/**
 * GET /api/restaurants/:restaurantId/modifier-groups
 * List modifier groups
 */
export async function listModifierGroups(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const result = await modifierService.listModifierGroups(restaurantId, req.query as Record<string, unknown>);

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/restaurants/:restaurantId/modifier-groups/:groupId
 * Get a single modifier group with options
 */
export async function getModifierGroup(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const groupId = req.params.groupId as string;
    const group = await modifierService.getModifierGroupById(restaurantId, groupId);

    sendSuccess(res, group);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/restaurants/:restaurantId/modifier-groups
 * Create a new modifier group
 */
export async function createModifierGroup(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;

    const validation = validateCreateModifierGroup(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const group = await modifierService.createModifierGroup(restaurantId, validation.data);

    sendCreated(res, group);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId/modifier-groups/:groupId
 * Update a modifier group
 */
export async function updateModifierGroup(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const groupId = req.params.groupId as string;

    const validation = validateUpdateModifierGroup(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const group = await modifierService.updateModifierGroup(restaurantId, groupId, validation.data);

    sendSuccess(res, group);
  } catch (error) {
    next(error);
  }
}

/**
 * DELETE /api/restaurants/:restaurantId/modifier-groups/:groupId
 * Delete a modifier group
 */
export async function deleteModifierGroup(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const groupId = req.params.groupId as string;

    await modifierService.deleteModifierGroup(restaurantId, groupId);

    sendNoContent(res);
  } catch (error) {
    next(error);
  }
}

// ============ Modifier Options ============

/**
 * POST /api/restaurants/:restaurantId/modifier-groups/:groupId/options
 * Add an option to a modifier group
 */
export async function createModifierOption(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const groupId = req.params.groupId as string;

    const validation = validateCreateModifierOption(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const option = await modifierService.createModifierOption(restaurantId, groupId, validation.data);

    sendCreated(res, option);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId/modifier-groups/:groupId/options/:optionId
 * Update a modifier option
 */
export async function updateModifierOption(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const groupId = req.params.groupId as string;
    const optionId = req.params.optionId as string;

    const validation = validateUpdateModifierOption(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const option = await modifierService.updateModifierOption(restaurantId, groupId, optionId, validation.data);

    sendSuccess(res, option);
  } catch (error) {
    next(error);
  }
}

/**
 * DELETE /api/restaurants/:restaurantId/modifier-groups/:groupId/options/:optionId
 * Delete a modifier option
 */
export async function deleteModifierOption(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const groupId = req.params.groupId as string;
    const optionId = req.params.optionId as string;

    await modifierService.deleteModifierOption(restaurantId, groupId, optionId);

    sendNoContent(res);
  } catch (error) {
    next(error);
  }
}

// ============ Menu Item Modifiers ============

/**
 * GET /api/restaurants/:restaurantId/items/:itemId/modifier-groups
 * Get modifier groups attached to a menu item
 */
export async function getMenuItemModifiers(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const itemId = req.params.itemId as string;
    const groups = await modifierService.getMenuItemModifiers(restaurantId, itemId);

    sendSuccess(res, groups);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/restaurants/:restaurantId/items/:itemId/modifier-groups
 * Attach a modifier group to a menu item
 */
export async function attachModifierToItem(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const itemId = req.params.itemId as string;
    const { modifierGroupId } = req.body;

    if (!modifierGroupId || typeof modifierGroupId !== 'string') {
      return sendValidationError(res, [{ field: 'modifierGroupId', message: 'Modifier group ID is required' }]);
    }

    const groups = await modifierService.attachModifierToItem(restaurantId, itemId, modifierGroupId);

    sendCreated(res, groups);
  } catch (error) {
    next(error);
  }
}

/**
 * DELETE /api/restaurants/:restaurantId/items/:itemId/modifier-groups/:groupId
 * Detach a modifier group from a menu item
 */
export async function detachModifierFromItem(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const itemId = req.params.itemId as string;
    const groupId = req.params.groupId as string;

    await modifierService.detachModifierFromItem(restaurantId, itemId, groupId);

    sendNoContent(res);
  } catch (error) {
    next(error);
  }
}
