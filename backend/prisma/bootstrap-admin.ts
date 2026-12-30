/**
 * RestroFlow first-administrator bootstrap (one-time, owner-controlled).
 *
 * Creates, in one serializable transaction:
 *   - the first Restaurant and its first Branch
 *   - one User (password hashed with the app's Argon2id settings)
 *   - RestaurantUser membership
 *   - BranchStaffAssignment with the RESTAURANT_ADMIN role
 *   - one AuditLog entry (no secrets)
 * after ensuring RBAC reference data exists (idempotent upserts, prisma/rbac.ts).
 *
 * Safety:
 *   - Dry run by default: validates input and checks the database read-only.
 *     Writes only with --apply.
 *   - --apply requires BOOTSTRAP_CONFIRM_DATABASE_HOST to equal the host of the
 *     database it connects to.
 *   - Refuses if ANY active RESTAURANT_ADMIN or SUPER_ADMIN assignment exists,
 *     if the email is already registered, or if the restaurant slug is taken.
 *     It never updates or deletes existing users, restaurants or assignments.
 *   - The password is read from BOOTSTRAP_ADMIN_PASSWORD or a hidden prompt.
 *     It is never printed, logged or stored anywhere except as a hash.
 *
 * Usage (from backend/):
 *   npm run db:bootstrap-admin          # dry run
 *   npm run db:bootstrap-admin:apply    # create (works in PowerShell, cmd and bash)
 *
 * `npm run db:bootstrap-admin -- --apply` also works in cmd/bash, but NOT in
 * PowerShell: its npm.ps1 wrapper drops the `-- --apply` arguments.
 */

import 'dotenv/config'
import fs from 'node:fs'
import readline from 'node:readline'
import { pathToFileURL } from 'node:url'
import { Prisma, PrismaClient } from '@prisma/client'
import { hashPassword } from '../src/utils/password.js'
import { validatePassword, MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH } from '../src/utils/password-policy.js'
import { ensureRbacReferenceData, ROLE_PERMISSIONS } from './rbac.js'

// Shared with Admin-created staff accounts (src/utils/password-policy.ts)
export { validatePassword, MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH }

// ============================================================================
// INPUT
// ============================================================================

export interface BootstrapInput {
  adminEmail: string
  adminName: string
  restaurantName: string
  restaurantSlug: string
  branchName: string
  currency: string
}

export const ENV_NAMES = {
  adminEmail: 'BOOTSTRAP_ADMIN_EMAIL',
  adminName: 'BOOTSTRAP_ADMIN_NAME',
  adminPassword: 'BOOTSTRAP_ADMIN_PASSWORD',
  restaurantName: 'BOOTSTRAP_RESTAURANT_NAME',
  restaurantSlug: 'BOOTSTRAP_RESTAURANT_SLUG',
  branchName: 'BOOTSTRAP_BRANCH_NAME',
  currency: 'BOOTSTRAP_RESTAURANT_CURRENCY',
  confirmHost: 'BOOTSTRAP_CONFIRM_DATABASE_HOST',
} as const

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const CURRENCY_RE = /^[A-Z]{3}$/

/**
 * Validate non-secret inputs. Returns normalized input or a list of problems.
 * Never echoes values back in errors.
 */
export function validateInput(
  env: Record<string, string | undefined>
): { ok: true; input: BootstrapInput } | { ok: false; errors: string[] } {
  const errors: string[] = []
  const get = (key: string) => (env[key] ?? '').trim()

  const adminEmail = get(ENV_NAMES.adminEmail).toLowerCase()
  const adminName = get(ENV_NAMES.adminName)
  const restaurantName = get(ENV_NAMES.restaurantName)
  const restaurantSlug = get(ENV_NAMES.restaurantSlug).toLowerCase()
  const branchName = get(ENV_NAMES.branchName)
  const currency = (get(ENV_NAMES.currency) || 'INR').toUpperCase()

  if (!adminEmail) errors.push(`${ENV_NAMES.adminEmail} is required`)
  else if (!EMAIL_RE.test(adminEmail) || adminEmail.length > 254) errors.push(`${ENV_NAMES.adminEmail} is not a valid email address`)

  if (!adminName) errors.push(`${ENV_NAMES.adminName} is required`)
  else if (adminName.length > 100) errors.push(`${ENV_NAMES.adminName} must be at most 100 characters`)

  if (!restaurantName) errors.push(`${ENV_NAMES.restaurantName} is required`)
  else if (restaurantName.length > 120) errors.push(`${ENV_NAMES.restaurantName} must be at most 120 characters`)

  if (!restaurantSlug) errors.push(`${ENV_NAMES.restaurantSlug} is required`)
  else if (!SLUG_RE.test(restaurantSlug) || restaurantSlug.length < 3 || restaurantSlug.length > 60) {
    errors.push(`${ENV_NAMES.restaurantSlug} must be 3-60 characters: lowercase letters, digits and single hyphens`)
  }

  if (!branchName) errors.push(`${ENV_NAMES.branchName} is required`)
  else if (branchName.length > 120) errors.push(`${ENV_NAMES.branchName} must be at most 120 characters`)

  if (!CURRENCY_RE.test(currency)) errors.push(`${ENV_NAMES.currency} must be a 3-letter ISO code (default INR)`)

  if (errors.length) return { ok: false, errors }
  return { ok: true, input: { adminEmail, adminName, restaurantName, restaurantSlug, branchName, currency } }
}

export function databaseTarget(url: string | undefined): { host: string; database: string } | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return { host: parsed.hostname, database: parsed.pathname.replace(/^\//, '') }
  } catch {
    return null
  }
}

// ============================================================================
// PASSWORD INPUT
// ============================================================================

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    const internal = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream }
    let muted = false
    internal._writeToOutput = (s: string) => {
      if (!muted) internal.output.write(s)
    }
    rl.question(question, (answer) => {
      rl.close()
      process.stdout.write('\n')
      resolve(answer)
    })
    muted = true
  })
}

async function readPassword(email: string): Promise<string> {
  const fromEnv = process.env[ENV_NAMES.adminPassword]
  if (fromEnv) return fromEnv

  if (!process.stdin.isTTY) {
    throw new Error(`${ENV_NAMES.adminPassword} is not set and no interactive terminal is available for a hidden prompt`)
  }
  const first = await promptHidden('Admin password (hidden): ')
  const problems = validatePassword(first, email)
  if (problems.length) throw new Error(`Password rejected: ${problems.join('; ')}`)
  const second = await promptHidden('Confirm admin password (hidden): ')
  if (first !== second) throw new Error('Passwords do not match')
  return first
}

// ============================================================================
// PRECONDITIONS
// ============================================================================

type Db = PrismaClient | Prisma.TransactionClient

async function findBlockers(db: Db, input: BootstrapInput): Promise<string[]> {
  const blockers: string[] = []

  const adminAssignments = await db.branchStaffAssignment.count({
    where: { isActive: true, role: { systemRole: { in: ['RESTAURANT_ADMIN', 'SUPER_ADMIN'] } } },
  })
  if (adminAssignments > 0) {
    blockers.push(`an administrator already exists (${adminAssignments} active admin assignment(s)); bootstrap is one-time only`)
  }

  const existingUser = await db.user.findUnique({ where: { email: input.adminEmail }, select: { id: true } })
  if (existingUser) blockers.push('a user with this email already exists')

  const existingSlug = await db.restaurant.findUnique({ where: { slug: input.restaurantSlug }, select: { id: true } })
  if (existingSlug) blockers.push('a restaurant with this slug already exists')

  return blockers
}

// ============================================================================
// MAIN
// ============================================================================

function fail(message: string): never {
  console.error(`\n✗ ${message}`)
  process.exit(1)
}

export type BootstrapMode = 'apply' | 'dry-run'

/**
 * Resolve the run mode from CLI arguments (process.argv.slice(2)).
 * Unknown arguments are rejected so a typo such as "--aply" can never
 * silently fall back to a dry run.
 *
 * Note: PowerShell's npm.ps1 wrapper drops `-- --apply` entirely, so the
 * script cannot see it. Use `npm run db:bootstrap-admin:apply`, which passes
 * --apply inside the npm script itself and works in every shell.
 */
export function resolveMode(args: string[]): { ok: true; mode: BootstrapMode } | { ok: false; error: string } {
  const unknown = args.filter((a) => a !== '--apply')
  if (unknown.length) {
    return { ok: false, error: `Unknown argument(s): ${unknown.join(' ')}. The only supported argument is --apply.` }
  }
  return { ok: true, mode: args.includes('--apply') ? 'apply' : 'dry-run' }
}

async function main(): Promise<void> {
  const resolved = resolveMode(process.argv.slice(2))
  if (!resolved.ok) fail(resolved.error)
  const apply = resolved.mode === 'apply'

  // Test hook: report the resolved mode and exit before reading inputs or
  // connecting to any database.
  if (process.env.BOOTSTRAP_MODE_PROBE === '1') {
    console.log(`BOOTSTRAP_MODE=${resolved.mode}`)
    return
  }

  console.log('\n========================================')
  console.log(`RestroFlow first-admin bootstrap (${apply ? 'APPLY' : 'DRY RUN'})`)
  console.log('========================================\n')

  // Discourage persisting the password in backend/.env.
  try {
    const dotenvText = fs.readFileSync('.env', 'utf8')
    if (new RegExp(`^\\s*${ENV_NAMES.adminPassword}\\s*=`, 'm').test(dotenvText)) {
      console.warn(`⚠ ${ENV_NAMES.adminPassword} is set in backend/.env. Remove it after bootstrapping.`)
    }
  } catch {
    // no .env file
  }

  const validated = validateInput(process.env)
  if (!validated.ok) fail(`Invalid input:\n  - ${validated.errors.join('\n  - ')}`)
  const input = validated.input

  const target = databaseTarget(process.env.DATABASE_URL)
  if (!target) fail('DATABASE_URL is not set or not a valid URL')

  console.log(`Target database : ${target.database} at ${target.host}`)
  console.log(`Restaurant      : ${input.restaurantName} (slug: ${input.restaurantSlug}, currency: ${input.currency})`)
  console.log(`First branch    : ${input.branchName}`)
  console.log(`Administrator   : ${input.adminName} <${input.adminEmail}> as RESTAURANT_ADMIN`)

  if (apply) {
    const confirmHost = (process.env[ENV_NAMES.confirmHost] ?? '').trim().toLowerCase()
    if (confirmHost !== target.host.toLowerCase()) {
      fail(`${ENV_NAMES.confirmHost} must exactly match the target database host shown above`)
    }
  }

  const prisma = new PrismaClient()
  try {
    // Dry run: read-only checks below (count + two unique lookups). No writes.
    const blockers = await findBlockers(prisma, input)
    if (blockers.length) fail(`Bootstrap refused:\n  - ${blockers.join('\n  - ')}`)

    const adminPermissionCount = ROLE_PERMISSIONS.RESTAURANT_ADMIN.length

    if (!apply) {
      const [roles, permissions, mappings] = await Promise.all([
        prisma.role.count(),
        prisma.permission.count(),
        prisma.rolePermission.count(),
      ])
      console.log('\nPreconditions: OK (no administrator, email unused, slug unused)')
      console.log(`Existing RBAC data: ${roles} roles, ${permissions} permissions, ${mappings} mappings`)
      console.log('Password: not requested in dry run (hidden prompt or BOOTSTRAP_ADMIN_PASSWORD at --apply)')
      console.log('\nWould ensure RBAC reference data: 6 roles, 41 permissions, 122 role-permission mappings (upserts)')
      console.log('Would create: 1 Restaurant, 1 Branch, 1 User, 1 RestaurantUser, 1 BranchStaffAssignment (RESTAURANT_ADMIN), 1 AuditLog')
      console.log(`Administrator permissions: ${adminPermissionCount} (RESTAURANT_ADMIN)`)
      console.log('\nDry run complete. Nothing was written.')
      console.log('To create, run: npm run db:bootstrap-admin:apply')
      console.log('(In PowerShell, "npm run db:bootstrap-admin -- --apply" does NOT forward --apply.)')
      return
    }

    const password = await readPassword(input.adminEmail)
    const passwordProblems = validatePassword(password, input.adminEmail)
    if (passwordProblems.length) fail(`Password rejected: ${passwordProblems.join('; ')}`)
    const passwordHash = await hashPassword(password)

    console.log('')
    const rbac = await ensureRbacReferenceData(prisma, (m) => console.log(m))

    const created = await prisma.$transaction(
      async (tx) => {
        // Re-check inside the transaction to close race windows.
        const lateBlockers = await findBlockers(tx, input)
        if (lateBlockers.length) throw new Error(`Bootstrap refused: ${lateBlockers.join('; ')}`)

        const adminRole = await tx.role.findUnique({ where: { systemRole: 'RESTAURANT_ADMIN' }, select: { id: true } })
        if (!adminRole) throw new Error('RESTAURANT_ADMIN role is missing after RBAC setup')

        const restaurant = await tx.restaurant.create({
          data: { name: input.restaurantName, slug: input.restaurantSlug, currency: input.currency },
          select: { id: true, slug: true },
        })
        const branch = await tx.branch.create({
          data: { restaurantId: restaurant.id, name: input.branchName, isActive: true },
          select: { id: true },
        })
        const user = await tx.user.create({
          data: { email: input.adminEmail, name: input.adminName, passwordHash, isActive: true },
          select: { id: true },
        })
        await tx.restaurantUser.create({ data: { restaurantId: restaurant.id, userId: user.id } })
        await tx.branchStaffAssignment.create({
          data: { branchId: branch.id, userId: user.id, roleId: adminRole.id, isActive: true },
        })
        await tx.auditLog.create({
          data: {
            restaurantId: restaurant.id,
            userId: user.id,
            action: 'CREATE',
            resource: 'BOOTSTRAP',
            resourceId: user.id,
            changes: JSON.stringify({
              event: 'first-admin-bootstrap',
              role: 'RESTAURANT_ADMIN',
              restaurantSlug: restaurant.slug,
              branchId: branch.id,
            }),
          },
        })
        return { restaurantId: restaurant.id, branchId: branch.id, userId: user.id }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 20_000 }
    )

    console.log('\n✓ Bootstrap complete')
    console.log(`  RBAC: ${rbac.roles} roles, ${rbac.permissions} permissions, ${rbac.mappings} mappings`)
    console.log(`  Restaurant id : ${created.restaurantId}`)
    console.log(`  Branch id     : ${created.branchId}`)
    console.log(`  Admin user id : ${created.userId}`)
    console.log(`\nSign in at /admin/login with ${input.adminEmail}.`)
    console.log(`Clear ${ENV_NAMES.adminPassword} and ${ENV_NAMES.confirmHost} from your shell now.`)
  } catch (error) {
    const message = error instanceof Error ? error.message.split('\n').filter(Boolean).slice(-1)[0] : 'unknown error'
    fail((message ?? 'unknown error').replace(/postgres(ql)?:\/\/\S+/gi, '[database-url]'))
  } finally {
    await prisma.$disconnect()
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) {
  void main()
}
