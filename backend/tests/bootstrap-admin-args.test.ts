/**
 * First-admin bootstrap: run-mode resolution.
 *
 * The npm-level tests run the real npm scripts with BOOTSTRAP_MODE_PROBE=1,
 * which makes bootstrap-admin.ts print the resolved mode and exit before it
 * reads any input or creates a database client. No database is contacted.
 */
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveMode } from '../prisma/bootstrap-admin.js'

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const isWindows = process.platform === 'win32'

function probe(command: string, shell: 'default' | 'powershell' = 'default'): string {
  const env = { ...process.env, BOOTSTRAP_MODE_PROBE: '1' }
  const result =
    shell === 'powershell'
      ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
          cwd: backendDir,
          env,
          encoding: 'utf8',
        })
      : spawnSync(command, { cwd: backendDir, env, encoding: 'utf8', shell: true })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  const match = output.match(/BOOTSTRAP_MODE=(apply|dry-run)/)
  if (!match) throw new Error(`No mode reported (exit ${result.status}). Output:\n${output.slice(-1500)}`)
  return match[1] as string
}

describe('resolveMode', () => {
  it('defaults to dry-run with no arguments', () => {
    expect(resolveMode([])).toEqual({ ok: true, mode: 'dry-run' })
  })

  it('activates apply mode with --apply', () => {
    expect(resolveMode(['--apply'])).toEqual({ ok: true, mode: 'apply' })
  })

  it('rejects unknown or misspelled arguments instead of silently dry-running', () => {
    for (const args of [['--aply'], ['apply'], ['--apply', '--force'], ['--dry-run']]) {
      const result = resolveMode(args)
      expect(result.ok).toBe(false)
    }
  })
})

describe('npm script argument forwarding', () => {
  it('npm run db:bootstrap-admin stays in dry-run mode', () => {
    expect(probe('npm run db:bootstrap-admin')).toBe('dry-run')
  }, 60_000)

  it('npm run db:bootstrap-admin -- --apply activates apply mode (cmd / sh)', () => {
    expect(probe('npm run db:bootstrap-admin -- --apply')).toBe('apply')
  }, 60_000)

  it('npm run db:bootstrap-admin:apply activates apply mode', () => {
    expect(probe('npm run db:bootstrap-admin:apply')).toBe('apply')
  }, 60_000)

  it.runIf(isWindows)('PowerShell: db:bootstrap-admin:apply activates apply mode', () => {
    expect(probe('npm run db:bootstrap-admin:apply', 'powershell')).toBe('apply')
  }, 60_000)

  it.runIf(isWindows)('PowerShell: plain npm run db:bootstrap-admin stays dry-run', () => {
    expect(probe('npm run db:bootstrap-admin', 'powershell')).toBe('dry-run')
  }, 60_000)

  it.runIf(isWindows)('PowerShell: npm.ps1 drops "-- --apply" (documented limitation, reason for :apply script)', () => {
    expect(probe('npm run db:bootstrap-admin -- --apply', 'powershell')).toBe('dry-run')
  }, 60_000)
})
