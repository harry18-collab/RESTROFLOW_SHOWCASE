/**
 * Recruiter demo: one-click sign-in to a shared sample restaurant.
 *
 * Turned on with DEMO_ENABLED=true. The demo restaurant is created on first
 * use and rebuilt every night (Vercel Cron -> GET /api/demo/reset with
 * Authorization: Bearer CRON_SECRET) or by the owner from /platform.
 *
 * Inside the demo restaurant, actions that cost money, create real accounts or
 * would break the demo for the next visitor are refused (see demoGuard).
 */

import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../../config/database.js';
import { readSetting } from '../../config/settings.js';
import { AppError } from '../../middleware/errorHandler.js';
import { createSession } from '../../services/auth.service.js';
import { buildAuthenticatedUser } from '../../services/permission.service.js';
import type { AuthenticatedUser, TokenPair } from '../../types/auth.types.js';
import { DEMO_STAFF, type DemoRoleKey } from './demo.data.js';
import { seedDemo, topUpLiveOrders, wipeDemo } from './demo.seed.js';

/** Serialises demo setup, reset and top-ups across all server instances. */
const DEMO_LOCK = 72_271_104;
const TX_OPTIONS = { maxWait: 15_000, timeout: 50_000 };

/** Exact or lowercase name (DEMO_ENABLED / demo_enabled), quotes stripped. */
const setting = (name: string) => readSetting(name);

export function isDemoEnabled(): boolean {
  return setting('DEMO_ENABLED').toLowerCase() === 'true';
}

async function findDemoRestaurant(): Promise<{ id: string; name: string } | null> {
  return prisma.restaurant.findFirst({ where: { isDemo: true, deletedAt: null }, select: { id: true, name: true }, orderBy: { createdAt: 'desc' } });
}

/** Create the demo restaurant if it does not exist yet. Safe to call concurrently. */
export async function ensureDemo(): Promise<string> {
  const existing = await findDemoRestaurant();
  if (existing) return existing.id;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${DEMO_LOCK}::bigint)::text AS locked`;
    const again = await tx.restaurant.findFirst({ where: { isDemo: true, deletedAt: null }, select: { id: true } });
    if (again) return again.id;
    await wipeDemo(tx); // leftovers from a half-finished earlier attempt
    return (await seedDemo(tx)).restaurantId;
  }, TX_OPTIONS);
}

/** Rebuild the demo from scratch (nightly, or by the owner). Signs every demo visitor out. */
export async function resetDemo(): Promise<{ restaurantId: string; orders: number; removed: number }> {
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(${DEMO_LOCK}::bigint)::text AS locked`;
    const removed = await wipeDemo(tx);
    const seeded = await seedDemo(tx);
    return { ...seeded, removed };
  }, TX_OPTIONS);
  demoIds.clear();
  return result;
}

/** Add fresh "happening now" orders when the demo looks idle. Never throws. */
export async function refreshDemoActivity(restaurantId: string): Promise<number> {
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(${DEMO_LOCK}::bigint)::text AS locked`;
      return topUpLiveOrders(tx, restaurantId);
    }, TX_OPTIONS);
  } catch (error) {
    console.error(`[demo] live orders not added: ${error instanceof Error ? error.message.split('\n')[0] : 'unknown error'}`);
    return 0;
  }
}

export async function demoLogin(
  role: DemoRoleKey,
  meta: { userAgent?: string; ipAddress?: string }
): Promise<{ tokens: TokenPair; user: AuthenticatedUser }> {
  if (!isDemoEnabled()) throw new AppError('The live demo is not available right now.', 404);
  const staff = DEMO_STAFF.find((s) => s.key === role);
  if (!staff) throw new AppError('Unknown demo role', 400);
  const restaurantId = await ensureDemo();
  await refreshDemoActivity(restaurantId);
  const user = await prisma.user.findFirst({
    where: { email: staff.email, isActive: true, deletedAt: null, restaurantUsers: { some: { restaurantId } } },
    select: { id: true, email: true },
  });
  if (!user) throw new AppError('The demo is being prepared. Please try again in a minute.', 503);
  const authenticated = await buildAuthenticatedUser(user.id);
  if (!authenticated) throw new AppError('The demo is being prepared. Please try again in a minute.', 503);
  const tokens = await createSession(user.id, user.email, meta.userAgent, meta.ipAddress);
  return { tokens, user: authenticated };
}

/** Customer view: the QR link of a free demo table. */
export async function demoGuestPath(): Promise<string> {
  if (!isDemoEnabled()) throw new AppError('The live demo is not available right now.', 404);
  const restaurantId = await ensureDemo();
  await refreshDemoActivity(restaurantId);
  const codes = await prisma.qRCode.findMany({
    where: { restaurantId, isActive: true, table: { isEnabled: true, branch: { isActive: true, deletedAt: null } } },
    select: { token: true, table: { select: { label: true, orders: { where: { status: { in: ['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED'] } }, select: { id: true } } } } },
    orderBy: { table: { label: 'asc' } },
  });
  const code = codes.find((c) => c.table.orders.length === 0) ?? codes[0];
  if (!code) throw new AppError('The demo is being prepared. Please try again in a minute.', 503);
  return `/qr/${code.token}`;
}

export async function demoStatus(): Promise<{ enabled: boolean; exists: boolean; restaurantName: string | null }> {
  const demo = await findDemoRestaurant();
  return { enabled: isDemoEnabled(), exists: Boolean(demo), restaurantName: demo?.name ?? null };
}

/** Vercel Cron sends "Authorization: Bearer <CRON_SECRET>". Refuses when no secret is set. */
export function isValidCronRequest(authorization: string | undefined): boolean {
  const secret = setting('CRON_SECRET');
  if (secret.length < 16 || !authorization) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(authorization);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

// ============================================================================
// GUARDS
// ============================================================================

const demoIds = new Map<string, { isDemo: boolean; at: number }>();
const DEMO_CACHE_MS = 60_000;

export async function isDemoRestaurant(restaurantId: string | undefined): Promise<boolean> {
  if (!restaurantId) return false;
  const cached = demoIds.get(restaurantId);
  if (cached && Date.now() - cached.at < DEMO_CACHE_MS) return cached.isDemo;
  const row = await prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { isDemo: true } });
  const isDemo = row?.isDemo === true;
  if (demoIds.size > 500) demoIds.clear();
  demoIds.set(restaurantId, { isDemo, at: Date.now() });
  return isDemo;
}

/**
 * Refuse a request in the demo restaurant. `when` narrows it (e.g. only
 * changes, not reads). Uses req.params.restaurantId.
 */
export function demoGuard(message: string, when: (req: Request) => boolean = () => true) {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    try {
      const restaurantId = req.params.restaurantId;
      if (when(req) && (await isDemoRestaurant(typeof restaurantId === 'string' ? restaurantId : undefined))) {
        next(new AppError(message, 403));
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export const isChange = (req: Request) => req.method !== 'GET' && req.method !== 'HEAD';
