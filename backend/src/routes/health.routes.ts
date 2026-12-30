import { Router, Request, Response } from 'express';
import { prisma } from '../config/database.js';
import {
  checkRateLimitStore,
  healthRateLimiter,
  type RateLimitStoreStatus,
} from '../middleware/rateLimit.middleware.js';

const router = Router();

interface HealthCheckResponse {
  success: boolean;
  timestamp: string;
  uptime: number;
  environment: string;
  database: {
    status: 'connected' | 'disconnected';
    latency?: number;
  };
  rateLimit: RateLimitStoreStatus;
}

/**
 * GET /api/health
 * Reports database connectivity and shared rate-limit store status.
 * Mounted before the general API limiter so it stays reachable when the
 * shared store is down; it has its own small per-instance limiter.
 */
router.get('/health', healthRateLimiter, async (_req: Request, res: Response) => {
  const startTime = Date.now();
  let databaseStatus: 'connected' | 'disconnected' = 'disconnected';
  let databaseLatency: number | undefined;

  try {
    await prisma.$queryRaw`SELECT 1`;
    databaseStatus = 'connected';
    databaseLatency = Date.now() - startTime;
  } catch (error) {
    const firstLine =
      error instanceof Error
        ? error.message.split('\n').map((line) => line.trim()).find(Boolean)
        : undefined;
    console.error(
      'Database health check failed:',
      (firstLine ?? 'unknown error').replace(/postgres(ql)?:\/\/\S+/gi, '[database-url]').slice(0, 300)
    );
  }

  const rateLimit = await checkRateLimitStore();
  const healthy = databaseStatus === 'connected' && rateLimit.status === 'ok';

  const response: HealthCheckResponse = {
    success: healthy,
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: process.env.NODE_ENV || 'development',
    database: {
      status: databaseStatus,
      ...(databaseLatency !== undefined && { latency: databaseLatency }),
    },
    rateLimit,
  };

  res.status(healthy ? 200 : 503).json(response);
});

export default router;
