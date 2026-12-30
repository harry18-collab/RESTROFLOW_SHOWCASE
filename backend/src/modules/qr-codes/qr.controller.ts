/**
 * QR Code Controller - Milestone 14
 * HTTP request handlers for QR code endpoints
 */

import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendCreated, sendValidationError } from '../../utils/response.js';
import { validateGenerateQR, validateRegenerateQR } from './qr.validation.js';
import * as qrService from './qr.service.js';

/**
 * GET /api/restaurants/:restaurantId/branches/:branchId/qr-codes
 * List QR codes for a branch
 */
export async function listQRCodes(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;
    const result = await qrService.listQRCodes(restaurantId, branchId, req.query as Record<string, unknown>);

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/restaurants/:restaurantId/branches/:branchId/qr-codes/:qrCodeId
 * Get a single QR code
 */
export async function getQRCode(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;
    const qrCodeId = req.params.qrCodeId as string;
    const qrCode = await qrService.getQRCodeById(restaurantId, branchId, qrCodeId);

    sendSuccess(res, qrCode);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/restaurants/:restaurantId/branches/:branchId/qr-codes
 * Generate a new QR code for a table
 */
export async function generateQRCode(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;

    // Validate input
    const validation = validateGenerateQR(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const result = await qrService.generateQRCode(restaurantId, branchId, validation.data);

    sendCreated(res, result);
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/restaurants/:restaurantId/branches/:branchId/tables/:tableId/qr-codes/regenerate
 * Regenerate QR code for a table (deactivates old, creates new)
 */
export async function regenerateQRCode(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;
    const tableId = req.params.tableId as string;

    // Validate input (optional body)
    const validation = validateRegenerateQR(req.body || {});
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const result = await qrService.regenerateQRCode(restaurantId, branchId, tableId, validation.data);

    sendCreated(res, result);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId/branches/:branchId/qr-codes/:qrCodeId/deactivate
 * Deactivate a QR code
 */
export async function deactivateQRCode(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const restaurantId = req.restaurantId!;
    const branchId = req.params.branchId as string;
    const qrCodeId = req.params.qrCodeId as string;

    const qrCode = await qrService.deactivateQRCode(restaurantId, branchId, qrCodeId);

    sendSuccess(res, qrCode);
  } catch (error) {
    next(error);
  }
}
