/**
 * Public QR Controller - Milestone 14
 * HTTP request handlers for public QR code resolution
 */

import { Request, Response, NextFunction } from 'express';
import { sendSuccess } from '../../utils/response.js';
import * as publicQRService from './public-qr.service.js';

/**
 * GET /api/public/qr/:token
 * Resolve a QR token to restaurant, branch, and table information
 * 
 * This is a PUBLIC endpoint - no authentication required
 * Rate limited to prevent abuse
 */
export async function resolveQRToken(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = req.params.token as string;

    const result = await publicQRService.resolveQRToken(token);

    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
}
