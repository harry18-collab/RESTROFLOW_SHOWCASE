/**
 * Table Validation Schemas - Milestone 14
 * Zod schemas for dining table request validation
 */

import { z } from 'zod';

/**
 * Create table schema
 */
export const createTableSchema = z.object({
  label: z
    .string()
    .min(1, 'Table label is required')
    .max(50, 'Label must be 50 characters or less')
    .regex(/^[a-zA-Z0-9\s\-_]+$/, 'Label can only contain letters, numbers, spaces, hyphens, and underscores'),
  capacity: z.number().int().min(1).max(100).nullable().optional(),
  isEnabled: z.boolean().optional(),
});

export type CreateTableInput = z.infer<typeof createTableSchema>;

/**
 * Update table schema (all fields optional)
 */
export const updateTableSchema = z.object({
  label: z
    .string()
    .min(1)
    .max(50)
    .regex(/^[a-zA-Z0-9\s\-_]+$/, 'Label can only contain letters, numbers, spaces, hyphens, and underscores')
    .optional(),
  capacity: z.number().int().min(1).max(100).nullable().optional(),
  isEnabled: z.boolean().optional(),
  isOccupied: z.boolean().optional(),
});

export type UpdateTableInput = z.infer<typeof updateTableSchema>;

/**
 * Validate create table input
 */
export function validateCreateTable(data: unknown): {
  success: true;
  data: CreateTableInput;
} | {
  success: false;
  errors: Array<{ field: string; message: string }>;
} {
  const result = createTableSchema.safeParse(data);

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
 * Validate update table input
 */
export function validateUpdateTable(data: unknown): {
  success: true;
  data: UpdateTableInput;
} | {
  success: false;
  errors: Array<{ field: string; message: string }>;
} {
  const result = updateTableSchema.safeParse(data);

  if (result.success) {
    return { success: true, data: result.data };
  }

  const errors = result.error.issues.map((err) => ({
    field: err.path.join('.'),
    message: err.message,
  }));

  return { success: false, errors };
}
