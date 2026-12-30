/**
 * Branch Menu Availability Service - Milestone 13
 * Business logic for branch-specific menu availability
 */

import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { parsePaginationParams, buildPaginatedResponse, PaginatedResponse } from '../../utils/pagination.js';
import {
  AvailabilityDTO,
  AvailabilityListItem,
  SetAvailabilityInput,
  BulkAvailabilityInput,
  toAvailabilityDTO,
} from './availability.types.js';

/**
 * Get availability for all menu items at a branch
 * Items without explicit availability records are assumed available
 */
export async function getBranchAvailability(
  restaurantId: string,
  branchId: string,
  query: Record<string, unknown>
): Promise<PaginatedResponse<AvailabilityListItem>> {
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

  // Get all active menu items for the restaurant
  const [items, total] = await Promise.all([
    prisma.menuItem.findMany({
      where: {
        restaurantId,
        deletedAt: null,
      },
      orderBy: [{ categoryId: 'asc' }, { name: 'asc' }],
      skip,
      take,
      include: {
        branchAvailability: {
          where: { branchId },
        },
      },
    }),
    prisma.menuItem.count({
      where: {
        restaurantId,
        deletedAt: null,
      },
    }),
  ]);

  // Map to list items (default to available if no record)
  const listItems: AvailabilityListItem[] = items.map((item) => {
    const availability = item.branchAvailability[0];
    return {
      menuItemId: item.id,
      menuItemName: item.name,
      isAvailable: availability?.isAvailable ?? true,
      priceInSmallestUnit: item.priceInSmallestUnit,
    };
  });

  return buildPaginatedResponse(listItems, page, pageSize, total);
}

/**
 * Set availability for a single menu item at a branch
 */
export async function setItemAvailability(
  restaurantId: string,
  branchId: string,
  itemId: string,
  input: SetAvailabilityInput
): Promise<AvailabilityDTO> {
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

  // Verify menu item belongs to restaurant
  const item = await prisma.menuItem.findFirst({
    where: {
      id: itemId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!item) {
    throw new AppError('Menu item not found', 404);
  }

  // Upsert availability record
  const availability = await prisma.branchMenuAvailability.upsert({
    where: {
      branchId_menuItemId: {
        branchId,
        menuItemId: itemId,
      },
    },
    update: {
      isAvailable: input.isAvailable,
    },
    create: {
      branchId,
      menuItemId: itemId,
      isAvailable: input.isAvailable,
    },
    include: {
      menuItem: {
        select: {
          id: true,
          name: true,
          priceInSmallestUnit: true,
          isActive: true,
        },
      },
    },
  });

  return toAvailabilityDTO(availability);
}

/**
 * Bulk update availability for multiple items at a branch
 */
export async function bulkUpdateAvailability(
  restaurantId: string,
  branchId: string,
  input: BulkAvailabilityInput
): Promise<AvailabilityListItem[]> {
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

  // Verify all menu items belong to restaurant
  const itemIds = input.items.map((i) => i.menuItemId);
  const items = await prisma.menuItem.findMany({
    where: {
      id: { in: itemIds },
      restaurantId,
      deletedAt: null,
    },
  });

  if (items.length !== itemIds.length) {
    const foundIds = new Set(items.map((i) => i.id));
    const missingIds = itemIds.filter((id) => !foundIds.has(id));
    throw new AppError(`Menu items not found: ${missingIds.join(', ')}`, 404);
  }

  // Perform bulk upsert in a transaction
  await prisma.$transaction(
    input.items.map((item) =>
      prisma.branchMenuAvailability.upsert({
        where: {
          branchId_menuItemId: {
            branchId,
            menuItemId: item.menuItemId,
          },
        },
        update: {
          isAvailable: item.isAvailable,
        },
        create: {
          branchId,
          menuItemId: item.menuItemId,
          isAvailable: item.isAvailable,
        },
      })
    )
  );

  // Return updated availability
  const updatedItems = await prisma.menuItem.findMany({
    where: {
      id: { in: itemIds },
    },
    include: {
      branchAvailability: {
        where: { branchId },
      },
    },
  });

  return updatedItems.map((item) => {
    const availability = item.branchAvailability[0];
    return {
      menuItemId: item.id,
      menuItemName: item.name,
      isAvailable: availability?.isAvailable ?? true,
      priceInSmallestUnit: item.priceInSmallestUnit,
    };
  });
}
