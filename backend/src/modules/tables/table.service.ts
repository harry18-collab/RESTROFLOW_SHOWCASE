/**
 * Table Service - Milestone 14
 * Business logic for dining table operations
 */

import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { parsePaginationParams, buildPaginatedResponse, PaginatedResponse } from '../../utils/pagination.js';
import {
  TableDTO,
  TableListItem,
  TableWithQR,
  CreateTableInput,
  UpdateTableInput,
  toTableDTO,
  toTableListItem,
} from './table.types.js';

/**
 * List tables for a branch with pagination
 */
export async function listTables(
  restaurantId: string,
  branchId: string,
  query: Record<string, unknown>
): Promise<PaginatedResponse<TableListItem>> {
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
  const enabledFilter = query.isEnabled !== undefined 
    ? { isEnabled: query.isEnabled === 'true' } 
    : {};

  const [tables, total] = await Promise.all([
    prisma.diningTable.findMany({
      where: {
        branchId,
        ...enabledFilter,
      },
      orderBy: { label: 'asc' },
      skip,
      take,
    }),
    prisma.diningTable.count({
      where: {
        branchId,
        ...enabledFilter,
      },
    }),
  ]);

  return buildPaginatedResponse(
    tables.map(toTableListItem),
    page,
    pageSize,
    total
  );
}

/**
 * Get a single table by ID with QR code info
 */
export async function getTableById(
  restaurantId: string,
  branchId: string,
  tableId: string
): Promise<TableWithQR> {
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

  const table = await prisma.diningTable.findFirst({
    where: {
      id: tableId,
      branchId,
    },
    include: {
      qrCodes: {
        where: {
          isActive: true,
        },
        orderBy: {
          createdAt: 'desc',
        },
        take: 1,
      },
    },
  });

  if (!table) {
    throw new AppError('Table not found', 404);
  }

  const activeQR = table.qrCodes[0] ?? null;

  return {
    ...toTableDTO(table),
    qrCode: activeQR
      ? {
          id: activeQR.id,
          token: activeQR.token,
          isActive: activeQR.isActive,
          expiresAt: activeQR.expiresAt,
        }
      : null,
  };
}

/**
 * Create a new table
 */
export async function createTable(
  restaurantId: string,
  branchId: string,
  input: CreateTableInput
): Promise<TableDTO> {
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

  // Check for duplicate label within branch
  const existingLabel = await prisma.diningTable.findFirst({
    where: {
      branchId,
      label: input.label,
    },
  });

  if (existingLabel) {
    throw new AppError('Table label already exists in this branch', 409);
  }

  // Create table
  const table = await prisma.diningTable.create({
    data: {
      branchId,
      label: input.label,
      capacity: input.capacity ?? null,
      isEnabled: input.isEnabled ?? true,
      isOccupied: false,
    },
  });

  return toTableDTO(table);
}

/**
 * Update a table
 */
export async function updateTable(
  restaurantId: string,
  branchId: string,
  tableId: string,
  input: UpdateTableInput
): Promise<TableDTO> {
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

  // Check table exists and belongs to branch
  const existing = await prisma.diningTable.findFirst({
    where: {
      id: tableId,
      branchId,
    },
  });

  if (!existing) {
    throw new AppError('Table not found', 404);
  }

  // Check for duplicate label if changing
  if (input.label && input.label !== existing.label) {
    const duplicateLabel = await prisma.diningTable.findFirst({
      where: {
        branchId,
        label: input.label,
        id: { not: tableId },
      },
    });

    if (duplicateLabel) {
      throw new AppError('Table label already exists in this branch', 409);
    }
  }

  // Update table
  const table = await prisma.diningTable.update({
    where: { id: tableId },
    data: input,
  });

  return toTableDTO(table);
}

/**
 * Deactivate a table (soft disable)
 */
export async function deactivateTable(
  restaurantId: string,
  branchId: string,
  tableId: string
): Promise<TableDTO> {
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

  // Check table exists and belongs to branch
  const existing = await prisma.diningTable.findFirst({
    where: {
      id: tableId,
      branchId,
    },
  });

  if (!existing) {
    throw new AppError('Table not found', 404);
  }

  // Deactivate table and all its QR codes
  const [table] = await prisma.$transaction([
    prisma.diningTable.update({
      where: { id: tableId },
      data: {
        isEnabled: false,
        isOccupied: false,
      },
    }),
    prisma.qRCode.updateMany({
      where: { tableId },
      data: { isActive: false },
    }),
  ]);

  return toTableDTO(table);
}
