/**
 * Staff Service
 * Restaurant-Admin-managed staff accounts using the existing User,
 * RestaurantUser and BranchStaffAssignment models.
 *
 * Rules:
 * - Only MANAGER, CASHIER, WAITER and KITCHEN_STAFF can be assigned.
 * - An existing email is rejected with 409; existing accounts are never linked
 *   or overwritten.
 * - An admin cannot modify themselves, another admin, or an account that also
 *   belongs to a different restaurant.
 * - Deactivation and password resets revoke every active session.
 */

import { Prisma, SystemRole } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { hashPassword } from '../../utils/password.js';
import { validatePassword, STAFF_MIN_PASSWORD_LENGTH } from '../../utils/password-policy.js';
import { revokeAllUserSessions } from '../../services/auth.service.js';
import { ADMIN_ROLES } from '../../services/permission.service.js';
import type { CreateStaffInput, UpdateStaffInput, ResetPasswordInput } from './staff.validation.js';

export interface StaffActor {
  userId: string;
  ipAddress?: string;
  userAgent?: string;
}

export interface StaffAssignmentView {
  assignmentId: string;
  branchId: string;
  branchName: string;
  role: SystemRole;
  isActive: boolean;
}

export interface StaffMemberView {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  role: SystemRole | null;
  branchId: string | null;
  branchName: string | null;
  assignments: StaffAssignmentView[];
  isAdmin: boolean;
  isSelf: boolean;
  createdAt: Date;
}

const assignmentInclude = {
  branch: { select: { id: true, name: true, restaurantId: true } },
  role: { select: { id: true, systemRole: true } },
} satisfies Prisma.BranchStaffAssignmentInclude;

type AssignmentRow = Prisma.BranchStaffAssignmentGetPayload<{ include: typeof assignmentInclude }>;

function toView(
  user: { id: string; name: string; email: string; isActive: boolean; createdAt: Date },
  assignments: AssignmentRow[],
  actorId: string
): StaffMemberView {
  const views: StaffAssignmentView[] = assignments.map((a) => ({
    assignmentId: a.id,
    branchId: a.branch.id,
    branchName: a.branch.name,
    role: a.role.systemRole,
    isActive: a.isActive,
  }));
  // Primary assignment: active first, then most recent.
  const primary = views.find((v) => v.isActive) ?? views[0] ?? null;
  const hasActive = views.some((v) => v.isActive);

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    // Active only when the account is enabled AND has an active assignment here.
    isActive: user.isActive && hasActive,
    role: primary?.role ?? null,
    branchId: primary?.branchId ?? null,
    branchName: primary?.branchName ?? null,
    assignments: views,
    isAdmin: views.some((v) => ADMIN_ROLES.includes(v.role)),
    isSelf: user.id === actorId,
    createdAt: user.createdAt,
  };
}

async function writeAudit(
  tx: Prisma.TransactionClient,
  restaurantId: string,
  actor: StaffActor,
  action: 'CREATE' | 'UPDATE',
  targetUserId: string,
  changes: Record<string, unknown>
): Promise<void> {
  await tx.auditLog.create({
    data: {
      restaurantId,
      userId: actor.userId,
      action,
      resource: 'STAFF',
      resourceId: targetUserId,
      changes: JSON.stringify(changes),
      ipAddress: actor.ipAddress ?? null,
      userAgent: actor.userAgent?.slice(0, 500) ?? null,
    },
  });
}

/** Branch must belong to the restaurant and be active and not deleted. */
async function requireAssignableBranch(restaurantId: string, branchId: string) {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, restaurantId, deletedAt: null },
    select: { id: true, name: true, isActive: true },
  });
  if (!branch) throw new AppError('Branch not found in this restaurant', 400);
  if (!branch.isActive) throw new AppError('Branch is inactive', 400);
  return branch;
}

async function requireRole(systemRole: SystemRole) {
  const role = await prisma.role.findUnique({ where: { systemRole }, select: { id: true } });
  if (!role) throw new AppError('Role is not configured', 500, false);
  return role;
}

function assertPasswordPolicy(password: string, email: string): void {
  const errors = validatePassword(password, email, STAFF_MIN_PASSWORD_LENGTH);
  if (errors.length > 0) {
    throw new AppError(`Password does not meet policy: ${errors.join('; ')}`, 400);
  }
}

/**
 * Load a user the actor may manage in this restaurant, applying the target
 * guards. Unknown users and users outside the restaurant return 404.
 */
async function loadManageableTarget(restaurantId: string, actorId: string, userId: string) {
  const user = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null, restaurantUsers: { some: { restaurantId } } },
    select: {
      id: true,
      name: true,
      email: true,
      isActive: true,
      createdAt: true,
      restaurantUsers: { select: { restaurantId: true } },
      staffAssignments: { include: assignmentInclude, orderBy: { createdAt: 'asc' } },
    },
  });
  if (!user) throw new AppError('Staff member not found', 404);

  if (user.id === actorId) {
    throw new AppError('You cannot change your own account from staff management', 403);
  }
  if (user.staffAssignments.some((a) => ADMIN_ROLES.includes(a.role.systemRole))) {
    throw new AppError('Admin accounts cannot be managed here', 403);
  }
  const otherRestaurant =
    user.restaurantUsers.some((m) => m.restaurantId !== restaurantId) ||
    user.staffAssignments.some((a) => a.branch.restaurantId !== restaurantId);
  if (otherRestaurant) {
    throw new AppError('This account also belongs to another restaurant and cannot be managed here', 403);
  }

  return user;
}

export async function listStaff(restaurantId: string, actorId: string): Promise<StaffMemberView[]> {
  const users = await prisma.user.findMany({
    where: { deletedAt: null, restaurantUsers: { some: { restaurantId } } },
    select: {
      id: true,
      name: true,
      email: true,
      isActive: true,
      createdAt: true,
      staffAssignments: {
        where: { branch: { restaurantId } },
        include: assignmentInclude,
        orderBy: { createdAt: 'asc' },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  return users.map((u) => toView(u, u.staffAssignments, actorId));
}

export async function createStaff(
  restaurantId: string,
  actor: StaffActor,
  input: CreateStaffInput
): Promise<StaffMemberView> {
  assertPasswordPolicy(input.password, input.email);
  await requireAssignableBranch(restaurantId, input.branchId);
  const role = await requireRole(input.role);

  const existing = await prisma.user.findUnique({ where: { email: input.email }, select: { id: true } });
  if (existing) throw new AppError('An account with this email already exists', 409);

  const passwordHash = await hashPassword(input.password);

  try {
    const userId = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.email,
          name: input.name,
          passwordHash,
          isActive: true,
          restaurantUsers: { create: { restaurantId } },
          staffAssignments: { create: { branchId: input.branchId, roleId: role.id, isActive: true } },
        },
        select: { id: true },
      });
      await writeAudit(tx, restaurantId, actor, 'CREATE', user.id, {
        event: 'staff.created',
        email: input.email,
        role: input.role,
        branchId: input.branchId,
      });
      return user.id;
    });

    return getStaffMember(restaurantId, actor.userId, userId);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new AppError('An account with this email already exists', 409);
    }
    throw error;
  }
}

export async function getStaffMember(
  restaurantId: string,
  actorId: string,
  userId: string
): Promise<StaffMemberView> {
  const user = await prisma.user.findFirst({
    where: { id: userId, deletedAt: null, restaurantUsers: { some: { restaurantId } } },
    select: {
      id: true,
      name: true,
      email: true,
      isActive: true,
      createdAt: true,
      staffAssignments: {
        where: { branch: { restaurantId } },
        include: assignmentInclude,
        orderBy: { createdAt: 'asc' },
      },
    },
  });
  if (!user) throw new AppError('Staff member not found', 404);
  return toView(user, user.staffAssignments, actorId);
}

export async function updateStaff(
  restaurantId: string,
  actor: StaffActor,
  userId: string,
  input: UpdateStaffInput
): Promise<StaffMemberView> {
  const target = await loadManageableTarget(restaurantId, actor.userId, userId);
  const current = target.staffAssignments.find((a) => a.isActive) ?? target.staffAssignments[0] ?? null;

  const nextBranchId = input.branchId ?? current?.branch.id;
  const nextRole = input.role ?? current?.role.systemRole;
  if (!nextBranchId || !nextRole) {
    throw new AppError('Both role and branchId are required for a member without an assignment', 400);
  }

  if (input.branchId && input.branchId !== current?.branch.id) {
    await requireAssignableBranch(restaurantId, input.branchId);
  }
  const role = input.role ? await requireRole(input.role) : null;

  await prisma.$transaction(async (tx) => {
    if (input.name !== undefined && input.name !== target.name) {
      await tx.user.update({ where: { id: userId }, data: { name: input.name } });
    }

    if (current) {
      // Keep a single assignment per member in this restaurant. Remove extras
      // first so the (branchId, userId, roleId) unique key cannot collide.
      const extra = target.staffAssignments.filter((a) => a.id !== current.id).map((a) => a.id);
      if (extra.length > 0) {
        await tx.branchStaffAssignment.deleteMany({ where: { id: { in: extra } } });
      }
      const data: Prisma.BranchStaffAssignmentUncheckedUpdateInput = {};
      if (input.branchId && input.branchId !== current.branch.id) data.branchId = input.branchId;
      if (role && role.id !== current.role.id) data.roleId = role.id;
      if (Object.keys(data).length > 0) {
        await tx.branchStaffAssignment.update({ where: { id: current.id }, data });
      }
    } else {
      const roleId = role?.id ?? (await requireRole(nextRole)).id;
      await tx.branchStaffAssignment.create({
        data: { userId, branchId: nextBranchId, roleId, isActive: target.isActive },
      });
    }

    await writeAudit(tx, restaurantId, actor, 'UPDATE', userId, {
      event: 'staff.updated',
      before: { name: target.name, role: current?.role.systemRole ?? null, branchId: current?.branch.id ?? null },
      after: { name: input.name ?? target.name, role: nextRole, branchId: nextBranchId },
    });
  });

  return getStaffMember(restaurantId, actor.userId, userId);
}

export async function deactivateStaff(
  restaurantId: string,
  actor: StaffActor,
  userId: string
): Promise<StaffMemberView> {
  await loadManageableTarget(restaurantId, actor.userId, userId);

  await prisma.$transaction(async (tx) => {
    await tx.branchStaffAssignment.updateMany({
      where: { userId, branch: { restaurantId } },
      data: { isActive: false },
    });
    const remaining = await tx.branchStaffAssignment.count({ where: { userId, isActive: true } });
    if (remaining === 0) {
      await tx.user.update({ where: { id: userId }, data: { isActive: false } });
    }
    await writeAudit(tx, restaurantId, actor, 'UPDATE', userId, { event: 'staff.deactivated' });
  });

  // Every refresh token stops working; access tokens fail on the next request
  // because the user context is rebuilt from the database.
  await revokeAllUserSessions(userId);

  return getStaffMember(restaurantId, actor.userId, userId);
}

export async function reactivateStaff(
  restaurantId: string,
  actor: StaffActor,
  userId: string
): Promise<StaffMemberView> {
  const target = await loadManageableTarget(restaurantId, actor.userId, userId);
  const current = target.staffAssignments[0];
  if (!current) {
    throw new AppError('Assign a role and branch before reactivating', 400);
  }
  await requireAssignableBranch(restaurantId, current.branch.id);

  await prisma.$transaction(async (tx) => {
    await tx.branchStaffAssignment.updateMany({
      where: { userId, branch: { restaurantId } },
      data: { isActive: true },
    });
    await tx.user.update({ where: { id: userId }, data: { isActive: true } });
    await writeAudit(tx, restaurantId, actor, 'UPDATE', userId, { event: 'staff.reactivated' });
  });

  return getStaffMember(restaurantId, actor.userId, userId);
}

export async function resetStaffPassword(
  restaurantId: string,
  actor: StaffActor,
  userId: string,
  input: ResetPasswordInput
): Promise<void> {
  const target = await loadManageableTarget(restaurantId, actor.userId, userId);
  assertPasswordPolicy(input.password, target.email);

  const passwordHash = await hashPassword(input.password);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash } });
    await writeAudit(tx, restaurantId, actor, 'UPDATE', userId, { event: 'staff.password_reset' });
  });

  await revokeAllUserSessions(userId);
}
