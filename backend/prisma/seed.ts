/**
 * RestroFlow Database Seed Script
 *
 * Seeds RBAC reference data only: system roles, permissions and
 * role-permission mappings (see prisma/rbac.ts).
 *
 * It creates NO users, restaurants, branches, menus, tables or orders, and
 * contains no credentials. To create the first restaurant administrator, use
 * prisma/bootstrap-admin.ts (`npm run db:bootstrap-admin`).
 *
 * Idempotent: every write is an upsert, nothing is deleted.
 *
 * Usage: npx prisma db seed   (or npm run db:seed)
 */

import { PrismaClient } from '@prisma/client'
import { ensureRbacReferenceData } from './rbac.js'

const prisma = new PrismaClient()

async function main() {
  console.log('\n========================================')
  console.log('RestroFlow Database Seed (RBAC reference data)')
  console.log('========================================\n')

  await ensureRbacReferenceData(prisma)

  console.log('\n========================================')
  console.log('✓ Seed completed successfully')
  console.log('========================================\n')
}

main()
  .then(async () => {
    await prisma.$disconnect()
  })
  .catch(async (error) => {
    console.error('\n✗ Seed failed:', error instanceof Error ? error.message.split('\n')[0] : 'unknown error')
    await prisma.$disconnect()
    process.exit(1)
  })
