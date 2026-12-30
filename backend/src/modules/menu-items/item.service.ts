/**
 * Menu Item Service - Milestone 13
 * Business logic for menu item operations
 */

import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { parsePaginationParams, buildPaginatedResponse, PaginatedResponse } from '../../utils/pagination.js';
import {
  MenuItemDTO,
  MenuItemListItem,
  CreateMenuItemInput,
  UpdateMenuItemInput,
  toMenuItemDTO,
  toMenuItemListItem,
} from './item.types.js';

/**
 * List menu items for a restaurant with pagination
 */
export async function listMenuItems(
  restaurantId: string,
  query: Record<string, unknown>
): Promise<PaginatedResponse<MenuItemListItem>> {
  const { page, pageSize, skip, take } = parsePaginationParams(query);

  // Optional category filter
  const categoryId = typeof query.categoryId === 'string' ? query.categoryId : undefined;

  const where = {
    restaurantId,
    deletedAt: null,
    ...(categoryId && { categoryId }),
  };

  const [items, total] = await Promise.all([
    prisma.menuItem.findMany({
      where,
      orderBy: [{ name: 'asc' }],
      skip,
      take,
      include: {
        category: true,
      },
    }),
    prisma.menuItem.count({ where }),
  ]);

  return buildPaginatedResponse(
    items.map(toMenuItemListItem),
    page,
    pageSize,
    total
  );
}

/**
 * Get a single menu item by ID
 */
export async function getMenuItemById(
  restaurantId: string,
  itemId: string
): Promise<MenuItemDTO> {
  const item = await prisma.menuItem.findFirst({
    where: {
      id: itemId,
      restaurantId,
      deletedAt: null,
    },
    include: {
      category: true,
    },
  });

  if (!item) {
    throw new AppError('Menu item not found', 404);
  }

  return toMenuItemDTO(item);
}

/**
 * Create a new menu item
 */
export async function createMenuItem(
  restaurantId: string,
  input: CreateMenuItemInput
): Promise<MenuItemDTO> {
  // Verify category belongs to restaurant
  const category = await prisma.menuCategory.findFirst({
    where: {
      id: input.categoryId,
      restaurantId,
    },
  });

  if (!category) {
    throw new AppError('Category not found', 404);
  }
  if (!category.isActive) {
    throw new AppError('Category is inactive. Choose an active category.', 400);
  }

  // Check for duplicate name within restaurant
  const existingName = await prisma.menuItem.findFirst({
    where: {
      restaurantId,
      name: input.name,
      deletedAt: null,
    },
  });

  if (existingName) {
    throw new AppError('Menu item name already exists', 409);
  }

  // Create item
  const item = await prisma.menuItem.create({
    data: {
      restaurantId,
      categoryId: input.categoryId,
      name: input.name,
      description: input.description ?? null,
      priceInSmallestUnit: input.priceInSmallestUnit,
      imageUrl: input.imageUrl ?? null,
      foodType: input.foodType ?? 'VEG',
      isActive: input.isActive ?? true,
      isPopular: input.isPopular ?? false,
    },
    include: {
      category: true,
    },
  });

  return toMenuItemDTO(item);
}

/**
 * Update a menu item
 */
export async function updateMenuItem(
  restaurantId: string,
  itemId: string,
  input: UpdateMenuItemInput
): Promise<MenuItemDTO> {
  // Check item exists and belongs to restaurant
  const existing = await prisma.menuItem.findFirst({
    where: {
      id: itemId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!existing) {
    throw new AppError('Menu item not found', 404);
  }

  // Verify category if changing
  if (input.categoryId && input.categoryId !== existing.categoryId) {
    const category = await prisma.menuCategory.findFirst({
      where: {
        id: input.categoryId,
        restaurantId,
      },
    });

    if (!category) {
      throw new AppError('Category not found', 404);
    }
    if (!category.isActive) {
      throw new AppError('Category is inactive. Choose an active category.', 400);
    }
  }

  // Check for duplicate name if changing
  if (input.name && input.name !== existing.name) {
    const duplicateName = await prisma.menuItem.findFirst({
      where: {
        restaurantId,
        name: input.name,
        id: { not: itemId },
        deletedAt: null,
      },
    });

    if (duplicateName) {
      throw new AppError('Menu item name already exists', 409);
    }
  }

  // Update item
  const item = await prisma.menuItem.update({
    where: { id: itemId },
    data: input,
    include: {
      category: true,
    },
  });

  return toMenuItemDTO(item);
}

/**
 * Soft delete a menu item
 */
export async function deleteMenuItem(
  restaurantId: string,
  itemId: string
): Promise<void> {
  // Check item exists and belongs to restaurant
  const existing = await prisma.menuItem.findFirst({
    where: {
      id: itemId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!existing) {
    throw new AppError('Menu item not found', 404);
  }

  // Soft delete
  await prisma.menuItem.update({
    where: { id: itemId },
    data: {
      deletedAt: new Date(),
      isActive: false,
    },
  });
}

/**
 * Activate a menu item
 */
export async function activateMenuItem(
  restaurantId: string,
  itemId: string
): Promise<MenuItemDTO> {
  const existing = await prisma.menuItem.findFirst({
    where: {
      id: itemId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!existing) {
    throw new AppError('Menu item not found', 404);
  }

  const item = await prisma.menuItem.update({
    where: { id: itemId },
    data: { isActive: true },
    include: {
      category: true,
    },
  });

  return toMenuItemDTO(item);
}

/**
 * Deactivate a menu item
 */
export async function deactivateMenuItem(
  restaurantId: string,
  itemId: string
): Promise<MenuItemDTO> {
  const existing = await prisma.menuItem.findFirst({
    where: {
      id: itemId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!existing) {
    throw new AppError('Menu item not found', 404);
  }

  const item = await prisma.menuItem.update({
    where: { id: itemId },
    data: { isActive: false },
    include: {
      category: true,
    },
  });

  return toMenuItemDTO(item);
}
