/**
 * One-time password links: welcome / set-password invites (48 h) and
 * forgot-password resets (30 min).
 *
 * - The raw token (256 random bits) only exists in the emailed link. The
 *   database stores its SHA-256 hash.
 * - Links are single use. Creating a new link of the same kind cancels older ones.
 * - Using a link sets the password, cancels every other open link for the
 *   account and signs the account out everywhere.
 * - The link puts the token in the URL fragment (#token=...), which browsers
 *   never send to any server or in Referer headers.
 */

import crypto from 'node:crypto';
import { Prisma, PasswordTokenPurpose } from '@prisma/client';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { AppError } from '../middleware/errorHandler.js';
import { hashPassword } from '../utils/password.js';
import { validatePassword, MIN_PASSWORD_LENGTH, STAFF_MIN_PASSWORD_LENGTH } from '../utils/password-policy.js';
import { revokeAllUserSessions } from './auth.service.js';
import { resetEmail, sendMail } from './mail.service.js';

export const INVITE_TTL_HOURS = 48;
export const RESET_TTL_MINUTES = 30;
/** Ignore repeated "forgot password" requests for the same account within this window. */
const RESET_REQUEST_COOLDOWN_MS = 60_000;

const INVALID_LINK = 'This link is invalid or has expired. Ask for a new one.';

type Db = Prisma.TransactionClient | typeof prisma;

function hash(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function frontendBase(): string {
  return env.frontendUrl.replace(/\/+$/, '');
}

export function loginUrl(portal: 'admin' | 'staff' | 'platform'): string {
  return `${frontendBase()}/${portal}/login`;
}

export function passwordLink(purpose: PasswordTokenPurpose, token: string): string {
  const page = purpose === 'INVITE' ? 'set-password' : 'reset-password';
  return `${frontendBase()}/${page}#token=${token}`;
}

/** Create a link token for a user, cancelling older open links of the same kind. */
export async function createPasswordToken(userId: string, purpose: PasswordTokenPurpose, db: Db = prisma): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  const ttlMs = purpose === 'INVITE' ? INVITE_TTL_HOURS * 3_600_000 : RESET_TTL_MINUTES * 60_000;
  await db.passwordToken.updateMany({ where: { userId, purpose, usedAt: null }, data: { usedAt: now } });
  await db.passwordToken.create({
    data: { userId, purpose, tokenHash: hash(token), expiresAt: new Date(now.getTime() + ttlMs) },
  });
  return token;
}

/** An unusable password hash for accounts that have not chosen a password yet. */
export async function unusablePasswordHash(): Promise<string> {
  return hashPassword(crypto.randomBytes(32).toString('base64url'));
}

interface TokenUser {
  id: string;
  email: string;
  name: string;
  isPlatformAdmin: boolean;
}

async function findOpenToken(token: string) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const row = await prisma.passwordToken.findUnique({
    where: { tokenHash: hash(token) },
    include: { user: { select: { id: true, email: true, name: true, isActive: true, deletedAt: true, isPlatformAdmin: true } } },
  });
  if (!row || row.usedAt || row.expiresAt <= new Date()) return null;
  if (!row.user.isActive || row.user.deletedAt) return null;
  return row;
}

/** Which login page this account uses (platform owner, restaurant admin or staff). */
async function loginPortalFor(user: TokenUser): Promise<'admin' | 'staff' | 'platform'> {
  if (user.isPlatformAdmin) return 'platform';
  const roles = await prisma.branchStaffAssignment.findMany({
    where: { userId: user.id, isActive: true },
    select: { role: { select: { systemRole: true } } },
  });
  const systemRoles = roles.map((r) => r.role.systemRole);
  if (systemRoles.some((r) => r === 'RESTAURANT_ADMIN' || r === 'SUPER_ADMIN')) return 'admin';
  if (systemRoles.length > 0) return 'staff';
  return 'admin';
}

function minLengthFor(user: TokenUser): number {
  return user.isPlatformAdmin ? MIN_PASSWORD_LENGTH : STAFF_MIN_PASSWORD_LENGTH;
}

export interface PasswordTokenInfo {
  purpose: PasswordTokenPurpose;
  email: string;
  name: string;
  minLength: number;
  loginPath: string;
}

/** Look up an open link (for the set/reset page). Throws 400 when invalid. */
export async function checkPasswordToken(token: string): Promise<PasswordTokenInfo> {
  const row = await findOpenToken(token);
  if (!row) throw new AppError(INVALID_LINK, 400);
  const portal = await loginPortalFor(row.user);
  return {
    purpose: row.purpose,
    email: row.user.email,
    name: row.user.name,
    minLength: minLengthFor(row.user),
    loginPath: `/${portal}/login`,
  };
}

/** Use a link to set the password. Returns where the user should sign in. */
export async function setPasswordWithToken(
  token: string,
  password: string,
  meta: { ipAddress?: string; userAgent?: string } = {}
): Promise<{ loginPath: string; email: string }> {
  const row = await findOpenToken(token);
  if (!row) throw new AppError(INVALID_LINK, 400);

  const problems = validatePassword(password, row.user.email, minLengthFor(row.user));
  if (problems.length > 0) throw new AppError(`Password does not meet policy: ${problems.join('; ')}`, 400);
  const passwordHash = await hashPassword(password);

  await prisma.$transaction(async (tx) => {
    const now = new Date();
    // Atomic claim: a link can only be used once, even with two tabs racing.
    const claimed = await tx.passwordToken.updateMany({
      where: { id: row.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) throw new AppError(INVALID_LINK, 400);
    await tx.user.update({ where: { id: row.userId }, data: { passwordHash, passwordSetAt: now } });
    // Any other open link (old invite, older reset) stops working.
    await tx.passwordToken.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: now } });
    // Audit rows belong to a restaurant; the platform owner has none.
    const membership = await tx.restaurantUser.findFirst({ where: { userId: row.userId }, select: { restaurantId: true } });
    if (membership) await tx.auditLog.create({
      data: {
        restaurantId: membership.restaurantId,
        userId: row.userId,
        action: 'UPDATE',
        resource: 'USER_PASSWORD',
        resourceId: row.userId,
        changes: JSON.stringify({ event: row.purpose === 'INVITE' ? 'password-set-from-invite' : 'password-reset-from-email' }),
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent?.slice(0, 500) ?? null,
      },
    });
  });
  await revokeAllUserSessions(row.userId);

  const portal = await loginPortalFor(row.user);
  return { loginPath: `/${portal}/login`, email: row.user.email };
}

/**
 * Forgot password. Always resolves the same way whether or not the email
 * exists, so the response never reveals which emails are registered.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  const normalized = email.trim().toLowerCase();
  const user = await prisma.user.findUnique({
    where: { email: normalized },
    select: { id: true, email: true, name: true, isActive: true, deletedAt: true, isPlatformAdmin: true },
  });
  if (!user || !user.isActive || user.deletedAt) return;
  // Demo logins have example.com addresses and sign in with one click.
  const demo = await prisma.restaurantUser.findFirst({ where: { userId: user.id, restaurant: { isDemo: true } }, select: { id: true } });
  if (demo) return;
  // Only restaurant admins and the RestroFlow owner reset by email. Staff
  // passwords are reset by their restaurant admin (Staff page).
  if (!user.isPlatformAdmin) {
    const admin = await prisma.branchStaffAssignment.findFirst({
      where: { userId: user.id, isActive: true, role: { systemRole: { in: ['RESTAURANT_ADMIN', 'SUPER_ADMIN'] } } },
      select: { id: true },
    });
    if (!admin) return;
  }

  const recent = await prisma.passwordToken.findFirst({
    where: { userId: user.id, purpose: 'RESET', createdAt: { gt: new Date(Date.now() - RESET_REQUEST_COOLDOWN_MS) } },
    select: { id: true },
  });
  if (recent) return;

  const token = await createPasswordToken(user.id, 'RESET');
  try {
    await sendMail(resetEmail({ to: user.email, name: user.name, link: passwordLink('RESET', token), minutes: RESET_TTL_MINUTES }));
  } catch (error) {
    // Do not reveal the failure to the requester (it would confirm the email exists).
    console.error(`[password-reset] email not sent: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}
