/**
 * Staff Validation Schemas
 * Input validation for Admin-managed staff accounts.
 * The password strength policy is applied separately (utils/password-policy.ts)
 * because it depends on the email.
 */

import { z } from 'zod';

/** Roles a Restaurant Admin may assign. Admin roles are never assignable. */
export const ASSIGNABLE_STAFF_ROLES = ['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_STAFF'] as const;
export type AssignableStaffRole = (typeof ASSIGNABLE_STAFF_ROLES)[number];

const nameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(255, 'Name must be 255 characters or less');

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Email is required')
  .max(254, 'Email must be 254 characters or less')
  .email('Invalid email format');

// Length/complexity is checked by validatePassword; this only bounds the input.
const passwordSchema = z
  .string()
  .min(1, 'Password is required')
  .max(1024, 'Password is too long');

const roleSchema = z.enum(ASSIGNABLE_STAFF_ROLES, {
  message: `Role must be one of: ${ASSIGNABLE_STAFF_ROLES.join(', ')}`,
});

const idSchema = z.string().trim().min(1, 'Branch is required').max(64);

export const createStaffSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
  role: roleSchema,
  branchId: idSchema,
});
export type CreateStaffInput = z.infer<typeof createStaffSchema>;

export const updateStaffSchema = z
  .object({
    name: nameSchema.optional(),
    role: roleSchema.optional(),
    branchId: idSchema.optional(),
  })
  .refine((d) => d.name !== undefined || d.role !== undefined || d.branchId !== undefined, {
    message: 'Provide at least one of: name, role, branchId',
  });
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;

export const resetPasswordSchema = z.object({
  password: passwordSchema,
});
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

type ValidationResult<T> =
  | { success: true; data: T }
  | { success: false; errors: Array<{ field: string; message: string }> };

function run<T>(schema: z.ZodType<T>, data: unknown): ValidationResult<T> {
  const result = schema.safeParse(data);
  if (result.success) return { success: true, data: result.data };
  return {
    success: false,
    errors: result.error.issues.map((err) => ({
      field: err.path.join('.'),
      message: err.message,
    })),
  };
}

export const validateCreateStaff = (data: unknown) => run(createStaffSchema, data);
export const validateUpdateStaff = (data: unknown) => run(updateStaffSchema, data);
export const validateResetPassword = (data: unknown) => run(resetPasswordSchema, data);
