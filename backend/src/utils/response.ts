/**
 * Response Utilities - Milestone 13
 * Standardized API response helpers
 */

import { Response } from 'express';
import { PaginationMeta } from './pagination.js';

/**
 * Success response structure
 */
export interface SuccessResponse<T> {
  success: true;
  data: T;
}

/**
 * Success response with pagination
 */
export interface PaginatedSuccessResponse<T> {
  success: true;
  data: T[];
  pagination: PaginationMeta;
}

/**
 * Error response structure
 */
export interface ErrorResponse {
  success: false;
  error: {
    message: string;
    details?: Array<{ field: string; message: string }>;
  };
}

/**
 * Send success response
 */
export function sendSuccess<T>(res: Response, data: T, statusCode = 200): void {
  res.status(statusCode).json({
    success: true,
    data,
  } as SuccessResponse<T>);
}

/**
 * Send created response (201)
 */
export function sendCreated<T>(res: Response, data: T): void {
  sendSuccess(res, data, 201);
}

/**
 * Send no content response (204)
 */
export function sendNoContent(res: Response): void {
  res.status(204).send();
}

/**
 * Send paginated success response
 */
export function sendPaginated<T>(
  res: Response,
  data: T[],
  pagination: PaginationMeta,
  statusCode = 200
): void {
  res.status(statusCode).json({
    success: true,
    data,
    pagination,
  } as PaginatedSuccessResponse<T>);
}

/**
 * Send error response
 */
export function sendError(
  res: Response,
  message: string,
  statusCode = 400,
  details?: Array<{ field: string; message: string }>
): void {
  const response: ErrorResponse = {
    success: false,
    error: {
      message,
    },
  };

  if (details && details.length > 0) {
    response.error.details = details;
  }

  res.status(statusCode).json(response);
}

/**
 * Send validation error response
 */
export function sendValidationError(
  res: Response,
  details: Array<{ field: string; message: string }>
): void {
  sendError(res, 'Validation failed', 400, details);
}
