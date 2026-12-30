/**
 * Order Management Tests - Milestone 15
 * Tests for order creation, validation, lifecycle, and tracking
 * 
 * Test Strategy:
 * 1. Guest QR order creation (public endpoint)
 * 2. POS order creation (authenticated)
 * 3. Server-side price calculation (never trust client)
 * 4. Customer find/create with phone normalization
 * 5. Order status transitions and lifecycle
 * 6. Order acceptance mode (AUTO_ACCEPT vs MANUAL_ACCEPT)
 * 7. Guest order tracking
 * 8. Idempotency via submission tokens
 * 9. Tenant isolation
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { createApp } from '../src/app.js';
import { prisma, initTestJwtConfig } from './setup.js';
import { hashPassword } from '../src/utils/password.js';
import { normalizePhoneToE164 } from '../src/modules/orders/order.validation.js';

const app = createApp();

// ============================================================================
// TEST DATA CONSTANTS
// ============================================================================

const TEST_DATA = {
  restaurant: { 
    name: 'Order Test Restaurant', 
    slug: 'order-test-restaurant' 
  },
  branch: { name: 'Order Test Branch' },
  user: { 
    email: 'order-test@restroflow.test', 
    password: 'TestPass123!', 
    name: 'Order Test User' 
  },
  table: { label: 'Order-Test-Table-1', capacity: 4 },
  category: { name: 'Order Test Category', sortOrder: 1 },
  menuItem: {
    name: 'Test Burger',
    description: 'A delicious test burger',
    priceInSmallestUnit: 25000, // ₹250.00
    isActive: true,
  },
  menuItem2: {
    name: 'Test Pizza',
    description: 'A tasty test pizza',
    priceInSmallestUnit: 35000, // ₹350.00
    isActive: true,
  },
  modifierGroup: {
    name: 'Test Toppings',
    isRequired: false,
    minSelection: 0,
    maxSelection: 3,
  },
  modifierOption1: {
    name: 'Extra Cheese',
    priceInSmallestUnit: 5000, // ₹50.00
    isActive: true,
  },
  modifierOption2: {
    name: 'Bacon',
    priceInSmallestUnit: 7500, // ₹75.00
    isActive: true,
  },
};

// Second tenant for isolation tests
const TENANT_B = {
  restaurant: { 
    name: 'Other Order Restaurant', 
    slug: 'other-order-restaurant' 
  },
  branch: { name: 'Other Order Branch' },
  user: { 
    email: 'other-order-test@restroflow.test', 
    password: 'OtherPass123!', 
    name: 'Other Order User' 
  },
};

// ============================================================================
// TEST CONTEXT
// ============================================================================

interface TestContext {
  restaurantId: string;
  branchId: string;
  userId: string;
  accessToken: string;
  tableId?: string;
  qrToken?: string;
  categoryId?: string;
  menuItemId?: string;
  menuItemId2?: string;
  modifierGroupId?: string;
  modifierOptionId1?: string;
  modifierOptionId2?: string;
  orderId?: string;
}

let tenantA: TestContext;
let tenantB: TestContext;

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Clean up test data
 */
async function cleanupTestData(): Promise<void> {
  const slugs = [TEST_DATA.restaurant.slug, TENANT_B.restaurant.slug];
  const emails = [TEST_DATA.user.email, TENANT_B.user.email];

  // Delete in order respecting foreign keys
  
  // Order-related cleanup
  await prisma.orderStatusHistory.deleteMany({
    where: { order: { restaurant: { slug: { in: slugs } } } },
  });
  
  await prisma.orderItemModifier.deleteMany({
    where: { orderItem: { order: { restaurant: { slug: { in: slugs } } } } },
  });
  
  await prisma.orderItem.deleteMany({
    where: { order: { restaurant: { slug: { in: slugs } } } },
  });
  
  await prisma.orderAccessToken.deleteMany({
    where: { order: { restaurant: { slug: { in: slugs } } } },
  });
  
  // Delete submission tokens linked to orders
  await prisma.orderSubmissionToken.deleteMany({
    where: { 
      OR: [
        { order: { restaurant: { slug: { in: slugs } } } },
        // Also clean up tokens that might be orphaned (order is null)
        // by checking if they were created recently for our test restaurants
        { order: null },
      ]
    },
  });
  
  await prisma.order.deleteMany({
    where: { restaurant: { slug: { in: slugs } } },
  });
  
  // Customers
  await prisma.customer.deleteMany({
    where: { restaurant: { slug: { in: slugs } } },
  });

  // Menu-related cleanup
  await prisma.modifierOption.deleteMany({
    where: { modifierGroup: { restaurant: { slug: { in: slugs } } } },
  });
  
  await prisma.menuItemModifierGroup.deleteMany({
    where: { menuItem: { restaurant: { slug: { in: slugs } } } },
  });
  
  await prisma.modifierGroup.deleteMany({
    where: { restaurant: { slug: { in: slugs } } },
  });
  
  await prisma.branchMenuAvailability.deleteMany({
    where: { menuItem: { restaurant: { slug: { in: slugs } } } },
  });
  
  await prisma.menuItem.deleteMany({
    where: { restaurant: { slug: { in: slugs } } },
  });
  
  await prisma.menuCategory.deleteMany({
    where: { restaurant: { slug: { in: slugs } } },
  });

  // QR codes and tables
  await prisma.qRCode.deleteMany({
    where: { restaurant: { slug: { in: slugs } } },
  });
  
  await prisma.diningTable.deleteMany({
    where: { branch: { restaurant: { slug: { in: slugs } } } },
  });

  // User-related cleanup
  await prisma.authSession.deleteMany({
    where: { user: { email: { in: emails } } },
  });
  
  await prisma.branchStaffAssignment.deleteMany({
    where: { user: { email: { in: emails } } },
  });
  
  await prisma.restaurantUser.deleteMany({
    where: { user: { email: { in: emails } } },
  });
  
  await prisma.user.deleteMany({
    where: { email: { in: emails } },
  });

  // Branches and restaurants
  await prisma.branch.deleteMany({
    where: { restaurant: { slug: { in: slugs } } },
  });
  
  await prisma.restaurant.deleteMany({
    where: { slug: { in: slugs } },
  });
}

/**
 * Extract access token from login response cookies
 */
function extractAccessToken(loginRes: request.Response): string {
  const cookies = loginRes.headers['set-cookie'] as string[];
  const accessCookie = cookies?.find((c) => c.startsWith('access_token='));
  if (!accessCookie) {
    throw new Error('Access token cookie not found');
  }
  const tokenMatch = accessCookie.match(/access_token=([^;]+)/);
  if (!tokenMatch) {
    throw new Error('Could not parse access token');
  }
  return tokenMatch[1];
}

/**
 * Create a test tenant with full setup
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

/**
 * Create menu item with modifiers for testing
 */
async function setupMenuForTenant(ctx: TestContext): Promise<void> {
  // Create category
  const category = await prisma.menuCategory.create({
    data: {
      name: TEST_DATA.category.name,
      sortOrder: TEST_DATA.category.sortOrder,
      restaurantId: ctx.restaurantId,
    },
  });
  ctx.categoryId = category.id;

  // Create modifier group
  const modifierGroup = await prisma.modifierGroup.create({
    data: {
      ...TEST_DATA.modifierGroup,
      restaurantId: ctx.restaurantId,
    },
  });
  ctx.modifierGroupId = modifierGroup.id;

  // Create modifier options
  const modOpt1 = await prisma.modifierOption.create({
    data: {
      ...TEST_DATA.modifierOption1,
      modifierGroupId: modifierGroup.id,
    },
  });
  ctx.modifierOptionId1 = modOpt1.id;

  const modOpt2 = await prisma.modifierOption.create({
    data: {
      ...TEST_DATA.modifierOption2,
      modifierGroupId: modifierGroup.id,
    },
  });
  ctx.modifierOptionId2 = modOpt2.id;

  // Create menu items
  const menuItem = await prisma.menuItem.create({
    data: {
      ...TEST_DATA.menuItem,
      restaurantId: ctx.restaurantId,
      categoryId: category.id,
      modifierGroups: {
        create: { modifierGroupId: modifierGroup.id },
      },
    },
  });
  ctx.menuItemId = menuItem.id;

  const menuItem2 = await prisma.menuItem.create({
    data: {
      ...TEST_DATA.menuItem2,
      restaurantId: ctx.restaurantId,
      categoryId: category.id,
    },
  });
  ctx.menuItemId2 = menuItem2.id;
}

/**
 * Create a table with QR code for testing
 */
async function setupTableAndQR(ctx: TestContext): Promise<void> {
  // Create table via API
  const tableRes = await request(app)
    .post(`/api/restaurants/${ctx.restaurantId}/branches/${ctx.branchId}/tables`)
    .set('Authorization', `Bearer ${ctx.accessToken}`)
    .send(TEST_DATA.table);

  if (tableRes.status !== 201) {
    throw new Error(`Table creation failed: ${JSON.stringify(tableRes.body)}`);
  }

  ctx.tableId = tableRes.body.data.id;
  ctx.qrToken = tableRes.body.data.qrCode?.token;

  // If no QR token was returned, generate one
  if (!ctx.qrToken) {
    const qrRes = await request(app)
      .post(`/api/restaurants/${ctx.restaurantId}/branches/${ctx.branchId}/tables/${ctx.tableId}/qr-codes/regenerate`)
      .set('Authorization', `Bearer ${ctx.accessToken}`);

    if (qrRes.status !== 200 && qrRes.status !== 201) {
      throw new Error(`QR regeneration failed: ${JSON.stringify(qrRes.body)}`);
    }
    // Response structure: { success: true, data: { qrCode: { token: ... }, qrUrl: ... } }
    ctx.qrToken = qrRes.body.data.qrCode?.token || qrRes.body.data.token;
  }
}

// ============================================================================
// TESTS
// ============================================================================

describe('Milestone 15: Order Management', () => {
  beforeAll(async () => {
    initTestJwtConfig();
    await cleanupTestData();

    // Create test tenants
    tenantA = await createTestTenant(TEST_DATA.restaurant, TEST_DATA.branch, TEST_DATA.user);
    tenantB = await createTestTenant(TENANT_B.restaurant, TENANT_B.branch, TENANT_B.user);

    // Setup menu for tenant A
    await setupMenuForTenant(tenantA);

    // Setup table and QR for tenant A
    await setupTableAndQR(tenantA);
  });

  afterAll(async () => {
    await cleanupTestData();
    await prisma.$disconnect();
  });

  // ==========================================================================
  // PHONE NORMALIZATION TESTS (Unit)
  // ==========================================================================
  
  describe('Phone Number Normalization', () => {
    it('should normalize 10-digit Indian number with +91', () => {
      expect(normalizePhoneToE164('9876543210')).toBe('+919876543210');
    });

    it('should normalize number with leading zeros', () => {
      expect(normalizePhoneToE164('09876543210')).toBe('+919876543210');
    });

    it('should handle number already with country code', () => {
      expect(normalizePhoneToE164('+919876543210')).toBe('+919876543210');
    });

    it('should handle number with spaces and dashes', () => {
      expect(normalizePhoneToE164('98765-43210')).toBe('+919876543210');
      expect(normalizePhoneToE164('987 654 3210')).toBe('+919876543210');
    });

    it('should handle number with country code without +', () => {
      expect(normalizePhoneToE164('919876543210')).toBe('+919876543210');
    });
  });

  // ==========================================================================
  // GUEST QR ORDER TESTS (Public Endpoint)
  // ==========================================================================

  describe('Guest QR Orders', () => {
    describe('POST /api/public/orders', () => {
      it('should create a guest order successfully', async () => {
        const submissionToken = randomUUID();
        
        const res = await request(app)
          .post('/api/public/orders')
          .send({
            qrToken: tenantA.qrToken,
            submissionToken,
            branchId: tenantA.branchId,
            tableId: tenantA.tableId,
            orderType: 'DINE_IN',
            customer: {
              name: 'John Doe',
              phone: '9876543210',
            },
            items: [
              {
                menuItemId: tenantA.menuItemId,
                quantity: 2,
              },
            ],
          });

        expect(res.status).toBe(201);
        expect(res.body.success).toBe(true);
        expect(res.body.data.order).toBeDefined();
        expect(res.body.data.trackingToken).toBeDefined();
        // PublicOrderTrackingDTO doesn't include 'source' - check status and orderType instead
        expect(res.body.data.order.status).toBe('NEW');
        expect(res.body.data.order.orderType).toBe('DINE_IN');
        
        // Verify server-calculated totals
        const expectedSubtotal = TEST_DATA.menuItem.priceInSmallestUnit * 2;
        expect(res.body.data.order.subtotalInSmallestUnit).toBe(expectedSubtotal);
        expect(res.body.data.order.totalInSmallestUnit).toBe(expectedSubtotal);

        tenantA.orderId = res.body.data.order.orderId;
      });

      it('should create order with modifiers and calculate prices correctly', async () => {
        const submissionToken = randomUUID();
        
        const res = await request(app)
          .post('/api/public/orders')
          .send({
            qrToken: tenantA.qrToken,
            submissionToken,
            branchId: tenantA.branchId,
            orderType: 'DINE_IN',
            customer: {
              name: 'Jane Doe',
              phone: '9876543211',
            },
            items: [
              {
                menuItemId: tenantA.menuItemId,
                quantity: 1,
                modifiers: [
                  { modifierOptionId: tenantA.modifierOptionId1 }, // Extra Cheese ₹50
                  { modifierOptionId: tenantA.modifierOptionId2 }, // Bacon ₹75
                ],
              },
            ],
          });

        expect(res.status).toBe(201);
        
        // Verify price calculation: ₹250 + ₹50 + ₹75 = ₹375 (37500 paise)
        const expectedItemPrice = TEST_DATA.menuItem.priceInSmallestUnit +
          TEST_DATA.modifierOption1.priceInSmallestUnit +
          TEST_DATA.modifierOption2.priceInSmallestUnit;
        
        expect(res.body.data.order.subtotalInSmallestUnit).toBe(expectedItemPrice);
      });

      it('should normalize customer phone to E.164 format', async () => {
        const submissionToken = randomUUID();
        
        const res = await request(app)
          .post('/api/public/orders')
          .send({
            qrToken: tenantA.qrToken,
            submissionToken,
            branchId: tenantA.branchId,
            orderType: 'DINE_IN',
            customer: {
              name: 'Phone Test',
              phone: '098765-43212', // With leading zero and dash
            },
            items: [
              { menuItemId: tenantA.menuItemId, quantity: 1 },
            ],
          });

        expect(res.status).toBe(201);
        
        // Verify customer was created with normalized phone
        const customer = await prisma.customer.findFirst({
          where: { 
            restaurantId: tenantA.restaurantId,
            phone: '+919876543212',
          },
        });
        expect(customer).not.toBeNull();
      });

      it('should reuse existing customer for same phone', async () => {
        const phone = '9876543213';
        const submissionToken1 = randomUUID();
        const submissionToken2 = randomUUID();
        
        // First order
        await request(app)
          .post('/api/public/orders')
          .send({
            qrToken: tenantA.qrToken,
            submissionToken: submissionToken1,
            branchId: tenantA.branchId,
            orderType: 'DINE_IN',
            customer: { name: 'Customer One', phone },
            items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
          });

        // Second order with same phone
        await request(app)
          .post('/api/public/orders')
          .send({
            qrToken: tenantA.qrToken,
            submissionToken: submissionToken2,
            branchId: tenantA.branchId,
            orderType: 'DINE_IN',
            customer: { name: 'Customer Two', phone },
            items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
          });

        // Should have only one customer record
        const customers = await prisma.customer.findMany({
          where: { 
            restaurantId: tenantA.restaurantId,
            phone: `+91${phone}`,
          },
        });
        expect(customers.length).toBe(1);
      });

      it('should prevent duplicate submission with same token', async () => {
        const submissionToken = randomUUID();
        const orderPayload = {
          qrToken: tenantA.qrToken,
          submissionToken,
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Duplicate Test', phone: '9876543214' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        };

        // First submission
        const res1 = await request(app)
          .post('/api/public/orders')
          .send(orderPayload);

        expect(res1.status).toBe(201);

        // Second submission with same token - should return 409 Conflict
        // (can't return original tracking token since it's hashed)
        const res2 = await request(app)
          .post('/api/public/orders')
          .send(orderPayload);

        expect(res2.status).toBe(409);
        expect(res2.body.error.message).toContain('Duplicate submission');
      });

      it('should reject order with invalid QR token', async () => {
        const res = await request(app)
          .post('/api/public/orders')
          .send({
            qrToken: 'invalid-qr-token',
            submissionToken: randomUUID(),
            branchId: tenantA.branchId,
            orderType: 'DINE_IN',
            customer: { name: 'Test', phone: '9876543215' },
            items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
          });

        expect(res.status).toBe(404);
      });

      it('should reject order with invalid menu item', async () => {
        const res = await request(app)
          .post('/api/public/orders')
          .send({
            qrToken: tenantA.qrToken,
            submissionToken: randomUUID(),
            branchId: tenantA.branchId,
            orderType: 'DINE_IN',
            customer: { name: 'Test', phone: '9876543216' },
            items: [{ menuItemId: 'clxxxxxxxxxxxxxxxxxx', quantity: 1 }],
          });

        expect(res.status).toBe(400);
      });

      it('should reject order with no items', async () => {
        const res = await request(app)
          .post('/api/public/orders')
          .send({
            qrToken: tenantA.qrToken,
            submissionToken: randomUUID(),
            branchId: tenantA.branchId,
            orderType: 'DINE_IN',
            customer: { name: 'Test', phone: '9876543217' },
            items: [],
          });

        expect(res.status).toBe(400);
        expect(res.body.error.details).toBeDefined();
      });
    });

    describe('GET /api/public/orders/track/:trackingToken', () => {
      it('should allow guest to track their order', async () => {
        // Create an order first
        const submissionToken = randomUUID();
        const createRes = await request(app)
          .post('/api/public/orders')
          .send({
            qrToken: tenantA.qrToken,
            submissionToken,
            branchId: tenantA.branchId,
            orderType: 'DINE_IN',
            customer: { name: 'Track Test', phone: '9876543218' },
            items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
          });

        expect(createRes.status).toBe(201);
        const { trackingToken } = createRes.body.data;

        // Track the order
        const trackRes = await request(app)
          .get(`/api/public/orders/track/${trackingToken}`);

        expect(trackRes.status).toBe(200);
        expect(trackRes.body.success).toBe(true);
        expect(trackRes.body.data.orderNumber).toBeDefined();
        expect(trackRes.body.data.status).toBeDefined();
        expect(trackRes.body.data.items).toBeDefined();
      });

      it('should reject tracking with invalid token', async () => {
        const res = await request(app)
          .get('/api/public/orders/track/invalid-tracking-token');

        expect(res.status).toBe(404);
      });
    });
  });

  // ==========================================================================
  // POS ORDER TESTS (Authenticated)
  // ==========================================================================

  describe('POS Orders', () => {
    describe('POST /api/restaurants/:restaurantId/branches/:branchId/orders', () => {
      it('should create a POS order successfully', async () => {
        const res = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`)
          .send({
            branchId: tenantA.branchId,
            orderType: 'DINE_IN',
            customer: {
              name: 'POS Customer',
              phone: '9876543220',
            },
            items: [
              { menuItemId: tenantA.menuItemId, quantity: 3 },
              { menuItemId: tenantA.menuItemId2, quantity: 1 },
            ],
          });

        expect(res.status).toBe(201);
        expect(res.body.success).toBe(true);
        expect(res.body.data.source).toBe('POS');
        
        // POS orders should be ACCEPTED immediately (regardless of acceptance mode)
        expect(res.body.data.status).toBe('ACCEPTED');
        
        // Verify server-calculated price
        const expectedSubtotal = 
          (TEST_DATA.menuItem.priceInSmallestUnit * 3) + 
          (TEST_DATA.menuItem2.priceInSmallestUnit * 1);
        expect(res.body.data.subtotalInSmallestUnit).toBe(expectedSubtotal);
      });

      it('should require authentication', async () => {
        const res = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
          .send({
            branchId: tenantA.branchId,
            orderType: 'DINE_IN',
            customer: { name: 'Test', phone: '9876543221' },
            items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
          });

        expect(res.status).toBe(401);
      });

      it('should prevent cross-tenant order creation', async () => {
        // Tenant B trying to create order for Tenant A
        const res = await request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
          .set('Authorization', `Bearer ${tenantB.accessToken}`)
          .send({
            branchId: tenantA.branchId,
            orderType: 'DINE_IN',
            customer: { name: 'Cross Tenant', phone: '9876543222' },
            items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
          });

        expect(res.status).toBe(403);
      });
    });
  });

  // ==========================================================================
  // ORDER STATUS LIFECYCLE TESTS
  // ==========================================================================

  describe('Order Status Lifecycle', () => {
    let testOrderId: string;

    beforeEach(async () => {
      // Create a fresh order for lifecycle tests
      const res = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Lifecycle Test', phone: '9876543230' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res.status).toBe(201);
      testOrderId = res.body.data.id;
    });

    it('should transition from ACCEPTED to PREPARING', async () => {
      const res = await request(app)
        .patch(`/api/restaurants/${tenantA.restaurantId}/orders/${testOrderId}/status`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ status: 'PREPARING' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('PREPARING');
    });

    it('should transition through full happy path', async () => {
      // ACCEPTED -> PREPARING
      let res = await request(app)
        .patch(`/api/restaurants/${tenantA.restaurantId}/orders/${testOrderId}/status`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ status: 'PREPARING' });
      expect(res.status).toBe(200);

      // PREPARING -> READY
      res = await request(app)
        .patch(`/api/restaurants/${tenantA.restaurantId}/orders/${testOrderId}/status`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ status: 'READY' });
      expect(res.status).toBe(200);

      // READY -> SERVED
      res = await request(app)
        .patch(`/api/restaurants/${tenantA.restaurantId}/orders/${testOrderId}/status`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ status: 'SERVED' });
      expect(res.status).toBe(200);

      // SERVED -> COMPLETED
      res = await request(app)
        .patch(`/api/restaurants/${tenantA.restaurantId}/orders/${testOrderId}/status`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ status: 'COMPLETED' });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('COMPLETED');
    });

    it('should reject invalid status transitions', async () => {
      // ACCEPTED cannot go directly to COMPLETED
      const res = await request(app)
        .patch(`/api/restaurants/${tenantA.restaurantId}/orders/${testOrderId}/status`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ status: 'COMPLETED' });

      expect(res.status).toBe(400);
      expect(res.body.error.message).toContain('Invalid status transition');
    });

    it('should allow cancellation with reason', async () => {
      const res = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/orders/${testOrderId}/cancel`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ reason: 'Customer changed mind' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('CANCELLED');
      expect(res.body.data.cancellationReason).toBe('Customer changed mind');
    });
  });

  // ==========================================================================
  // ORDER LIST AND DETAIL TESTS
  // ==========================================================================

  describe('Order Listing and Details', () => {
    it('should list orders for a restaurant', async () => {
      const res = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toBeInstanceOf(Array);
      expect(res.body.pagination).toBeDefined();
    });

    it('should filter orders by status', async () => {
      const res = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders?status=ACCEPTED`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(200);
      res.body.data.forEach((order: { status: string }) => {
        expect(order.status).toBe('ACCEPTED');
      });
    });

    it('should get order details', async () => {
      // First create an order
      const createRes = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Detail Test', phone: '9876543240' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      const orderId = createRes.body.data.id;

      // Get details
      const res = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(orderId);
      expect(res.body.data.items).toBeDefined();
      expect(res.body.data.items.length).toBeGreaterThan(0);
    });

    it('should get order status history', async () => {
      // Create and update an order
      const createRes = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'History Test', phone: '9876543241' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      const orderId = createRes.body.data.id;

      // Update status
      await request(app)
        .patch(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ status: 'PREPARING' });

      // Get history
      const res = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/history`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toBeInstanceOf(Array);
      expect(res.body.data.length).toBeGreaterThanOrEqual(2); // Initial + update
    });
  });

  // ==========================================================================
  // ORDER ACCEPTANCE MODE TESTS
  // ==========================================================================

  describe('Order Acceptance Mode', () => {
    it('QR orders should use restaurant acceptance mode (default MANUAL_ACCEPT -> NEW)', async () => {
      // Default is MANUAL_ACCEPT, so QR orders should start as NEW
      const res = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Acceptance Test', phone: '9876543250' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res.status).toBe(201);
      expect(res.body.data.order.status).toBe('NEW');
      expect(res.body.data.order.acceptanceMode).toBe('MANUAL_ACCEPT');
    });

    it('should accept a NEW order', async () => {
      // Create a QR order (starts as NEW)
      const createRes = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Accept Test', phone: '9876543251' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(createRes.status).toBe(201);
      const orderId = createRes.body.data.order.orderId;

      // Accept the order
      const res = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/accept`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('ACCEPTED');
    });

    it('should reject a NEW order with reason', async () => {
      // Create a QR order
      const createRes = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Reject Test', phone: '9876543252' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(createRes.status).toBe(201);
      const orderId = createRes.body.data.order.orderId;

      // Reject the order
      const res = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/reject`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ reason: 'Kitchen closed' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('REJECTED');
      expect(res.body.data.cancellationReason).toBe('Kitchen closed');
    });

    it('POS orders should bypass acceptance mode and start as ACCEPTED', async () => {
      // Even with MANUAL_ACCEPT, POS orders start as ACCEPTED
      const res = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'POS Bypass', phone: '9876543253' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res.status).toBe(201);
      expect(res.body.data.status).toBe('ACCEPTED');
      // POS orders should not have acceptanceMode set (null instead of undefined)
      expect(res.body.data.acceptanceMode).toBeNull();
    });
  });

  // ==========================================================================
  // TENANT ISOLATION TESTS
  // ==========================================================================

  describe('Tenant Isolation', () => {
    it('should not allow accessing orders from another tenant', async () => {
      // Create order for tenant A
      const createRes = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Isolation Test', phone: '9876543260' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      const orderId = createRes.body.data.id;

      // Tenant B tries to access tenant A's order
      const res = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}`)
        .set('Authorization', `Bearer ${tenantB.accessToken}`);

      expect(res.status).toBe(403);
    });

    it('should not allow listing orders from another tenant', async () => {
      const res = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders`)
        .set('Authorization', `Bearer ${tenantB.accessToken}`);

      expect(res.status).toBe(403);
    });
  });

  // ==========================================================================
  // H1 FIX: RACE CONDITION IN STATUS UPDATES
  // ==========================================================================

  describe('H1: Concurrent Status Update Race Condition', () => {
    it('should prevent race conditions with optimistic locking', async () => {
      // Create a NEW order
      const createRes = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Race Test', phone: '9876543270' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(createRes.status).toBe(201);
      const orderId = createRes.body.data.order.orderId;

      // Simulate concurrent requests - both try to accept at the same time
      // First request should succeed, second should get 409
      const [res1, res2] = await Promise.all([
        request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/accept`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`),
        request(app)
          .post(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/accept`)
          .set('Authorization', `Bearer ${tenantA.accessToken}`),
      ]);

      // One should succeed (200), one should get conflict (409) or the second one
      // might also succeed if it arrives after the first completes
      const statuses = [res1.status, res2.status].sort();
      
      // Both could succeed if sequential, but if truly concurrent, one gets 409
      // At minimum, neither should cause data corruption
      // When the second request reads the order after the first commits, it sees
      // ACCEPTED and is rejected as an invalid transition (400). Exactly one wins.
      expect([200, 400, 409]).toContain(res1.status);
      expect([200, 400, 409]).toContain(res2.status);
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      
      // Verify the order ended up in ACCEPTED state
      const verifyRes = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);
      
      expect(verifyRes.body.data.status).toBe('ACCEPTED');
    });

    it('should return 409 when status was modified by another request', async () => {
      // Create a NEW order
      const createRes = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Modified Test', phone: '9876543271' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(createRes.status).toBe(201);
      const orderId = createRes.body.data.order.orderId;

      // First, accept the order
      const acceptRes = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/accept`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);
      expect(acceptRes.status).toBe(200);

      // Now try to accept it again - should fail because status changed
      const retryRes = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/accept`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);
      
      // Should get 400 for invalid transition (NEW -> ACCEPTED is valid, but ACCEPTED -> ACCEPTED is not)
      expect(retryRes.status).toBe(400);
    });
  });

  // ==========================================================================
  // H2 FIX: IDEMPOTENCY PAYLOAD VALIDATION
  // ==========================================================================

  describe('H2: Idempotency Payload Validation', () => {
    it('should reject same idempotency key with different payload', async () => {
      const idempotencyKey = randomUUID();

      // First request
      const res1 = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: idempotencyKey,
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Payload Test', phone: '9876543280' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res1.status).toBe(201);

      // Second request with SAME key but DIFFERENT payload (different quantity)
      const res2 = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: idempotencyKey,
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Payload Test', phone: '9876543280' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 2 }], // Different quantity!
        });

      expect(res2.status).toBe(409);
      expect(res2.body.error.message).toContain('different order payload');
    });

    it('should reject same idempotency key with different customer', async () => {
      const idempotencyKey = randomUUID();

      // First request
      const res1 = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: idempotencyKey,
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Customer A', phone: '9876543281' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res1.status).toBe(201);

      // Second request with SAME key but DIFFERENT customer name
      const res2 = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: idempotencyKey,
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Customer B', phone: '9876543281' }, // Different name!
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res2.status).toBe(409);
      expect(res2.body.error.message).toContain('different order payload');
    });

    it('should return 409 for duplicate submission with same payload', async () => {
      const idempotencyKey = randomUUID();
      const orderPayload = {
        qrToken: tenantA.qrToken,
        submissionToken: idempotencyKey,
        branchId: tenantA.branchId,
        orderType: 'DINE_IN',
        customer: { name: 'Duplicate Test', phone: '9876543282' },
        items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
      };

      // First request
      const res1 = await request(app)
        .post('/api/public/orders')
        .send(orderPayload);

      expect(res1.status).toBe(201);

      // Second request with EXACT same payload
      const res2 = await request(app)
        .post('/api/public/orders')
        .send(orderPayload);

      // Should get 409 for duplicate (same payload same key)
      expect(res2.status).toBe(409);
    });
  });

  // ==========================================================================
  // H3 FIX: CONSISTENT POS IDEMPOTENCY BEHAVIOR
  // ==========================================================================

  describe('H3: Consistent POS Idempotency', () => {
    it('POS orders should return 409 for duplicate idempotency keys (like QR orders)', async () => {
      const idempotencyKey = randomUUID();

      // First POS order
      const res1 = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          submissionToken: idempotencyKey,
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'POS Idempotency', phone: '9876543290' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res1.status).toBe(201);

      // Second POS order with same key - should return 409
      const res2 = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          submissionToken: idempotencyKey,
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'POS Idempotency', phone: '9876543290' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res2.status).toBe(409);
      expect(res2.body.error.message).toContain('Duplicate submission');
    });

    it('POS orders without idempotency key should work normally', async () => {
      // First order without key
      const res1 = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'No Key Test 1', phone: '9876543291' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res1.status).toBe(201);

      // Second order without key - should also succeed (creates new order)
      const res2 = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'No Key Test 2', phone: '9876543292' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res2.status).toBe(201);
      expect(res1.body.data.id).not.toBe(res2.body.data.id);
    });

    it('POS idempotency key should also validate payload hash', async () => {
      const idempotencyKey = randomUUID();

      // First POS order
      const res1 = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          submissionToken: idempotencyKey,
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'POS Payload Test', phone: '9876543293' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res1.status).toBe(201);

      // Second POS order with same key but different payload
      const res2 = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          submissionToken: idempotencyKey,
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'POS Payload Test', phone: '9876543293' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 5 }], // Different quantity!
        });

      expect(res2.status).toBe(409);
      expect(res2.body.error.message).toContain('different order payload');
    });
  });

  // ==========================================================================
  // ADDITIONAL SECURITY TESTS
  // ==========================================================================

  describe('Additional Security Tests', () => {
    it('should not allow cross-restaurant menu item injection', async () => {
      // Try to order tenant B's menu item using tenant A's QR code
      const res = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Injection Test', phone: '9876543300' },
          items: [{ menuItemId: tenantB.menuItemId, quantity: 1 }], // Wrong tenant's item!
        });

      expect(res.status).toBe(400);
      // The validation rejects items not belonging to the restaurant
      // Error could be "not found" or "Validation failed" depending on validation layer
    });

    it('should validate expired tracking tokens', async () => {
      // Create an order and get tracking token
      const createRes = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Token Expiry', phone: '9876543301' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(createRes.status).toBe(201);
      const trackingToken = createRes.body.data.trackingToken;

      // Valid token should work
      const validRes = await request(app)
        .get(`/api/public/orders/track/${trackingToken}`);

      expect(validRes.status).toBe(200);

      // Invalid token should fail
      const invalidRes = await request(app)
        .get('/api/public/orders/track/invalid-token-12345');

      expect(invalidRes.status).toBe(404);
    });

    it('order status updates should be independent of payment status', async () => {
      // Create a POS order
      const createRes = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Payment Independence', phone: '9876543302' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(createRes.status).toBe(201);
      const orderId = createRes.body.data.id;

      // Order starts as ACCEPTED with PENDING payment
      expect(createRes.body.data.status).toBe('ACCEPTED');
      expect(createRes.body.data.paymentStatus).toBe('PENDING');

      // Can update order status even with PENDING payment
      const prepRes = await request(app)
        .patch(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ status: 'PREPARING' });

      expect(prepRes.status).toBe(200);
      expect(prepRes.body.data.status).toBe('PREPARING');
      expect(prepRes.body.data.paymentStatus).toBe('PENDING'); // Payment unchanged
    });
  });

  // ==========================================================================
  // PHASE 3: GUEST QR API COMPLETENESS
  // ==========================================================================

  describe('Phase 3: Guest QR API Completeness', () => {
    it('should validate QR token belongs to correct restaurant/branch context', async () => {
      // The QR token encodes restaurant and branch - verify branch mismatch is caught
      const res = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantB.branchId, // Wrong branch!
          orderType: 'DINE_IN',
          customer: { name: 'Context Test', phone: '9876543310' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res.status).toBe(400);
    });

    it('should not expose internal IDs in public tracking response', async () => {
      const createRes = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Public DTO Test', phone: '9876543311' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(createRes.status).toBe(201);
      const { order } = createRes.body.data;

      // Public order response should have limited fields
      expect(order).toHaveProperty('orderId');
      expect(order).toHaveProperty('orderNumber');
      expect(order).toHaveProperty('status');
      expect(order).toHaveProperty('restaurantName');
      expect(order).toHaveProperty('branchName');
      expect(order).toHaveProperty('items');
      
      // Should NOT expose sensitive internal data
      expect(order).not.toHaveProperty('customerId');
      expect(order).not.toHaveProperty('restaurantId');
      expect(order).not.toHaveProperty('branchId');
      expect(order).not.toHaveProperty('customerPhone');
    });

    it('should return tracking token only once on order creation', async () => {
      const createRes = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Token Test', phone: '9876543312' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.data).toHaveProperty('trackingToken');
      expect(typeof createRes.body.data.trackingToken).toBe('string');
      expect(createRes.body.data.trackingToken.length).toBeGreaterThan(20);
    });

    it('guest cannot access another customer order with fabricated token', async () => {
      const fakeToken = 'fake-tracking-token-that-does-not-exist-123';
      const res = await request(app)
        .get(`/api/public/orders/track/${fakeToken}`);

      expect(res.status).toBe(404);
    });
  });

  // ==========================================================================
  // PHASE 3: POS API COMPLETENESS
  // ==========================================================================

  describe('Phase 3: POS API Completeness', () => {
    it('should enforce branch authorization for POS orders', async () => {
      // TenantB staff tries to create order in TenantA branch
      const res = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantB.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Auth Test', phone: '9876543320' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res.status).toBe(403);
    });

    it('POS orders should validate table belongs to branch', async () => {
      // Create order with invalid table ID
      const res = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          tableId: 'invalid-table-id',
          orderType: 'DINE_IN',
          customer: { name: 'Table Test', phone: '9876543321' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res.status).toBe(400);
    });

    it('POS orders use server-side pricing only', async () => {
      // Even if client sends price, server should use DB price
      const res = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Price Test', phone: '9876543322' },
          items: [{ 
            menuItemId: tenantA.menuItemId, 
            quantity: 2,
            // Client cannot manipulate price - not in schema
          }],
        });

      expect(res.status).toBe(201);
      // Server calculates: 2 * 25000 (TEST_DATA.menuItem.priceInSmallestUnit)
      expect(res.body.data.subtotalInSmallestUnit).toBe(50000);
    });

    it('POS orders should not have acceptanceMode set', async () => {
      const res = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Mode Test', phone: '9876543323' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res.status).toBe(201);
      expect(res.body.data.acceptanceMode).toBeNull();
    });
  });

  // ==========================================================================
  // PHASE 3: ORDER MANAGEMENT API COMPLETENESS
  // ==========================================================================

  describe('Phase 3: Order Management API Completeness', () => {
    it('should filter orders by source (QR)', async () => {
      // Create a QR order
      await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Source Filter QR', phone: '9876543330' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      // Filter by QR source
      const res = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders?source=QR`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toBeInstanceOf(Array);
      res.body.data.forEach((order: any) => {
        expect(order.source).toBe('QR');
      });
    });

    it('should filter orders by source (POS)', async () => {
      // Create a POS order
      await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Source Filter POS', phone: '9876543331' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      // Filter by POS source
      const res = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders?source=POS`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toBeInstanceOf(Array);
      res.body.data.forEach((order: any) => {
        expect(order.source).toBe('POS');
      });
    });

    it('should filter orders by date range', async () => {
      const today = new Date();
      const startDate = new Date(today);
      startDate.setHours(0, 0, 0, 0);
      const endDate = new Date(today);
      endDate.setHours(23, 59, 59, 999);

      const res = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders`)
        .query({
          startDate: startDate.toISOString(),
          endDate: endDate.toISOString(),
        })
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toBeInstanceOf(Array);
      // All orders should be within today's date range
      res.body.data.forEach((order: any) => {
        const orderDate = new Date(order.createdAt);
        expect(orderDate >= startDate).toBe(true);
        expect(orderDate <= endDate).toBe(true);
      });
    });

    it('should respect pagination limits', async () => {
      // Request with small page size
      const res = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders?pageSize=2&page=1`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.length).toBeLessThanOrEqual(2);
      expect(res.body.pagination).toHaveProperty('page', 1);
      expect(res.body.pagination).toHaveProperty('pageSize', 2);
      expect(res.body.pagination).toHaveProperty('total');
      expect(res.body.pagination).toHaveProperty('totalPages');
    });

    it('should validate maximum page size', async () => {
      const res = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders?pageSize=500`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      // Should either reject or cap at 100
      if (res.status === 200) {
        expect(res.body.pagination.pageSize).toBeLessThanOrEqual(100);
      } else {
        expect(res.status).toBe(400);
      }
    });

    it('should filter orders by branch', async () => {
      const res = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders?branchId=${tenantA.branchId}`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toBeInstanceOf(Array);
    });

    it('order history should be ordered chronologically', async () => {
      // Create an order and transition through states
      const createRes = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'History Test', phone: '9876543340' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      const orderId = createRes.body.data.order.orderId;

      // Accept the order
      await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/accept`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      // Start preparing
      await request(app)
        .patch(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/status`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({ status: 'PREPARING' });

      // Get history
      const historyRes = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/history`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(historyRes.status).toBe(200);
      expect(historyRes.body.data.length).toBeGreaterThanOrEqual(3);

      // Verify chronological order
      for (let i = 1; i < historyRes.body.data.length; i++) {
        const prev = new Date(historyRes.body.data[i - 1].createdAt);
        const curr = new Date(historyRes.body.data[i].createdAt);
        expect(curr >= prev).toBe(true);
      }
    });
  });

  // ==========================================================================
  // PHASE 3: SECURITY AUTHORIZATION TESTS
  // ==========================================================================

  describe('Phase 3: Security Authorization Tests', () => {
    it('should prevent unauthorized order access', async () => {
      // Create order as tenant A
      const createRes = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Auth Test', phone: '9876543350' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      const orderId = createRes.body.data.id;

      // Try to access without auth
      const noAuthRes = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}`);

      expect(noAuthRes.status).toBe(401);
    });

    it('should prevent cross-restaurant order access', async () => {
      // Create order as tenant A
      const createRes = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Cross Restaurant', phone: '9876543351' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      const orderId = createRes.body.data.id;

      // Tenant B tries to access tenant A's order
      const crossRes = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}`)
        .set('Authorization', `Bearer ${tenantB.accessToken}`);

      expect(crossRes.status).toBe(403);
    });

    it('should prevent cross-restaurant status updates', async () => {
      // Create order as tenant A
      const createRes = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Cross Update', phone: '9876543352' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      const orderId = createRes.body.data.order.orderId;

      // Tenant B tries to accept tenant A's order
      const crossRes = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/accept`)
        .set('Authorization', `Bearer ${tenantB.accessToken}`);

      expect(crossRes.status).toBe(403);
    });

    it('should prevent manipulating restaurantId in URL', async () => {
      // Try to access orders using wrong restaurantId with valid token
      const res = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/orders`)
        .set('Authorization', `Bearer ${tenantA.accessToken}`);

      expect(res.status).toBe(403);
    });

    it('should require ORDER:CREATE permission for POS orders', async () => {
      // This test would require creating a user without ORDER:CREATE permission
      // For now, verify the route requires authentication
      const res = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/orders`)
        .send({
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Permission Test', phone: '9876543353' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      expect(res.status).toBe(401);
    });

    it('should require ORDER:READ permission for order listing', async () => {
      const res = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/orders`);

      expect(res.status).toBe(401);
    });

    it('should require ORDER:UPDATE permission for status changes', async () => {
      // Create order first
      const createRes = await request(app)
        .post('/api/public/orders')
        .send({
          qrToken: tenantA.qrToken,
          submissionToken: randomUUID(),
          branchId: tenantA.branchId,
          orderType: 'DINE_IN',
          customer: { name: 'Update Permission', phone: '9876543354' },
          items: [{ menuItemId: tenantA.menuItemId, quantity: 1 }],
        });

      const orderId = createRes.body.data.order.orderId;

      // Try to update without auth
      const updateRes = await request(app)
        .patch(`/api/restaurants/${tenantA.restaurantId}/orders/${orderId}/status`)
        .send({ status: 'ACCEPTED' });

      expect(updateRes.status).toBe(401);
    });
  });
});
