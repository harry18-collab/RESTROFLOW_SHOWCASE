/**
 * Test Setup - Milestone 12
 * Common setup for integration tests
 */

import 'dotenv/config';
import { PrismaClient, SystemRole } from '@prisma/client';
import { hashPassword } from '../src/utils/password.js';
import { initializeJwtConfig } from '../src/utils/jwt.js';

// Test database URL comes from the environment (backend/.env locally, which is
// gitignored). No credentials are hardcoded here. Point it at a disposable
// local/test database, never a hosted staging or production database.
const TEST_DATABASE_URL = process.env.DATABASE_URL;
if (!TEST_DATABASE_URL) {
  throw new Error('DATABASE_URL must be set (for example in backend/.env) to run database tests');
}

// Initialize Prisma client for tests
export const prisma = new PrismaClient({
  datasources: {
    db: {
      url: TEST_DATABASE_URL,
    },
  },
});

// Initialize JWT config for tests
export function initTestJwtConfig(): void {
  initializeJwtConfig({
    secret: 'test-jwt-secret-at-least-32-characters-long',
    issuer: 'restroflow-test',
    audience: 'restroflow-test-api',
    accessExpiresIn: '15m',
    refreshExpiresIn: '7d',
  });
}

// Test user data
export const TEST_USER = {
  email: 'test-auth@restroflow.test',
  password: 'TestPassword123!',
  name: 'Test User',
};

export const TEST_RESTAURANT = {
  name: 'Test Restaurant',
  slug: 'test-restaurant-auth',
};

export const TEST_BRANCH = {
  name: 'Test Auth Branch',
};

/**
 * Clean up test data
 */
export async function cleanupTestData(): Promise<void> {
  // Delete test sessions first (FK constraint)
  await prisma.authSession.deleteMany({
    where: {
      user: {
        email: TEST_USER.email,
      },
    },
  });

  // Delete test branch staff assignments
  await prisma.branchStaffAssignment.deleteMany({
    where: {
      user: {
        email: TEST_USER.email,
      },
    },
  });

  // Delete test restaurant users
  await prisma.restaurantUser.deleteMany({
    where: {
      user: {
        email: TEST_USER.email,
      },
    },
  });

  // Delete test user
  await prisma.user.deleteMany({
    where: {
      email: TEST_USER.email,
    },
  });

  // Delete test branch
  await prisma.branch.deleteMany({
    where: {
      name: TEST_BRANCH.name,
    },
  });

  // Delete test restaurant
  await prisma.restaurant.deleteMany({
    where: {
      slug: TEST_RESTAURANT.slug,
    },
  });
}

/**
 * Create a test user with restaurant and branch assignment
 */
export async function createTestUser(role: SystemRole = 'MANAGER'): Promise<{
  user: { id: string; email: string };
  restaurant: { id: string };
  branch: { id: string };
}> {
  // Find the role record
  const roleRecord = await prisma.role.findFirst({
    where: { systemRole: role },
  });

  if (!roleRecord) {
    throw new Error(`Role ${role} not found in database. Run seeds first.`);
  }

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

  // Create user with hashed password
  const passwordHash = await hashPassword(TEST_USER.password);
  const user = await prisma.user.create({
    data: {
      email: TEST_USER.email,
      passwordHash,
      name: TEST_USER.name,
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

  // Create branch staff assignment with role
  await prisma.branchStaffAssignment.create({
    data: {
      userId: user.id,
      branchId: branch.id,
      roleId: roleRecord.id,
    },
  });

  return {
    user: { id: user.id, email: user.email },
    restaurant: { id: restaurant.id },
    branch: { id: branch.id },
  };
}

/**
 * Create an inactive test user
 */
export async function createInactiveTestUser(): Promise<{ id: string; email: string }> {
  const passwordHash = await hashPassword(TEST_USER.password);
  const user = await prisma.user.create({
    data: {
      email: TEST_USER.email,
      passwordHash,
      name: TEST_USER.name,
      isActive: false,
    },
  });

  return { id: user.id, email: user.email };
}
