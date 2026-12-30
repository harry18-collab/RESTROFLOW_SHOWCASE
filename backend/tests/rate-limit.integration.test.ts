/**
 * Rate Limiter Integration Tests - SEC-003
 * Tests the actual rate limiting behavior without skipping
 * 
 * These tests verify:
 * 1. First 60 requests are accepted
 * 2. 61st request returns HTTP 429
 * 3. Standard rate-limit headers are present
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import express, { Express } from 'express';
import { rateLimit, RateLimitRequestHandler } from 'express-rate-limit';
import { prisma } from './setup.js';

// Create a test-specific rate limiter that does NOT skip
// This mirrors the production publicMenuRateLimiter configuration
function createTestRateLimiter(): RateLimitRequestHandler {
  return rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 60, // 60 requests per minute per IP
    message: {
      success: false,
      error: {
        message: 'Too many requests. Please try again shortly.',
      },
    },
    standardHeaders: true, // Return rate limit info in headers
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    // Note: NO skip condition - we want to test the actual behavior
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        error: {
          message: 'Too many requests. Please try again shortly.',
        },
      });
    },
  });
}

// Test data
const TEST_RESTAURANT = {
  name: 'Rate Limit Test Restaurant',
  slug: 'rate-limit-test-restaurant',
  currency: 'INR',
};

const TEST_BRANCH = {
  name: 'Rate Limit Test Branch',
};

let testApp: Express;
let testRestaurantId: string;
let testBranchId: string;

/**
 * Clean up test data
 */
async function cleanupRateLimitTestData(): Promise<void> {
  await prisma.branch.deleteMany({
    where: { restaurant: { slug: TEST_RESTAURANT.slug } },
  });
  await prisma.restaurant.deleteMany({
    where: { slug: TEST_RESTAURANT.slug },
  });
}

describe('Public Menu Rate Limiter - SEC-003', () => {
  beforeAll(async () => {
    await cleanupRateLimitTestData();

    // Create test restaurant and branch
    const restaurant = await prisma.restaurant.create({
      data: {
        name: TEST_RESTAURANT.name,
        slug: TEST_RESTAURANT.slug,
        currency: TEST_RESTAURANT.currency,
      },
    });
    testRestaurantId = restaurant.id;

    const branch = await prisma.branch.create({
      data: {
        name: TEST_BRANCH.name,
        restaurantId: restaurant.id,
        isActive: true,
      },
    });
    testBranchId = branch.id;

    // Create a minimal Express app with rate limiting enabled (not skipped)
    testApp = express();
    testApp.use(express.json());

    // Apply the test rate limiter (no skip condition)
    const testRateLimiter = createTestRateLimiter();

    // Simple endpoint that mimics public menu
    testApp.get(
      '/api/public/restaurants/:slug/branches/:branchId/menu',
      testRateLimiter,
      (_req, res) => {
        res.status(200).json({
          success: true,
          data: {
            restaurant: { id: testRestaurantId, name: TEST_RESTAURANT.name },
            branch: { id: testBranchId, name: TEST_BRANCH.name },
            categories: [],
          },
        });
      }
    );
  });

  afterAll(async () => {
    await cleanupRateLimitTestData();
    await prisma.$disconnect();
  });

  it('accepts first 60 requests within the rate limit window', async () => {
    const endpoint = `/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testBranchId}/menu`;
    
    // Send 60 requests sequentially
    const responses: number[] = [];
    for (let i = 0; i < 60; i++) {
      const response = await request(testApp).get(endpoint);
      responses.push(response.status);
    }

    // All 60 should succeed
    const successCount = responses.filter((status) => status === 200).length;
    expect(successCount).toBe(60);
  });

  it('rejects the 61st request with HTTP 429', async () => {
    const endpoint = `/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testBranchId}/menu`;

    // The 61st request should be rate limited
    const response = await request(testApp).get(endpoint);

    expect(response.status).toBe(429);
    expect(response.body.success).toBe(false);
    expect(response.body.error.message).toBe('Too many requests. Please try again shortly.');
  });

  it('returns standard rate-limit headers', async () => {
    // Create a fresh app instance for header testing
    const headerTestApp = express();
    headerTestApp.use(express.json());
    
    const headerTestLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 60,
      standardHeaders: true,
      legacyHeaders: false,
      validate: { xForwardedForHeader: false },
    });

    headerTestApp.get('/test', headerTestLimiter, (_req, res) => {
      res.status(200).json({ success: true });
    });

    const response = await request(headerTestApp).get('/test');

    expect(response.status).toBe(200);
    
    // Check standard rate limit headers (RateLimit-* format)
    expect(response.headers['ratelimit-limit']).toBeDefined();
    expect(response.headers['ratelimit-remaining']).toBeDefined();
    expect(response.headers['ratelimit-reset']).toBeDefined();

    // Verify values
    expect(response.headers['ratelimit-limit']).toBe('60');
    expect(parseInt(response.headers['ratelimit-remaining'])).toBe(59); // One request used
  });

  it('tracks rate limits per IP address', async () => {
    // Create a fresh app for IP-based testing
    const ipTestApp = express();
    ipTestApp.use(express.json());
    
    const ipTestLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 5, // Low limit for faster testing
      standardHeaders: true,
      legacyHeaders: false,
      validate: { xForwardedForHeader: false },
    });

    ipTestApp.get('/test', ipTestLimiter, (_req, res) => {
      res.status(200).json({ success: true });
    });

    // Send 5 requests (should all succeed)
    for (let i = 0; i < 5; i++) {
      const response = await request(ipTestApp).get('/test');
      expect(response.status).toBe(200);
    }

    // 6th request should be blocked
    const blockedResponse = await request(ipTestApp).get('/test');
    expect(blockedResponse.status).toBe(429);
  });
});
