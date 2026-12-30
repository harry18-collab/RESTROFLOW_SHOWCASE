/**
 * Menu Category Service - Milestone 13
 * Business logic for menu category operations
 */

import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { parsePaginationParams, buildPaginatedResponse, PaginatedResponse } from '../../utils/pagination.js';
import {
  CategoryDTO,
  CategoryListItem,
  CreateCategoryInput,
  UpdateCategoryInput,
  ReorderCategoriesInput,
  toCategoryDTO,
  toCategoryListItem,
} from './category.types.js';

/**
 * List categories for a restaurant with pagination
 */
export async function listCategories(
  restaurantId: string,
  query: Record<string, unknown>
): Promise<PaginatedResponse<CategoryListItem>> {
  const { page, pageSize, skip, take } = parsePaginationParams(query);

  // Include item count for each category
  const [categories, total] = await Promise.all([
    prisma.menuCategory.findMany({
      where: { restaurantId },
      orderBy: { sortOrder: 'asc' },
      skip,
      take,
      include: {
        _count: {
          select: { items: { where: { deletedAt: null } } },
        },
      },
    }),
    prisma.menuCategory.count({
      where: { restaurantId },
    }),
  ]);

  return buildPaginatedResponse(
    categories.map((c) => toCategoryListItem(c, c._count.items)),
    page,
    pageSize,
    total
  );
}

/**
 * Get a single category by ID
 */
export async function getCategoryById(
  restaurantId: string,
  categoryId: string
): Promise<CategoryDTO> {
  const category = await prisma.menuCategory.findFirst({
    where: {
      id: categoryId,
      restaurantId,
    },
  });

  if (!category) {
    throw new AppError('Category not found', 404);
  }

  return toCategoryDTO(category);
}

/**
 * Create a new category
 */
export async function createCategory(
  restaurantId: string,
  input: CreateCategoryInput
): Promise<CategoryDTO> {
  // Check restaurant exists
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
  });

  if (!restaurant || restaurant.deletedAt !== null) {
    throw new AppError('Restaurant not found', 404);
  }

  // Check for duplicate name within restaurant
  const existingName = await prisma.menuCategory.findFirst({
    where: {
      restaurantId,
      name: input.name,
    },
  });

  if (existingName) {
    throw new AppError('Category name already exists', 409);
  }

  // Get max sort order if not provided
  let sortOrder = input.sortOrder;
  if (sortOrder === undefined) {
    const maxSortOrder = await prisma.menuCategory.aggregate({
      where: { restaurantId },
      _max: { sortOrder: true },
    });
    sortOrder = (maxSortOrder._max.sortOrder ?? -1) + 1;
  }

  // Create category
  const category = await prisma.menuCategory.create({
    data: {
      restaurantId,
      name: input.name,
      description: input.description ?? null,
      sortOrder,
      isActive: input.isActive ?? true,
    },
  });

  return toCategoryDTO(category);
}

/**
 * Update a category
 */
export async function updateCategory(
  restaurantId: string,
  categoryId: string,
  input: UpdateCategoryInput
): Promise<CategoryDTO> {
  // Check category exists and belongs to restaurant
  const existing = await prisma.menuCategory.findFirst({
    where: {
      id: categoryId,
      restaurantId,
    },
  });

  if (!existing) {
    throw new AppError('Category not found', 404);
  }

  // Check for duplicate name if changing
  if (input.name && input.name !== existing.name) {
    const duplicateName = await prisma.menuCategory.findFirst({
      where: {
        restaurantId,
        name: input.name,
        id: { not: categoryId },
      },
    });

    if (duplicateName) {
      throw new AppError('Category name already exists', 409);
    }
  }

  // Update category
  const category = await prisma.menuCategory.update({
    where: { id: categoryId },
    data: input,
  });

  return toCategoryDTO(category);
}

/**
 * Deactivate a category (set isActive to false)
 */
export async function deactivateCategory(
  restaurantId: string,
  categoryId: string
): Promise<void> {
  // Check category exists and belongs to restaurant
  const existing = await prisma.menuCategory.findFirst({
    where: {
      id: categoryId,
      restaurantId,
    },
  });

  if (!existing) {
    throw new AppError('Category not found', 404);
  }

  // Deactivate
  await prisma.menuCategory.update({
    where: { id: categoryId },
    data: { isActive: false },
  });
}

/**
 * Reorder categories
 */
export async function reorderCategories(
  restaurantId: string,
  input: ReorderCategoriesInput
): Promise<CategoryListItem[]> {
  const { categoryIds } = input;

  // Verify all categories belong to the restaurant
  const categories = await prisma.menuCategory.findMany({
    where: {
      id: { in: categoryIds },
      restaurantId,
    },
  });

  if (categories.length !== categoryIds.length) {
    throw new AppError('One or more categories not found', 404);
  }

  // Update sort orders in a transaction
  await prisma.$transaction(
    categoryIds.map((id, index) =>
      prisma.menuCategory.update({
        where: { id },
        data: { sortOrder: index },
      })
    )
  );

  // Return updated categories in new order
  const updated = await prisma.menuCategory.findMany({
    where: { restaurantId },
    orderBy: { sortOrder: 'asc' },
    include: {
      _count: {
        select: { items: { where: { deletedAt: null } } },
      },
    },
  });

  return updated.map((c) => toCategoryListItem(c, c._count.items));
}
