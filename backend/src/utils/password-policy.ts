/**
 * Password policy for accounts created by an administrator
 * (first-admin bootstrap and Admin-created staff accounts).
 *
 * Messages never include the password itself.
 */

/** Minimum for the first-admin bootstrap account. */
export const MIN_PASSWORD_LENGTH = 12
/** Minimum for Admin-created staff accounts (and staff password resets). */
export const STAFF_MIN_PASSWORD_LENGTH = 8
export const MAX_PASSWORD_LENGTH = 128

export function validatePassword(
  password: string,
  email: string,
  minLength: number = MIN_PASSWORD_LENGTH
): string[] {
  const errors: string[] = []
  if (password.length < minLength) errors.push(`password must be at least ${minLength} characters`)
  if (password.length > MAX_PASSWORD_LENGTH) errors.push(`password must be at most ${MAX_PASSWORD_LENGTH} characters`)
  if (password !== password.trim()) errors.push('password must not start or end with whitespace')
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length
  if (classes < 3) errors.push('password must contain at least 3 of: lowercase, uppercase, digit, symbol')
  const local = email.split('@')[0] ?? ''
  if (local.length >= 3 && password.toLowerCase().includes(local.toLowerCase())) {
    errors.push('password must not contain the email name')
  }
  return errors
}
