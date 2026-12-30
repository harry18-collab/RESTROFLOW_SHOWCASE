import { Request, Response, NextFunction } from 'express';

export interface ApiError extends Error {
  statusCode?: number;
  isOperational?: boolean;
}

export class AppError extends Error implements ApiError {
  statusCode: number;
  isOperational: boolean;

  constructor(message: string, statusCode = 500, isOperational = true) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = isOperational;
    Error.captureStackTrace(this, this.constructor);
  }
}

export function errorHandler(
  err: ApiError,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const statusCode = err.statusCode || (err as { status?: number }).status || 500;

  // Only expose messages from errors we raised deliberately (AppError) or
  // client errors that are marked safe to expose (e.g. body-parser 400s).
  // Unexpected errors (Prisma, network, bugs) can contain internal details.
  const exposable =
    err.isOperational === true ||
    (statusCode < 500 && (err as { expose?: boolean }).expose === true);
  const message = exposable && err.message ? err.message : 'Internal server error';

  // Log error for debugging (first line only, connection URLs redacted)
  const logLine = String(err.message || 'unknown error')
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean)
    ?.replace(/(postgres(ql)?|rediss?):\/\/\S+/gi, '[redacted-url]')
    .slice(0, 300);
  if (process.env.NODE_ENV === 'development') {
    console.error('Error:', {
      message: err.message,
      statusCode,
      stack: err.stack,
      path: req.path,
      method: req.method,
    });
  } else {
    console.error(`Error ${statusCode} ${req.method} ${req.path}: ${logLine}`);
  }

  res.status(statusCode).json({
    success: false,
    error: {
      message,
      ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
    },
  });
}

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    success: false,
    error: {
      message: `Route ${req.method} ${req.path} not found`,
    },
  });
}
