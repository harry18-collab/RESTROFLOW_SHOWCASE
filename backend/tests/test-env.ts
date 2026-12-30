/**
 * Vitest setup: force tests onto a LOCAL test database.
 *
 * Runs before every test file (vitest setupFiles), before backend/.env is
 * loaded by dotenv. dotenv never overrides variables that are already set, so
 * the DATABASE_URL chosen here wins over the value in backend/.env (which may
 * point at a hosted staging/production database).
 *
 * - TEST_DATABASE_URL set   -> must be localhost/127.0.0.1, used as DATABASE_URL
 * - TEST_DATABASE_URL unset -> DATABASE_URL points at a closed local port, so
 *                              database tests fail fast instead of touching a
 *                              real database. Database-free tests still run.
 */
// Tests never send real email: capture every message in memory (mail.service sentMail).
process.env.MAIL_TRANSPORT = 'memory'

const testUrl = process.env.TEST_DATABASE_URL

if (testUrl) {
  const host = new URL(testUrl).hostname
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    throw new Error('TEST_DATABASE_URL must point at a local database (localhost / 127.0.0.1).')
  }
  process.env.DATABASE_URL = testUrl
} else {
  process.env.DATABASE_URL = 'postgresql://no-test-database-configured@127.0.0.1:1/none'
}
