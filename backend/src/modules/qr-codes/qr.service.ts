/**
 * QR Code Service - Milestone 14
 * Business logic for QR code operations
 */

import { randomBytes } from 'crypto';
import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { parsePaginationParams, buildPaginatedResponse, PaginatedResponse } from '../../utils/pagination.js';
import {
  QRCodeDTO,
  QRCodeListItem,
  QRGenerationResult,
  toQRCodeDTO,
  toQRCodeListItem,
} from './qr.types.js';
import { GenerateQRInput, RegenerateQRInput } from './qr.validation.js';

/**
 * Generate a secure, URL-safe QR token
 * Uses cryptographically secure random bytes
 */
function generateQRToken(): string {
  // 32 bytes = 256 bits of entropy, URL-safe base64 encoded
  return randomBytes(32).toString('base64url');
}

/**
 * Build QR URL for guest menu access.
 * This URL is embedded in the printed/displayed QR image that customers scan.
 * PUBLIC_URL is the customer-facing base URL (may differ from the admin frontend).
 * Falls back to FRONTEND_URL (required in production), then localhost for local dev.
 */
function buildQRUrl(token: string): string {
  const baseUrl = process.env.PUBLIC_URL || process.env.FRONTEND_URL || 'http://localhost:5173';
  return `${baseUrl}/qr/${token}`;
}

/**
 * List QR codes for a branch with pagination
 */
export async function listQRCodes(
  restaurantId: string,
  branchId: string,
  query: Record<string, unknown>
): Promise<PaginatedResponse<QRCodeListItem>> {
  // Verify branch belongs to restaurant
  const branch = await prisma.branch.findFirst({
    where: {
      id: branchId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!branch) {
    throw new AppError('Branch not found', 404);
  }

  const { page, pageSize, skip, take } = parsePaginationParams(query);

  // Build filter conditions
  const activeFilter = query.isActive !== undefined 
    ? { isActive: query.isActive === 'true' } 
    : {};

  const [qrCodes, total] = await Promise.all([
    prisma.qRCode.findMany({
      where: {
        restaurantId,
        table: {
          branchId,
        },
        ...activeFilter,
      },
      include: {
        table: {
          select: { label: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take,
    }),
    prisma.qRCode.count({
      where: {
        restaurantId,
        table: {
          branchId,
        },
        ...activeFilter,
      },
    }),
  ]);

  return buildPaginatedResponse(
    qrCodes.map(toQRCodeListItem),
    page,
    pageSize,
    total
  );
}

/**
 * Get a single QR code by ID
 */
export async function getQRCodeById(
  restaurantId: string,
  branchId: string,
  qrCodeId: string
): Promise<QRCodeDTO> {
  // Verify branch belongs to restaurant
  const branch = await prisma.branch.findFirst({
    where: {
      id: branchId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!branch) {
    throw new AppError('Branch not found', 404);
  }

  const qrCode = await prisma.qRCode.findFirst({
    where: {
      id: qrCodeId,
      restaurantId,
      table: {
        branchId,
      },
    },
    include: {
      table: {
        select: {
          label: true,
          branchId: true,
          branch: {
            select: { name: true },
          },
        },
      },
    },
  });

  if (!qrCode) {
    throw new AppError('QR code not found', 404);
  }

  return toQRCodeDTO(qrCode);
}

/**
 * Generate a new QR code for a table
 */
export async function generateQRCode(
  restaurantId: string,
  branchId: string,
  input: GenerateQRInput
): Promise<QRGenerationResult> {
  // Verify branch belongs to restaurant
  const branch = await prisma.branch.findFirst({
    where: {
      id: branchId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!branch) {
    throw new AppError('Branch not found', 404);
  }

  // Verify table belongs to branch and is enabled
  const table = await prisma.diningTable.findFirst({
    where: {
      id: input.tableId,
      branchId,
    },
  });

  if (!table) {
    throw new AppError('Table not found', 404);
  }

  if (!table.isEnabled) {
    throw new AppError('Cannot generate QR code for a disabled table', 400);
  }

  // Check if table already has an active QR code
  const existingActive = await prisma.qRCode.findFirst({
    where: {
      tableId: input.tableId,
      isActive: true,
    },
  });

  if (existingActive) {
    throw new AppError('Table already has an active QR code. Use regenerate to replace it.', 409);
  }

  // Calculate expiry if provided
  const expiresAt = input.expiresInDays
    ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
    : null;

  // Generate unique token
  const token = generateQRToken();

  // Create QR code
  const qrCode = await prisma.qRCode.create({
    data: {
      restaurantId,
      tableId: input.tableId,
      token,
      isActive: true,
      expiresAt,
    },
    include: {
      table: {
        select: {
          label: true,
          branchId: true,
          branch: {
            select: { name: true },
          },
        },
      },
    },
  });

  return {
    qrCode: toQRCodeDTO(qrCode),
    qrUrl: buildQRUrl(token),
  };
}

/**
 * Regenerate QR code for a table (deactivates old, creates new)
 */
export async function regenerateQRCode(
  restaurantId: string,
  branchId: string,
  tableId: string,
  input: RegenerateQRInput
): Promise<QRGenerationResult> {
  // Verify branch belongs to restaurant
  const branch = await prisma.branch.findFirst({
    where: {
      id: branchId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!branch) {
    throw new AppError('Branch not found', 404);
  }

  // Verify table belongs to branch
  const table = await prisma.diningTable.findFirst({
    where: {
      id: tableId,
      branchId,
    },
  });

  if (!table) {
    throw new AppError('Table not found', 404);
  }

  if (!table.isEnabled) {
    throw new AppError('Cannot regenerate QR code for a disabled table', 400);
  }

  // Calculate expiry if provided
  const expiresAt = input.expiresInDays
    ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
    : null;

  // Generate new unique token
  const token = generateQRToken();

  // Transaction: deactivate old QR codes and create new one
  const qrCode = await prisma.$transaction(async (tx) => {
    // Deactivate all existing QR codes for this table
    await tx.qRCode.updateMany({
      where: {
        tableId,
        isActive: true,
      },
      data: {
        isActive: false,
      },
    });

    // Create new QR code
    return tx.qRCode.create({
      data: {
        restaurantId,
        tableId,
        token,
        isActive: true,
        expiresAt,
      },
      include: {
        table: {
          select: {
            label: true,
            branchId: true,
            branch: {
              select: { name: true },
            },
          },
        },
      },
    });
  });

  return {
    qrCode: toQRCodeDTO(qrCode),
    qrUrl: buildQRUrl(token),
  };
}

/**
 * Deactivate a QR code
 */
export async function deactivateQRCode(
  restaurantId: string,
  branchId: string,
  qrCodeId: string
): Promise<QRCodeDTO> {
  // Verify branch belongs to restaurant
  const branch = await prisma.branch.findFirst({
    where: {
      id: branchId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!branch) {
    throw new AppError('Branch not found', 404);
  }

  // Find and verify QR code
  const existing = await prisma.qRCode.findFirst({
    where: {
      id: qrCodeId,
      restaurantId,
      table: {
        branchId,
      },
    },
  });

  if (!existing) {
    throw new AppError('QR code not found', 404);
  }

  if (!existing.isActive) {
    throw new AppError('QR code is already inactive', 400);
  }

  // Deactivate
  const qrCode = await prisma.qRCode.update({
    where: { id: qrCodeId },
    data: { isActive: false },
    include: {
      table: {
        select: {
          label: true,
          branchId: true,
          branch: {
            select: { name: true },
          },
        },
      },
    },
  });

  return toQRCodeDTO(qrCode);
}
