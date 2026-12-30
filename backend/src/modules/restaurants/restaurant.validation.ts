/**
 * Restaurant Validation Schemas - Milestone 13
 */

import { z } from 'zod';

/** UPI virtual payment address: handle@provider (letters, digits, . _ - before the @). */
export const UPI_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,99}@[a-z][a-z0-9]{1,63}$/;
/** Shown in the customer's UPI app; kept to plain characters so the link stays valid everywhere. */
const PAYEE_NAME_PATTERN = /^[\p{L}\p{N} .&'-]+$/u;

/**
 * Update restaurant schema
 */
export const updateRestaurantSchema = z.object({
  name: z
    .string()
    .min(1, 'Name is required')
    .max(255, 'Name must be 255 characters or less')
    .optional(),
  location: z
    .string()
    .max(500, 'Location must be 500 characters or less')
    .nullable()
    .optional(),
  description: z
    .string()
    .max(1000, 'Description must be 1000 characters or less')
    .nullable()
    .optional(),
  currency: z
    .string()
    .length(3, 'Currency must be a 3-letter ISO code')
    .optional(),
  orderAcceptanceMode: z
    .enum(['MANUAL_ACCEPT', 'AUTO_ACCEPT'], { message: 'Choose MANUAL_ACCEPT or AUTO_ACCEPT' })
    .optional(),
  // Merchant UPI ID for "Pay by UPI" links. null or "" turns UPI pay off.
  upiId: z
    .string()
    .trim()
    .max(100, 'UPI ID is too long')
    .transform((v) => v.toLowerCase())
    .refine((v) => v === '' || UPI_ID_PATTERN.test(v), 'Enter a valid UPI ID, for example myhotel@ybl')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
  upiPayeeName: z
    .string()
    .trim()
    .max(60, 'Name must be 60 characters or less')
    .refine((v) => v === '' || PAYEE_NAME_PATTERN.test(v), 'Use letters, numbers, spaces and . & \' - only')
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
});

export type UpdateRestaurantInput = z.infer<typeof updateRestaurantSchema>;

/**
 * Validate update restaurant input
 */
export function validateUpdateRestaurant(data: unknown): {
  success: true;
  data: UpdateRestaurantInput;
} | {
  success: false;
  errors: Array<{ field: string; message: string }>;
} {
  const result = updateRestaurantSchema.safeParse(data);

  if (result.success) {
    return { success: true, data: result.data };
  }

  const errors = result.error.issues.map((err) => ({
    field: err.path.join('.'),
    message: err.message,
  }));

  return { success: false, errors };
}
