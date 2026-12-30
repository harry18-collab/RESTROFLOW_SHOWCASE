/**
 * Rate Limiting Middleware
 *
 * Store selection (decided once per process, at module load):
 *
 * | Environment            | REDIS_URL                | Store / behaviour                                   |
 * |------------------------|--------------------------|-----------------------------------------------------|
 * | production             | valid rediss:// URL      | Shared Redis store (e.g. Upstash)                   |
 * | production             | missing / invalid / non-TLS | MISCONFIGURED: rate-limited routes fail closed (503) |
 * | development            | redis:// or rediss://    | Shared Redis store                                  |
 * | development            | missing                  | Per-process in-memory store (local convenience)     |
 * | test                   | any                      | Limiters skipped (existing test behaviour)          |
 *
 * Failure behaviour: when the Redis store errors or times out, every limiter
 * responds 503 instead of letting the request through. Production never falls
 * back to per-instance memory. The process does not crash: Redis errors are
 * handled, logged without credentials, and the client reconnects automatically.
 *
 * Serverless note (Vercel): one Redis client is created per function instance
 * and reused across warm invocations. Counters live in Redis, so every
 * instance shares the same limits.
 */

import { rateLimit, ipKeyGenerator, RateLimitRequestHandler } from 'express-rate-limit';
import { RedisStore, type RedisReply } from 'rate-limit-redis';
import { Redis } from 'ioredis';
import { NextFunction, Request, RequestHandler, Response } from 'express';

// ============================================================================
// CONFIGURATION
// ============================================================================

const nodeEnv = process.env.NODE_ENV || 'development';
const skipInTestMode = nodeEnv === 'test';

/** Redis connect timeout. Bounds how long a request waits during a cold connection. */
const REDIS_CONNECT_TIMEOUT_MS = 5_000;
/** Per-command timeout. Bounds how long a request waits on a slow or hung Redis. */
const REDIS_COMMAND_TIMEOUT_MS = 3_000;
/** Minimum interval between repeated Redis error log lines. */
const ERROR_LOG_INTERVAL_MS = 30_000;

export type RateLimitStoreKind = 'redis' | 'memory' | 'misconfigured';

interface StoreConfig {
  kind: RateLimitStoreKind;
  redisUrl?: string;
  reason?: string;
}

/**
 * Decide which store to use. Never returns credentials in `reason`.
 */
export function resolveStoreConfig(
  environment: string,
  rawRedisUrl: string | undefined
): StoreConfig {
  const production = environment === 'production';
  const redisUrl = rawRedisUrl?.trim();

  if (!redisUrl) {
    if (production) {
      return {
        kind: 'misconfigured',
        reason: 'REDIS_URL is not set. A shared Redis store is required in production.',
      };
    }
    return { kind: 'memory' };
  }

  let protocol: string;
  try {
    protocol = new URL(redisUrl).protocol;
  } catch {
    return { kind: 'misconfigured', reason: 'REDIS_URL is not a valid URL.' };
  }

  if (protocol !== 'redis:' && protocol !== 'rediss:') {
    return { kind: 'misconfigured', reason: 'REDIS_URL must use the redis:// or rediss:// scheme.' };
  }

  if (production && protocol !== 'rediss:') {
    return {
      kind: 'misconfigured',
      reason: 'REDIS_URL must use rediss:// (TLS) in production.',
    };
  }

  return { kind: 'redis', redisUrl };
}

const storeConfig = resolveStoreConfig(nodeEnv, process.env.REDIS_URL);

// ============================================================================
// SAFE LOGGING
// ============================================================================

/**
 * Strip anything that looks like a connection URL (which can carry a password)
 * before logging.
 */
function sanitizeErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/rediss?:\/\/\S+/gi, '[redis-url]').slice(0, 300);
}

let lastErrorLoggedAt = 0;
function logStoreError(context: string, error: unknown): void {
  const now = Date.now();
  if (now - lastErrorLoggedAt < ERROR_LOG_INTERVAL_MS) return;
  lastErrorLoggedAt = now;
  const code = (error as { code?: string } | null)?.code;
  console.error(
    `[rate-limit] ${context}: ${code ? `${code} ` : ''}${sanitizeErrorMessage(error)}`
  );
}

if (storeConfig.kind === 'misconfigured') {
  console.error(
    `[rate-limit] MISCONFIGURED: ${storeConfig.reason} ` +
      'Rate-limited endpoints will respond 503 until this is fixed.'
  );
} else if (storeConfig.kind === 'memory' && !skipInTestMode) {
  console.warn(
    '[rate-limit] Development mode without REDIS_URL: using per-process in-memory store. ' +
      'This is not used in production.'
  );
}

// ============================================================================
// REDIS CLIENT (one per process / warm serverless instance)
// ============================================================================

const redisClient: Redis | null =
  storeConfig.kind === 'redis' && storeConfig.redisUrl
    ? new Redis(storeConfig.redisUrl, {
        // rediss:// enables TLS automatically (required by Upstash).
        lazyConnect: true,
        connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
        commandTimeout: REDIS_COMMAND_TIMEOUT_MS,
        maxRetriesPerRequest: 1,
        retryStrategy: (times) => Math.min(times * 200, 2_000),
      })
    : null;

redisClient?.on('error', (error) => logStoreError('Redis client error', error));

function createSharedStore(prefix: string): RedisStore | undefined {
  if (!redisClient) return undefined;
  return new RedisStore({
    prefix,
    // rate-limit-redis v6 SendCommandFn: (...args: string[]) => Promise<RedisReply>
    sendCommand: (command: string, ...args: string[]) =>
      redisClient.call(command, ...args) as Promise<RedisReply>,
  });
}

// ============================================================================
// FAIL-CLOSED WRAPPER
// ============================================================================

function respondRateLimiterUnavailable(res: Response): void {
  if (res.headersSent) return;
  res.setHeader('Retry-After', '30');
  res.status(503).json({
    success: false,
    error: {
      message: 'Service temporarily unavailable. Please try again shortly.',
    },
  });
}

/**
 * Wrap an express-rate-limit handler so that:
 * - a misconfigured production store rejects requests (503), and
 * - store errors/timeouts reject requests (503) instead of bypassing limits.
 */
function failClosed(limiter: RateLimitRequestHandler): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (skipInTestMode) {
      next();
      return;
    }

    if (storeConfig.kind === 'misconfigured') {
      respondRateLimiterUnavailable(res);
      return;
    }

    void limiter(req, res, (error?: unknown) => {
      if (error) {
        logStoreError('Rate limit store unavailable, rejecting request', error);
        respondRateLimiterUnavailable(res);
        return;
      }
      next();
    });
  };
}

// ============================================================================
// LIMITERS
// ============================================================================

/**
 * Rate limiter for login endpoint
 * Strict limits to prevent brute force attacks
 */
export const loginRateLimiter: RequestHandler = failClosed(
  rateLimit({
    store: createSharedStore('restroflow:rate-limit:login:'),
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5, // 5 attempts per window
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    skip: () => skipInTestMode,
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        success: false,
        error: {
          message: 'Too many login attempts. Please try again later.',
          retryAfter: 15 * 60,
        },
      });
    },
  })
);

/**
 * Rate limiter for token refresh endpoint
 * More lenient than login since it's automated
 */
export const refreshRateLimiter: RequestHandler = failClosed(
  rateLimit({
    store: createSharedStore('restroflow:rate-limit:refresh:'),
    windowMs: 60 * 1000, // 1 minute
    max: 10, // 10 attempts per minute
    message: {
      success: false,
      error: {
        message: 'Too many refresh attempts. Please try again later.',
      },
    },
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    skip: () => skipInTestMode,
  })
);

/**
 * General API rate limiter
 * Applied to all /api routes except the health check
 */
export const apiRateLimiter: RequestHandler = failClosed(
  rateLimit({
    store: createSharedStore('restroflow:rate-limit:api:'),
    windowMs: 60 * 1000, // 1 minute
    max: 100, // 100 requests per minute
    message: {
      success: false,
      error: {
        message: 'Too many requests. Please slow down.',
      },
    },
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    skip: () => skipInTestMode,
  })
);

/**
 * "Forgot password" emails, per IP. Stops inbox flooding and email-quota abuse.
 */
export const passwordEmailRateLimiter: RequestHandler = failClosed(
  rateLimit({
    store: createSharedStore('restroflow:rate-limit:password-email:'),
    windowMs: 15 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    skip: () => skipInTestMode,
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        success: false,
        error: { message: 'Too many requests. Please wait 15 minutes and try again.' },
      });
    },
  })
);

/**
 * Checking and using set/reset password links, per IP.
 */
export const passwordTokenRateLimiter: RequestHandler = failClosed(
  rateLimit({
    store: createSharedStore('restroflow:rate-limit:password-token:'),
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    skip: () => skipInTestMode,
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        success: false,
        error: { message: 'Too many attempts. Please wait 15 minutes and try again.' },
      });
    },
  })
);

/**
 * One-click demo sign-in and guest links, per IP.
 */
export const demoRateLimiter: RequestHandler = failClosed(
  rateLimit({
    store: createSharedStore('restroflow:rate-limit:demo:'),
    windowMs: 15 * 60 * 1000,
    max: 40,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    skip: () => skipInTestMode,
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        success: false,
        error: { message: 'Too many demo sign-ins from this network. Please wait a few minutes.' },
      });
    },
  })
);

/**
 * Menu photo import (AI vision calls cost money and quota).
 * Keyed by signed-in user; must run after requireAuth.
 */
export const menuImportRateLimiter: RequestHandler = failClosed(
  rateLimit({
    store: createSharedStore('restroflow:rate-limit:menu-import:'),
    windowMs: 60 * 60 * 1000, // 1 hour
    max: 40, // photos per user per hour
    keyGenerator: (req: Request) => req.user?.id ?? `ip:${ipKeyGenerator(req.ip ?? '')}`,
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    skip: () => skipInTestMode,
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        success: false,
        error: { message: 'Too many menu photos were read in the last hour. Please try again later.' },
      });
    },
  })
);

/**
 * Rate limiter for public menu endpoint
 * More generous since it's customer-facing (QR code scanning)
 */
export const publicMenuRateLimiter: RequestHandler = failClosed(
  rateLimit({
    store: createSharedStore('restroflow:rate-limit:public-menu:'),
    windowMs: 60 * 1000, // 1 minute
    max: 60, // 60 requests per minute per IP
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    skip: () => skipInTestMode,
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        success: false,
        error: {
          message: 'Too many requests. Please try again shortly.',
        },
      });
    },
  })
);

/**
 * Rate limiter for public QR code resolution endpoint
 * Protects against abuse and token enumeration
 */
export const publicQRRateLimiter: RequestHandler = failClosed(
  rateLimit({
    store: createSharedStore('restroflow:rate-limit:public-qr:'),
    windowMs: 60 * 1000, // 1 minute
    max: 60, // 60 requests per minute per IP
    standardHeaders: true,
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    skip: () => skipInTestMode,
    handler: (_req: Request, res: Response) => {
      res.status(429).json({
        success: false,
        error: {
          message: 'Too many requests. Please try again shortly.',
        },
      });
    },
  })
);

/**
 * Health check limiter.
 * Deliberately per-instance and in-memory: the health endpoint must stay
 * reachable to report a broken shared store. It returns no tenant data and
 * performs only `SELECT 1` and a Redis PING.
 */
export const healthRateLimiter: RateLimitRequestHandler = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  skip: () => skipInTestMode,
});

// ============================================================================
// STATUS / LIFECYCLE
// ============================================================================

export interface RateLimitStoreStatus {
  store: RateLimitStoreKind;
  status: 'ok' | 'unavailable' | 'misconfigured';
  latencyMs?: number;
}

/**
 * Report shared store health for /api/health. Never includes the URL.
 */
export async function checkRateLimitStore(): Promise<RateLimitStoreStatus> {
  if (storeConfig.kind === 'misconfigured') {
    return { store: 'misconfigured', status: 'misconfigured' };
  }
  if (!redisClient) {
    return { store: 'memory', status: 'ok' };
  }
  const started = Date.now();
  try {
    await redisClient.ping();
    return { store: 'redis', status: 'ok', latencyMs: Date.now() - started };
  } catch (error) {
    logStoreError('Health check PING failed', error);
    return { store: 'redis', status: 'unavailable' };
  }
}

/**
 * Close the Redis connection (tests and graceful shutdown).
 */
export async function closeRateLimitStore(): Promise<void> {
  if (!redisClient) return;
  if (redisClient.status !== 'ready') {
    // Not connected (lazy, connecting or reconnecting): drop without sending QUIT.
    redisClient.disconnect();
    return;
  }
  try {
    await redisClient.quit();
  } catch {
    redisClient.disconnect();
  }
}
