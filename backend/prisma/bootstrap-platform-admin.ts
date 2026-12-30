/**
 * Create the RestroFlow platform owner account (one-time, owner-controlled).
 *
 * The account gets no password here. A 48-hour set-password link is emailed to
 * the owner, so no password is ever typed into a terminal, printed or logged.
 * Running it again while the link is unused sends a fresh link.
 *
 * Safety:
 *   - Dry run by default (read-only). Writes only with --apply.
 *   - --apply requires BOOTSTRAP_CONFIRM_DATABASE_HOST to equal the database host.
 *   - Never changes an existing non-owner account, and refuses if a different
 *     platform owner already exists.
 *
 * Usage (from backend/), with SMTP_* and FRONTEND_URL set:
 *   $env:PLATFORM_ADMIN_EMAIL='you@example.com'; $env:PLATFORM_ADMIN_NAME='Your Name'
 *   npm run db:platform-admin           # dry run
 *   npm run db:platform-admin:apply     # create + email the link
 */

import 'dotenv/config'
import { pathToFileURL } from 'node:url'
import { PrismaClient } from '@prisma/client'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function validatePlatformInput(env: Record<string, string | undefined>):
  | { ok: true; email: string; name: string }
  | { ok: false; errors: string[] } {
  const email = (env.PLATFORM_ADMIN_EMAIL ?? '').trim().toLowerCase()
  const name = (env.PLATFORM_ADMIN_NAME ?? '').trim()
  const errors: string[] = []
  if (!email || !EMAIL_RE.test(email) || email.length > 254) errors.push('PLATFORM_ADMIN_EMAIL must be a valid email address')
  if (!name || name.length > 100) errors.push('PLATFORM_ADMIN_NAME is required (at most 100 characters)')
  return errors.length ? { ok: false, errors } : { ok: true, email, name }
}

function fail(message: string): never {
  console.error(`\n✗ ${message}`)
  process.exit(1)
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const unknown = args.filter((a) => a !== '--apply')
  if (unknown.length) fail(`Unknown argument(s): ${unknown.join(' ')}. The only supported argument is --apply.`)
  const apply = args.includes('--apply')

  const input = validatePlatformInput(process.env)
  if (!input.ok) fail(`Invalid input:\n  - ${input.errors.join('\n  - ')}`)

  let host = ''
  try {
    host = new URL(process.env.DATABASE_URL ?? '').hostname
  } catch {
    fail('DATABASE_URL is not set or not a valid URL')
  }

  // Loaded after input checks: these read env (FRONTEND_URL, SMTP_*) at import time.
  const { passwordLink, createPasswordToken, unusablePasswordHash, loginUrl, INVITE_TTL_HOURS } = await import('../src/services/password-token.service.js')
  const { sendMail, platformInviteEmail, isMailConfigured } = await import('../src/services/mail.service.js')

  console.log(`\nRestroFlow platform owner (${apply ? 'APPLY' : 'DRY RUN'})`)
  console.log(`Database host : ${host}`)
  console.log(`Owner         : ${input.name} <${input.email}>`)
  console.log(`Login page    : ${loginUrl('platform')}`)
  console.log(`Link opens    : ${passwordLink('INVITE', 'TOKEN').replace('TOKEN', '…')}`)
  console.log(`Email sending : ${isMailConfigured() ? 'configured' : 'NOT configured (set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM)'}`)

  if (apply && (process.env.BOOTSTRAP_CONFIRM_DATABASE_HOST ?? '').trim().toLowerCase() !== host.toLowerCase()) {
    fail('BOOTSTRAP_CONFIRM_DATABASE_HOST must exactly match the database host shown above')
  }
  if (apply && !isMailConfigured()) fail('Email sending is not configured, so the set-password link cannot be delivered.')

  const prisma = new PrismaClient()
  try {
    const existing = await prisma.user.findUnique({
      where: { email: input.email },
      select: { id: true, isPlatformAdmin: true, passwordSetAt: true },
    })
    const otherOwner = await prisma.user.findFirst({
      where: { isPlatformAdmin: true, deletedAt: null, NOT: { email: input.email } },
      select: { id: true },
    })
    if (otherOwner) fail('A different platform owner already exists. Nothing was changed.')
    if (existing && !existing.isPlatformAdmin) fail('This email already belongs to a restaurant or staff account. Use a different email for the owner.')
    if (existing?.passwordSetAt) fail('This owner account already has a password. Use "Forgot password?" on the platform login page instead.')

    const action = existing ? 'send a fresh set-password link' : 'create the owner account and email a set-password link'
    if (!apply) {
      console.log(`\nWould ${action}.`)
      console.log('Dry run complete. Nothing was written. To apply: npm run db:platform-admin:apply')
      return
    }

    const userId = existing
      ? existing.id
      : (
          await prisma.user.create({
            data: { email: input.email, name: input.name, passwordHash: await unusablePasswordHash(), isPlatformAdmin: true, isActive: true },
            select: { id: true },
          })
        ).id
    const token = await createPasswordToken(userId, 'INVITE', prisma)
    await sendMail(
      platformInviteEmail({ to: input.email, name: input.name, link: passwordLink('INVITE', token), loginUrl: loginUrl('platform'), hours: INVITE_TTL_HOURS })
    )
    console.log(`\n✓ Done: ${existing ? 'sent a fresh link' : 'owner account created'}. Check ${input.email} for the set-password email (also the spam folder).`)
    console.log('Clear BOOTSTRAP_CONFIRM_DATABASE_HOST from your shell now.')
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
