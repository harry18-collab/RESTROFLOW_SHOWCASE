/**
 * Public QR Service - Milestone 14
 * Business logic for public QR code resolution
 */

import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { PublicQRResponse } from './public-qr.types.js';

/** Shown to guests when the RestroFlow owner has paused the restaurant. */
export const RESTAURANT_PAUSED_MESSAGE = 'This restaurant is not taking orders through RestroFlow right now. Please order with the staff.';

/**
 * Resolve a QR token to restaurant, branch, and table information
 * This is a PUBLIC endpoint - no authentication required
 * 
 * Security considerations:
 * - Only returns active QR codes
 * - Only returns enabled tables
 * - Only returns active branches (isActive && !deletedAt)
 * - Only returns non-deleted restaurants (deletedAt check)
 * - Validates QR belongs to correct restaurant via foreign key
 * - Does not reveal why a lookup failed (generic errors)
 * - Does not expose internal IDs unnecessarily
 * 
 * Schema limitation: Restaurant model uses soft-delete (deletedAt) rather than
 * isActive flag. A deleted restaurant is considered inactive.
 */
export async function resolveQRToken(token: string): Promise<PublicQRResponse> {
  // Find QR code with all related data
  const qrCode = await prisma.qRCode.findUnique({
    where: { token },
    include: {
      restaurant: {
        select: {
          slug: true,
          name: true,
          currency: true,
          deletedAt: true,
          pausedAt: true,
        },
      },
      table: {
        select: {
          label: true,
          capacity: true,
          isEnabled: true,
          branch: {
            select: {
              id: true,
              name: true,
              address: true,
              isActive: true,
              deletedAt: true,
            },
          },
        },
      },
    },
  });

  // Generic error for invalid/expired/inactive QR codes
  // Don't reveal specific reason for security
  if (!qrCode) {
    throw new AppError('Invalid or expired QR code', 404);
  }

  // Check if QR code is active
  if (!qrCode.isActive) {
    throw new AppError('Invalid or expired QR code', 404);
  }

  // Check if QR code has expired
  if (qrCode.expiresAt && qrCode.expiresAt < new Date()) {
    throw new AppError('Invalid or expired QR code', 404);
  }

  // Check if restaurant is active
  if (qrCode.restaurant.deletedAt) {
    throw new AppError('Invalid or expired QR code', 404);
  }

  if (qrCode.restaurant.pausedAt) {
    throw new AppError(RESTAURANT_PAUSED_MESSAGE, 403);
  }

  // Check if branch is active
  if (!qrCode.table.branch.isActive || qrCode.table.branch.deletedAt) {
    throw new AppError('Invalid or expired QR code', 404);
  }

  // Check if table is enabled
  if (!qrCode.table.isEnabled) {
    throw new AppError('Invalid or expired QR code', 404);
  }

  // Build public response
  // PUBLIC_URL is the preferred base for customer-facing QR menu links.
  // If absent (and in development), fall back to FRONTEND_URL which is always
  // required in production. Never silently use localhost in a deployed environment.
  const baseUrl = process.env.PUBLIC_URL || process.env.FRONTEND_URL || 'http://localhost:5173';
  const menuUrl = `${baseUrl}/menu/${qrCode.restaurant.slug}/${qrCode.table.branch.id}`;

  return {
    restaurant: {
      slug: qrCode.restaurant.slug,
      name: qrCode.restaurant.name,
      currency: qrCode.restaurant.currency,
    },
    branch: {
      id: qrCode.table.branch.id,
      name: qrCode.table.branch.name,
      address: qrCode.table.branch.address,
    },
    table: {
      label: qrCode.table.label,
      capacity: qrCode.table.capacity,
    },
    menuUrl,
  };
}
