/**
 * Pagination Utilities - Milestone 13
 * Helpers for paginated API responses
 */

import { z } from 'zod';

/**
 * Default pagination values
 */
export const PAGINATION_DEFAULTS = {
  page: 1,
  pageSize: 20,
  maxPageSize: 100,
} as const;

/**
 * Pagination query parameters schema
 */
export const paginationSchema = z.object({
  page: z
    .string()
    .optional()
    .transform((val) => {
      const parsed = parseInt(val || '1', 10);
      return isNaN(parsed) || parsed < 1 ? PAGINATION_DEFAULTS.page : parsed;
    }),
  pageSize: z
    .string()
    .optional()
    .transform((val) => {
      const parsed = parseInt(val || String(PAGINATION_DEFAULTS.pageSize), 10);
      if (isNaN(parsed) || parsed < 1) return PAGINATION_DEFAULTS.pageSize;
      return Math.min(parsed, PAGINATION_DEFAULTS.maxPageSize);
    }),
});

export type PaginationParams = z.infer<typeof paginationSchema>;

/**
 * Pagination metadata for responses
 */
export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/**
 * Paginated response structure
 */
export interface PaginatedResponse<T> {
  success: true;
  data: T[];
  pagination: PaginationMeta;
}

/**
 * Calculate pagination metadata
 */
export function calculatePagination(
  page: number,
  pageSize: number,
  total: number
): PaginationMeta {
  return {
    page,
    pageSize,
    total,
    totalPages: Math.ceil(total / pageSize) || 1,
  };
}

/**
 * Calculate skip value for Prisma
 */
export function calculateSkip(page: number, pageSize: number): number {
  return (page - 1) * pageSize;
}

/**
 * Parse pagination params from query
 */
export function parsePaginationParams(query: Record<string, unknown>): {
  page: number;
  pageSize: number;
  skip: number;
  take: number;
} {
  const result = paginationSchema.safeParse(query);
  const { page, pageSize } = result.success
    ? result.data
    : { page: PAGINATION_DEFAULTS.page, pageSize: PAGINATION_DEFAULTS.pageSize };

  return {
    page,
    pageSize,
    skip: calculateSkip(page, pageSize),
    take: pageSize,
  };
}

/**
 * Build paginated response
 */
export function buildPaginatedResponse<T>(
  data: T[],
  page: number,
  pageSize: number,
  total: number
): PaginatedResponse<T> {
  return {
    success: true,
    data,
    pagination: calculatePagination(page, pageSize, total),
  };
}
