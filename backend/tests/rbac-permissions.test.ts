/**
 * RBAC Permission Enforcement Tests - SEC-009
 * Verifies that permission requirements are enforced on all M13 endpoints.
 * 
 * Test Strategy:
 * 1. Create users with different roles (WAITER, MANAGER, RESTAURANT_ADMIN)
 * 2. Verify that each role can only access endpoints they have permissions for
 * 3. Verify 403 Forbidden responses for insufficient permissions
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma, initTestJwtConfig } from './setup.js';
import { hashPassword } from '../src/utils/password.js';

const app = createApp();

// Test data constants
const TEST_RESTAURANT = {
  name: 'RBAC Test Restaurant',
  slug: 'rbac-test-restaurant',
};

const TEST_BRANCH = {
  name: 'RBAC Test Branch',
};

const WAITER_USER = {
  email: 'waiter@rbac.test',
  password: 'WaiterPass123!',
  name: 'Test Waiter',
};

const MANAGER_USER = {
  email: 'manager@rbac.test',
  password: 'ManagerPass123!',
  name: 'Test Manager',
};

const ADMIN_USER = {
  email: 'admin@rbac.test',
  password: 'AdminPass123!',
  name: 'Test Admin',
};

// Store test data
interface TestUserData {
  userId: string;
  accessToken: string;
}

interface TestSetup {
  restaurantId: string;
  branchId: string;
  categoryId: string;
  itemId: string;
  modifierGroupId: string;
  waiter: TestUserData;
  manager: TestUserData;
  admin: TestUserData;
}

let testData: TestSetup;

/**
 * Clean up all test data
 */
async function cleanupRbacTestData(): Promise<void> {
  const emails = [WAITER_USER.email, MANAGER_USER.email, ADMIN_USER.email];

  // Delete auth sessions
  await prisma.authSession.deleteMany({
    where: { user: { email: { in: emails } } },
  });

  // Delete branch menu availability
  await prisma.branchMenuAvailability.deleteMany({
    where: { branch: { restaurant: { slug: TEST_RESTAURANT.slug } } },
  });

  // Delete menu item modifier groups
  await prisma.menuItemModifierGroup.deleteMany({
    where: { menuItem: { restaurant: { slug: TEST_RESTAURANT.slug } } },
  });

  // Delete modifier options
  await prisma.modifierOption.deleteMany({
    where: { modifierGroup: { restaurant: { slug: TEST_RESTAURANT.slug } } },
  });

  // Delete modifier groups
  await prisma.modifierGroup.deleteMany({
    where: { restaurant: { slug: TEST_RESTAURANT.slug } },
  });

  // Delete menu items
  await prisma.menuItem.deleteMany({
    where: { restaurant: { slug: TEST_RESTAURANT.slug } },
  });

  // Delete menu categories
  await prisma.menuCategory.deleteMany({
    where: { restaurant: { slug: TEST_RESTAURANT.slug } },
  });

  // Delete branch staff assignments
  await prisma.branchStaffAssignment.deleteMany({
    where: { user: { email: { in: emails } } },
  });

  // Delete restaurant users
  await prisma.restaurantUser.deleteMany({
    where: { user: { email: { in: emails } } },
  });

  // Delete users
  await prisma.user.deleteMany({
    where: { email: { in: emails } },
  });

  // Delete branches
  await prisma.branch.deleteMany({
    where: { restaurant: { slug: TEST_RESTAURANT.slug } },
  });

  // Delete restaurant
  await prisma.restaurant.deleteMany({
    where: { slug: TEST_RESTAURANT.slug },
  });
}

/**
 * Create a user with a specific role and login to get access token
 */
async function createUserWithRole(
  userConfig: { email: string; password: string; name: string },
  roleName: 'WAITER' | 'MANAGER' | 'RESTAURANT_ADMIN',
  restaurantId: string,
  branchId: string
): Promise<TestUserData> {
  const role = await prisma.role.findFirst({
    where: { systemRole: roleName },
  });

  if (!role) {
    throw new Error(`Role ${roleName} not found. Run database seeds first.`);
  }

  const passwordHash = await hashPassword(userConfig.password);
  const user = await prisma.user.create({
    data: {
      email: userConfig.email,
      passwordHash,
      name: userConfig.name,
      isActive: true,
    },
  });

  // Create restaurant membership
  await prisma.restaurantUser.create({
    data: {
      userId: user.id,
      restaurantId,
    },
  });

  // Create branch staff assignment with role
  await prisma.branchStaffAssignment.create({
    data: {
      userId: user.id,
      branchId,
      roleId: role.id,
    },
  });

  // Login to get access token
  const loginResponse = await request(app)
    .post('/api/auth/login')
    .send({
      email: userConfig.email,
      password: userConfig.password,
    });

  const cookies = loginResponse.headers['set-cookie'] as string[];
  const accessCookie = cookies.find((c) => c.startsWith('access_token=')) || '';

  return {
    userId: user.id,
    accessToken: accessCookie,
  };
}

describe('RBAC Permission Enforcement - SEC-009', () => {
  beforeAll(async () => {
    initTestJwtConfig();
    await cleanupRbacTestData();

    // Create restaurant
    const restaurant = await prisma.restaurant.create({
      data: {
        name: TEST_RESTAURANT.name,
        slug: TEST_RESTAURANT.slug,
      },
    });

    // Create branch
    const branch = await prisma.branch.create({
      data: {
        name: TEST_BRANCH.name,
        restaurantId: restaurant.id,
      },
    });

    // Create category for testing
    const category = await prisma.menuCategory.create({
      data: {
        restaurantId: restaurant.id,
        name: 'RBAC Test Category',
      },
    });

    // Create menu item for testing
    const item = await prisma.menuItem.create({
      data: {
        restaurantId: restaurant.id,
        categoryId: category.id,
        name: 'RBAC Test Item',
        priceInSmallestUnit: 1000,
      },
    });

    // Create modifier group for testing
    const modifierGroup = await prisma.modifierGroup.create({
      data: {
        restaurantId: restaurant.id,
        name: 'RBAC Test Modifier',
      },
    });

    // Create users with different roles
    const waiter = await createUserWithRole(WAITER_USER, 'WAITER', restaurant.id, branch.id);
    const manager = await createUserWithRole(MANAGER_USER, 'MANAGER', restaurant.id, branch.id);
    const admin = await createUserWithRole(ADMIN_USER, 'RESTAURANT_ADMIN', restaurant.id, branch.id);

    testData = {
      restaurantId: restaurant.id,
      branchId: branch.id,
      categoryId: category.id,
      itemId: item.id,
      modifierGroupId: modifierGroup.id,
      waiter,
      manager,
      admin,
    };
  });

  afterAll(async () => {
    await cleanupRbacTestData();
    await prisma.$disconnect();
  });

  // =========================================================================
  // RESTAURANT PERMISSIONS
  // =========================================================================
  describe('Restaurant Permissions', () => {
    it('WAITER can read restaurant details (RESTAURANT:READ)', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${testData.restaurantId}`)
        .set('Cookie', testData.waiter.accessToken);

      expect(response.status).toBe(200);
    });

    it('WAITER cannot update restaurant (no RESTAURANT:UPDATE)', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${testData.restaurantId}`)
        .set('Cookie', testData.waiter.accessToken)
        .send({ name: 'Hacked Name' });

      expect(response.status).toBe(403);
    });

    it('MANAGER cannot update restaurant (no RESTAURANT:UPDATE)', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${testData.restaurantId}`)
        .set('Cookie', testData.manager.accessToken)
        .send({ name: 'Manager Update' });

      expect(response.status).toBe(403);
    });

    it('RESTAURANT_ADMIN can update restaurant (RESTAURANT:UPDATE)', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${testData.restaurantId}`)
        .set('Cookie', testData.admin.accessToken)
        .send({ description: 'Updated by admin' });

      expect(response.status).toBe(200);
    });
  });

  // =========================================================================
  // BRANCH PERMISSIONS
  // =========================================================================
  describe('Branch Permissions', () => {
    it('WAITER can read branch details (BRANCH:READ)', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${testData.restaurantId}/branches/${testData.branchId}`)
        .set('Cookie', testData.waiter.accessToken);

      expect(response.status).toBe(200);
    });

    it('WAITER cannot create branches (no BRANCH:CREATE)', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${testData.restaurantId}/branches`)
        .set('Cookie', testData.waiter.accessToken)
        .send({ name: 'Waiter Branch' });

      expect(response.status).toBe(403);
    });

    it('WAITER cannot update branches (no BRANCH:UPDATE)', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${testData.restaurantId}/branches/${testData.branchId}`)
        .set('Cookie', testData.waiter.accessToken)
        .send({ name: 'Waiter Update' });

      expect(response.status).toBe(403);
    });

    it('MANAGER can update branches (BRANCH:UPDATE)', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${testData.restaurantId}/branches/${testData.branchId}`)
        .set('Cookie', testData.manager.accessToken)
        .send({ address: 'Updated by manager' });

      expect(response.status).toBe(200);
    });

    it('MANAGER cannot create branches (no BRANCH:CREATE)', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${testData.restaurantId}/branches`)
        .set('Cookie', testData.manager.accessToken)
        .send({ name: 'Manager Branch' });

      expect(response.status).toBe(403);
    });

    it('RESTAURANT_ADMIN can create branches (BRANCH:CREATE)', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${testData.restaurantId}/branches`)
        .set('Cookie', testData.admin.accessToken)
        .send({ name: 'Admin Created Branch' });

      expect(response.status).toBe(201);

      // Clean up: delete the created branch
      if (response.body.data?.id) {
        await prisma.branch.delete({ where: { id: response.body.data.id } });
      }
    });

    it('MANAGER cannot delete branches (no BRANCH:DELETE)', async () => {
      const response = await request(app)
        .delete(`/api/restaurants/${testData.restaurantId}/branches/${testData.branchId}`)
        .set('Cookie', testData.manager.accessToken);

      expect(response.status).toBe(403);
    });
  });

  // =========================================================================
  // MENU PERMISSIONS
  // =========================================================================
  describe('Menu Category Permissions', () => {
    it('WAITER can read categories (MENU:READ)', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${testData.restaurantId}/categories`)
        .set('Cookie', testData.waiter.accessToken);

      expect(response.status).toBe(200);
    });

    it('WAITER cannot create categories (no MENU:CREATE)', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${testData.restaurantId}/categories`)
        .set('Cookie', testData.waiter.accessToken)
        .send({ name: 'Waiter Category' });

      expect(response.status).toBe(403);
    });

    it('WAITER cannot update categories (no MENU:UPDATE)', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${testData.restaurantId}/categories/${testData.categoryId}`)
        .set('Cookie', testData.waiter.accessToken)
        .send({ name: 'Waiter Update' });

      expect(response.status).toBe(403);
    });

    it('MANAGER can update categories (MENU:UPDATE)', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${testData.restaurantId}/categories/${testData.categoryId}`)
        .set('Cookie', testData.manager.accessToken)
        .send({ description: 'Manager description' });

      expect(response.status).toBe(200);
    });

    it('MANAGER cannot create categories (no MENU:CREATE)', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${testData.restaurantId}/categories`)
        .set('Cookie', testData.manager.accessToken)
        .send({ name: 'Manager Category' });

      expect(response.status).toBe(403);
    });

    it('RESTAURANT_ADMIN can create categories (MENU:CREATE)', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${testData.restaurantId}/categories`)
        .set('Cookie', testData.admin.accessToken)
        .send({ name: 'Admin Category' });

      expect(response.status).toBe(201);

      // Clean up
      if (response.body.data?.id) {
        await prisma.menuCategory.delete({ where: { id: response.body.data.id } });
      }
    });
  });

  describe('Menu Item Permissions', () => {
    it('WAITER can read menu items (MENU:READ)', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${testData.restaurantId}/items`)
        .set('Cookie', testData.waiter.accessToken);

      expect(response.status).toBe(200);
    });

    it('WAITER cannot create menu items (no MENU:CREATE)', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${testData.restaurantId}/items`)
        .set('Cookie', testData.waiter.accessToken)
        .send({
          categoryId: testData.categoryId,
          name: 'Waiter Item',
          priceInSmallestUnit: 500,
        });

      expect(response.status).toBe(403);
    });

    it('MANAGER cannot create menu items (no MENU:CREATE)', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${testData.restaurantId}/items`)
        .set('Cookie', testData.manager.accessToken)
        .send({
          categoryId: testData.categoryId,
          name: 'Manager Item',
          priceInSmallestUnit: 500,
        });

      expect(response.status).toBe(403);
    });

    it('MANAGER can update menu items (MENU:UPDATE)', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${testData.restaurantId}/items/${testData.itemId}`)
        .set('Cookie', testData.manager.accessToken)
        .send({ description: 'Manager description' });

      expect(response.status).toBe(200);
    });

    it('RESTAURANT_ADMIN can create menu items (MENU:CREATE)', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${testData.restaurantId}/items`)
        .set('Cookie', testData.admin.accessToken)
        .send({
          categoryId: testData.categoryId,
          name: 'Admin Item',
          priceInSmallestUnit: 999,
        });

      expect(response.status).toBe(201);

      // Clean up
      if (response.body.data?.id) {
        await prisma.menuItem.delete({ where: { id: response.body.data.id } });
      }
    });

    it('MANAGER cannot delete menu items (no MENU:DELETE)', async () => {
      const response = await request(app)
        .delete(`/api/restaurants/${testData.restaurantId}/items/${testData.itemId}`)
        .set('Cookie', testData.manager.accessToken);

      expect(response.status).toBe(403);
    });
  });

  describe('Modifier Permissions', () => {
    it('WAITER can read modifier groups (MENU:READ)', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${testData.restaurantId}/modifier-groups`)
        .set('Cookie', testData.waiter.accessToken);

      expect(response.status).toBe(200);
    });

    it('WAITER cannot create modifier groups (no MENU:CREATE)', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${testData.restaurantId}/modifier-groups`)
        .set('Cookie', testData.waiter.accessToken)
        .send({ name: 'Waiter Modifier' });

      expect(response.status).toBe(403);
    });

    it('MANAGER can update modifier groups (MENU:UPDATE)', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${testData.restaurantId}/modifier-groups/${testData.modifierGroupId}`)
        .set('Cookie', testData.manager.accessToken)
        .send({ description: 'Manager updated' });

      expect(response.status).toBe(200);
    });

    it('RESTAURANT_ADMIN can create modifier groups (MENU:CREATE)', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${testData.restaurantId}/modifier-groups`)
        .set('Cookie', testData.admin.accessToken)
        .send({ name: 'Admin Modifier' });

      expect(response.status).toBe(201);

      // Clean up
      if (response.body.data?.id) {
        await prisma.modifierGroup.delete({ where: { id: response.body.data.id } });
      }
    });
  });

  describe('Branch Availability Permissions', () => {
    it('WAITER can read availability (MENU:READ)', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${testData.restaurantId}/branches/${testData.branchId}/availability`)
        .set('Cookie', testData.waiter.accessToken);

      expect(response.status).toBe(200);
    });

    it('WAITER cannot update availability (no MENU:UPDATE)', async () => {
      const response = await request(app)
        .put(`/api/restaurants/${testData.restaurantId}/branches/${testData.branchId}/availability/${testData.itemId}`)
        .set('Cookie', testData.waiter.accessToken)
        .send({ isAvailable: false });

      expect(response.status).toBe(403);
    });

    it('MANAGER can update availability (MENU:UPDATE)', async () => {
      const response = await request(app)
        .put(`/api/restaurants/${testData.restaurantId}/branches/${testData.branchId}/availability/${testData.itemId}`)
        .set('Cookie', testData.manager.accessToken)
        .send({ isAvailable: false });

      expect(response.status).toBe(200);

      // Reset availability
      await request(app)
        .put(`/api/restaurants/${testData.restaurantId}/branches/${testData.branchId}/availability/${testData.itemId}`)
        .set('Cookie', testData.manager.accessToken)
        .send({ isAvailable: true });
    });

    it('WAITER cannot bulk update availability (no MENU:UPDATE)', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${testData.restaurantId}/branches/${testData.branchId}/availability/bulk`)
        .set('Cookie', testData.waiter.accessToken)
        .send({
          items: [{ menuItemId: testData.itemId, isAvailable: false }],
        });

      expect(response.status).toBe(403);
    });
  });

  // =========================================================================
  // PERMISSION HIERARCHY TESTS
  // =========================================================================
  describe('Permission Hierarchy', () => {
    it('RESTAURANT_ADMIN has access to all operations the lower roles have', async () => {
      // Admin can read (like WAITER)
      const readResponse = await request(app)
        .get(`/api/restaurants/${testData.restaurantId}/items`)
        .set('Cookie', testData.admin.accessToken);
      expect(readResponse.status).toBe(200);

      // Admin can update (like MANAGER)
      const updateResponse = await request(app)
        .patch(`/api/restaurants/${testData.restaurantId}/items/${testData.itemId}`)
        .set('Cookie', testData.admin.accessToken)
        .send({ isPopular: true });
      expect(updateResponse.status).toBe(200);
    });

    it('MANAGER has access to operations WAITER has', async () => {
      // Manager can read (like WAITER)
      const readResponse = await request(app)
        .get(`/api/restaurants/${testData.restaurantId}/items`)
        .set('Cookie', testData.manager.accessToken);
      expect(readResponse.status).toBe(200);
    });
  });

  // =========================================================================
  // ERROR RESPONSE FORMAT TESTS
  // =========================================================================
  describe('Error Response Format', () => {
    it('Returns proper 403 error format for insufficient permissions', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${testData.restaurantId}/items`)
        .set('Cookie', testData.waiter.accessToken)
        .send({
          categoryId: testData.categoryId,
          name: 'Forbidden Item',
          priceInSmallestUnit: 100,
        });

      expect(response.status).toBe(403);
      expect(response.body.success).toBe(false);
      expect(response.body.error).toBeDefined();
      expect(response.body.error.message).toBe('Insufficient permissions');
    });
  });
});
