/**
 * Public Menu Controller - Milestone 13
 * HTTP request handlers for public menu access
 */

import { Request, Response, NextFunction } from 'express';
import { sendSuccess } from '../../utils/response.js';
import * as publicMenuService from './public-menu.service.js';

/**
 * GET /api/public/restaurants/:slug/branches/:branchId/menu
 * Get public menu for a branch (unauthenticated)
 */
export async function getPublicMenu(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const slug = req.params.slug as string;
    const branchId = req.params.branchId as string;

    const menu = await publicMenuService.getPublicMenu(slug, branchId);

    sendSuccess(res, menu);
  } catch (error) {
    next(error);
  }
}
