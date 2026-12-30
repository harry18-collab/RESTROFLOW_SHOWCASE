/**
 * JWT Utilities - Milestone 12
 * Token generation and verification with proper security
 */

import jwt, { SignOptions, VerifyOptions, JwtPayload } from 'jsonwebtoken';
import crypto from 'crypto';
import { AccessTokenPayload, RefreshTokenPayload } from '../types/auth.types.js';

// Will be initialized from environment
let JWT_SECRET: string;
let JWT_ISSUER: string;
let JWT_AUDIENCE: string;
let ACCESS_TOKEN_EXPIRES_IN: string;
let REFRESH_TOKEN_EXPIRES_IN: string;

/**
 * Initialize JWT configuration from environment
 * Must be called at application startup
 */
export function initializeJwtConfig(config: {
  secret: string;
  issuer: string;
  audience: string;
  accessExpiresIn: string;
  refreshExpiresIn: string;
}): void {
  JWT_SECRET = config.secret;
  JWT_ISSUER = config.issuer;
  JWT_AUDIENCE = config.audience;
  ACCESS_TOKEN_EXPIRES_IN = config.accessExpiresIn;
  REFRESH_TOKEN_EXPIRES_IN = config.refreshExpiresIn;
}

/**
 * Generate a cryptographically secure random token ID (jti)
 * Used to ensure every token is unique even if issued in the same second
 */
function generateJti(): string {
  return crypto.randomBytes(16).toString('hex');
}

/**
 * Generate an access token
 * @param payload - User data for token
 * @returns Signed JWT access token
 */
export function generateAccessToken(payload: { sub: string; email: string }): string {
  const options: SignOptions = {
    expiresIn: ACCESS_TOKEN_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    jwtid: generateJti(), // Unique token ID
  };

  return jwt.sign(payload, JWT_SECRET, options);
}

/**
 * Generate a refresh token with session ID and unique jti
 * @param payload - User ID and session ID
 * @returns Signed JWT refresh token
 */
export function generateRefreshToken(payload: { sub: string; sid: string }): string {
  const options: SignOptions = {
    expiresIn: REFRESH_TOKEN_EXPIRES_IN as jwt.SignOptions['expiresIn'],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
    jwtid: generateJti(), // Cryptographically unique token ID - CRITICAL for replay detection
  };

  return jwt.sign(payload, JWT_SECRET, options);
}

/**
 * Verify and decode an access token
 * @param token - JWT token string
 * @returns Decoded payload or null if invalid
 */
export function verifyAccessToken(token: string): AccessTokenPayload | null {
  try {
    const options: VerifyOptions = {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    };

    const decoded = jwt.verify(token, JWT_SECRET, options) as JwtPayload;
    
    if (!decoded.sub || !decoded.email) {
      return null;
    }

    return {
      sub: decoded.sub as string,
      email: decoded.email as string,
      iat: decoded.iat,
      exp: decoded.exp,
      iss: decoded.iss,
      aud: decoded.aud as string,
    };
  } catch {
    return null;
  }
}

/**
 * Verify and decode a refresh token
 * @param token - JWT refresh token string
 * @returns Decoded payload or null if invalid
 */
export function verifyRefreshToken(token: string): RefreshTokenPayload | null {
  try {
    const options: VerifyOptions = {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    };

    const decoded = jwt.verify(token, JWT_SECRET, options) as JwtPayload;
    
    if (!decoded.sub || !decoded.sid) {
      return null;
    }

    return {
      sub: decoded.sub as string,
      sid: decoded.sid as string,
      iat: decoded.iat,
      exp: decoded.exp,
      iss: decoded.iss,
      aud: decoded.aud as string,
    };
  } catch {
    return null;
  }
}

/**
 * Hash a token for secure database storage
 * Uses SHA-256 for consistent, one-way hashing
 * @param token - Raw token to hash
 * @returns SHA-256 hash of the token
 */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Calculate expiration date from duration string
 * @param duration - Duration string (e.g., '15m', '7d')
 * @returns Date object for expiration
 */
export function calculateExpiry(duration: string): Date {
  const match = duration.match(/^(\d+)([smhd])$/);
  if (!match || !match[1] || !match[2]) {
    throw new Error(`Invalid duration format: ${duration}`);
  }

  const value = parseInt(match[1], 10);
  const unit = match[2];

  const now = new Date();
  switch (unit) {
    case 's':
      now.setSeconds(now.getSeconds() + value);
      break;
    case 'm':
      now.setMinutes(now.getMinutes() + value);
      break;
    case 'h':
      now.setHours(now.getHours() + value);
      break;
    case 'd':
      now.setDate(now.getDate() + value);
      break;
  }

  return now;
}

/**
 * Get refresh token expiry duration
 * @returns Configured refresh token expiry string
 */
export function getRefreshTokenExpiry(): string {
  return REFRESH_TOKEN_EXPIRES_IN;
}
