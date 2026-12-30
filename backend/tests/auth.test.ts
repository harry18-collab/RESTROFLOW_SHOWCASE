/**
 * Authentication Tests - Milestone 12
 * Tests for login, refresh tokens, replay detection, logout, and RBAC
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
  prisma,
  initTestJwtConfig,
  cleanupTestData,
  createTestUser,
  createInactiveTestUser,
  TEST_USER,
} from './setup.js';

const app = createApp();

describe('Authentication - Milestone 12', () => {
  beforeAll(async () => {
    initTestJwtConfig();
    await cleanupTestData();
  });

  afterAll(async () => {
    await cleanupTestData();
    await prisma.$disconnect();
  });

  describe('POST /api/auth/login', () => {
    beforeEach(async () => {
      await cleanupTestData();
    });

    it('should return 401 for non-existent user', async () => {
      const response = await request(app)
        .post('/api/auth/login')
        .send({
          email: 'nonexistent@test.com',
          password: 'Password123!',
        });

      expect(response.status).toBe(401);
      expect(response.body.success).toBe(false);
      expect(response.body.error.message).toBe('Invalid email or password');
    });

    it('should return 401 for wrong password', async () => {
      await createTestUser();

      const response = await request(app)
        .post('/api/auth/login')
        .send({
          email: TEST_USER.email,
          password: 'WrongPassword123!',
        });

      expect(response.status).toBe(401);
      expect(response.body.success).toBe(false);
      expect(response.body.error.message).toBe('Invalid email or password');
    });

    it('should return 401 for inactive user', async () => {
      await createInactiveTestUser();

      const response = await request(app)
        .post('/api/auth/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password,
        });

      expect(response.status).toBe(401);
      expect(response.body.success).toBe(false);
      expect(response.body.error.message).toBe('Invalid email or password');
    });

    it('should return 400 for invalid email format', async () => {
      const response = await request(app)
        .post('/api/auth/login')
        .send({
          email: 'not-an-email',
          password: 'Password123!',
        });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.error.details).toBeDefined();
    });

    it('should return 400 for password too short', async () => {
      const response = await request(app)
        .post('/api/auth/login')
        .send({
          email: 'test@test.com',
          password: 'short',
        });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.error.details).toBeDefined();
    });

    it('should login successfully with valid credentials', async () => {
      await createTestUser();

      const response = await request(app)
        .post('/api/auth/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password,
        });

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.user).toBeDefined();
      expect(response.body.data.user.email).toBe(TEST_USER.email);

      // Check cookies are set
      const cookies = response.headers['set-cookie'] as string[];
      expect(cookies).toBeDefined();
      expect(cookies.length).toBeGreaterThanOrEqual(2);

      const accessCookie = cookies.find((c) => c.startsWith('access_token='));
      const refreshCookie = cookies.find((c) => c.startsWith('refresh_token='));

      expect(accessCookie).toBeDefined();
      expect(refreshCookie).toBeDefined();
      expect(accessCookie).toContain('HttpOnly');
      expect(refreshCookie).toContain('HttpOnly');
    });

    it('should create an AuthSession record on login', async () => {
      await createTestUser();

      await request(app)
        .post('/api/auth/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password,
        });

      // Check session was created
      const sessions = await prisma.authSession.findMany({
        where: {
          user: {
            email: TEST_USER.email,
          },
        },
      });

      expect(sessions.length).toBe(1);
      expect(sessions[0]!.tokenHash).toBeDefined();
      expect(sessions[0]!.tokenHash).not.toBe('pending');
      expect(sessions[0]!.revokedAt).toBeNull();
    });
  });

  describe('POST /api/auth/refresh', () => {
    let refreshCookie: string;

    beforeEach(async () => {
      await cleanupTestData();
      await createTestUser();

      // Login to get refresh token
      const loginResponse = await request(app)
        .post('/api/auth/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password,
        });

      const cookies = loginResponse.headers['set-cookie'] as string[];
      refreshCookie = cookies.find((c) => c.startsWith('refresh_token=')) || '';
    });

    it('should return 401 without refresh token', async () => {
      const response = await request(app).post('/api/auth/refresh');

      expect(response.status).toBe(401);
      expect(response.body.success).toBe(false);
    });

    it('should refresh tokens successfully', async () => {
      const response = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', refreshCookie);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);

      // Should get new cookies
      const cookies = response.headers['set-cookie'] as string[];
      expect(cookies).toBeDefined();
      expect(cookies.length).toBeGreaterThanOrEqual(2);
    });

    it('should rotate token hash on refresh (token rotation)', async () => {
      // Get initial session
      const initialSession = await prisma.authSession.findFirst({
        where: { user: { email: TEST_USER.email } },
      });
      expect(initialSession).not.toBeNull();
      const initialHash = initialSession!.tokenHash;
      const sessionId = initialSession!.id;

      // Perform refresh immediately (jti ensures uniqueness even in same second)
      const response = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', refreshCookie);

      expect(response.status).toBe(200);

      // Get updated session by ID (not by email, in case multiple exist)
      const updatedSession = await prisma.authSession.findUnique({
        where: { id: sessionId },
      });
      const updatedHash = updatedSession?.tokenHash;

      // Hash should have changed (token rotation)
      expect(updatedHash).not.toBe(initialHash);
    });

    it('should detect replay attack (using old refresh token)', async () => {
      const oldRefreshCookie = refreshCookie;

      // First refresh - this should succeed and rotate the token
      // No delay needed - jti ensures unique tokens
      const firstRefresh = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', oldRefreshCookie);

      expect(firstRefresh.status).toBe(200);

      // Second refresh with OLD token - should fail (replay detection)
      const secondRefresh = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', oldRefreshCookie);

      expect(secondRefresh.status).toBe(401);

      // Session should be revoked after replay attempt
      const session = await prisma.authSession.findFirst({
        where: { user: { email: TEST_USER.email } },
      });
      expect(session?.revokedAt).not.toBeNull();
    });

    it('should fail with revoked session', async () => {
      // Revoke the session manually
      await prisma.authSession.updateMany({
        where: { user: { email: TEST_USER.email } },
        data: { revokedAt: new Date() },
      });

      const response = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', refreshCookie);

      expect(response.status).toBe(401);
    });

    it('should fail with expired session', async () => {
      // Set session to expired
      await prisma.authSession.updateMany({
        where: { user: { email: TEST_USER.email } },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });

      const response = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', refreshCookie);

      expect(response.status).toBe(401);
    });

    it('should handle concurrent refresh requests safely (only one succeeds)', async () => {
      // Send two refresh requests simultaneously with the same token
      const [result1, result2] = await Promise.all([
        request(app).post('/api/auth/refresh').set('Cookie', refreshCookie),
        request(app).post('/api/auth/refresh').set('Cookie', refreshCookie),
      ]);

      // With atomic compare-and-swap, exactly one should succeed and one should fail
      const statuses = [result1.status, result2.status].sort();
      
      // The atomic CAS ensures only one request can rotate the token
      // - [200, 401] - one succeeded, one detected the hash changed (CAS failed)
      expect(statuses).toEqual([200, 401]);
      
      // The session should NOT be revoked - this is a race condition, not a replay attack
      // The failing request simply lost the race, the session is still valid
      const session = await prisma.authSession.findFirst({
        where: { user: { email: TEST_USER.email } },
      });
      expect(session?.revokedAt).toBeNull();
    });

    it('should allow winning token from concurrent race to be used for subsequent refresh', async () => {
      // Send two refresh requests simultaneously with the same token
      const [result1, result2] = await Promise.all([
        request(app).post('/api/auth/refresh').set('Cookie', refreshCookie),
        request(app).post('/api/auth/refresh').set('Cookie', refreshCookie),
      ]);

      // Find the winning response (status 200)
      const winningResult = result1.status === 200 ? result1 : result2;
      expect(winningResult.status).toBe(200);

      // Extract the new refresh token from the winning response
      const winningCookies = winningResult.headers['set-cookie'] as string[];
      const newRefreshCookie = winningCookies.find((c) => c.startsWith('refresh_token='));
      expect(newRefreshCookie).toBeDefined();

      // The winning token should be usable for another refresh
      const subsequentRefresh = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', newRefreshCookie!);

      expect(subsequentRefresh.status).toBe(200);
      expect(subsequentRefresh.body.success).toBe(true);

      // Session should still be active (not revoked)
      const session = await prisma.authSession.findFirst({
        where: { user: { email: TEST_USER.email } },
      });
      expect(session?.revokedAt).toBeNull();
    });
  });

  describe('POST /api/auth/logout', () => {
    let accessCookie: string;
    let refreshCookie: string;

    beforeEach(async () => {
      await cleanupTestData();
      await createTestUser();

      const loginResponse = await request(app)
        .post('/api/auth/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password,
        });

      const cookies = loginResponse.headers['set-cookie'] as string[];
      accessCookie = cookies.find((c) => c.startsWith('access_token=')) || '';
      refreshCookie = cookies.find((c) => c.startsWith('refresh_token=')) || '';
    });

    it('should logout successfully', async () => {
      const response = await request(app)
        .post('/api/auth/logout')
        .set('Cookie', [accessCookie, refreshCookie]);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);

      // Cookies should be cleared
      const cookies = response.headers['set-cookie'] as string[];
      const clearedAccess = cookies.find((c) => c.includes('access_token=;'));
      const clearedRefresh = cookies.find((c) => c.includes('refresh_token=;'));
      expect(clearedAccess).toBeDefined();
      expect(clearedRefresh).toBeDefined();
    });

    it('should revoke session on logout', async () => {
      await request(app)
        .post('/api/auth/logout')
        .set('Cookie', [accessCookie, refreshCookie]);

      // Session should be revoked
      const session = await prisma.authSession.findFirst({
        where: { user: { email: TEST_USER.email } },
      });
      expect(session?.revokedAt).not.toBeNull();
    });

    it('should not allow refresh after logout', async () => {
      await request(app)
        .post('/api/auth/logout')
        .set('Cookie', [accessCookie, refreshCookie]);

      // Try to refresh - should fail
      const response = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', refreshCookie);

      expect(response.status).toBe(401);
    });
  });

  describe('GET /api/auth/me', () => {
    let accessCookie: string;

    beforeEach(async () => {
      await cleanupTestData();
      await createTestUser();

      const loginResponse = await request(app)
        .post('/api/auth/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password,
        });

      const cookies = loginResponse.headers['set-cookie'] as string[];
      accessCookie = cookies.find((c) => c.startsWith('access_token=')) || '';
    });

    it('should return 401 without token', async () => {
      const response = await request(app).get('/api/auth/me');

      expect(response.status).toBe(401);
    });

    it('should return user profile with valid token', async () => {
      const response = await request(app)
        .get('/api/auth/me')
        .set('Cookie', accessCookie);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.user.email).toBe(TEST_USER.email);
      expect(response.body.data.user.branchAssignments).toBeDefined();
    });

    it('should include RBAC permissions in profile', async () => {
      const response = await request(app)
        .get('/api/auth/me')
        .set('Cookie', accessCookie);

      expect(response.status).toBe(200);
      expect(response.body.data.user.branchAssignments.length).toBeGreaterThan(0);
      expect(response.body.data.user.branchAssignments[0].role).toBeDefined();
    });
  });

  describe('Authentication - Bearer Token Support', () => {
    let accessToken: string;

    beforeEach(async () => {
      await cleanupTestData();
      await createTestUser();

      const loginResponse = await request(app)
        .post('/api/auth/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password,
        });

      // Extract access token from cookie
      const cookies = loginResponse.headers['set-cookie'] as string[];
      const accessCookie = cookies.find((c) => c.startsWith('access_token=')) || '';
      accessToken = accessCookie.split(';')[0]?.split('=')[1] || '';
    });

    it('should accept Bearer token in Authorization header', async () => {
      const response = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
    });

    it('should reject invalid Bearer token', async () => {
      const response = await request(app)
        .get('/api/auth/me')
        .set('Authorization', 'Bearer invalid-token');

      expect(response.status).toBe(401);
    });
  });

  describe('Password Hashing Security', () => {
    beforeEach(async () => {
      await cleanupTestData();
    });

    it('should not store plain text passwords', async () => {
      await createTestUser();

      const user = await prisma.user.findUnique({
        where: { email: TEST_USER.email },
        select: { passwordHash: true },
      });

      // Password hash should not equal the plain password
      expect(user?.passwordHash).not.toBe(TEST_USER.password);
      // Should be an Argon2 hash (starts with $argon2)
      expect(user?.passwordHash).toMatch(/^\$argon2/);
    });
  });

  describe('Refresh Token Security', () => {
    beforeEach(async () => {
      await cleanupTestData();
    });

    it('should not store raw refresh tokens', async () => {
      await createTestUser();

      await request(app)
        .post('/api/auth/login')
        .send({
          email: TEST_USER.email,
          password: TEST_USER.password,
        });

      const session = await prisma.authSession.findFirst({
        where: { user: { email: TEST_USER.email } },
      });

      // tokenHash should be a 64-character hex string (SHA-256)
      expect(session?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    });
  });
});
