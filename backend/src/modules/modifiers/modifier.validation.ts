/**
 * Modifier Validation Schemas - Milestone 13
 */

import { z } from 'zod';

/**
 * Modifier option schema
 */
const optionSchema = z.object({
  name: z.string().min(1, 'Option name is required').max(100),
  priceInSmallestUnit: z.number().int().min(0).optional().default(0),
  sortOrder: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});

/**
 * Create modifier group schema
 */
export const createModifierGroupSchema = z.object({
  name: z
    .string()
    .min(1, 'Name is required')
    .max(255, 'Name must be 255 characters or less'),
  description: z.string().max(500).nullable().optional(),
  isRequired: z.boolean().optional().default(false),
  minSelection: z.number().int().min(0).optional().default(0),
  maxSelection: z.number().int().min(1).nullable().optional(),
  options: z.array(optionSchema).optional(),
});

export type CreateModifierGroupInput = z.infer<typeof createModifierGroupSchema>;

/**
 * Update modifier group schema
 */
export const updateModifierGroupSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().max(500).nullable().optional(),
  isRequired: z.boolean().optional(),
  minSelection: z.number().int().min(0).optional(),
  maxSelection: z.number().int().min(1).nullable().optional(),
});

export type UpdateModifierGroupInput = z.infer<typeof updateModifierGroupSchema>;

/**
 * Create modifier option schema
 */
export const createModifierOptionSchema = z.object({
  name: z.string().min(1, 'Name is required').max(100),
  priceInSmallestUnit: z.number().int().min(0).optional().default(0),
  sortOrder: z.number().int().min(0).optional(),
  isActive: z.boolean().optional().default(true),
});

export type CreateModifierOptionInput = z.infer<typeof createModifierOptionSchema>;

/**
 * Update modifier option schema
 */
export const updateModifierOptionSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  priceInSmallestUnit: z.number().int().min(0).optional(),
  sortOrder: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});

export type UpdateModifierOptionInput = z.infer<typeof updateModifierOptionSchema>;

/**
 * Validation helpers
 */
export function validateCreateModifierGroup(data: unknown) {
  const result = createModifierGroupSchema.safeParse(data);
  if (result.success) {
    return { success: true as const, data: result.data };
  }
  return {
    success: false as const,
    errors: result.error.issues.map((e) => ({ field: e.path.join('.'), message: e.message })),
  };
}

export function validateUpdateModifierGroup(data: unknown) {
  const result = updateModifierGroupSchema.safeParse(data);
  if (result.success) {
    return { success: true as const, data: result.data };
  }
  return {
    success: false as const,
    errors: result.error.issues.map((e) => ({ field: e.path.join('.'), message: e.message })),
  };
}

export function validateCreateModifierOption(data: unknown) {
  const result = createModifierOptionSchema.safeParse(data);
  if (result.success) {
    return { success: true as const, data: result.data };
  }
  return {
    success: false as const,
    errors: result.error.issues.map((e) => ({ field: e.path.join('.'), message: e.message })),
  };
}

export function validateUpdateModifierOption(data: unknown) {
  const result = updateModifierOptionSchema.safeParse(data);
  if (result.success) {
    return { success: true as const, data: result.data };
  }
  return {
    success: false as const,
    errors: result.error.issues.map((e) => ({ field: e.path.join('.'), message: e.message })),
  };
}
