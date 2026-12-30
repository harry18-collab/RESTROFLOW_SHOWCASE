/**
 * QR Code Validation Schemas - Milestone 14
 * Zod schemas for QR code request validation
 */

import { z } from 'zod';

/**
 * Generate QR schema
 */
export const generateQRSchema = z.object({
  tableId: z.string().min(1, 'Table ID is required'),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

export type GenerateQRInput = z.infer<typeof generateQRSchema>;

/**
 * Regenerate QR schema (invalidates old, creates new)
 */
export const regenerateQRSchema = z.object({
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

export type RegenerateQRInput = z.infer<typeof regenerateQRSchema>;

/**
 * Validate generate QR input
 */
export function validateGenerateQR(data: unknown): {
  success: true;
  data: GenerateQRInput;
} | {
  success: false;
  errors: Array<{ field: string; message: string }>;
} {
  const result = generateQRSchema.safeParse(data);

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
 * Validate regenerate QR input
 */
export function validateRegenerateQR(data: unknown): {
  success: true;
  data: RegenerateQRInput;
} | {
  success: false;
  errors: Array<{ field: string; message: string }>;
} {
  const result = regenerateQRSchema.safeParse(data);

  if (result.success) {
    return { success: true, data: result.data };
  }

  const errors = result.error.issues.map((err) => ({
    field: err.path.join('.'),
    message: err.message,
  }));

  return { success: false, errors };
}
