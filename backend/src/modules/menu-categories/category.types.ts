/**
 * Menu Category Types - Milestone 13
 */

import { MenuCategory } from '@prisma/client';

/**
 * Category response DTO
 */
export interface CategoryDTO {
  id: string;
  restaurantId: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Category list item (minimal info)
 */
export interface CategoryListItem {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  itemCount?: number;
}

/**
 * Create category input
 */
export interface CreateCategoryInput {
  name: string;
  description?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

/**
 * Update category input
 */
export interface UpdateCategoryInput {
  name?: string;
  description?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

/**
 * Reorder input
 */
export interface ReorderCategoriesInput {
  categoryIds: string[];
}

/**
 * Map database entity to DTO
 */
export function toCategoryDTO(category: MenuCategory): CategoryDTO {
  return {
    id: category.id,
    restaurantId: category.restaurantId,
    name: category.name,
    description: category.description,
    sortOrder: category.sortOrder,
    isActive: category.isActive,
    createdAt: category.createdAt,
    updatedAt: category.updatedAt,
  };
}

/**
 * Map database entity to list item (with optional item count)
 */
export function toCategoryListItem(
  category: MenuCategory,
  itemCount?: number
): CategoryListItem {
  return {
    id: category.id,
    name: category.name,
    sortOrder: category.sortOrder,
    isActive: category.isActive,
    ...(itemCount !== undefined && { itemCount }),
  };
}
