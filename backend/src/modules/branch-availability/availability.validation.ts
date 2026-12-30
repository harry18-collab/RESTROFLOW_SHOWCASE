/**
 * Branch Menu Availability Validation Schemas - Milestone 13
 */

import { z } from 'zod';

/**
 * Set availability schema
 */
export const setAvailabilitySchema = z.object({
  isAvailable: z.boolean(),
});

export type SetAvailabilityInput = z.infer<typeof setAvailabilitySchema>;

/**
 * Bulk availability item schema
 */
const bulkItemSchema = z.object({
  menuItemId: z.string().cuid('Invalid menu item ID'),
  isAvailable: z.boolean(),
});

/**
 * Bulk availability update schema
 */
export const bulkAvailabilitySchema = z.object({
  items: z.array(bulkItemSchema).min(1, 'At least one item required'),
});

export type BulkAvailabilityInput = z.infer<typeof bulkAvailabilitySchema>;

/**
 * Validation helpers
 */
export function validateSetAvailability(data: unknown) {
  const result = setAvailabilitySchema.safeParse(data);
  if (result.success) {
    return { success: true as const, data: result.data };
  }
  return {
    success: false as const,
    errors: result.error.issues.map((e) => ({ field: e.path.join('.'), message: e.message })),
  };
}

export function validateBulkAvailability(data: unknown) {
  const result = bulkAvailabilitySchema.safeParse(data);
  if (result.success) {
    return { success: true as const, data: result.data };
  }
  return {
    success: false as const,
    errors: result.error.issues.map((e) => ({ field: e.path.join('.'), message: e.message })),
  };
}
