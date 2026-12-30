/**
 * Staff Controller
 * HTTP handlers for Restaurant-Admin-managed staff accounts.
 */

import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendCreated, sendValidationError } from '../../utils/response.js';
import { validateCreateStaff, validateUpdateStaff, validateResetPassword } from './staff.validation.js';
import * as staffService from './staff.service.js';

function actorOf(req: Request): staffService.StaffActor {
  return {
    userId: req.user!.id,
    ipAddress: req.ip,
    userAgent: req.get('user-agent') ?? undefined,
  };
}

export async function listStaff(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const staff = await staffService.listStaff(req.restaurantId!, req.user!.id);
    sendSuccess(res, staff);
  } catch (error) {
    next(error);
  }
}

export async function createStaff(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const validation = validateCreateStaff(req.body);
    if (!validation.success) return sendValidationError(res, validation.errors);

    const member = await staffService.createStaff(req.restaurantId!, actorOf(req), validation.data);
    sendCreated(res, member);
  } catch (error) {
    next(error);
  }
}

export async function updateStaff(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const validation = validateUpdateStaff(req.body);
    if (!validation.success) return sendValidationError(res, validation.errors);

    const member = await staffService.updateStaff(
      req.restaurantId!,
      actorOf(req),
      req.params.userId as string,
      validation.data
    );
    sendSuccess(res, member);
  } catch (error) {
    next(error);
  }
}

export async function deactivateStaff(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const member = await staffService.deactivateStaff(req.restaurantId!, actorOf(req), req.params.userId as string);
    sendSuccess(res, member);
  } catch (error) {
    next(error);
  }
}

export async function reactivateStaff(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const member = await staffService.reactivateStaff(req.restaurantId!, actorOf(req), req.params.userId as string);
    sendSuccess(res, member);
  } catch (error) {
    next(error);
  }
}

export async function resetStaffPassword(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const validation = validateResetPassword(req.body);
    if (!validation.success) return sendValidationError(res, validation.errors);

    await staffService.resetStaffPassword(
      req.restaurantId!,
      actorOf(req),
      req.params.userId as string,
      validation.data
    );
    sendSuccess(res, { message: 'Password reset. All sessions for this account were signed out.' });
  } catch (error) {
    next(error);
  }
}
