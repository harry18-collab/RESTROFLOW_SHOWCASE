/**
 * Validation Schemas - Milestone 12
 * Zod schemas for request validation
 */

import { z } from 'zod';

/**
 * Email validation with normalization
 */
const emailSchema = z
  .string()
  .min(1, 'Email is required')
  .email('Invalid email format')
  .transform((email) => email.trim().toLowerCase());

/**
 * Password validation
 * Minimum 8 characters for security
 */
const passwordSchema = z
  .string()
  .min(1, 'Password is required')
  .min(8, 'Password must be at least 8 characters');

/**
 * Login request schema
 */
export const loginSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
});

export type LoginInput = z.infer<typeof loginSchema>;

/**
 * Validate login input and return normalized data or errors
 */
export function validateLoginInput(data: unknown): {
  success: true;
  data: LoginInput;
} | {
  success: false;
  errors: Array<{ field: string; message: string }>;
} {
  const result = loginSchema.safeParse(data);
  
  if (result.success) {
    return { success: true, data: result.data };
  }

  const errors = result.error.issues.map((err) => ({
    field: err.path.join('.'),
    message: err.message,
  }));

  return { success: false, errors };
}

/**
 * CUID validation for IDs
 */
export const cuidSchema = z.string().cuid();

/**
 * Restaurant ID parameter schema
 */
export const restaurantIdSchema = z.object({
  restaurantId: cuidSchema,
});

/**
 * Branch ID parameter schema
 */
export const branchIdSchema = z.object({
  branchId: cuidSchema,
});

/**
 * Combined restaurant and branch IDs
 */
export const restaurantBranchSchema = z.object({
  restaurantId: cuidSchema,
  branchId: cuidSchema,
});
