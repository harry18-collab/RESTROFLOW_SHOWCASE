/**
 * Table Controller - Milestone 14
 * HTTP request handlers for dining table endpoints
 */

import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendCreated, sendValidationError } from '../../utils/response.js';
import { validateCreateTable, validateUpdateTable } from './table.validation.js';
import * as tableService from './table.service.js';

/**
 * GET /api/restaurants/:restaurantId/branches/:branchId/tables
 * List tables for a branch
 */
export async function listTables(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;
    const result = await tableService.listTables(restaurantId, branchId, req.query as Record<string, unknown>);

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/restaurants/:restaurantId/branches/:branchId/tables/:tableId
 * Get a single table with QR info
 */
export async function getTable(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;
    const tableId = req.params.tableId as string;
    const table = await tableService.getTableById(restaurantId, branchId, tableId);

    sendSuccess(res, table);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/restaurants/:restaurantId/branches/:branchId/tables
 * Create a new table
 */
export async function createTable(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;

    // Validate input
    const validation = validateCreateTable(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const table = await tableService.createTable(restaurantId, branchId, validation.data);

    sendCreated(res, table);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId/branches/:branchId/tables/:tableId
 * Update a table
 */
export async function updateTable(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;
    const tableId = req.params.tableId as string;

    // Validate input
    const validation = validateUpdateTable(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const table = await tableService.updateTable(restaurantId, branchId, tableId, validation.data);

    sendSuccess(res, table);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId/branches/:branchId/tables/:tableId/deactivate
 * Deactivate a table
 */
export async function deactivateTable(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;
    const tableId = req.params.tableId as string;

    const table = await tableService.deactivateTable(restaurantId, branchId, tableId);

    sendSuccess(res, table);
  } catch (error) {
    next(error);
  }
}
