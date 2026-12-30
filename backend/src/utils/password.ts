/**
 * Password Utilities - Milestone 12
 * Secure password hashing using Argon2id
 */

import argon2 from 'argon2';

/**
 * Argon2id configuration
 * Following OWASP recommendations for password hashing
 */
const ARGON2_OPTIONS = {
  type: argon2.argon2id,  // Argon2id variant (recommended)
  memoryCost: 65536,       // 64 MB memory
  timeCost: 3,             // 3 iterations
  parallelism: 4,          // 4 parallel threads
} as const;

/**
 * Hash a password using Argon2id
 * @param password - Plain text password
 * @returns Hashed password string
 */
export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2_OPTIONS) as Promise<string>;
}

/**
 * Verify a password against a hash
 * @param hash - Stored password hash
 * @param password - Plain text password to verify
 * @returns True if password matches
 */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    // Invalid hash format or other error
    return false;
  }
}

/**
 * Check if a password hash needs rehashing
 * (e.g., if security parameters have been updated)
 * @param hash - Stored password hash
 * @returns True if hash should be updated
 */
export function needsRehash(hash: string): boolean {
  return argon2.needsRehash(hash, ARGON2_OPTIONS);
}
