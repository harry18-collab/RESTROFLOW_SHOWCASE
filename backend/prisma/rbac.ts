/**
 * RBAC reference data: system roles, permissions and role-permission mappings.
 *
 * Shared by:
 * - prisma/seed.ts             (reference data only, no users or tenants)
 * - prisma/bootstrap-admin.ts  (first restaurant administrator)
 *
 * All writes are idempotent upserts. Existing rows are never deleted.
 */

import type { PrismaClient, SystemRole, PermissionResource, PermissionAction } from '@prisma/client'

// ============================================================================
// SYSTEM ROLES
// ============================================================================

export const SYSTEM_ROLES: { name: string; systemRole: SystemRole; description: string }[] = [
  {
    name: 'Super Admin',
    systemRole: 'SUPER_ADMIN',
    description: 'Platform-level administrator with full system access',
  },
  {
    name: 'Restaurant Admin',
    systemRole: 'RESTAURANT_ADMIN',
    description: 'Restaurant owner/admin with full restaurant access',
  },
  {
    name: 'Manager',
    systemRole: 'MANAGER',
    description: 'Branch manager with operational control',
  },
  {
    name: 'Cashier',
    systemRole: 'CASHIER',
    description: 'POS operator and payment handler',
  },
  {
    name: 'Waiter',
    systemRole: 'WAITER',
    description: 'Table service and order taking',
  },
  {
    name: 'Kitchen Staff',
    systemRole: 'KITCHEN_STAFF',
    description: 'Kitchen display and order preparation',
  },
]

// ============================================================================
// PERMISSIONS
// ============================================================================

export const PERMISSIONS: { resource: PermissionResource; action: PermissionAction; description: string }[] = [
  // Restaurant permissions
  { resource: 'RESTAURANT', action: 'READ', description: 'View restaurant details' },
  { resource: 'RESTAURANT', action: 'UPDATE', description: 'Update restaurant settings' },
  { resource: 'RESTAURANT', action: 'MANAGE', description: 'Full restaurant management' },

  // Branch permissions
  { resource: 'BRANCH', action: 'CREATE', description: 'Create new branches' },
  { resource: 'BRANCH', action: 'READ', description: 'View branch details' },
  { resource: 'BRANCH', action: 'UPDATE', description: 'Update branch settings' },
  { resource: 'BRANCH', action: 'DELETE', description: 'Delete branches' },
  { resource: 'BRANCH', action: 'MANAGE', description: 'Full branch management' },

  // User permissions
  { resource: 'USER', action: 'CREATE', description: 'Create new users' },
  { resource: 'USER', action: 'READ', description: 'View user details' },
  { resource: 'USER', action: 'UPDATE', description: 'Update user details' },
  { resource: 'USER', action: 'DELETE', description: 'Delete users' },
  { resource: 'USER', action: 'MANAGE', description: 'Full user management' },

  // Customer permissions
  { resource: 'CUSTOMER', action: 'CREATE', description: 'Create customer profiles' },
  { resource: 'CUSTOMER', action: 'READ', description: 'View customer details' },
  { resource: 'CUSTOMER', action: 'UPDATE', description: 'Update customer details' },
  { resource: 'CUSTOMER', action: 'DELETE', description: 'Delete customer profiles' },

  // Menu permissions
  { resource: 'MENU', action: 'CREATE', description: 'Create menu items' },
  { resource: 'MENU', action: 'READ', description: 'View menu items' },
  { resource: 'MENU', action: 'UPDATE', description: 'Update menu items' },
  { resource: 'MENU', action: 'DELETE', description: 'Delete menu items' },
  { resource: 'MENU', action: 'MANAGE', description: 'Full menu management' },

  // Order permissions
  { resource: 'ORDER', action: 'CREATE', description: 'Create orders' },
  { resource: 'ORDER', action: 'READ', description: 'View orders' },
  { resource: 'ORDER', action: 'UPDATE', description: 'Update order status' },
  { resource: 'ORDER', action: 'DELETE', description: 'Cancel orders' },
  { resource: 'ORDER', action: 'MANAGE', description: 'Full order management' },

  // Payment permissions
  { resource: 'PAYMENT', action: 'CREATE', description: 'Process payments' },
  { resource: 'PAYMENT', action: 'READ', description: 'View payment details' },
  { resource: 'PAYMENT', action: 'UPDATE', description: 'Update payment status' },
  { resource: 'PAYMENT', action: 'MANAGE', description: 'Full payment management' },

  // Table permissions
  { resource: 'TABLE', action: 'CREATE', description: 'Create tables' },
  { resource: 'TABLE', action: 'READ', description: 'View table status' },
  { resource: 'TABLE', action: 'UPDATE', description: 'Update table status' },
  { resource: 'TABLE', action: 'DELETE', description: 'Delete tables' },
  { resource: 'TABLE', action: 'MANAGE', description: 'Full table management' },

  // Report permissions
  { resource: 'REPORT', action: 'READ', description: 'View reports' },
  { resource: 'REPORT', action: 'MANAGE', description: 'Full report access' },

  // Settings permissions
  { resource: 'SETTINGS', action: 'READ', description: 'View settings' },
  { resource: 'SETTINGS', action: 'UPDATE', description: 'Update settings' },
  { resource: 'SETTINGS', action: 'MANAGE', description: 'Full settings management' },
]

// ============================================================================
// ROLE-PERMISSION MAPPINGS
// ============================================================================

type RolePermissionMap = Record<SystemRole, { resource: PermissionResource; action: PermissionAction }[]>

export const ROLE_PERMISSIONS: RolePermissionMap = {
  SUPER_ADMIN: [
    // Super admin has all permissions
    ...PERMISSIONS.map(p => ({ resource: p.resource, action: p.action })),
  ],

  RESTAURANT_ADMIN: [
    // Restaurant admin has full restaurant access
    { resource: 'RESTAURANT', action: 'READ' },
    { resource: 'RESTAURANT', action: 'UPDATE' },
    { resource: 'RESTAURANT', action: 'MANAGE' },
    { resource: 'BRANCH', action: 'CREATE' },
    { resource: 'BRANCH', action: 'READ' },
    { resource: 'BRANCH', action: 'UPDATE' },
    { resource: 'BRANCH', action: 'DELETE' },
    { resource: 'BRANCH', action: 'MANAGE' },
    { resource: 'USER', action: 'CREATE' },
    { resource: 'USER', action: 'READ' },
    { resource: 'USER', action: 'UPDATE' },
    { resource: 'USER', action: 'DELETE' },
    { resource: 'USER', action: 'MANAGE' },
    { resource: 'CUSTOMER', action: 'READ' },
    { resource: 'CUSTOMER', action: 'UPDATE' },
    { resource: 'MENU', action: 'CREATE' },
    { resource: 'MENU', action: 'READ' },
    { resource: 'MENU', action: 'UPDATE' },
    { resource: 'MENU', action: 'DELETE' },
    { resource: 'MENU', action: 'MANAGE' },
    { resource: 'ORDER', action: 'READ' },
    { resource: 'ORDER', action: 'UPDATE' },
    { resource: 'ORDER', action: 'MANAGE' },
    { resource: 'PAYMENT', action: 'READ' },
    { resource: 'PAYMENT', action: 'MANAGE' },
    { resource: 'TABLE', action: 'CREATE' },
    { resource: 'TABLE', action: 'READ' },
    { resource: 'TABLE', action: 'UPDATE' },
    { resource: 'TABLE', action: 'DELETE' },
    { resource: 'TABLE', action: 'MANAGE' },
    { resource: 'REPORT', action: 'READ' },
    { resource: 'REPORT', action: 'MANAGE' },
    { resource: 'SETTINGS', action: 'READ' },
    { resource: 'SETTINGS', action: 'UPDATE' },
    { resource: 'SETTINGS', action: 'MANAGE' },
  ],

  MANAGER: [
    // Manager has operational control
    { resource: 'RESTAURANT', action: 'READ' },
    { resource: 'BRANCH', action: 'READ' },
    { resource: 'BRANCH', action: 'UPDATE' },
    { resource: 'USER', action: 'READ' },
    { resource: 'USER', action: 'UPDATE' },
    { resource: 'CUSTOMER', action: 'READ' },
    { resource: 'CUSTOMER', action: 'UPDATE' },
    { resource: 'MENU', action: 'READ' },
    { resource: 'MENU', action: 'UPDATE' },
    { resource: 'ORDER', action: 'READ' },
    { resource: 'ORDER', action: 'UPDATE' },
    { resource: 'ORDER', action: 'MANAGE' },
    { resource: 'PAYMENT', action: 'READ' },
    { resource: 'PAYMENT', action: 'UPDATE' },
    { resource: 'TABLE', action: 'READ' },
    { resource: 'TABLE', action: 'UPDATE' },
    { resource: 'TABLE', action: 'MANAGE' },
    { resource: 'REPORT', action: 'READ' },
    { resource: 'SETTINGS', action: 'READ' },
  ],

  CASHIER: [
    // Cashier handles POS and payments
    { resource: 'RESTAURANT', action: 'READ' },
    { resource: 'BRANCH', action: 'READ' },
    { resource: 'CUSTOMER', action: 'CREATE' },
    { resource: 'CUSTOMER', action: 'READ' },
    { resource: 'MENU', action: 'READ' },
    { resource: 'ORDER', action: 'CREATE' },
    { resource: 'ORDER', action: 'READ' },
    { resource: 'ORDER', action: 'UPDATE' },
    { resource: 'PAYMENT', action: 'CREATE' },
    { resource: 'PAYMENT', action: 'READ' },
    { resource: 'PAYMENT', action: 'UPDATE' },
    { resource: 'TABLE', action: 'READ' },
    { resource: 'TABLE', action: 'UPDATE' },
  ],

  WAITER: [
    // Waiter handles tables and orders
    { resource: 'RESTAURANT', action: 'READ' },
    { resource: 'BRANCH', action: 'READ' },
    { resource: 'CUSTOMER', action: 'READ' },
    { resource: 'MENU', action: 'READ' },
    { resource: 'ORDER', action: 'CREATE' },
    { resource: 'ORDER', action: 'READ' },
    { resource: 'ORDER', action: 'UPDATE' },
    { resource: 'TABLE', action: 'READ' },
    { resource: 'TABLE', action: 'UPDATE' },
  ],

  KITCHEN_STAFF: [
    // Kitchen staff handles order preparation
    { resource: 'RESTAURANT', action: 'READ' },
    { resource: 'BRANCH', action: 'READ' },
    { resource: 'MENU', action: 'READ' },
    { resource: 'ORDER', action: 'READ' },
    { resource: 'ORDER', action: 'UPDATE' },
  ],
}

/** Total role-permission mappings defined above (122). */
export const ROLE_PERMISSION_MAPPING_COUNT = Object.values(ROLE_PERMISSIONS).reduce(
  (sum, perms) => sum + perms.length,
  0
)

// ============================================================================
// IDEMPOTENT UPSERTS
// ============================================================================

type Log = (message: string) => void

export async function seedRoles(prisma: PrismaClient, log: Log = console.log): Promise<number> {
  log('Seeding roles...')

  for (const role of SYSTEM_ROLES) {
    await prisma.role.upsert({
      where: { systemRole: role.systemRole },
      update: {
        name: role.name,
        description: role.description,
      },
      create: role,
    })
  }

  log(`  ✓ ${SYSTEM_ROLES.length} roles seeded`)
  return SYSTEM_ROLES.length
}

export async function seedPermissions(prisma: PrismaClient, log: Log = console.log): Promise<number> {
  log('Seeding permissions...')

  for (const permission of PERMISSIONS) {
    await prisma.permission.upsert({
      where: {
        resource_action: {
          resource: permission.resource,
          action: permission.action,
        },
      },
      update: {
        description: permission.description,
      },
      create: permission,
    })
  }

  log(`  ✓ ${PERMISSIONS.length} permissions seeded`)
  return PERMISSIONS.length
}

export async function seedRolePermissions(prisma: PrismaClient, log: Log = console.log): Promise<number> {
  log('Seeding role-permission mappings...')

  let count = 0

  for (const [systemRole, permissions] of Object.entries(ROLE_PERMISSIONS)) {
    const role = await prisma.role.findUnique({
      where: { systemRole: systemRole as SystemRole },
    })

    if (!role) {
      throw new Error(`Role not found: ${systemRole}`)
    }

    for (const perm of permissions) {
      const permission = await prisma.permission.findUnique({
        where: {
          resource_action: {
            resource: perm.resource,
            action: perm.action,
          },
        },
      })

      if (!permission) {
        throw new Error(`Permission not found: ${perm.resource}.${perm.action}`)
      }

      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: role.id,
            permissionId: permission.id,
          },
        },
        update: {},
        create: {
          roleId: role.id,
          permissionId: permission.id,
        },
      })

      count++
    }
  }

  log(`  ✓ ${count} role-permission mappings seeded`)
  return count
}

/**
 * Ensure all roles, permissions and role-permission mappings exist.
 * Safe to run repeatedly.
 */
export async function ensureRbacReferenceData(
  prisma: PrismaClient,
  log: Log = console.log
): Promise<{ roles: number; permissions: number; mappings: number }> {
  const roles = await seedRoles(prisma, log)
  const permissions = await seedPermissions(prisma, log)
  const mappings = await seedRolePermissions(prisma, log)
  return { roles, permissions, mappings }
}
