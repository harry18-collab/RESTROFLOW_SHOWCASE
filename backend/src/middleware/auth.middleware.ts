/**
 * Authentication Middleware - Milestone 12
 * Reusable middleware for authentication and authorization
 */

import { Request, Response, NextFunction } from 'express';
import { PermissionResource, PermissionAction, SystemRole } from '@prisma/client';
import { verifyAccessToken } from '../utils/jwt.js';
import {
  buildAuthenticatedUser,
  hasPermission,
  getScopedPermissions,
  canAccessRestaurant,
  canAccessBranch,
  isRoleAtLeast,
  isSuperAdmin,
  isRestaurantAdmin,
} from '../services/permission.service.js';
import { AppError } from './errorHandler.js';

/**
 * Cookie names for authentication tokens
 */
export const ACCESS_TOKEN_COOKIE = 'access_token';
export const REFRESH_TOKEN_COOKIE = 'refresh_token';

/**
 * Extract access token from request
 * Checks cookie first, then Authorization header as fallback
 */
function extractAccessToken(req: Request): string | null {
  // Check cookie first (preferred for browser clients)
  const cookieToken = req.cookies?.[ACCESS_TOKEN_COOKIE];
  if (cookieToken) {
    return cookieToken;
  }

  // Fallback to Authorization header (for API clients)
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.substring(7);
  }

  return null;
}

/**
 * Require authentication middleware
 * Verifies access token and attaches user context to request
 */
export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractAccessToken(req);

    if (!token) {
      throw new AppError('Authentication required', 401);
    }

    // Verify token
    const payload = verifyAccessToken(token);
    if (!payload) {
      throw new AppError('Invalid or expired token', 401);
    }

    // Build authenticated user context from database
    const user = await buildAuthenticatedUser(payload.sub);
    if (!user) {
      throw new AppError('User not found or inactive', 401);
    }

    // Attach user to request
    req.user = user;

    next();
  } catch (error) {
    if (error instanceof AppError) {
      next(error);
    } else {
      next(new AppError('Authentication failed', 401));
    }
  }
}

/**
 * Optional authentication middleware
 * Attaches user context if token is present, but doesn't require it
 */
export async function optionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractAccessToken(req);

    if (token) {
      const payload = verifyAccessToken(token);
      if (payload) {
        const user = await buildAuthenticatedUser(payload.sub);
        if (user) {
          req.user = user;
        }
      }
    }

    next();
  } catch {
    // Ignore errors for optional auth
    next();
  }
}

/**
 * Require specific permission middleware factory
 * @param resource - Resource to check permission for
 * @param action - Action to check permission for
 */
export function requirePermission(resource: PermissionResource, action: PermissionAction) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new AppError('Authentication required', 401);
      }

      // SUPER_ADMIN has all permissions
      if (isSuperAdmin(req.user)) {
        return next();
      }

      // Permissions are scoped to the restaurant/branch of this request, so a
      // role held in another restaurant or branch never applies here.
      const paramRestaurant = req.params.restaurantId;
      const paramBranch = req.params.branchId;
      const scope = {
        restaurantId: req.restaurantId ?? (typeof paramRestaurant === 'string' ? paramRestaurant : undefined),
        branchId: req.branchId ?? (typeof paramBranch === 'string' ? paramBranch : undefined),
      };

      if (!hasPermission(getScopedPermissions(req.user, scope), resource, action)) {
        throw new AppError('Insufficient permissions', 403);
      }

      next();
    } catch (error) {
      if (error instanceof AppError) {
        next(error);
      } else {
        next(new AppError('Authorization failed', 403));
      }
    }
  };
}

/**
 * Require specific role middleware factory
 * @param roles - Allowed roles (user must have at least one)
 */
export function requireRole(...roles: SystemRole[]) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new AppError('Authentication required', 401);
      }

      // Check if user has any of the required roles
      const userRoles = req.user.branchAssignments.map((a) => a.systemRole);
      const hasRequiredRole = roles.some((role) => userRoles.includes(role));

      if (!hasRequiredRole) {
        throw new AppError('Insufficient role privileges', 403);
      }

      next();
    } catch (error) {
      if (error instanceof AppError) {
        next(error);
      } else {
        next(new AppError('Authorization failed', 403));
      }
    }
  };
}

/**
 * Require minimum role level middleware factory
 * @param minRole - Minimum required role in hierarchy
 */
export function requireMinRole(minRole: SystemRole) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new AppError('Authentication required', 401);
      }

      if (!req.user.highestRole) {
        throw new AppError('No role assigned', 403);
      }

      if (!isRoleAtLeast(req.user.highestRole, minRole)) {
        throw new AppError('Insufficient role privileges', 403);
      }

      next();
    } catch (error) {
      if (error instanceof AppError) {
        next(error);
      } else {
        next(new AppError('Authorization failed', 403));
      }
    }
  };
}

/**
 * Require restaurant access middleware
 * Validates that user can access the restaurant specified in params
 * Sets req.restaurantId on success
 */
export async function requireRestaurantAccess(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401);
    }

    // Get restaurant ID from route params or query
    const restaurantIdParam = req.params.restaurantId || req.query.restaurantId;
    const restaurantId = Array.isArray(restaurantIdParam) ? restaurantIdParam[0] : restaurantIdParam;

    if (!restaurantId || typeof restaurantId !== 'string') {
      throw new AppError('Restaurant ID required', 400);
    }

    // SUPER_ADMIN can access any restaurant
    if (isSuperAdmin(req.user)) {
      req.restaurantId = restaurantId;
      return next();
    }

    // Requires an active assignment in this restaurant
    const hasAccess = canAccessRestaurant(req.user, restaurantId);

    if (!hasAccess) {
      // Don't reveal if restaurant exists - return generic 403
      throw new AppError('Access denied', 403);
    }

    req.restaurantId = restaurantId;
    next();
  } catch (error) {
    if (error instanceof AppError) {
      next(error);
    } else {
      next(new AppError('Authorization failed', 403));
    }
  }
}

/**
 * Require branch access middleware
 * Validates that user can access the branch specified in params
 * Sets req.branchId and req.restaurantId on success
 */
export async function requireBranchAccess(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401);
    }

    // Get branch ID from route params
    const branchIdParam = req.params.branchId || req.query.branchId;
    const branchId = Array.isArray(branchIdParam) ? branchIdParam[0] : branchIdParam;

    if (!branchId || typeof branchId !== 'string') {
      throw new AppError('Branch ID required', 400);
    }

    const routeRestaurantParam = req.params.restaurantId;
    const routeRestaurantId = typeof routeRestaurantParam === 'string' ? routeRestaurantParam : undefined;

    // SUPER_ADMIN can access any branch
    if (isSuperAdmin(req.user)) {
      req.branchId = branchId;
      if (routeRestaurantId) req.restaurantId = routeRestaurantId;
      return next();
    }

    // Staff: active assignment on this branch. Restaurant admin: any branch
    // of their restaurant. Returns the branch's restaurant, or null.
    const branchRestaurantId = await canAccessBranch(req.user, branchId);

    // The branch must also belong to the restaurant named in the URL.
    if (!branchRestaurantId || (routeRestaurantId && routeRestaurantId !== branchRestaurantId)) {
      // Don't reveal if branch exists - return generic 403
      throw new AppError('Access denied', 403);
    }

    req.branchId = branchId;
    req.restaurantId = branchRestaurantId;

    next();
  } catch (error) {
    if (error instanceof AppError) {
      next(error);
    } else {
      next(new AppError('Authorization failed', 403));
    }
  }
}

/**
 * Require restaurant admin access middleware
 * User must be RESTAURANT_ADMIN for the specified restaurant
 */
export async function requireRestaurantAdminAccess(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401);
    }

    const restaurantIdParam = req.params.restaurantId || req.query.restaurantId;
    const restaurantId = Array.isArray(restaurantIdParam) ? restaurantIdParam[0] : restaurantIdParam;

    if (!restaurantId || typeof restaurantId !== 'string') {
      throw new AppError('Restaurant ID required', 400);
    }

    // SUPER_ADMIN can access any restaurant as admin
    if (isSuperAdmin(req.user)) {
      req.restaurantId = restaurantId;
      return next();
    }

    // Check if user is RESTAURANT_ADMIN for this restaurant
    if (!isRestaurantAdmin(req.user, restaurantId)) {
      throw new AppError('Restaurant admin access required', 403);
    }

    req.restaurantId = restaurantId;
    next();
  } catch (error) {
    if (error instanceof AppError) {
      next(error);
    } else {
      next(new AppError('Authorization failed', 403));
    }
  }
}
