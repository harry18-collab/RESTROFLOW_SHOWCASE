/**
 * Menu Category Validation Schemas - Milestone 13
 */

import { z } from 'zod';

/**
 * Create category schema
 */
export const createCategorySchema = z.object({
  name: z
    .string()
    .min(1, 'Name is required')
    .max(255, 'Name must be 255 characters or less'),
  description: z.string().max(1000, 'Description must be 1000 characters or less').nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;

/**
 * Update category schema
 */
export const updateCategorySchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().max(1000).nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});

export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;

/**
 * Reorder categories schema
 */
export const reorderCategoriesSchema = z.object({
  categoryIds: z.array(z.string().cuid()).min(1, 'At least one category ID required'),
});

export type ReorderCategoriesInput = z.infer<typeof reorderCategoriesSchema>;

/**
 * Validate create category input
 */
export function validateCreateCategory(data: unknown): {
  success: true;
  data: CreateCategoryInput;
} | {
  success: false;
  errors: Array<{ field: string; message: string }>;
} {
  const result = createCategorySchema.safeParse(data);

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
 * Validate update category input
 */
export function validateUpdateCategory(data: unknown): {
  success: true;
  data: UpdateCategoryInput;
} | {
  success: false;
  errors: Array<{ field: string; message: string }>;
} {
  const result = updateCategorySchema.safeParse(data);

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
 * Validate reorder categories input
 */
export function validateReorderCategories(data: unknown): {
  success: true;
  data: ReorderCategoriesInput;
} | {
  success: false;
  errors: Array<{ field: string; message: string }>;
} {
  const result = reorderCategoriesSchema.safeParse(data);

  if (result.success) {
    return { success: true, data: result.data };
  }

  const errors = result.error.issues.map((err) => ({
    field: err.path.join('.'),
    message: err.message,
  }));

  return { success: false, errors };
}
