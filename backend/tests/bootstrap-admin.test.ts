/**
 * First-admin bootstrap: pure validation tests (no database access).
 */
import { describe, it, expect } from 'vitest'
import {
  validateInput,
  validatePassword,
  databaseTarget,
  ENV_NAMES,
  MIN_PASSWORD_LENGTH,
} from '../prisma/bootstrap-admin.js'
import {
  SYSTEM_ROLES,
  PERMISSIONS,
  ROLE_PERMISSIONS,
  ROLE_PERMISSION_MAPPING_COUNT,
} from '../prisma/rbac.js'

const validEnv = {
  [ENV_NAMES.adminEmail]: '  Owner@Example.COM ',
  [ENV_NAMES.adminName]: 'Restaurant Owner',
  [ENV_NAMES.restaurantName]: 'Spice Garden',
  [ENV_NAMES.restaurantSlug]: 'Spice-Garden',
  [ENV_NAMES.branchName]: 'Main Branch',
}

describe('validateInput', () => {
  it('normalizes valid input and defaults currency to INR', () => {
    const result = validateInput(validEnv)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.input).toEqual({
      adminEmail: 'owner@example.com',
      adminName: 'Restaurant Owner',
      restaurantName: 'Spice Garden',
      restaurantSlug: 'spice-garden',
      branchName: 'Main Branch',
      currency: 'INR',
    })
  })

  it('reports every missing required variable by name', () => {
    const result = validateInput({})
    expect(result.ok).toBe(false)
    if (result.ok) return
    for (const key of [ENV_NAMES.adminEmail, ENV_NAMES.adminName, ENV_NAMES.restaurantName, ENV_NAMES.restaurantSlug, ENV_NAMES.branchName]) {
      expect(result.errors.join(' ')).toContain(key)
    }
  })

  it('rejects malformed email, slug and currency', () => {
    const result = validateInput({
      ...validEnv,
      [ENV_NAMES.adminEmail]: 'not-an-email',
      [ENV_NAMES.restaurantSlug]: 'bad slug!',
      [ENV_NAMES.currency]: 'RUPEES',
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors).toHaveLength(3)
  })

  it('does not echo input values in error messages', () => {
    const result = validateInput({ ...validEnv, [ENV_NAMES.adminEmail]: 'leak-check-value' })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.join(' ')).not.toContain('leak-check-value')
  })
})

describe('validatePassword', () => {
  const email = 'owner@example.com'

  it('accepts a strong password', () => {
    expect(validatePassword('Correct-Horse-42-Battery', email)).toEqual([])
  })

  it(`requires at least ${MIN_PASSWORD_LENGTH} characters`, () => {
    expect(validatePassword('Aa1!short', email).join(' ')).toContain(`${MIN_PASSWORD_LENGTH}`)
  })

  it('requires 3 character classes', () => {
    expect(validatePassword('alllowercaseletters', email).join(' ')).toContain('3 of')
  })

  it('rejects passwords containing the email name or surrounding whitespace', () => {
    expect(validatePassword('Owner-Password-2026!', email).join(' ')).toContain('email name')
    expect(validatePassword(' Correct-Horse-42-Battery', email).join(' ')).toContain('whitespace')
  })

  it('never includes the password in its messages', () => {
    const secret = 'zz-Unique-Leak-77'
    for (const message of validatePassword(secret, email)) expect(message).not.toContain(secret)
  })
})

describe('databaseTarget', () => {
  it('returns host and database without credentials', () => {
    const target = databaseTarget('postgresql://user:SuperSecret@ep-example.ap-southeast-1.aws.neon.tech/neondb?sslmode=require')
    expect(target).toEqual({ host: 'ep-example.ap-southeast-1.aws.neon.tech', database: 'neondb' })
    expect(JSON.stringify(target)).not.toContain('SuperSecret')
  })

  it('returns null for missing or invalid URLs', () => {
    expect(databaseTarget(undefined)).toBeNull()
    expect(databaseTarget('not a url')).toBeNull()
  })
})

describe('RBAC reference data (unchanged from the previous seed)', () => {
  it('defines 6 roles, 41 permissions and 122 mappings', () => {
    expect(SYSTEM_ROLES).toHaveLength(6)
    expect(PERMISSIONS).toHaveLength(41)
    expect(ROLE_PERMISSION_MAPPING_COUNT).toBe(122)
  })

  it('maps only to defined permissions', () => {
    const defined = new Set(PERMISSIONS.map((p) => `${p.resource}:${p.action}`))
    for (const perms of Object.values(ROLE_PERMISSIONS)) {
      for (const p of perms) expect(defined.has(`${p.resource}:${p.action}`)).toBe(true)
    }
  })

  it('gives RESTAURANT_ADMIN 35 permissions and KITCHEN_STAFF only read/update order access', () => {
    expect(ROLE_PERMISSIONS.RESTAURANT_ADMIN).toHaveLength(35)
    expect(ROLE_PERMISSIONS.KITCHEN_STAFF.filter((p) => p.resource === 'ORDER').map((p) => p.action).sort()).toEqual(['READ', 'UPDATE'])
  })
})
