/**
 * Menu Item Validation Schemas - Milestone 13
 */

import { z } from 'zod';
import { FoodType } from '@prisma/client';

/**
 * Food type enum for validation
 */
const foodTypeEnum = z.nativeEnum(FoodType);

/**
 * Create menu item schema
 */
export const createMenuItemSchema = z.object({
  categoryId: z.string().cuid('Invalid category ID'),
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(255, 'Name must be 255 characters or less'),
  description: z.string().max(1000, 'Description must be 1000 characters or less').nullable().optional(),
  priceInSmallestUnit: z.number().int().min(0, 'Price must be non-negative'),
  imageUrl: z.string().url('Image URL must be a valid URL').max(500).nullable().optional(),
  foodType: foodTypeEnum.optional().default('VEG'),
  isActive: z.boolean().optional(),
  isPopular: z.boolean().optional(),
});

export type CreateMenuItemInput = z.infer<typeof createMenuItemSchema>;

/**
 * Update menu item schema
 */
export const updateMenuItemSchema = z.object({
  categoryId: z.string().cuid().optional(),
  name: z.string().trim().min(1, 'Name is required').max(255).optional(),
  description: z.string().max(1000).nullable().optional(),
  priceInSmallestUnit: z.number().int().min(0).optional(),
  imageUrl: z.string().url().max(500).nullable().optional(),
  foodType: foodTypeEnum.optional(),
  isActive: z.boolean().optional(),
  isPopular: z.boolean().optional(),
});

export type UpdateMenuItemInput = z.infer<typeof updateMenuItemSchema>;

/**
 * Validate create menu item input
 */
export function validateCreateMenuItem(data: unknown): {
  success: true;
  data: CreateMenuItemInput;
} | {
  success: false;
  errors: Array<{ field: string; message: string }>;
} {
  const result = createMenuItemSchema.safeParse(data);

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
 * Validate update menu item input
 */
export function validateUpdateMenuItem(data: unknown): {
  success: true;
  data: UpdateMenuItemInput;
} | {
  success: false;
  errors: Array<{ field: string; message: string }>;
} {
  const result = updateMenuItemSchema.safeParse(data);

  if (result.success) {
    return { success: true, data: result.data };
  }

  const errors = result.error.issues.map((err) => ({
    field: err.path.join('.'),
    message: err.message,
  }));

  return { success: false, errors };
}
