/**
 * Authentication Controller - Milestone 12
 * Handles authentication API endpoints
 */

import { Request, Response, NextFunction } from 'express';
import { env } from '../config/env.js';
import { validateLoginInput } from '../utils/validation.js';
import {
  login,
  refresh,
  revokeSession,
  findSessionByToken,
  buildLoginResponse,
  getAuthErrorMessage,
} from '../services/auth.service.js';
import { AppError } from '../middleware/errorHandler.js';
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from '../middleware/auth.middleware.js';
import { MeResponse } from '../types/auth.types.js';
import { z } from 'zod';
import { checkPasswordToken, requestPasswordReset, setPasswordWithToken } from '../services/password-token.service.js';

const tokenSchema = z.string().min(20).max(200);
const forgotSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254) });
const checkTokenSchema = z.object({ token: tokenSchema });
const setPasswordSchema = z.object({ token: tokenSchema, password: z.string().min(1).max(128) });

function badRequest(res: Response, message: string): void {
  res.status(400).json({ success: false, error: { message } });
}

/**
 * POST /api/auth/forgot-password { email }
 * Always answers the same way so it never reveals which emails exist.
 */
export async function forgotPasswordHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsed = forgotSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(res, 'Enter a valid email address.');
    await requestPasswordReset(parsed.data.email);
    res.status(200).json({
      success: true,
      data: { message: 'If an account exists for that email, we have sent a link to reset the password.' },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/auth/password-token { token }
 * Checks a set/reset link before showing the form. The token travels in the
 * body (never in a URL), so it does not appear in request logs.
 */
export async function checkPasswordTokenHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsed = checkTokenSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(res, 'This link is invalid or has expired. Ask for a new one.');
    res.status(200).json({ success: true, data: await checkPasswordToken(parsed.data.token) });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/auth/set-password { token, password }
 * Sets the password from an invite or reset link and signs out every session.
 */
export async function setPasswordHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsed = setPasswordSchema.safeParse(req.body);
    if (!parsed.success) return badRequest(res, 'This link is invalid or has expired. Ask for a new one.');
    const result = await setPasswordWithToken(parsed.data.token, parsed.data.password, {
      ipAddress: req.ip || req.socket.remoteAddress,
      userAgent: req.headers['user-agent'],
    });
    // This browser's session (if any) was revoked with the others.
    res.clearCookie(ACCESS_TOKEN_COOKIE, { path: '/' });
    res.clearCookie(REFRESH_TOKEN_COOKIE, { path: '/' });
    res.status(200).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}

/**
 * Cookie options for authentication tokens
 */
function getCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite as 'strict' | 'lax' | 'none',
    path: '/',
    domain: env.cookieDomain,
    maxAge,
  };
}

/**
 * Parse duration string to milliseconds
 */
function durationToMs(duration: string): number {
  const match = duration.match(/^(\d+)([smhd])$/);
  if (!match || !match[1] || !match[2]) return 0;

  const value = parseInt(match[1], 10);
  const unit = match[2];

  switch (unit) {
    case 's': return value * 1000;
    case 'm': return value * 60 * 1000;
    case 'h': return value * 60 * 60 * 1000;
    case 'd': return value * 24 * 60 * 60 * 1000;
    default: return 0;
  }
}

/** Set the HTTP-only session cookies (login, refresh, demo sign-in). */
export function setSessionCookies(res: Response, tokens: { accessToken: string; refreshToken: string }): void {
  res.cookie(ACCESS_TOKEN_COOKIE, tokens.accessToken, getCookieOptions(durationToMs(env.jwtExpiresIn)));
  res.cookie(REFRESH_TOKEN_COOKIE, tokens.refreshToken, getCookieOptions(durationToMs(env.jwtRefreshExpiresIn)));
}

/**
 * POST /api/auth/login
 * Authenticate user and issue tokens
 */
export async function loginHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Validate input
    const validation = validateLoginInput(req.body);
    if (!validation.success) {
      res.status(400).json({
        success: false,
        error: {
          message: 'Validation failed',
          details: validation.errors,
        },
      });
      return;
    }

    const { email, password } = validation.data;

    // Get client info for session tracking
    const userAgent = req.headers['user-agent'];
    const ipAddress = req.ip || req.socket.remoteAddress;

    // Attempt login
    const result = await login(email, password, userAgent, ipAddress);

    if (!result) {
      // Generic error message - don't reveal if email exists
      res.status(401).json({
        success: false,
        error: {
          message: getAuthErrorMessage(),
        },
      });
      return;
    }

    const { tokens, user } = result;

    // Set tokens in HTTP-only cookies
    const accessMaxAge = durationToMs(env.jwtExpiresIn);
    const refreshMaxAge = durationToMs(env.jwtRefreshExpiresIn);

    res.cookie(ACCESS_TOKEN_COOKIE, tokens.accessToken, getCookieOptions(accessMaxAge));
    res.cookie(REFRESH_TOKEN_COOKIE, tokens.refreshToken, getCookieOptions(refreshMaxAge));

    // Return safe user data (tokens not in body)
    res.status(200).json({
      success: true,
      data: buildLoginResponse(user),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/auth/refresh
 * Refresh authentication tokens
 */
export async function refreshHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Get refresh token from cookie
    const refreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE];

    if (!refreshToken) {
      throw new AppError('Refresh token required', 401);
    }

    // Get client info
    const userAgent = req.headers['user-agent'];
    const ipAddress = req.ip || req.socket.remoteAddress;

    // Attempt refresh
    const result = await refresh(refreshToken, userAgent, ipAddress);

    if (!result) {
      // Clear cookies on refresh failure
      res.clearCookie(ACCESS_TOKEN_COOKIE, { path: '/' });
      res.clearCookie(REFRESH_TOKEN_COOKIE, { path: '/' });

      throw new AppError('Invalid or expired refresh token', 401);
    }

    const { tokens, user } = result;

    // Set new tokens in cookies
    const accessMaxAge = durationToMs(env.jwtExpiresIn);
    const refreshMaxAge = durationToMs(env.jwtRefreshExpiresIn);

    res.cookie(ACCESS_TOKEN_COOKIE, tokens.accessToken, getCookieOptions(accessMaxAge));
    res.cookie(REFRESH_TOKEN_COOKIE, tokens.refreshToken, getCookieOptions(refreshMaxAge));

    res.status(200).json({
      success: true,
      data: buildLoginResponse(user),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/auth/logout
 * Revoke session and clear cookies
 */
export async function logoutHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Get refresh token to find session
    const refreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE];

    if (refreshToken) {
      // Find and revoke the session
      const sessionInfo = await findSessionByToken(refreshToken);
      if (sessionInfo) {
        await revokeSession(sessionInfo.sessionId);
      }
    }

    // Clear cookies regardless of session revocation
    res.clearCookie(ACCESS_TOKEN_COOKIE, { path: '/' });
    res.clearCookie(REFRESH_TOKEN_COOKIE, { path: '/' });

    res.status(200).json({
      success: true,
      message: 'Logged out successfully',
    });
  } catch (error) {
    // Still clear cookies even on error
    res.clearCookie(ACCESS_TOKEN_COOKIE, { path: '/' });
    res.clearCookie(REFRESH_TOKEN_COOKIE, { path: '/' });
    next(error);
  }
}

/**
 * GET /api/auth/me
 * Get current authenticated user info
 */
export async function meHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401);
    }

    const response: MeResponse = {
      user: {
        id: req.user.id,
        email: req.user.email,
        name: req.user.name,
        restaurants: req.user.restaurants,
        branchAssignments: req.user.branchAssignments.map((a) => ({
          branchId: a.branchId,
          branchName: a.branchName,
          restaurantId: a.restaurantId,
          role: a.systemRole,
          systemRole: a.systemRole,
        })),
        permissions: req.user.permissions,
        portals: req.user.portals,
      },
    };

    res.status(200).json({
      success: true,
      data: response,
    });
  } catch (error) {
    next(error);
  }
}
