/**
 * Table & QR Management Tests - Milestone 14
 * Tests for dining table CRUD, QR code generation, and public QR resolution
 * 
 * Test Strategy:
 * 1. Table CRUD operations with tenant isolation
 * 2. Duplicate table label prevention
 * 3. QR code generation and regeneration
 * 4. QR code deactivation
 * 5. Public QR resolution
 * 6. Cross-tenant access prevention
 * 7. Invalid/inactive/expired QR handling
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma, initTestJwtConfig } from './setup.js';
import { hashPassword } from '../src/utils/password.js';

const app = createApp();

// Test data constants
const TEST_DATA = {
  restaurant: { name: 'Table QR Test Restaurant', slug: 'table-qr-test-restaurant' },
  branch: { name: 'Table QR Test Branch' },
  user: { email: 'table-qr-test@restroflow.test', password: 'TestPass123!', name: 'Table QR Test User' },
  table1: { label: 'Table-1', capacity: 4 },
  table2: { label: 'Table-2', capacity: 6 },
};

// Second tenant for isolation tests
const TENANT_B = {
  restaurant: { name: 'Other Restaurant', slug: 'other-restaurant-qr-test' },
  branch: { name: 'Other Branch' },
  user: { email: 'other-qr-test@restroflow.test', password: 'OtherPass123!', name: 'Other User' },
};

interface TestContext {
  restaurantId: string;
  branchId: string;
  userId: string;
  accessToken: string;
  tableId?: string;
  qrToken?: string;
}

let tenantA: TestContext;
let tenantB: TestContext;

/**
 * Clean up test data
 */
async function cleanupTestData(): Promise<void> {
  // Delete QR codes
  await prisma.qRCode.deleteMany({
    where: {
      restaurant: {
        slug: { in: [TEST_DATA.restaurant.slug, TENANT_B.restaurant.slug] },
      },
    },
  });

  // Delete tables
  await prisma.diningTable.deleteMany({
    where: {
      branch: {
        restaurant: {
          slug: { in: [TEST_DATA.restaurant.slug, TENANT_B.restaurant.slug] },
        },
      },
    },
  });

  // Delete auth sessions
  await prisma.authSession.deleteMany({
    where: {
      user: {
        email: { in: [TEST_DATA.user.email, TENANT_B.user.email] },
      },
    },
  });

  // Delete branch staff assignments
  await prisma.branchStaffAssignment.deleteMany({
    where: {
      user: {
        email: { in: [TEST_DATA.user.email, TENANT_B.user.email] },
      },
    },
  });

  // Delete restaurant users
  await prisma.restaurantUser.deleteMany({
    where: {
      user: {
        email: { in: [TEST_DATA.user.email, TENANT_B.user.email] },
      },
    },
  });

  // Delete users
  await prisma.user.deleteMany({
    where: {
      email: { in: [TEST_DATA.user.email, TENANT_B.user.email] },
    },
  });

  // Delete branches
  await prisma.branch.deleteMany({
    where: {
      restaurant: {
        slug: { in: [TEST_DATA.restaurant.slug, TENANT_B.restaurant.slug] },
      },
    },
  });

  // Delete restaurants
  await prisma.restaurant.deleteMany({
    where: {
      slug: { in: [TEST_DATA.restaurant.slug, TENANT_B.restaurant.slug] },
    },
  });
}

/**
 * Extract access token from login response cookies
 */
function extractAccessToken(loginRes: request.Response): string {
  const cookies = loginRes.headers['set-cookie'] as string[];
  const accessCookie = cookies?.find((c) => c.startsWith('access_token='));
  if (!accessCookie) {
    throw new Error('Access token cookie not found in login response');
  }
  // Extract the token value from the cookie string
  const tokenMatch = accessCookie.match(/access_token=([^;]+)/);
  if (!tokenMatch) {
    throw new Error('Could not parse access token from cookie');
  }
  return tokenMatch[1];
}

/**
 * Create a test tenant with user and authentication
 */
async function createTestTenant(
  restaurantData: { name: string; slug: string },
  branchData: { name: string },
  userData: { email: string; password: string; name: string }
): Promise<TestContext> {
  // Find manager role
  const managerRole = await prisma.role.findFirst({
    where: { systemRole: 'MANAGER' },
  });
  if (!managerRole) throw new Error('Manager role not found');

  // Create restaurant
  const restaurant = await prisma.restaurant.create({
    data: restaurantData,
  });

  // Create branch
  const branch = await prisma.branch.create({
    data: {
      name: branchData.name,
      restaurantId: restaurant.id,
    },
  });

  // Create user
  const passwordHash = await hashPassword(userData.password);
  const user = await prisma.user.create({
    data: {
      email: userData.email,
      passwordHash,
      name: userData.name,
      isActive: true,
    },
  });

  // Create restaurant user relationship
  await prisma.restaurantUser.create({
    data: {
      userId: user.id,
      restaurantId: restaurant.id,
    },
  });

  // Create branch staff assignment
  await prisma.branchStaffAssignment.create({
    data: {
      userId: user.id,
      branchId: branch.id,
      roleId: managerRole.id,
    },
  });

  // Login to get access token
  const loginRes = await request(app)
    .post('/api/auth/login')
    .send({ email: userData.email, password: userData.password });

  if (loginRes.status !== 200) {
    throw new Error(`Login failed: ${JSON.stringify(loginRes.body)}`);
  }

  const accessToken = extractAccessToken(loginRes);

  return {
    restaurantId: restaurant.id,
    branchId: branch.id,
    userId: user.id,
    accessToken,
  };
}

describe('Milestone 14: Table & QR Management', () => {
  beforeAll(async () => {
    initTestJwtConfig();
    await cleanupTestData();

    // Create both test tenants
    tenantA = await createTestTenant(TEST_DATA.restaurant, TEST_DATA.branch, TEST_DATA.user);
    tenantB = await createTestTenant(TENANT_B.restaurant, TENANT_B.branch, TENANT_B.user);
  });

  afterAll(async () => {
    await cleanupTestData();
    await prisma.$disconnect();
  });

  describe('Table CRUD Operations', () => {
    describe('POST /api/restaurants/:restaurantId/branches/:branchId/tables', () => {
      it('should create a table successfully', async () => {
        const res = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send(TEST_DATA.table1);

        expect(res.status).toBe(201);
        expect(res.body.success).toBe(true);
        expect(res.body.data.label).toBe(TEST_DATA.table1.label);
        expect(res.body.data.capacity).toBe(TEST_DATA.table1.capacity);
        expect(res.body.data.isEnabled).toBe(true);
        expect(res.body.data.isOccupied).toBe(false);

        tenantA.tableId = res.body.data.id;
      });

      it('should reject duplicate table label in same branch', async () => {
        const res = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send(TEST_DATA.table1);

        expect(res.status).toBe(409);
        expect(res.body.error.message).toContain('already exists');
      });

      it('should allow same label in different branch', async () => {
        // Create a second branch
        const branch2 = await prisma.branch.create({
          data: {
            name: 'Second Branch',
            restaurantId: tenantA.restaurantId,
          },
        });

        // Assign user to new branch
        const managerRole = await prisma.role.findFirst({ where: { systemRole: 'MANAGER' } });
        await prisma.branchStaffAssignment.create({
          data: {
            userId: tenantA.userId,
            branchId: branch2.id,
            roleId: managerRole!.id,
          },
        });

        const res = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${branch2.id}/tables`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send(TEST_DATA.table1);

        expect(res.status).toBe(201);
        expect(res.body.data.label).toBe(TEST_DATA.table1.label);

        // Cleanup
        await prisma.diningTable.deleteMany({ where: { branchId: branch2.id } });
        await prisma.branchStaffAssignment.deleteMany({ where: { branchId: branch2.id } });
        await prisma.branch.delete({ where: { id: branch2.id } });
      });

      it('should reject invalid table label', async () => {
        const res = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ label: 'Table@#$%' });

        expect(res.status).toBe(400);
      });

      it('should reject request without authentication', async () => {
        const res = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables`)
          .send(TEST_DATA.table2);

        expect(res.status).toBe(401);
      });
    });

    describe('GET /api/restaurants/:restaurantId/branches/:branchId/tables', () => {
      beforeAll(async () => {
        // Create a second table
        await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send(TEST_DATA.table2);
      });

      it('should list tables for branch', async () => {
        const res = await request(app)
          .get(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`);

        expect(res.status).toBe(200);
        expect(res.body.data).toBeInstanceOf(Array);
        expect(res.body.data.length).toBeGreaterThanOrEqual(2);
      });

      it('should filter by isEnabled', async () => {
        const res = await request(app)
          .get(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables?isEnabled=true`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`);

        expect(res.status).toBe(200);
        expect(res.body.data.every((t: { isEnabled: boolean }) => t.isEnabled)).toBe(true);
      });
    });

    describe('GET /api/restaurants/:restaurantId/branches/:branchId/tables/:tableId', () => {
      it('should get table details with QR info', async () => {
        const res = await request(app)
          .get(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables/${tenantA.tableId}`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`);

        expect(res.status).toBe(200);
        expect(res.body.data.id).toBe(tenantA.tableId);
        expect(res.body.data.label).toBe(TEST_DATA.table1.label);
        expect(res.body.data).toHaveProperty('qrCode');
      });

      it('should return 404 for non-existent table', async () => {
        const res = await request(app)
          .get(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables/nonexistent`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`);

        expect(res.status).toBe(404);
      });
    });

    describe('PATCH /api/restaurants/:restaurantId/branches/:branchId/tables/:tableId', () => {
      it('should update table', async () => {
        const res = await request(app)
          .patch(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables/${tenantA.tableId}`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ capacity: 8 });

        expect(res.status).toBe(200);
        expect(res.body.data.capacity).toBe(8);
      });

      it('should reject duplicate label on update', async () => {
        const res = await request(app)
          .patch(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables/${tenantA.tableId}`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ label: TEST_DATA.table2.label });

        expect(res.status).toBe(409);
      });
    });

    describe('PATCH /api/restaurants/:restaurantId/branches/:branchId/tables/:tableId/deactivate', () => {
      let tableToDeactivate: string;

      beforeAll(async () => {
        // Create a table to deactivate
        const res = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ label: 'ToDeactivate', capacity: 2 });
        tableToDeactivate = res.body.data.id;
      });

      it('should deactivate table', async () => {
        const res = await request(app)
          .patch(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables/${tableToDeactivate}/deactivate`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`);

        expect(res.status).toBe(200);
        expect(res.body.data.isEnabled).toBe(false);
        expect(res.body.data.isOccupied).toBe(false);
      });
    });
  });

  describe('QR Code Management', () => {
    describe('POST /api/restaurants/:restaurantId/branches/:branchId/qr-codes', () => {
      it('should generate QR code for table', async () => {
        const res = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/qr-codes`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ tableId: tenantA.tableId });

        expect(res.status).toBe(201);
        expect(res.body.data.qrCode.token).toBeDefined();
        expect(res.body.data.qrCode.isActive).toBe(true);
        expect(res.body.data.qrUrl).toContain(res.body.data.qrCode.token);

        tenantA.qrToken = res.body.data.qrCode.token;
      });

      it('should reject duplicate active QR for same table', async () => {
        const res = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/qr-codes`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ tableId: tenantA.tableId });

        expect(res.status).toBe(409);
        expect(res.body.error.message).toContain('already has an active QR');
      });

      it('should reject QR generation for disabled table', async () => {
        // Create and disable a table
        const tableRes = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ label: 'DisabledTable', isEnabled: false });
        
        const res = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/qr-codes`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ tableId: tableRes.body.data.id });

        expect(res.status).toBe(400);
        expect(res.body.error.message).toContain('disabled table');
      });
    });

    describe('GET /api/restaurants/:restaurantId/branches/:branchId/qr-codes', () => {
      it('should list QR codes for branch', async () => {
        const res = await request(app)
          .get(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/qr-codes`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`);

        expect(res.status).toBe(200);
        expect(res.body.data).toBeInstanceOf(Array);
        expect(res.body.data.length).toBeGreaterThanOrEqual(1);
      });
    });

    describe('POST /api/restaurants/:restaurantId/branches/:branchId/tables/:tableId/qr-codes/regenerate', () => {
      it('should regenerate QR code and deactivate old', async () => {
        const oldToken = tenantA.qrToken;

        const res = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables/${tenantA.tableId}/qr-codes/regenerate`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({});

        expect(res.status).toBe(201);
        expect(res.body.data.qrCode.token).not.toBe(oldToken);
        expect(res.body.data.qrCode.isActive).toBe(true);

        // Verify old token is deactivated
        const oldQR = await prisma.qRCode.findUnique({ where: { token: oldToken } });
        expect(oldQR?.isActive).toBe(false);

        tenantA.qrToken = res.body.data.qrCode.token;
      });
    });

    describe('PATCH /api/restaurants/:restaurantId/branches/:branchId/qr-codes/:qrCodeId/deactivate', () => {
      let qrToDeactivate: string;

      beforeAll(async () => {
        // Create a table and QR to deactivate
        const tableRes = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ label: 'QRDeactivateTable' });

        const qrRes = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/qr-codes`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ tableId: tableRes.body.data.id });

        qrToDeactivate = qrRes.body.data.qrCode.id;
      });

      it('should deactivate QR code', async () => {
        const res = await request(app)
          .patch(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/qr-codes/${qrToDeactivate}/deactivate`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`);

        expect(res.status).toBe(200);
        expect(res.body.data.isActive).toBe(false);
      });

      it('should reject deactivating already inactive QR', async () => {
        const res = await request(app)
          .patch(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/qr-codes/${qrToDeactivate}/deactivate`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`);

        expect(res.status).toBe(400);
      });
    });
  });

  describe('Public QR Resolution', () => {
    describe('GET /api/public/qr/:token', () => {
      it('should resolve valid QR token', async () => {
        const res = await request(app)
          .get(`/api/public/qr/${tenantA.qrToken}`);

        expect(res.status).toBe(200);
        expect(res.body.data.restaurant.slug).toBe(TEST_DATA.restaurant.slug);
        expect(res.body.data.restaurant.name).toBe(TEST_DATA.restaurant.name);
        expect(res.body.data.branch.name).toBe(TEST_DATA.branch.name);
        expect(res.body.data.table.label).toBe(TEST_DATA.table1.label);
        expect(res.body.data.menuUrl).toBeDefined();
      });

      it('should return 404 for invalid token', async () => {
        const res = await request(app)
          .get('/api/public/qr/invalid-token-12345');

        expect(res.status).toBe(404);
        expect(res.body.error.message).toContain('Invalid or expired');
      });

      it('should return 404 for inactive QR code', async () => {
        // Create and deactivate a QR
        const tableRes = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ label: 'InactiveQRTable' });

        const qrRes = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/qr-codes`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ tableId: tableRes.body.data.id });

        const token = qrRes.body.data.qrCode.token;

        // Deactivate
        await request(app)
          .patch(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/qr-codes/${qrRes.body.data.qrCode.id}/deactivate`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`);

        // Try to resolve
        const res = await request(app)
          .get(`/api/public/qr/${token}`);

        expect(res.status).toBe(404);
      });

      it('should return 404 for expired QR code', async () => {
        // Create a table and QR with past expiry directly in DB
        const table = await prisma.diningTable.create({
          data: {
            branchId: tenantA.branchId,
            label: 'ExpiredQRTable',
          },
        });

        const expiredQR = await prisma.qRCode.create({
          data: {
            restaurantId: tenantA.restaurantId,
            tableId: table.id,
            token: 'expired-test-token-12345',
            isActive: true,
            expiresAt: new Date(Date.now() - 1000), // Expired 1 second ago
          },
        });

        const res = await request(app)
          .get(`/api/public/qr/${expiredQR.token}`);

        expect(res.status).toBe(404);
      });

      it('should return 404 for QR of disabled table', async () => {
        // Create table with QR, then disable
        const tableRes = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ label: 'DisabledTableQR' });

        const qrRes = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/qr-codes`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({ tableId: tableRes.body.data.id });

        // Disable the table
        await request(app)
          .patch(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/tables/${tableRes.body.data.id}/deactivate`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`);

        // Try to resolve - should fail because table is disabled
        const res = await request(app)
          .get(`/api/public/qr/${qrRes.body.data.qrCode.token}`);

        expect(res.status).toBe(404);
      });
    });
  });

  describe('Tenant Isolation', () => {
    beforeAll(async () => {
      // Create table and QR for tenant B
      const tableRes = await request(app)
        .post(`/api/restaurants/${tenantB.restaurantId}/branches/${tenantB.branchId}/tables`)
        .set('Authorization', `Bearer ${tenantB.accessToken}`)
        .send({ label: 'TenantB-Table' });
      tenantB.tableId = tableRes.body.data.id;

      const qrRes = await request(app)
        .post(`/api/restaurants/${tenantB.restaurantId}/branches/${tenantB.branchId}/qr-codes`)
        .set('Authorization', `Bearer ${tenantB.accessToken}`)
        .send({ tableId: tenantB.tableId });
      tenantB.qrToken = qrRes.body.data.qrCode.token;
    });

    it('should prevent Tenant A from accessing Tenant B tables', async () => {
      const res = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/branches/${tenantB.branchId}/tables`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(403);
    });

    it('should prevent Tenant A from accessing Tenant B table details', async () => {
      const res = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/branches/${tenantB.branchId}/tables/${tenantB.tableId}`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(403);
    });

    it('should prevent Tenant A from creating tables in Tenant B branch', async () => {
      const res = await request(app)
        .post(`/api/restaurants/${tenantB.restaurantId}/branches/${tenantB.branchId}/tables`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ label: 'Hacked-Table' });

      expect(res.status).toBe(403);
    });

    it('should prevent Tenant A from accessing Tenant B QR codes', async () => {
      const res = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/branches/${tenantB.branchId}/qr-codes`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(403);
    });

    it('should prevent Tenant A from generating QR for Tenant B table', async () => {
      const res = await request(app)
        .post(`/api/restaurants/${tenantB.restaurantId}/branches/${tenantB.branchId}/qr-codes`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ tableId: tenantB.tableId });

      expect(res.status).toBe(403);
    });

    it('public QR resolution should work across tenants (by design)', async () => {
      // Public endpoint should resolve any valid QR regardless of tenant
      const res = await request(app)
        .get(`/api/public/qr/${tenantB.qrToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.restaurant.slug).toBe(TENANT_B.restaurant.slug);
    });
  });
});
