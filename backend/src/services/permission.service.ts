/**
 * Permission Service
 * Resolves user permissions from database-backed RBAC mappings.
 *
 * Authorization is SCOPED: a request for restaurant R (and optionally branch B)
 * only considers the user's active assignments in R (and on B). A role held in
 * another restaurant or branch never grants access here. A RESTAURANT_ADMIN
 * assignment on any branch of R applies to every branch of R.
 */

import { prisma } from '../config/database.js';
import { SystemRole, PermissionResource, PermissionAction } from '@prisma/client';
import {
  Permission,
  BranchAssignment,
  RestaurantMembership,
  AuthenticatedUser,
  AuthPortal,
} from '../types/auth.types.js';

/**
 * System role hierarchy for quick comparisons
 * Higher index = higher privilege
 */
const ROLE_HIERARCHY: SystemRole[] = [
  'KITCHEN_STAFF',
  'WAITER',
  'CASHIER',
  'MANAGER',
  'RESTAURANT_ADMIN',
  'SUPER_ADMIN',
];

/** Roles that use the Admin portal. */
export const ADMIN_ROLES: SystemRole[] = ['RESTAURANT_ADMIN', 'SUPER_ADMIN'];

/** Roles that use the Staff portal and can be assigned by a Restaurant Admin. */
export const STAFF_ROLES: SystemRole[] = ['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF'];

/**
 * Get the highest role from a list of roles
 */
export function getHighestRole(roles: SystemRole[]): SystemRole | null {
  if (roles.length === 0) return null;

  let highest: SystemRole | null = null;
  let highestIndex = -1;

  for (const role of roles) {
    const index = ROLE_HIERARCHY.indexOf(role);
    if (index > highestIndex) {
      highestIndex = index;
      highest = role;
    }
  }

  return highest;
}

/**
 * Check if a role is at least as high as another
 */
export function isRoleAtLeast(userRole: SystemRole, requiredRole: SystemRole): boolean {
  const userIndex = ROLE_HIERARCHY.indexOf(userRole);
  const requiredIndex = ROLE_HIERARCHY.indexOf(requiredRole);
  return userIndex >= requiredIndex;
}

/**
 * Portals derived from roles. Admin roles never imply staff portal access.
 */
export function derivePortals(roles: SystemRole[], isPlatformAdmin = false): AuthPortal[] {
  const portals: AuthPortal[] = [];
  if (roles.some((r) => ADMIN_ROLES.includes(r))) portals.push('admin');
  if (roles.some((r) => STAFF_ROLES.includes(r))) portals.push('staff');
  if (isPlatformAdmin) portals.push('platform');
  return portals;
}

/**
 * Get all restaurant memberships for a user
 */
export async function getUserRestaurants(userId: string): Promise<RestaurantMembership[]> {
  const memberships = await prisma.restaurantUser.findMany({
    where: { userId },
    include: {
      restaurant: {
        select: {
          id: true,
          name: true,
          slug: true,
          deletedAt: true,
          pausedAt: true,
          isDemo: true,
        },
      },
    },
  });

  return memberships
    .filter((m) => m.restaurant.deletedAt === null && m.restaurant.pausedAt === null)
    .map((m) => ({
      restaurantId: m.restaurant.id,
      restaurantName: m.restaurant.name,
      restaurantSlug: m.restaurant.slug,
      isDemo: m.restaurant.isDemo,
    }));
}

/**
 * Get the user's active branch assignments with role information.
 *
 * Staff assignments count only on active, non-deleted branches.
 * Admin assignments count while the restaurant exists, even if the branch they
 * were created on is later paused or deleted, so an admin can never lock
 * themselves out of their own restaurant.
 */
export async function getUserBranchAssignments(userId: string): Promise<BranchAssignment[]> {
  const assignments = await prisma.branchStaffAssignment.findMany({
    where: {
      userId,
      isActive: true,
    },
    include: {
      branch: {
        select: {
          id: true,
          name: true,
          restaurantId: true,
          isActive: true,
          deletedAt: true,
          restaurant: { select: { deletedAt: true, pausedAt: true } },
        },
      },
      role: {
        select: {
          id: true,
          systemRole: true,
        },
      },
    },
  });

  return assignments
    .filter((a) => {
      if (a.branch.restaurant.deletedAt !== null || a.branch.restaurant.pausedAt !== null) return false;
      if (ADMIN_ROLES.includes(a.role.systemRole)) return true;
      return a.branch.isActive && a.branch.deletedAt === null;
    })
    .map((a) => ({
      branchId: a.branch.id,
      branchName: a.branch.name,
      restaurantId: a.branch.restaurantId,
      roleId: a.role.id,
      systemRole: a.role.systemRole,
      isActive: a.isActive,
    }));
}

/**
 * Role -> permission mappings are static RBAC reference data (written only by
 * the seed / bootstrap scripts), so they are cached per server instance for a
 * short time. This saves two database round trips on every authenticated
 * request. Which roles a user holds is still read fresh on every request, so
 * deactivations and role or branch changes take effect immediately.
 */
const ROLE_PERMISSION_CACHE_TTL_MS = 5 * 60 * 1000;
let rolePermissionCache: { loadedAt: number; byRole: Map<string, Permission[]> } | null = null;
let rolePermissionLoad: Promise<Map<string, Permission[]>> | null = null;

async function loadAllRolePermissions(): Promise<Map<string, Permission[]>> {
  if (rolePermissionCache && Date.now() - rolePermissionCache.loadedAt < ROLE_PERMISSION_CACHE_TTL_MS) {
    return rolePermissionCache.byRole;
  }
  if (!rolePermissionLoad) {
    rolePermissionLoad = (async () => {
      // One query for the whole mapping table (~120 rows).
      const rows = await prisma.$queryRaw<Array<{ roleId: string; resource: PermissionResource; action: PermissionAction }>>`
        SELECT rp."roleId" AS "roleId", p."resource"::text AS "resource", p."action"::text AS "action"
        FROM "RolePermission" rp
        JOIN "Permission" p ON p."id" = rp."permissionId"`;
      const byRole = new Map<string, Permission[]>();
      for (const row of rows) {
        const list = byRole.get(row.roleId) ?? [];
        list.push({ resource: row.resource, action: row.action });
        byRole.set(row.roleId, list);
      }
      rolePermissionCache = { loadedAt: Date.now(), byRole };
      return byRole;
    })().finally(() => {
      rolePermissionLoad = null;
    });
  }
  return rolePermissionLoad;
}

/** Drop the cached role -> permission mappings (e.g. after re-seeding RBAC). */
export function clearRolePermissionCache(): void {
  rolePermissionCache = null;
}

/**
 * Load the permissions granted by each of the given roles.
 */
async function getRolePermissions(roleIds: string[]): Promise<Record<string, Permission[]>> {
  const result: Record<string, Permission[]> = {};
  if (roleIds.length === 0) return result;

  const byRole = await loadAllRolePermissions();
  for (const roleId of roleIds) result[roleId] = [...(byRole.get(roleId) ?? [])];
  return result;
}

function unionPermissions(lists: Permission[][]): Permission[] {
  const seen = new Set<string>();
  const out: Permission[] = [];
  for (const list of lists) {
    for (const p of list) {
      const key = `${p.resource}:${p.action}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(p);
      }
    }
  }
  return out;
}

/**
 * Display-only union of permissions across all active assignments.
 */
export async function getUserPermissions(userId: string): Promise<Permission[]> {
  const assignments = await getUserBranchAssignments(userId);
  const roleIds = [...new Set(assignments.map((a) => a.roleId))];
  const byRole = await getRolePermissions(roleIds);
  return unionPermissions(roleIds.map((id) => byRole[id] ?? []));
}

/**
 * Assignments that apply to a request scoped to a restaurant and/or branch.
 */
export function getScopedAssignments(
  user: AuthenticatedUser,
  scope: { restaurantId?: string; branchId?: string }
): BranchAssignment[] {
  const { restaurantId, branchId } = scope;
  return user.branchAssignments.filter((a) => {
    if (!a.isActive) return false;
    if (restaurantId && a.restaurantId !== restaurantId) return false;
    if (branchId && a.branchId !== branchId) {
      // Restaurant admins act on every branch of their restaurant.
      return a.systemRole === 'RESTAURANT_ADMIN' && (!restaurantId || a.restaurantId === restaurantId);
    }
    return true;
  });
}

/**
 * Permissions that apply to a request scoped to a restaurant and/or branch.
 * Without any scope (e.g. GET /api/restaurants) the display union is used.
 */
export function getScopedPermissions(
  user: AuthenticatedUser,
  scope: { restaurantId?: string; branchId?: string }
): Permission[] {
  if (!scope.restaurantId && !scope.branchId) return user.permissions;
  const assignments = getScopedAssignments(user, scope);
  return unionPermissions(assignments.map((a) => user.rolePermissions[a.roleId] ?? []));
}

/**
 * Check if user has a specific permission
 */
export function hasPermission(
  permissions: Permission[],
  resource: PermissionResource,
  action: PermissionAction
): boolean {
  return permissions.some(
    (p) => p.resource === resource && (p.action === action || p.action === 'MANAGE')
  );
}

/**
 * Check if a user may access a restaurant: requires an active assignment there.
 * (A bare RestaurantUser membership without an active assignment is not enough,
 * so deactivated staff lose access immediately.)
 */
export function canAccessRestaurant(user: AuthenticatedUser, restaurantId: string): boolean {
  return user.branchAssignments.some((a) => a.isActive && a.restaurantId === restaurantId);
}

/**
 * Check if a user may access a branch. Returns the branch's restaurantId on
 * success, or null if access is denied or the branch does not exist.
 */
export async function canAccessBranch(
  user: AuthenticatedUser,
  branchId: string
): Promise<string | null> {
  const branch = await prisma.branch.findUnique({
    where: { id: branchId },
    select: { id: true, restaurantId: true, isActive: true, deletedAt: true },
  });
  if (!branch || branch.deletedAt !== null) return null;

  if (isRestaurantAdmin(user, branch.restaurantId)) return branch.restaurantId;

  const assigned = branch.isActive && user.branchAssignments.some(
    (a) => a.isActive && a.branchId === branchId && STAFF_ROLES.includes(a.systemRole)
  );
  return assigned ? branch.restaurantId : null;
}

/**
 * Branch IDs the user may see within a restaurant.
 * Returns null when the user may see every branch (restaurant admin / super admin).
 */
export function getAccessibleBranchIds(user: AuthenticatedUser, restaurantId: string): string[] | null {
  if (isSuperAdmin(user) || isRestaurantAdmin(user, restaurantId)) return null;
  return [
    ...new Set(
      user.branchAssignments
        .filter((a) => a.isActive && a.restaurantId === restaurantId)
        .map((a) => a.branchId)
    ),
  ];
}

/**
 * Get user's role for a specific branch
 */
export async function getUserRoleForBranch(
  userId: string,
  branchId: string
): Promise<SystemRole | null> {
  const assignment = await prisma.branchStaffAssignment.findFirst({
    where: {
      userId,
      branchId,
      isActive: true,
    },
    include: {
      role: {
        select: {
          systemRole: true,
        },
      },
    },
  });

  return assignment?.role.systemRole ?? null;
}

/**
 * Build complete authenticated user context.
 * Loaded from the database on every authenticated request, so deactivations,
 * role and branch changes take effect immediately.
 */
export async function buildAuthenticatedUser(userId: string): Promise<AuthenticatedUser | null> {
  // One round trip for the account, its restaurant memberships and its active
  // assignments (previously ~7 sequential queries), in parallel with the
  // cached role -> permission mappings. Filtering rules are identical to
  // getUserRestaurants() and getUserBranchAssignments().
  const [rows, allRolePermissions] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        id: string;
        email: string;
        name: string;
        isActive: boolean;
        deletedAt: Date | null;
        isPlatformAdmin: boolean;
        restaurants: RestaurantMembership[];
        assignments: Array<{
          branchId: string;
          branchName: string;
          restaurantId: string;
          roleId: string;
          systemRole: SystemRole;
          branchActive: boolean;
          branchDeleted: boolean;
        }>;
      }>
    >`
      SELECT u."id", u."email", u."name", u."isActive", u."deletedAt", u."isPlatformAdmin",
        COALESCE((
          SELECT json_agg(json_build_object(
                   'restaurantId', r."id", 'restaurantName', r."name", 'restaurantSlug', r."slug",
                   'isDemo', r."isDemo")
                   ORDER BY ru."createdAt")
          FROM "RestaurantUser" ru
          JOIN "Restaurant" r ON r."id" = ru."restaurantId"
          WHERE ru."userId" = u."id" AND r."deletedAt" IS NULL AND r."pausedAt" IS NULL
        ), '[]'::json) AS "restaurants",
        COALESCE((
          SELECT json_agg(json_build_object(
                   'branchId', b."id", 'branchName', b."name", 'restaurantId', b."restaurantId",
                   'roleId', ro."id", 'systemRole', ro."systemRole"::text,
                   'branchActive', b."isActive", 'branchDeleted', (b."deletedAt" IS NOT NULL))
                   ORDER BY a."createdAt")
          FROM "BranchStaffAssignment" a
          JOIN "Branch" b ON b."id" = a."branchId"
          JOIN "Restaurant" r2 ON r2."id" = b."restaurantId"
          JOIN "Role" ro ON ro."id" = a."roleId"
          WHERE a."userId" = u."id" AND a."isActive" = true AND r2."deletedAt" IS NULL AND r2."pausedAt" IS NULL
        ), '[]'::json) AS "assignments"
      FROM "User" u
      WHERE u."id" = ${userId}`,
    loadAllRolePermissions(),
  ]);

  const user = rows[0];
  if (!user || !user.isActive || user.deletedAt !== null) {
    return null;
  }

  const restaurants: RestaurantMembership[] = user.restaurants;
  const branchAssignments: BranchAssignment[] = user.assignments
    // Staff assignments count only on active, non-deleted branches; admin
    // assignments always count (see getUserBranchAssignments).
    .filter((a) => ADMIN_ROLES.includes(a.systemRole) || (a.branchActive && !a.branchDeleted))
    .map((a) => ({
      branchId: a.branchId,
      branchName: a.branchName,
      restaurantId: a.restaurantId,
      roleId: a.roleId,
      systemRole: a.systemRole,
      isActive: true,
    }));

  const roleIds = [...new Set(branchAssignments.map((a) => a.roleId))];
  const rolePermissions: Record<string, Permission[]> = {};
  for (const roleId of roleIds) rolePermissions[roleId] = [...(allRolePermissions.get(roleId) ?? [])];
  const permissions = unionPermissions(roleIds.map((id) => rolePermissions[id] ?? []));

  const roles = branchAssignments.map((a) => a.systemRole);

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    isActive: user.isActive,
    restaurants,
    branchAssignments,
    permissions,
    rolePermissions,
    highestRole: getHighestRole(roles),
    portals: derivePortals(roles, user.isPlatformAdmin === true),
    isPlatformAdmin: user.isPlatformAdmin === true,
  };
}

/**
 * Check if user is a SUPER_ADMIN
 */
export function isSuperAdmin(user: AuthenticatedUser): boolean {
  return user.highestRole === 'SUPER_ADMIN';
}

/**
 * Check if user is a RESTAURANT_ADMIN for a specific restaurant
 */
export function isRestaurantAdmin(user: AuthenticatedUser, restaurantId: string): boolean {
  return user.branchAssignments.some(
    (a) => a.isActive && a.restaurantId === restaurantId && a.systemRole === 'RESTAURANT_ADMIN'
  );
}

/**
 * Get all branches a user can access within a restaurant
 */
export function getAccessibleBranches(user: AuthenticatedUser, restaurantId: string): string[] {
  return user.branchAssignments
    .filter((a) => a.restaurantId === restaurantId)
    .map((a) => a.branchId);
}
