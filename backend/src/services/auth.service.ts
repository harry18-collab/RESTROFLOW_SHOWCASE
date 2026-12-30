/**
 * Authentication Service - Milestone 12
 * Handles login, session management, and token operations
 */

import { randomUUID } from 'crypto';
import { prisma } from '../config/database.js';
import { verifyPassword } from '../utils/password.js';
import {
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
  hashToken,
  calculateExpiry,
  getRefreshTokenExpiry,
} from '../utils/jwt.js';
import { buildAuthenticatedUser } from './permission.service.js';
import { AppError } from '../middleware/errorHandler.js';
import {
  AuthenticatedUser,
  TokenPair,
  LoginResponse,
} from '../types/auth.types.js';

/**
 * Generic authentication error message
 * Never reveal whether email exists or password is wrong
 */
const AUTH_ERROR_MESSAGE = 'Invalid email or password';

/**
 * Authenticate user with email and password
 * @param email - Normalized email address
 * @param password - Plain text password
 * @param userAgent - Client user agent (optional)
 * @param ipAddress - Client IP address (optional)
 * @returns Token pair and user data, or null if authentication fails
 */
export async function login(
  email: string,
  password: string,
  userAgent?: string,
  ipAddress?: string
): Promise<{ tokens: TokenPair; user: AuthenticatedUser } | null> {
  // Find user by email
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      passwordHash: true,
      isActive: true,
      deletedAt: true,
    },
  });

  // User not found - return null (generic error)
  if (!user) {
    return null;
  }

  // User is inactive or deleted
  if (!user.isActive || user.deletedAt !== null) {
    return null;
  }

  // Verify password
  const passwordValid = await verifyPassword(user.passwordHash, password);
  if (!passwordValid) {
    return null;
  }

  // Build authenticated user context
  const authenticatedUser = await buildAuthenticatedUser(user.id);
  if (!authenticatedUser) {
    return null;
  }

  // Right password, but the account's only restaurant is paused by RestroFlow.
  if (authenticatedUser.portals.length === 0) {
    const paused = await prisma.restaurantUser.findFirst({
      where: { userId: user.id, restaurant: { pausedAt: { not: null }, deletedAt: null } },
      select: { id: true },
    });
    if (paused) {
      throw new AppError('This restaurant\'s RestroFlow account is paused. Please contact RestroFlow to turn it back on.', 403);
    }
  }

  // Create session and generate tokens
  const tokens = await createSession(user.id, user.email, userAgent, ipAddress);

  return { tokens, user: authenticatedUser };
}

/**
 * Create a new authentication session
 * Uses atomic transaction to ensure no orphaned sessions on failure
 */
export async function createSession(
  userId: string,
  email: string,
  userAgent?: string,
  ipAddress?: string
): Promise<TokenPair> {
  // Generate access token
  const accessToken = generateAccessToken({ sub: userId, email });

  // Calculate expiry for refresh token
  const expiresAt = calculateExpiry(getRefreshTokenExpiry());

  // The session id is chosen here (random, 128 bits) so the refresh token that
  // embeds it can be signed and hashed before the row is written. A single
  // INSERT is atomic, so no transaction or temporary hash is needed
  // (previously BEGIN + INSERT + UPDATE + COMMIT = 4 round trips).
  const sessionId = randomUUID();
  const refreshToken = generateRefreshToken({ sub: userId, sid: sessionId });

  await prisma.authSession.create({
    data: {
      id: sessionId,
      userId,
      tokenHash: hashToken(refreshToken),
      expiresAt,
      userAgent,
      ipAddress,
    },
  });

  return { accessToken, refreshToken, sessionId };
}

/**
 * Refresh authentication tokens
 * Implements token rotation and replay detection
 * @param refreshToken - Current refresh token
 * @param userAgent - Client user agent (optional)
 * @param ipAddress - Client IP address (optional)
 * @returns New token pair or null if refresh fails
 */
export async function refresh(
  refreshToken: string,
  userAgent?: string,
  ipAddress?: string
): Promise<{ tokens: TokenPair; user: AuthenticatedUser } | null> {
  // Verify refresh token signature and extract payload
  const payload = verifyRefreshToken(refreshToken);
  if (!payload) {
    return null;
  }

  const { sub: userId, sid: sessionId } = payload;

  // Look up session by ID
  const session = await prisma.authSession.findUnique({
    where: { id: sessionId },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          isActive: true,
          deletedAt: true,
        },
      },
    },
  });

  // Session not found
  if (!session) {
    return null;
  }

  // Session is revoked
  if (session.revokedAt !== null) {
    // Potential replay attack - session was already revoked
    // Could log this for security monitoring
    return null;
  }

  // Session is expired
  if (session.expiresAt < new Date()) {
    return null;
  }

  // User mismatch (token tampering attempt)
  if (session.userId !== userId) {
    // Revoke the session for security
    await prisma.authSession.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
    return null;
  }

  // User is inactive or deleted
  if (!session.user.isActive || session.user.deletedAt !== null) {
    await prisma.authSession.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
    return null;
  }

  // Verify token hash matches (replay detection)
  const presentedHash = hashToken(refreshToken);
  if (session.tokenHash !== presentedHash) {
    // Token hash mismatch - this is a replay attack!
    // Revoke the session immediately
    await prisma.authSession.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
    return null;
  }

  // Build authenticated user context
  const authenticatedUser = await buildAuthenticatedUser(userId);
  if (!authenticatedUser) {
    return null;
  }

  // Rotate tokens with atomic compare-and-swap
  // Pass the current hash to ensure atomicity
  const newTokens = await rotateSession(
    session.id,
    presentedHash,
    userId,
    session.user.email,
    userAgent,
    ipAddress
  );

  // If rotation failed, another concurrent request won the race
  // The old token is now invalid (hash changed), so return failure
  if (!newTokens) {
    return null;
  }

  return { tokens: newTokens, user: authenticatedUser };
}

/**
 * Rotate session tokens (for refresh) with atomic compare-and-swap
 * 
 * Uses conditional update to prevent race conditions:
 * - Only updates if the current tokenHash matches the expected value
 * - If another request rotated first, the update affects 0 rows
 * 
 * @param sessionId - Session ID to rotate
 * @param currentTokenHash - Expected current token hash (for atomic CAS)
 * @param userId - User ID for token generation
 * @param email - User email for token claims
 * @param userAgent - Client user agent (optional)
 * @param ipAddress - Client IP address (optional)
 * @returns New token pair or null if rotation failed (race condition)
 */
async function rotateSession(
  sessionId: string,
  currentTokenHash: string,
  userId: string,
  email: string,
  userAgent?: string,
  ipAddress?: string
): Promise<TokenPair | null> {
  // Generate new access token
  const accessToken = generateAccessToken({ sub: userId, email });

  // Generate new refresh token with same session ID
  const refreshToken = generateRefreshToken({ sub: userId, sid: sessionId });
  const newTokenHash = hashToken(refreshToken);

  // Calculate new expiry
  const expiresAt = calculateExpiry(getRefreshTokenExpiry());

  // Atomic compare-and-swap: only update if tokenHash matches expected value
  // This prevents race conditions when multiple requests try to rotate simultaneously
  const result = await prisma.authSession.updateMany({
    where: {
      id: sessionId,
      tokenHash: currentTokenHash, // CAS: only update if hash matches
      revokedAt: null, // Extra safety: ensure not already revoked
    },
    data: {
      tokenHash: newTokenHash,
      expiresAt,
      userAgent,
      ipAddress,
      updatedAt: new Date(),
    },
  });

  // If no rows were updated, another request won the race
  if (result.count === 0) {
    return null;
  }

  return {
    accessToken,
    refreshToken,
    sessionId,
  };
}

/**
 * Revoke a session (logout)
 * @param sessionId - Session ID to revoke
 */
export async function revokeSession(sessionId: string): Promise<void> {
  await prisma.authSession.update({
    where: { id: sessionId },
    data: { revokedAt: new Date() },
  });
}

/**
 * Revoke all sessions for a user (force logout everywhere)
 * @param userId - User ID
 */
export async function revokeAllUserSessions(userId: string): Promise<void> {
  await prisma.authSession.updateMany({
    where: {
      userId,
      revokedAt: null,
    },
    data: { revokedAt: new Date() },
  });
}

/**
 * Find session by refresh token
 */
export async function findSessionByToken(refreshToken: string): Promise<{ sessionId: string; userId: string } | null> {
  const payload = verifyRefreshToken(refreshToken);
  if (!payload) {
    return null;
  }

  const session = await prisma.authSession.findUnique({
    where: { id: payload.sid },
    select: {
      id: true,
      userId: true,
      revokedAt: true,
      expiresAt: true,
    },
  });

  if (!session || session.revokedAt !== null || session.expiresAt < new Date()) {
    return null;
  }

  return { sessionId: session.id, userId: session.userId };
}

/**
 * Clean up expired sessions (for maintenance)
 * Should be run periodically via cron job
 */
export async function cleanupExpiredSessions(): Promise<number> {
  const result = await prisma.authSession.deleteMany({
    where: {
      OR: [
        { expiresAt: { lt: new Date() } },
        { revokedAt: { not: null } },
      ],
    },
  });

  return result.count;
}

/**
 * Build login response (safe user data for API response)
 */
export function buildLoginResponse(user: AuthenticatedUser): LoginResponse {
  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      restaurants: user.restaurants,
      branchAssignments: user.branchAssignments.map((a) => ({
        branchId: a.branchId,
        branchName: a.branchName,
        restaurantId: a.restaurantId,
        role: a.systemRole,
      })),
      portals: user.portals,
    },
  };
}

/**
 * Get generic auth error message
 */
export function getAuthErrorMessage(): string {
  return AUTH_ERROR_MESSAGE;
}
