/**
 * Authentication Types - Milestone 12
 * Type definitions for authentication and authorization
 */

import { SystemRole, PermissionResource, PermissionAction } from '@prisma/client';

/**
 * JWT Access Token Payload
 * Short-lived token for API authentication
 */
export interface AccessTokenPayload {
  sub: string;        // User ID
  email: string;
  iat?: number;       // Issued at
  exp?: number;       // Expiration
  iss?: string;       // Issuer
  aud?: string;       // Audience
}

/**
 * JWT Refresh Token Payload
 * Contains session ID for database lookup and replay detection
 */
export interface RefreshTokenPayload {
  sub: string;        // User ID
  sid: string;        // Session ID (AuthSession.id)
  iat?: number;
  exp?: number;
  iss?: string;
  aud?: string;
}

/**
 * Permission tuple for authorization checks
 */
export interface Permission {
  resource: PermissionResource;
  action: PermissionAction;
}

/**
 * Branch assignment with role information
 */
export interface BranchAssignment {
  branchId: string;
  branchName: string;
  restaurantId: string;
  roleId: string;
  systemRole: SystemRole;
  isActive: boolean;
}

/**
 * Restaurant membership for multi-tenancy
 */
export interface RestaurantMembership {
  restaurantId: string;
  restaurantName: string;
  restaurantSlug: string;
  /** The shared recruiter demo (some settings are locked there) */
  isDemo: boolean;
}

/**
 * Authenticated user context attached to Express Request
 */
export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  isActive: boolean;
  
  // Restaurant memberships (for multi-tenancy)
  restaurants: RestaurantMembership[];
  
  // Branch assignments with roles (for RBAC)
  branchAssignments: BranchAssignment[];
  
  // Aggregated permissions from all roles
  permissions: Permission[];
  
  // Highest system role (for quick checks)
  highestRole: SystemRole | null;
  // Permissions granted by each role the user holds, keyed by roleId.
  // Authorization uses getScopedPermissions() for the requested
  // restaurant/branch; `permissions` above is a display-only union.
  rolePermissions: Record<string, Permission[]>;
  // Portals this user may use, derived from their roles
  portals: AuthPortal[];
  // RestroFlow owner (onboards restaurants). Grants no restaurant data access.
  isPlatformAdmin: boolean;
}

/**
 * Portal a user may sign in to.
 * - admin: RESTAURANT_ADMIN / SUPER_ADMIN
 * - staff: MANAGER / CASHIER / WAITER / KITCHEN_STAFF
 * - platform: the RestroFlow owner (User.isPlatformAdmin)
 * An admin role never grants the staff portal by itself.
 */
export type AuthPortal = 'admin' | 'staff' | 'platform';

/**
 * Login request input
 */
export interface LoginInput {
  email: string;
  password: string;
}

/**
 * Login response (safe user data)
 */
export interface LoginResponse {
  user: {
    id: string;
    email: string;
    name: string;
    restaurants: RestaurantMembership[];
    branchAssignments: Array<{
      branchId: string;
      branchName: string;
      restaurantId: string;
      role: string;
    }>;
    portals: AuthPortal[];
  };
  // Tokens are set via HTTP-only cookies, not returned in body
}

/**
 * Current user response (/api/auth/me)
 */
export interface MeResponse {
  user: {
    id: string;
    email: string;
    name: string;
    restaurants: RestaurantMembership[];
    branchAssignments: Array<{
      branchId: string;
      branchName: string;
      restaurantId: string;
      role: string;
      systemRole: SystemRole;
    }>;
    permissions: Permission[];
    portals: AuthPortal[];
  };
}

/**
 * Token pair for internal use (never expose refresh token in responses)
 */
export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
}

/**
 * Session information for token rotation
 */
export interface SessionInfo {
  sessionId: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
}
