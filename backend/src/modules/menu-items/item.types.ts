/**
 * Menu Item Types - Milestone 13
 */

import { MenuItem, FoodType, MenuCategory } from '@prisma/client';

/**
 * Menu item response DTO
 */
export interface MenuItemDTO {
  id: string;
  restaurantId: string;
  categoryId: string;
  name: string;
  description: string | null;
  priceInSmallestUnit: number;
  imageUrl: string | null;
  foodType: FoodType;
  isActive: boolean;
  isPopular: boolean;
  createdAt: Date;
  updatedAt: Date;
  category?: {
    id: string;
    name: string;
  };
}

/**
 * Menu item list item (minimal info)
 */
export interface MenuItemListItem {
  id: string;
  name: string;
  description: string | null;
  priceInSmallestUnit: number;
  imageUrl: string | null;
  foodType: FoodType;
  categoryId: string;
  categoryName: string;
  isActive: boolean;
  isPopular: boolean;
}

/**
 * Create menu item input
 */
export interface CreateMenuItemInput {
  categoryId: string;
  name: string;
  description?: string | null;
  priceInSmallestUnit: number;
  imageUrl?: string | null;
  foodType?: FoodType;
  isActive?: boolean;
  isPopular?: boolean;
}

/**
 * Update menu item input
 */
export interface UpdateMenuItemInput {
  categoryId?: string;
  name?: string;
  description?: string | null;
  priceInSmallestUnit?: number;
  imageUrl?: string | null;
  foodType?: FoodType;
  isActive?: boolean;
  isPopular?: boolean;
}

/**
 * Map database entity to DTO
 */
export function toMenuItemDTO(
  item: MenuItem & {
    category?: MenuCategory;
  }
): MenuItemDTO {
  return {
    id: item.id,
    restaurantId: item.restaurantId,
    categoryId: item.categoryId,
    name: item.name,
    description: item.description,
    priceInSmallestUnit: item.priceInSmallestUnit,
    imageUrl: item.imageUrl,
    foodType: item.foodType,
    isActive: item.isActive,
    isPopular: item.isPopular,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    ...(item.category && {
      category: {
        id: item.category.id,
        name: item.category.name,
      },
    }),
  };
}

/**
 * Map database entity to list item
 */
export function toMenuItemListItem(
  item: MenuItem & { category: MenuCategory }
): MenuItemListItem {
  return {
    id: item.id,
    name: item.name,
    description: item.description,
    priceInSmallestUnit: item.priceInSmallestUnit,
    imageUrl: item.imageUrl,
    foodType: item.foodType,
    categoryId: item.categoryId,
    categoryName: item.category.name,
    isActive: item.isActive,
    isPopular: item.isPopular,
  };
}
