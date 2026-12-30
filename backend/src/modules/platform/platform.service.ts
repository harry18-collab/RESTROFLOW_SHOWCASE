/**
 * Platform owner: onboard restaurants.
 *
 * Creating a restaurant sets up, in one transaction: the restaurant, a
 * "Main Branch", the owner's account (no usable password yet), their
 * membership and RESTAURANT_ADMIN role, an audit entry and a 48-hour
 * set-password link. The welcome email is sent after the transaction; if it
 * fails, the restaurant still exists and the email can be resent.
 *
 * The platform owner never gets access to restaurant data (orders, menus...).
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { sendMail, welcomeEmail, MailNotConfiguredError } from '../../services/mail.service.js';
import {
  createPasswordToken,
  INVITE_TTL_HOURS,
  loginUrl,
  passwordLink,
  unusablePasswordHash,
} from '../../services/password-token.service.js';

export interface CreateRestaurantInput {
  restaurantName: string;
  ownerName: string;
  ownerEmail: string;
}

export interface PlatformRestaurantView {
  id: string;
  name: string;
  slug: string;
  createdAt: Date;
  /** When the owner paused this client (no sign-in, no QR orders), or null */
  pausedAt: Date | null;
  owner: { id: string; name: string; email: string; status: 'ACTIVE' | 'INVITE_PENDING' } | null;
}

export interface EmailOutcome {
  emailSent: boolean;
  emailError?: string;
}

const MAIN_BRANCH_NAME = 'Main Branch';

export function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/g, '');
  return base.length >= 3 ? base : `restaurant${base ? `-${base}` : ''}`;
}

async function uniqueSlug(name: string, db: Prisma.TransactionClient): Promise<string> {
  const base = slugify(name);
  for (let n = 1; n < 50; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    const taken = await db.restaurant.findUnique({ where: { slug: candidate }, select: { id: true } });
    if (!taken) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

const restaurantSelect = {
  id: true,
  name: true,
  slug: true,
  createdAt: true,
  pausedAt: true,
  branches: {
    select: {
      staffAssignments: {
        where: { role: { systemRole: 'RESTAURANT_ADMIN' as const } },
        orderBy: { createdAt: 'asc' as const },
        select: {
          createdAt: true,
          user: { select: { id: true, name: true, email: true, passwordSetAt: true, deletedAt: true } },
        },
      },
    },
  },
} satisfies Prisma.RestaurantSelect;

type RestaurantRow = Prisma.RestaurantGetPayload<{ select: typeof restaurantSelect }>;

function ownerOf(row: RestaurantRow) {
  const assignments = row.branches
    .flatMap((b) => b.staffAssignments)
    .filter((a) => a.user.deletedAt === null)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return assignments[0]?.user ?? null;
}

function toView(row: RestaurantRow): PlatformRestaurantView {
  const owner = ownerOf(row);
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    createdAt: row.createdAt,
    pausedAt: row.pausedAt,
    owner: owner
      ? { id: owner.id, name: owner.name, email: owner.email, status: owner.passwordSetAt ? 'ACTIVE' : 'INVITE_PENDING' }
      : null,
  };
}

export async function listRestaurants(): Promise<PlatformRestaurantView[]> {
  const rows = await prisma.restaurant.findMany({
    where: { deletedAt: null, isDemo: false },
    orderBy: { createdAt: 'desc' },
    select: restaurantSelect,
  });
  return rows.map(toView);
}

/**
 * Pause or resume a client restaurant. While paused nobody from it can sign in
 * (open sessions lose access on their next request) and guests cannot order
 * by QR. Nothing is deleted.
 */
export async function setRestaurantPaused(
  restaurantId: string,
  paused: boolean,
  actor: { userId: string; ipAddress?: string; userAgent?: string }
): Promise<PlatformRestaurantView> {
  const existing = await prisma.restaurant.findFirst({ where: { id: restaurantId, deletedAt: null, isDemo: false }, select: { id: true, pausedAt: true } });
  if (!existing) throw new AppError('Restaurant not found', 404);
  if (paused !== (existing.pausedAt !== null)) {
    await prisma.$transaction([
      prisma.restaurant.update({ where: { id: restaurantId }, data: { pausedAt: paused ? new Date() : null } }),
      prisma.auditLog.create({
        data: {
          restaurantId,
          userId: actor.userId,
          action: 'UPDATE',
          resource: 'PLATFORM_RESTAURANT_STATUS',
          resourceId: restaurantId,
          changes: JSON.stringify({ event: paused ? 'restaurant-paused' : 'restaurant-resumed' }),
          ipAddress: actor.ipAddress ?? null,
          userAgent: actor.userAgent?.slice(0, 500) ?? null,
        },
      }),
    ]);
  }
  const row = await prisma.restaurant.findUniqueOrThrow({ where: { id: restaurantId }, select: restaurantSelect });
  return toView(row);
}

async function sendWelcome(owner: { email: string; name: string }, restaurantName: string, token: string): Promise<EmailOutcome> {
  try {
    await sendMail(
      welcomeEmail({
        to: owner.email,
        ownerName: owner.name,
        restaurantName,
        link: passwordLink('INVITE', token),
        loginUrl: loginUrl('admin'),
        hours: INVITE_TTL_HOURS,
      })
    );
    return { emailSent: true };
  } catch (error) {
    if (error instanceof MailNotConfiguredError) {
      return { emailSent: false, emailError: 'Email is not set up on the server yet (SMTP settings). Add them, then press "Resend email".' };
    }
    return { emailSent: false, emailError: error instanceof Error ? error.message : 'The email could not be sent.' };
  }
}

export async function createRestaurant(
  input: CreateRestaurantInput,
  actor: { userId: string; ipAddress?: string; userAgent?: string }
): Promise<{ restaurant: PlatformRestaurantView } & EmailOutcome> {
  const email = input.ownerEmail.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existing) throw new AppError('An account with this email already exists. Use a different email for the owner.', 409);

  const passwordHash = await unusablePasswordHash();
  const adminRole = await prisma.role.findUnique({ where: { systemRole: 'RESTAURANT_ADMIN' }, select: { id: true } });
  if (!adminRole) throw new AppError('Roles are not configured on the server', 500, false);

  let created: { restaurantId: string; token: string };
  try {
    created = await prisma.$transaction(
      async (tx) => {
        const slug = await uniqueSlug(input.restaurantName, tx);
        const restaurant = await tx.restaurant.create({
          data: { name: input.restaurantName.trim(), slug },
          select: { id: true },
        });
        const branch = await tx.branch.create({
          data: { restaurantId: restaurant.id, name: MAIN_BRANCH_NAME, isActive: true },
          select: { id: true },
        });
        const user = await tx.user.create({
          data: { email, name: input.ownerName.trim(), passwordHash, isActive: true, passwordSetAt: null },
          select: { id: true },
        });
        await tx.restaurantUser.create({ data: { restaurantId: restaurant.id, userId: user.id } });
        await tx.branchStaffAssignment.create({
          data: { branchId: branch.id, userId: user.id, roleId: adminRole.id, isActive: true },
        });
        await tx.auditLog.create({
          data: {
            restaurantId: restaurant.id,
            userId: actor.userId,
            action: 'CREATE',
            resource: 'PLATFORM_ONBOARDING',
            resourceId: user.id,
            changes: JSON.stringify({ event: 'restaurant-onboarded', slug, branchId: branch.id, ownerUserId: user.id }),
            ipAddress: actor.ipAddress ?? null,
            userAgent: actor.userAgent?.slice(0, 500) ?? null,
          },
        });
        const token = await createPasswordToken(user.id, 'INVITE', tx);
        return { restaurantId: restaurant.id, token };
      },
      { timeout: 20_000 }
    );
  } catch (error) {
    // Two requests with the same email at once: the unique index decides.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new AppError('An account with this email already exists. Use a different email for the owner.', 409);
    }
    throw error;
  }

  const row = await prisma.restaurant.findUniqueOrThrow({ where: { id: created.restaurantId }, select: restaurantSelect });
  const outcome = await sendWelcome({ email, name: input.ownerName.trim() }, row.name, created.token);
  return { restaurant: toView(row), ...outcome };
}

export async function resendWelcome(restaurantId: string): Promise<{ restaurant: PlatformRestaurantView } & EmailOutcome> {
  const row = await prisma.restaurant.findFirst({ where: { id: restaurantId, deletedAt: null, isDemo: false }, select: restaurantSelect });
  if (!row) throw new AppError('Restaurant not found', 404);
  const owner = ownerOf(row);
  if (!owner) throw new AppError('This restaurant has no owner account', 409);
  if (owner.passwordSetAt) {
    throw new AppError('The owner has already set a password. They can use "Forgot password?" on the login page.', 409);
  }
  const token = await createPasswordToken(owner.id, 'INVITE');
  const outcome = await sendWelcome(owner, row.name, token);
  return { restaurant: toView(row), ...outcome };
}
