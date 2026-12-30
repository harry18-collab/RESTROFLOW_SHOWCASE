/**
 * Menu photo import validation.
 */

import { z } from 'zod';

/** Images are resized in the browser; this bounds one photo (base64 ~ 4/3 of bytes). */
export const MAX_IMAGE_BASE64_CHARS = 4_000_000; // ~3 MB image
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const extractSchema = z.object({
  image: z.object({
    mimeType: z.enum(IMAGE_TYPES, { message: 'Use a JPEG, PNG or WebP photo' }),
    data: z
      .string()
      .min(100, 'The photo is empty')
      .max(MAX_IMAGE_BASE64_CHARS, 'The photo is too large. Use a photo under 3 MB.')
      .regex(/^[A-Za-z0-9+/=]+$/, 'The photo data is not valid'),
  }),
});

const commitItemSchema = z.object({
  name: z.string().trim().min(1, 'Dish name is required').max(255),
  description: z.string().trim().max(1000).nullable().optional(),
  priceInSmallestUnit: z.number().int().min(0, 'Price must be 0 or more').max(2_147_483_647),
  category: z.string().trim().max(255).nullable().optional(),
  foodType: z.enum(['VEG', 'NON_VEG']).nullable().optional(),
});

const commitSchema = z.object({
  items: z.array(commitItemSchema).min(1, 'Select at least one dish').max(500, 'At most 500 dishes at a time'),
});

export type ExtractInput = z.infer<typeof extractSchema>;
export type CommitImportInput = z.infer<typeof commitSchema>;

type Result<T> =
  | { success: true; data: T }
  | { success: false; errors: Array<{ field: string; message: string }> };

function run<T>(schema: z.ZodType<T>, data: unknown): Result<T> {
  const r = schema.safeParse(data);
  if (r.success) return { success: true, data: r.data };
  return { success: false, errors: r.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })) };
}

export const validateExtract = (data: unknown) => run(extractSchema, data);
export const validateCommit = (data: unknown) => run(commitSchema, data);
