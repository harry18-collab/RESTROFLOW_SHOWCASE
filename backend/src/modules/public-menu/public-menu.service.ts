/**
 * Public Menu Service - Milestone 13
 * Business logic for public menu access (QR code ordering)
 */

import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { RESTAURANT_PAUSED_MESSAGE } from '../public-qr/public-qr.service.js';
import {
  PublicMenuResponse,
  PublicMenuCategory,
  PublicMenuItem,
  PublicModifierGroup,
  PublicModifierOption,
} from './public-menu.types.js';

/**
 * Get public menu for a branch by restaurant slug and branch ID
 * Only returns active, available items
 */
export async function getPublicMenu(
  restaurantSlug: string,
  branchId: string
): Promise<PublicMenuResponse> {
  // Find restaurant by slug
  const restaurant = await prisma.restaurant.findUnique({
    where: { slug: restaurantSlug },
  });

  if (!restaurant || restaurant.deletedAt !== null) {
    throw new AppError('Restaurant not found', 404);
  }

  if (restaurant.pausedAt !== null) {
    throw new AppError(RESTAURANT_PAUSED_MESSAGE, 403);
  }

  // Find branch and verify it belongs to restaurant
  const branch = await prisma.branch.findFirst({
    where: {
      id: branchId,
      restaurantId: restaurant.id,
      isActive: true,
      deletedAt: null,
    },
  });

  if (!branch) {
    throw new AppError('Branch not found', 404);
  }

  // Get all active categories with their items
  const categories = await prisma.menuCategory.findMany({
    where: {
      restaurantId: restaurant.id,
      isActive: true,
    },
    orderBy: { sortOrder: 'asc' },
    include: {
      items: {
        where: {
          isActive: true,
          deletedAt: null,
        },
        orderBy: { name: 'asc' },
        include: {
          modifierGroups: {
            include: {
              modifierGroup: {
                include: {
                  options: {
                    where: { isActive: true },
                    orderBy: { sortOrder: 'asc' },
                  },
                },
              },
            },
          },
          branchAvailability: {
            where: { branchId },
          },
        },
      },
    },
  });

  // Transform to public format, filtering by branch availability
  const publicCategories: PublicMenuCategory[] = categories
    .map((category) => {
      // Filter items by branch availability
      const availableItems = category.items.filter((item) => {
        const availability = item.branchAvailability[0];
        // If no explicit availability record, item is available by default
        // If record exists, check isAvailable flag
        return availability?.isAvailable !== false;
      });

      // Transform items
      const publicItems: PublicMenuItem[] = availableItems.map((item) => {
        // Transform modifiers
        const modifiers: PublicModifierGroup[] | undefined =
          item.modifierGroups.length > 0
            ? item.modifierGroups.map((mg) => ({
                id: mg.modifierGroup.id,
                name: mg.modifierGroup.name,
                description: mg.modifierGroup.description,
                isRequired: mg.modifierGroup.isRequired,
                minSelection: mg.modifierGroup.minSelection,
                maxSelection: mg.modifierGroup.maxSelection,
                options: mg.modifierGroup.options.map(
                  (o): PublicModifierOption => ({
                    id: o.id,
                    name: o.name,
                    priceInSmallestUnit: o.priceInSmallestUnit,
                  })
                ),
              }))
            : undefined;

        return {
          id: item.id,
          name: item.name,
          description: item.description,
          priceInSmallestUnit: item.priceInSmallestUnit,
          imageUrl: item.imageUrl,
          foodType: item.foodType,
          isPopular: item.isPopular,
          modifiers,
        };
      });

      return {
        id: category.id,
        name: category.name,
        description: category.description,
        items: publicItems,
      };
    })
    // Filter out empty categories
    .filter((category) => category.items.length > 0);

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      currency: restaurant.currency,
    },
    branch: {
      id: branch.id,
      name: branch.name,
      address: branch.address,
    },
    categories: publicCategories,
  };
}
