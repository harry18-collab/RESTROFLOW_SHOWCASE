/**
 * Multi-Tenant Isolation Tests - SEC-008
 * Verifies that users from one restaurant cannot access resources from another restaurant.
 * 
 * Test Strategy:
 * 1. Create two independent restaurants (A and B) with their own users
 * 2. Authenticate as User A (MANAGER role, not SUPER_ADMIN)
 * 3. Attempt to access Restaurant B's resources
 * 4. Verify all cross-tenant attempts are rejected with 403 or 404
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma, initTestJwtConfig } from './setup.js';
import { hashPassword } from '../src/utils/password.js';

const app = createApp();

// Test data constants - unique slugs/emails to avoid conflicts
const TENANT_A = {
  restaurant: { name: 'Tenant A Restaurant', slug: 'tenant-a-isolation-test' },
  branch: { name: 'Tenant A Branch' },
  user: { email: 'tenant-a-user@isolation.test', password: 'TenantA123!', name: 'Tenant A User' },
  category: { name: 'Tenant A Category', description: 'Category for Tenant A' },
  item: { name: 'Tenant A Item', priceInSmallestUnit: 1000 },
  modifierGroup: { name: 'Tenant A Modifier Group' },
  modifierOption: { name: 'Tenant A Option', priceInSmallestUnit: 100 },
};

const TENANT_B = {
  restaurant: { name: 'Tenant B Restaurant', slug: 'tenant-b-isolation-test' },
  branch: { name: 'Tenant B Branch' },
  user: { email: 'tenant-b-user@isolation.test', password: 'TenantB123!', name: 'Tenant B User' },
  category: { name: 'Tenant B Category', description: 'Category for Tenant B' },
  item: { name: 'Tenant B Item', priceInSmallestUnit: 2000 },
  modifierGroup: { name: 'Tenant B Modifier Group' },
  modifierOption: { name: 'Tenant B Option', priceInSmallestUnit: 200 },
};

// Store created IDs for cross-tenant access attempts
interface TenantData {
  restaurantId: string;
  branchId: string;
  userId: string;
  categoryId: string;
  itemId: string;
  modifierGroupId: string;
  modifierOptionId: string;
  accessToken: string;
}

let tenantA: TenantData;
let tenantB: TenantData;

/**
 * Clean up all test data for tenant isolation tests
 */
async function cleanupTenantIsolationTestData(): Promise<void> {
  // Delete in order respecting foreign key constraints
  
  // Delete auth sessions
  await prisma.authSession.deleteMany({
    where: {
      user: {
        email: { in: [TENANT_A.user.email, TENANT_B.user.email] },
      },
    },
  });

  // Delete branch menu availability
  await prisma.branchMenuAvailability.deleteMany({
    where: {
      branch: {
        restaurant: {
          slug: { in: [TENANT_A.restaurant.slug, TENANT_B.restaurant.slug] },
        },
      },
    },
  });

  // Delete menu item modifier groups (junction table)
  await prisma.menuItemModifierGroup.deleteMany({
    where: {
      menuItem: {
        restaurant: {
          slug: { in: [TENANT_A.restaurant.slug, TENANT_B.restaurant.slug] },
        },
      },
    },
  });

  // Delete modifier options
  await prisma.modifierOption.deleteMany({
    where: {
      modifierGroup: {
        restaurant: {
          slug: { in: [TENANT_A.restaurant.slug, TENANT_B.restaurant.slug] },
        },
      },
    },
  });

  // Delete modifier groups
  await prisma.modifierGroup.deleteMany({
    where: {
      restaurant: {
        slug: { in: [TENANT_A.restaurant.slug, TENANT_B.restaurant.slug] },
      },
    },
  });

  // Delete menu items
  await prisma.menuItem.deleteMany({
    where: {
      restaurant: {
        slug: { in: [TENANT_A.restaurant.slug, TENANT_B.restaurant.slug] },
      },
    },
  });

  // Delete menu categories
  await prisma.menuCategory.deleteMany({
    where: {
      restaurant: {
        slug: { in: [TENANT_A.restaurant.slug, TENANT_B.restaurant.slug] },
      },
    },
  });

  // Delete branch staff assignments
  await prisma.branchStaffAssignment.deleteMany({
    where: {
      user: {
        email: { in: [TENANT_A.user.email, TENANT_B.user.email] },
      },
    },
  });

  // Delete restaurant users
  await prisma.restaurantUser.deleteMany({
    where: {
      user: {
        email: { in: [TENANT_A.user.email, TENANT_B.user.email] },
      },
    },
  });

  // Delete users
  await prisma.user.deleteMany({
    where: {
      email: { in: [TENANT_A.user.email, TENANT_B.user.email] },
    },
  });

  // Delete branches
  await prisma.branch.deleteMany({
    where: {
      restaurant: {
        slug: { in: [TENANT_A.restaurant.slug, TENANT_B.restaurant.slug] },
      },
    },
  });

  // Delete restaurants
  await prisma.restaurant.deleteMany({
    where: {
      slug: { in: [TENANT_A.restaurant.slug, TENANT_B.restaurant.slug] },
    },
  });
}

/**
 * Create a complete tenant with all resources for testing
 * Uses RESTAURANT_ADMIN role (not SUPER_ADMIN) to have full permissions
 * while still testing proper tenant isolation
 */
async function createTenant(config: typeof TENANT_A): Promise<TenantData> {
  // Find RESTAURANT_ADMIN role (not SUPER_ADMIN to test actual isolation)
  // RESTAURANT_ADMIN has all MENU permissions needed to test service-layer isolation
  const restaurantAdminRole = await prisma.role.findFirst({
    where: { systemRole: 'RESTAURANT_ADMIN' },
  });

  if (!restaurantAdminRole) {
    throw new Error('RESTAURANT_ADMIN role not found. Run database seeds first.');
  }

  // Create restaurant
  const restaurant = await prisma.restaurant.create({
    data: {
      name: config.restaurant.name,
      slug: config.restaurant.slug,
    },
  });

  // Create branch
  const branch = await prisma.branch.create({
    data: {
      name: config.branch.name,
      restaurantId: restaurant.id,
    },
  });

  // Create user
  const passwordHash = await hashPassword(config.user.password);
  const user = await prisma.user.create({
    data: {
      email: config.user.email,
      passwordHash,
      name: config.user.name,
      isActive: true,
    },
  });

  // Create restaurant membership
  await prisma.restaurantUser.create({
    data: {
      userId: user.id,
      restaurantId: restaurant.id,
    },
  });

  // Create branch staff assignment with RESTAURANT_ADMIN role
  await prisma.branchStaffAssignment.create({
    data: {
      userId: user.id,
      branchId: branch.id,
      roleId: restaurantAdminRole.id,
    },
  });

  // Create menu category
  const category = await prisma.menuCategory.create({
    data: {
      restaurantId: restaurant.id,
      name: config.category.name,
      description: config.category.description,
    },
  });

  // Create menu item
  const item = await prisma.menuItem.create({
    data: {
      restaurantId: restaurant.id,
      categoryId: category.id,
      name: config.item.name,
      priceInSmallestUnit: config.item.priceInSmallestUnit,
    },
  });

  // Create modifier group
  const modifierGroup = await prisma.modifierGroup.create({
    data: {
      restaurantId: restaurant.id,
      name: config.modifierGroup.name,
    },
  });

  // Create modifier option
  const modifierOption = await prisma.modifierOption.create({
    data: {
      modifierGroupId: modifierGroup.id,
      name: config.modifierOption.name,
      priceInSmallestUnit: config.modifierOption.priceInSmallestUnit,
    },
  });

  // Login to get access token
  const loginResponse = await request(app)
    .post('/api/auth/login')
    .send({
      email: config.user.email,
      password: config.user.password,
    });

  const cookies = loginResponse.headers['set-cookie'] as string[];
  const accessCookie = cookies.find((c) => c.startsWith('access_token=')) || '';

  return {
    restaurantId: restaurant.id,
    branchId: branch.id,
    userId: user.id,
    categoryId: category.id,
    itemId: item.id,
    modifierGroupId: modifierGroup.id,
    modifierOptionId: modifierOption.id,
    accessToken: accessCookie,
  };
}

describe('Multi-Tenant Isolation - SEC-008', () => {
  beforeAll(async () => {
    initTestJwtConfig();
    await cleanupTenantIsolationTestData();
    
    // Create two independent tenants
    tenantA = await createTenant(TENANT_A);
    tenantB = await createTenant(TENANT_B);
  });

  afterAll(async () => {
    await cleanupTenantIsolationTestData();
    await prisma.$disconnect();
  });

  // =========================================================================
  // RESTAURANT ACCESS ISOLATION
  // =========================================================================
  describe('Restaurant Access Isolation', () => {
    it('User A cannot access Restaurant B details', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}`)
        .set('Cookie', tenantA.accessToken);

      // Should return 403 (access denied) or 404 (not found - doesn't reveal existence)
      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot update Restaurant B', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${tenantB.restaurantId}`)
        .set('Cookie', tenantA.accessToken)
        .send({ name: 'Hacked Restaurant Name' });

      expect([403, 404]).toContain(response.status);
    });

    it('User A list only shows Restaurant A', async () => {
      const response = await request(app)
        .get('/api/restaurants')
        .set('Cookie', tenantA.accessToken);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      
      const restaurants = response.body.data;
      expect(Array.isArray(restaurants)).toBe(true);
      
      // Should only contain Tenant A's restaurant
      const restaurantIds = restaurants.map((r: { id: string }) => r.id);
      expect(restaurantIds).toContain(tenantA.restaurantId);
      expect(restaurantIds).not.toContain(tenantB.restaurantId);
    });
  });

  // =========================================================================
  // BRANCH ACCESS ISOLATION
  // =========================================================================
  describe('Branch Access Isolation', () => {
    it('User A cannot list branches from Restaurant B', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/branches`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot get branch details from Restaurant B', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/branches/${tenantB.branchId}`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot create branch in Restaurant B', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${tenantB.restaurantId}/branches`)
        .set('Cookie', tenantA.accessToken)
        .send({ name: 'Hacked Branch' });

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot update branch in Restaurant B', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${tenantB.restaurantId}/branches/${tenantB.branchId}`)
        .set('Cookie', tenantA.accessToken)
        .send({ name: 'Hacked Branch Name' });

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot delete branch from Restaurant B', async () => {
      const response = await request(app)
        .delete(`/api/restaurants/${tenantB.restaurantId}/branches/${tenantB.branchId}`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot access Restaurant B branch using Restaurant A URL path', async () => {
      // Attempt to access Tenant B's branch but through Tenant A's restaurant URL
      // This tests if branchId is validated against restaurantId
      const response = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantB.branchId}`)
        .set('Cookie', tenantA.accessToken);

      // Should return 404 because branch doesn't belong to that restaurant
      expect(response.status).toBe(404);
    });
  });

  // =========================================================================
  // MENU CATEGORY ACCESS ISOLATION
  // =========================================================================
  describe('Menu Category Access Isolation', () => {
    it('User A cannot list categories from Restaurant B', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/categories`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot get category details from Restaurant B', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/categories/${tenantB.categoryId}`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot create category in Restaurant B', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${tenantB.restaurantId}/categories`)
        .set('Cookie', tenantA.accessToken)
        .send({ name: 'Hacked Category' });

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot update category in Restaurant B', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${tenantB.restaurantId}/categories/${tenantB.categoryId}`)
        .set('Cookie', tenantA.accessToken)
        .send({ name: 'Hacked Category Name' });

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot delete category from Restaurant B', async () => {
      const response = await request(app)
        .delete(`/api/restaurants/${tenantB.restaurantId}/categories/${tenantB.categoryId}`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot access Restaurant B category using Restaurant A URL path', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/categories/${tenantB.categoryId}`)
        .set('Cookie', tenantA.accessToken);

      expect(response.status).toBe(404);
    });
  });

  // =========================================================================
  // MENU ITEM ACCESS ISOLATION
  // =========================================================================
  describe('Menu Item Access Isolation', () => {
    it('User A cannot list items from Restaurant B', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/items`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot get item details from Restaurant B', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/items/${tenantB.itemId}`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot create item in Restaurant B', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${tenantB.restaurantId}/items`)
        .set('Cookie', tenantA.accessToken)
        .send({
          name: 'Hacked Item',
          categoryId: tenantB.categoryId,
          priceInSmallestUnit: 999,
        });

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot update item in Restaurant B', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${tenantB.restaurantId}/items/${tenantB.itemId}`)
        .set('Cookie', tenantA.accessToken)
        .send({ name: 'Hacked Item Name' });

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot delete item from Restaurant B', async () => {
      const response = await request(app)
        .delete(`/api/restaurants/${tenantB.restaurantId}/items/${tenantB.itemId}`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot create item in Restaurant A with category from Restaurant B', async () => {
      // Cross-tenant category reference attack
      const response = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/items`)
        .set('Cookie', tenantA.accessToken)
        .send({
          name: 'Cross-tenant Attack Item',
          categoryId: tenantB.categoryId, // Using Tenant B's category!
          priceInSmallestUnit: 999,
        });

      // Should fail because category doesn't belong to Restaurant A
      expect(response.status).toBe(404);
    });

    it('User A cannot access Restaurant B item using Restaurant A URL path', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/items/${tenantB.itemId}`)
        .set('Cookie', tenantA.accessToken);

      expect(response.status).toBe(404);
    });
  });

  // =========================================================================
  // MODIFIER GROUP ACCESS ISOLATION
  // =========================================================================
  describe('Modifier Group Access Isolation', () => {
    it('User A cannot list modifier groups from Restaurant B', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/modifier-groups`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot get modifier group details from Restaurant B', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/modifier-groups/${tenantB.modifierGroupId}`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot create modifier group in Restaurant B', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${tenantB.restaurantId}/modifier-groups`)
        .set('Cookie', tenantA.accessToken)
        .send({ name: 'Hacked Modifier Group' });

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot update modifier group in Restaurant B', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${tenantB.restaurantId}/modifier-groups/${tenantB.modifierGroupId}`)
        .set('Cookie', tenantA.accessToken)
        .send({ name: 'Hacked Modifier Group Name' });

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot delete modifier group from Restaurant B', async () => {
      const response = await request(app)
        .delete(`/api/restaurants/${tenantB.restaurantId}/modifier-groups/${tenantB.modifierGroupId}`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot add option to modifier group in Restaurant B', async () => {
      const response = await request(app)
        .post(`/api/restaurants/${tenantB.restaurantId}/modifier-groups/${tenantB.modifierGroupId}/options`)
        .set('Cookie', tenantA.accessToken)
        .send({ name: 'Hacked Option', priceInSmallestUnit: 100 });

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot update option in modifier group from Restaurant B', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${tenantB.restaurantId}/modifier-groups/${tenantB.modifierGroupId}/options/${tenantB.modifierOptionId}`)
        .set('Cookie', tenantA.accessToken)
        .send({ name: 'Hacked Option Name' });

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot delete option from modifier group in Restaurant B', async () => {
      const response = await request(app)
        .delete(`/api/restaurants/${tenantB.restaurantId}/modifier-groups/${tenantB.modifierGroupId}/options/${tenantB.modifierOptionId}`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot access Restaurant B modifier group using Restaurant A URL path', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/modifier-groups/${tenantB.modifierGroupId}`)
        .set('Cookie', tenantA.accessToken);

      expect(response.status).toBe(404);
    });
  });

  // =========================================================================
  // CROSS-TENANT MODIFIER ATTACHMENT ATTACK
  // =========================================================================
  describe('Cross-Tenant Modifier Attachment Attack', () => {
    it('User A cannot attach Restaurant B modifier group to Restaurant A item', async () => {
      // This is a critical cross-tenant attack vector:
      // User tries to attach a modifier group from another restaurant to their item
      const response = await request(app)
        .post(`/api/restaurants/${tenantA.restaurantId}/items/${tenantA.itemId}/modifier-groups`)
        .set('Cookie', tenantA.accessToken)
        .send({ modifierGroupId: tenantB.modifierGroupId });

      // Should fail because modifier group doesn't belong to Restaurant A
      expect(response.status).toBe(404);
    });

    it('User A cannot view modifier groups attached to Restaurant B items', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/items/${tenantB.itemId}/modifier-groups`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });
  });

  // =========================================================================
  // BRANCH AVAILABILITY ACCESS ISOLATION
  // =========================================================================
  describe('Branch Availability Access Isolation', () => {
    it('User A cannot get availability for Restaurant B branch', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}/branches/${tenantB.branchId}/availability`)
        .set('Cookie', tenantA.accessToken);

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot set item availability for Restaurant B branch', async () => {
      const response = await request(app)
        .put(`/api/restaurants/${tenantB.restaurantId}/branches/${tenantB.branchId}/availability/${tenantB.itemId}`)
        .set('Cookie', tenantA.accessToken)
        .send({ isAvailable: false });

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot bulk update availability for Restaurant B branch', async () => {
      const response = await request(app)
        .patch(`/api/restaurants/${tenantB.restaurantId}/branches/${tenantB.branchId}/availability/bulk`)
        .set('Cookie', tenantA.accessToken)
        .send({
          items: [{ menuItemId: tenantB.itemId, isAvailable: false }],
        });

      expect([403, 404]).toContain(response.status);
    });

    it('User A cannot access Restaurant B branch availability using Restaurant A URL path', async () => {
      // Attempt to access via Restaurant A's URL but with Tenant B's branch
      const response = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantB.branchId}/availability`)
        .set('Cookie', tenantA.accessToken);

      // Should return 404 because branch doesn't belong to Restaurant A
      expect(response.status).toBe(404);
    });

    it('User A cannot modify availability for Restaurant B item in Restaurant A branch', async () => {
      // Cross-tenant item reference in availability
      const response = await request(app)
        .put(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/availability/${tenantB.itemId}`)
        .set('Cookie', tenantA.accessToken)
        .send({ isAvailable: false });

      // Should fail because item doesn't belong to Restaurant A
      expect(response.status).toBe(404);
    });
  });

  // =========================================================================
  // POSITIVE TESTS - Verify Own Tenant Access Works
  // =========================================================================
  describe('Positive Tests - Own Tenant Access Works', () => {
    it('User A can access their own restaurant', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}`)
        .set('Cookie', tenantA.accessToken);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
      expect(response.body.data.id).toBe(tenantA.restaurantId);
    });

    it('User A can list their own branches', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/branches`)
        .set('Cookie', tenantA.accessToken);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
    });

    it('User A can list their own categories', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/categories`)
        .set('Cookie', tenantA.accessToken);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
    });

    it('User A can list their own items', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/items`)
        .set('Cookie', tenantA.accessToken);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
    });

    it('User A can list their own modifier groups', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/modifier-groups`)
        .set('Cookie', tenantA.accessToken);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
    });

    it('User A can get their own branch availability', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}/branches/${tenantA.branchId}/availability`)
        .set('Cookie', tenantA.accessToken);

      expect(response.status).toBe(200);
      expect(response.body.success).toBe(true);
    });

    it('User B can access their own resources independently', async () => {
      // Verify Tenant B isolation works both ways
      const restaurantResponse = await request(app)
        .get(`/api/restaurants/${tenantB.restaurantId}`)
        .set('Cookie', tenantB.accessToken);

      expect(restaurantResponse.status).toBe(200);
      expect(restaurantResponse.body.data.id).toBe(tenantB.restaurantId);

      // User B cannot access Tenant A
      const crossAccessResponse = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}`)
        .set('Cookie', tenantB.accessToken);

      expect([403, 404]).toContain(crossAccessResponse.status);
    });
  });

  // =========================================================================
  // AUTHENTICATION BOUNDARY TESTS
  // =========================================================================
  describe('Authentication Boundary Tests', () => {
    it('Unauthenticated requests cannot access any tenant resources', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}`);

      expect(response.status).toBe(401);
    });

    it('Invalid token cannot access any tenant resources', async () => {
      const response = await request(app)
        .get(`/api/restaurants/${tenantA.restaurantId}`)
        .set('Cookie', 'access_token=invalid.token.here');

      expect(response.status).toBe(401);
    });
  });
});
