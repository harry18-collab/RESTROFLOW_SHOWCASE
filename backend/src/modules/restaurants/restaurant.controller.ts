/**
 * Restaurant Controller - Milestone 13
 * HTTP request handlers for restaurant endpoints
 */

import { Request, Response, NextFunction } from 'express';
import { sendSuccess, sendValidationError } from '../../utils/response.js';
import { isSuperAdmin } from '../../services/permission.service.js';
import { validateUpdateRestaurant } from './restaurant.validation.js';
import * as restaurantService from './restaurant.service.js';

/**
 * GET /api/restaurants
 * List all restaurants for the authenticated user
 */
export async function listRestaurants(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = req.user!;
    const restaurants = await restaurantService.getUserRestaurants(user.id);
    sendSuccess(res, restaurants);
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/restaurants/:restaurantId
 * Get a single restaurant by ID
 */
export async function getRestaurant(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = req.user!;
    const restaurantId = req.params.restaurantId as string;

    const restaurant = await restaurantService.getRestaurantById(
      restaurantId,
      user.id,
      isSuperAdmin(user)
    );

    sendSuccess(res, restaurant);
  } catch (error) {
    next(error);
  }
}

/**
 * PATCH /api/restaurants/:restaurantId
 * Update a restaurant
 */
export async function updateRestaurant(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = req.user!;
    const restaurantId = req.params.restaurantId as string;

    // Validate input
    const validation = validateUpdateRestaurant(req.body);
    if (!validation.success) {
      return sendValidationError(res, validation.errors);
    }

    const restaurant = await restaurantService.updateRestaurant(
      restaurantId,
      user.id,
      isSuperAdmin(user),
      validation.data
    );

    sendSuccess(res, restaurant);
  } catch (error) {
    next(error);
  }
}
