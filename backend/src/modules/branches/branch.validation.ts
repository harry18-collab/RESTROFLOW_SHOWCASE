/**
 * Branch Validation Schemas - Milestone 13
 */

import { z } from 'zod';

/**
 * Create branch schema
 */
export const createBranchSchema = z.object({
  name: z
    .string()
    .min(1, 'Name is required')
    .max(255, 'Name must be 255 characters or less'),
  address: z.string().max(500, 'Address must be 500 characters or less').nullable().optional(),
  phone: z.string().max(50, 'Phone must be 50 characters or less').nullable().optional(),
  isActive: z.boolean().optional(),
});

export type CreateBranchInput = z.infer<typeof createBranchSchema>;

/**
 * Update branch schema (all fields optional)
 */
export const updateBranchSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  address: z.string().max(500).nullable().optional(),
  phone: z.string().max(50).nullable().optional(),
  isActive: z.boolean().optional(),
});

export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;

/**
 * Validate create branch input
 */
export function validateCreateBranch(data: unknown): {
  success: true;
  data: CreateBranchInput;
} | {
  success: false;
  errors: Array<{ field: string; message: string }>;
} {
  const result = createBranchSchema.safeParse(data);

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
 * Validate update branch input
 */
export function validateUpdateBranch(data: unknown): {
  success: true;
  data: UpdateBranchInput;
} | {
  success: false;
  errors: Array<{ field: string; message: string }>;
} {
  const result = updateBranchSchema.safeParse(data);

  if (result.success) {
    return { success: true, data: result.data };
  }

  const errors = result.error.issues.map((err) => ({
    field: err.path.join('.'),
    message: err.message,
  }));

  return { success: false, errors };
}
