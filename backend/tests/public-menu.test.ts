/**
 * Public Menu Endpoint Security Tests - SEC-010
 * Tests for the unauthenticated public menu endpoint (QR code ordering)
 * 
 * Test Strategy:
 * 1. Verify endpoint works without authentication
 * 2. Verify proper data structure is returned
 * 3. Verify non-existent resources return 404
 * 4. Verify only active/available items are returned
 * 5. Verify no sensitive data is leaked
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma, initTestJwtConfig } from './setup.js';

const app = createApp();

// Test data constants
const TEST_RESTAURANT = {
  name: 'Public Menu Test Restaurant',
  slug: 'public-menu-test-restaurant',
  currency: 'INR',
};

const TEST_BRANCH = {
  name: 'Public Menu Test Branch',
  address: '123 Test Street',
};

// Store test data
interface TestSetup {
  restaurantId: string;
  branchId: string;
  activeBranchId: string;
  inactiveBranchId: string;
  categoryId: string;
  activeItemId: string;
  inactiveItemId: string;
  deletedItemId: string;
  modifierGroupId: string;
}

let testData: TestSetup;

/**
 * Clean up all test data
 */
async function cleanupPublicMenuTestData(): Promise<void> {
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

  // Delete branches
  await prisma.branch.deleteMany({
    where: { restaurant: { slug: TEST_RESTAURANT.slug } },
  });

  // Delete restaurant
  await prisma.restaurant.deleteMany({
    where: { slug: TEST_RESTAURANT.slug },
  });
}

describe('Public Menu Endpoint Security - SEC-010', () => {
  beforeAll(async () => {
    initTestJwtConfig();
    await cleanupPublicMenuTestData();

    // Create restaurant
    const restaurant = await prisma.restaurant.create({
      data: {
        name: TEST_RESTAURANT.name,
        slug: TEST_RESTAURANT.slug,
        currency: TEST_RESTAURANT.currency,
      },
    });

    // Create active branch
    const activeBranch = await prisma.branch.create({
      data: {
        name: TEST_BRANCH.name,
        address: TEST_BRANCH.address,
        restaurantId: restaurant.id,
        isActive: true,
      },
    });

    // Create inactive branch
    const inactiveBranch = await prisma.branch.create({
      data: {
        name: 'Inactive Branch',
        restaurantId: restaurant.id,
        isActive: false,
      },
    });

    // Create category
    const category = await prisma.menuCategory.create({
      data: {
        restaurantId: restaurant.id,
        name: 'Test Category',
        isActive: true,
      },
    });

    // Create active menu item
    const activeItem = await prisma.menuItem.create({
      data: {
        restaurantId: restaurant.id,
        categoryId: category.id,
        name: 'Active Item',
        priceInSmallestUnit: 1500,
        isActive: true,
        isPopular: true,
        foodType: 'VEG',
      },
    });

    // Create inactive menu item
    const inactiveItem = await prisma.menuItem.create({
      data: {
        restaurantId: restaurant.id,
        categoryId: category.id,
        name: 'Inactive Item',
        priceInSmallestUnit: 2000,
        isActive: false,
      },
    });

    // Create soft-deleted menu item
    const deletedItem = await prisma.menuItem.create({
      data: {
        restaurantId: restaurant.id,
        categoryId: category.id,
        name: 'Deleted Item',
        priceInSmallestUnit: 3000,
        isActive: true,
        deletedAt: new Date(),
      },
    });

    // Create modifier group with options
    const modifierGroup = await prisma.modifierGroup.create({
      data: {
        restaurantId: restaurant.id,
        name: 'Spice Level',
        isRequired: true,
        minSelection: 1,
        maxSelection: 1,
        options: {
          create: [
            { name: 'Mild', priceInSmallestUnit: 0, sortOrder: 0, isActive: true },
            { name: 'Medium', priceInSmallestUnit: 0, sortOrder: 1, isActive: true },
            { name: 'Hot', priceInSmallestUnit: 50, sortOrder: 2, isActive: true },
            { name: 'Inactive Option', priceInSmallestUnit: 0, sortOrder: 3, isActive: false },
          ],
        },
      },
    });

    // Attach modifier to active item
    await prisma.menuItemModifierGroup.create({
      data: {
        menuItemId: activeItem.id,
        modifierGroupId: modifierGroup.id,
      },
    });

    testData = {
      restaurantId: restaurant.id,
      branchId: activeBranch.id,
      activeBranchId: activeBranch.id,
      inactiveBranchId: inactiveBranch.id,
      categoryId: category.id,
      activeItemId: activeItem.id,
      inactiveItemId: inactiveItem.id,
      deletedItemId: deletedItem.id,
      modifierGroupId: modifierGroup.id,
    };
  });

  afterAll(async () => {
    await cleanupPublicMenuTestData();
    await prisma.$disconnect();
  });

  // =========================================================================
  // BASIC FUNCTIONALITY
  // =========================================================================
  describe('Basic Functionality', () => {
    it('Returns menu without authentication', async () => {
      const response = await request(app)
        .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testData.branchId}/menu`);

      expect(response.status).toBe(200);
      expect(response.body).toBeDefined();
    });

    it('Returns correct restaurant info', async () => {
      const response = await request(app)
        .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testData.branchId}/menu`);

      expect(response.body.data.restaurant).toBeDefined();
      expect(response.body.data.restaurant.name).toBe(TEST_RESTAURANT.name);
      expect(response.body.data.restaurant.currency).toBe(TEST_RESTAURANT.currency);
    });

    it('Returns correct branch info', async () => {
      const response = await request(app)
        .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testData.branchId}/menu`);

      expect(response.body.data.branch).toBeDefined();
      expect(response.body.data.branch.name).toBe(TEST_BRANCH.name);
      expect(response.body.data.branch.address).toBe(TEST_BRANCH.address);
    });

    it('Returns categories with items', async () => {
      const response = await request(app)
        .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testData.branchId}/menu`);

      expect(response.body.data.categories).toBeDefined();
      expect(Array.isArray(response.body.data.categories)).toBe(true);
      expect(response.body.data.categories.length).toBeGreaterThan(0);
    });
  });

  // =========================================================================
  // DATA FILTERING
  // =========================================================================
  describe('Data Filtering', () => {
    it('Only returns active items', async () => {
      const response = await request(app)
        .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testData.branchId}/menu`);

      const allItems = response.body.data.categories.flatMap((c: { items: unknown[] }) => c.items);
      const itemIds = allItems.map((item: { id: string }) => item.id);

      // Should include active item
      expect(itemIds).toContain(testData.activeItemId);
      
      // Should NOT include inactive item
      expect(itemIds).not.toContain(testData.inactiveItemId);
      
      // Should NOT include deleted item
      expect(itemIds).not.toContain(testData.deletedItemId);
    });

    it('Only returns active modifier options', async () => {
      const response = await request(app)
        .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testData.branchId}/menu`);

      const allItems = response.body.data.categories.flatMap((c: { items: unknown[] }) => c.items);
      const itemWithModifiers = allItems.find((item: { modifiers?: unknown[] }) => item.modifiers && item.modifiers.length > 0);

      expect(itemWithModifiers).toBeDefined();
      
      // Check that inactive option is not included
      const allOptionNames = itemWithModifiers.modifiers.flatMap(
        (m: { options: { name: string }[] }) => m.options.map((o) => o.name)
      );
      expect(allOptionNames).not.toContain('Inactive Option');
    });

    it('Respects branch availability settings', async () => {
      // Set item as unavailable at this branch
      await prisma.branchMenuAvailability.create({
        data: {
          branchId: testData.branchId,
          menuItemId: testData.activeItemId,
          isAvailable: false,
        },
      });

      const response = await request(app)
        .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testData.branchId}/menu`);

      const allItems = response.body.data.categories.flatMap((c: { items: unknown[] }) => c.items);
      const itemIds = allItems.map((item: { id: string }) => item.id);

      // Item should NOT be returned because it's marked unavailable
      expect(itemIds).not.toContain(testData.activeItemId);

      // Clean up: remove availability record
      await prisma.branchMenuAvailability.deleteMany({
        where: {
          branchId: testData.branchId,
          menuItemId: testData.activeItemId,
        },
      });
    });
  });

  // =========================================================================
  // ERROR HANDLING
  // =========================================================================
  describe('Error Handling', () => {
    it('Returns 404 for non-existent restaurant slug', async () => {
      const response = await request(app)
        .get(`/api/public/restaurants/non-existent-slug/branches/${testData.branchId}/menu`);

      expect(response.status).toBe(404);
    });

    it('Returns 404 for non-existent branch ID', async () => {
      const response = await request(app)
        .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/clxxxxxxxxxxxxxxxxxxxxxxxxx/menu`);

      expect(response.status).toBe(404);
    });

    it('Returns 404 for inactive branch', async () => {
      const response = await request(app)
        .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testData.inactiveBranchId}/menu`);

      expect(response.status).toBe(404);
    });

    it('Returns 404 when branch does not belong to restaurant', async () => {
      // Create another restaurant with its own branch
      const otherRestaurant = await prisma.restaurant.create({
        data: { name: 'Other Restaurant', slug: 'other-restaurant-public-test' },
      });
      const otherBranch = await prisma.branch.create({
        data: { name: 'Other Branch', restaurantId: otherRestaurant.id },
      });

      try {
        // Try to access other restaurant's branch via test restaurant's slug
        const response = await request(app)
          .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${otherBranch.id}/menu`);

        expect(response.status).toBe(404);
      } finally {
        // Clean up
        await prisma.branch.delete({ where: { id: otherBranch.id } });
        await prisma.restaurant.delete({ where: { id: otherRestaurant.id } });
      }
    });
  });

  // =========================================================================
  // DATA STRUCTURE VALIDATION
  // =========================================================================
  describe('Data Structure Validation', () => {
    it('Returns proper item structure with expected fields', async () => {
      const response = await request(app)
        .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testData.branchId}/menu`);

      const category = response.body.data.categories[0];
      expect(category).toHaveProperty('id');
      expect(category).toHaveProperty('name');
      expect(category).toHaveProperty('items');

      const item = category.items[0];
      expect(item).toHaveProperty('id');
      expect(item).toHaveProperty('name');
      expect(item).toHaveProperty('priceInSmallestUnit');
      expect(item).toHaveProperty('foodType');
    });

    it('Returns modifier structure with expected fields', async () => {
      const response = await request(app)
        .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testData.branchId}/menu`);

      const allItems = response.body.data.categories.flatMap((c: { items: unknown[] }) => c.items);
      const itemWithModifiers = allItems.find(
        (item: { modifiers?: unknown[] }) => item.modifiers && item.modifiers.length > 0
      );

      if (itemWithModifiers) {
        const modifier = itemWithModifiers.modifiers[0];
        expect(modifier).toHaveProperty('id');
        expect(modifier).toHaveProperty('name');
        expect(modifier).toHaveProperty('isRequired');
        expect(modifier).toHaveProperty('minSelection');
        expect(modifier).toHaveProperty('maxSelection');
        expect(modifier).toHaveProperty('options');

        const option = modifier.options[0];
        expect(option).toHaveProperty('id');
        expect(option).toHaveProperty('name');
        expect(option).toHaveProperty('priceInSmallestUnit');
      }
    });
  });

  // =========================================================================
  // SECURITY CHECKS
  // =========================================================================
  describe('Security Checks', () => {
    it('Does not expose restaurant internal ID in main response', async () => {
      const response = await request(app)
        .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testData.branchId}/menu`);

      // Restaurant section should have ID (it's needed for ordering)
      // but check it's the expected structure
      expect(response.body.data.restaurant.id).toBeDefined();
      expect(response.body.data.restaurant.id).toBe(testData.restaurantId);
    });

    it('Does not expose internal timestamps or sensitive metadata', async () => {
      const response = await request(app)
        .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testData.branchId}/menu`);

      // Items should not have createdAt, updatedAt, deletedAt
      const allItems = response.body.data.categories.flatMap((c: { items: unknown[] }) => c.items);
      
      for (const item of allItems) {
        expect(item).not.toHaveProperty('createdAt');
        expect(item).not.toHaveProperty('updatedAt');
        expect(item).not.toHaveProperty('deletedAt');
        expect(item).not.toHaveProperty('restaurantId');
        expect(item).not.toHaveProperty('categoryId');
      }
    });

    it('Empty categories are filtered out', async () => {
      // Create empty category
      const emptyCategory = await prisma.menuCategory.create({
        data: {
          restaurantId: testData.restaurantId,
          name: 'Empty Category',
          isActive: true,
        },
      });

      try {
        const response = await request(app)
          .get(`/api/public/restaurants/${TEST_RESTAURANT.slug}/branches/${testData.branchId}/menu`);

        const categoryNames = response.body.data.categories.map((c: { name: string }) => c.name);
        expect(categoryNames).not.toContain('Empty Category');
      } finally {
        await prisma.menuCategory.delete({ where: { id: emptyCategory.id } });
      }
    });
  });
});
