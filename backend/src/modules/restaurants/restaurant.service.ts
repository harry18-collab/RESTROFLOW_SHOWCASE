/**
 * Restaurant Service - Milestone 13
 * Business logic for restaurant operations
 */

import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  RestaurantDTO,
  RestaurantListItem,
  UpdateRestaurantInput,
  toRestaurantDTO,
  toRestaurantListItem,
} from './restaurant.types.js';

/**
 * Get all restaurants for a user
 */
export async function getUserRestaurants(userId: string): Promise<RestaurantListItem[]> {
  const memberships = await prisma.restaurantUser.findMany({
    where: { userId },
    include: {
      restaurant: true,
    },
  });

  return memberships
    .filter((m) => m.restaurant.deletedAt === null && m.restaurant.pausedAt === null)
    .map((m) => toRestaurantListItem(m.restaurant));
}

/**
 * Get a single restaurant by ID with tenant validation
 */
export async function getRestaurantById(
  restaurantId: string,
  userId: string,
  isSuperAdmin: boolean
): Promise<RestaurantDTO> {
  // Super admin can access any restaurant
  if (!isSuperAdmin) {
    const membership = await prisma.restaurantUser.findUnique({
      where: {
        restaurantId_userId: { restaurantId, userId },
      },
    });

    if (!membership) {
      throw new AppError('Restaurant not found', 404);
    }
  }

  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
  });

  if (!restaurant || restaurant.deletedAt !== null) {
    throw new AppError('Restaurant not found', 404);
  }

  return toRestaurantDTO(restaurant);
}

/**
 * Update a restaurant
 */
export async function updateRestaurant(
  restaurantId: string,
  userId: string,
  isSuperAdmin: boolean,
  input: UpdateRestaurantInput
): Promise<RestaurantDTO> {
  // Verify access (super admin can update any)
  if (!isSuperAdmin) {
    const membership = await prisma.restaurantUser.findUnique({
      where: {
        restaurantId_userId: { restaurantId, userId },
      },
    });

    if (!membership) {
      throw new AppError('Restaurant not found', 404);
    }
  }

  // Check restaurant exists
  const existing = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
  });

  if (!existing || existing.deletedAt !== null) {
    throw new AppError('Restaurant not found', 404);
  }

  // Update restaurant
  const updated = await prisma.restaurant.update({
    where: { id: restaurantId },
    data: input,
  });

  return toRestaurantDTO(updated);
}
