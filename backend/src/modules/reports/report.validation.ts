/**
 * Report query validation.
 * Dates are calendar days (YYYY-MM-DD) in the restaurant's time zone.
 */

import { z } from 'zod';

const MAX_RANGE_DAYS = 366;

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

const salesReportQuerySchema = z
  .object({
    from: day,
    to: day,
    tz: z
      .string()
      .max(64)
      .regex(/^[A-Za-z0-9_+\-/]+$/, 'Invalid time zone')
      .refine(isValidTimeZone, 'Unknown time zone')
      .optional()
      .default('Asia/Kolkata'),
    branchId: z.string().cuid().optional(),
  })
  .superRefine((q, ctx) => {
    const from = Date.parse(`${q.from}T00:00:00Z`);
    const to = Date.parse(`${q.to}T00:00:00Z`);
    if (Number.isNaN(from) || Number.isNaN(to)) {
      ctx.addIssue({ code: 'custom', path: ['from'], message: 'Invalid date' });
      return;
    }
    if (to < from) ctx.addIssue({ code: 'custom', path: ['to'], message: '"to" must be on or after "from"' });
    if ((to - from) / 86_400_000 + 1 > MAX_RANGE_DAYS) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: `Range can be at most ${MAX_RANGE_DAYS} days` });
    }
  });

export type SalesReportQuery = z.infer<typeof salesReportQuerySchema>;

const daySummaryQuerySchema = z.object({
  date: day.optional(),
  tz: z
    .string()
    .max(64)
    .regex(/^[A-Za-z0-9_+\-/]+$/, 'Invalid time zone')
    .refine(isValidTimeZone, 'Unknown time zone')
    .optional()
    .default('Asia/Kolkata'),
  branchId: z.string().cuid().optional(),
});

export type DaySummaryQuery = z.infer<typeof daySummaryQuerySchema>;

/** Same date range rules as the sales report, plus an optional platform filter. */
const manualOrdersQuerySchema = salesReportQuerySchema.and(
  z.object({ source: z.enum(['ZOMATO', 'SWIGGY']).optional() })
);
export type ManualOrdersQuery = z.infer<typeof manualOrdersQuerySchema>;

export function validateManualOrdersQuery(input: unknown):
  | { success: true; data: ManualOrdersQuery }
  | { success: false; errors: Array<{ field: string; message: string }> } {
  const result = manualOrdersQuerySchema.safeParse(input);
  if (result.success) return { success: true, data: result.data };
  return { success: false, errors: result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })) };
}

export function validateDaySummaryQuery(input: unknown):
  | { success: true; data: DaySummaryQuery }
  | { success: false; errors: Array<{ field: string; message: string }> } {
  const result = daySummaryQuerySchema.safeParse(input);
  if (result.success) return { success: true, data: result.data };
  return { success: false, errors: result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })) };
}

export function validateSalesReportQuery(input: unknown):
  | { success: true; data: SalesReportQuery }
  | { success: false; errors: Array<{ field: string; message: string }> } {
  const result = salesReportQuerySchema.safeParse(input);
  if (result.success) return { success: true, data: result.data };
  return {
    success: false,
    errors: result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
  };
}
