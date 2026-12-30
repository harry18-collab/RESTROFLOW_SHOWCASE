/**
 * Restaurant Types - Milestone 13
 */

import { OrderAcceptanceMode, Restaurant } from '@prisma/client';

/**
 * Restaurant response DTO (Data Transfer Object)
 */
export interface RestaurantDTO {
  id: string;
  name: string;
  slug: string;
  location: string | null;
  description: string | null;
  currency: string;
  /** QR orders: MANUAL_ACCEPT (staff accepts each) or AUTO_ACCEPT (straight to the kitchen). */
  orderAcceptanceMode: OrderAcceptanceMode;
  /** Merchant UPI ID for "Pay by UPI" on the customer order page (null = off) */
  upiId: string | null;
  upiPayeeName: string | null;
  /** The shared recruiter demo: some settings are locked and data resets nightly */
  isDemo: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Restaurant list item (minimal info)
 */
export interface RestaurantListItem {
  id: string;
  name: string;
  slug: string;
}

/**
 * Update restaurant input
 */
export interface UpdateRestaurantInput {
  name?: string;
  location?: string | null;
  description?: string | null;
  currency?: string;
  orderAcceptanceMode?: OrderAcceptanceMode;
  upiId?: string | null;
  upiPayeeName?: string | null;
}

/**
 * Map database entity to DTO
 */
export function toRestaurantDTO(restaurant: Restaurant): RestaurantDTO {
  return {
    id: restaurant.id,
    name: restaurant.name,
    slug: restaurant.slug,
    location: restaurant.location,
    description: restaurant.description,
    currency: restaurant.currency,
    orderAcceptanceMode: restaurant.orderAcceptanceMode,
    upiId: restaurant.upiId,
    upiPayeeName: restaurant.upiPayeeName,
    isDemo: restaurant.isDemo,
    createdAt: restaurant.createdAt,
    updatedAt: restaurant.updatedAt,
  };
}

/**
 * Map database entity to list item
 */
export function toRestaurantListItem(restaurant: Restaurant): RestaurantListItem {
  return {
    id: restaurant.id,
    name: restaurant.name,
    slug: restaurant.slug,
  };
}
