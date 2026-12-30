/**
 * Public Menu Types - Milestone 13
 * Types for unauthenticated public menu access (QR code ordering)
 */

import { FoodType } from '@prisma/client';

/**
 * Public menu item (customer-facing)
 */
export interface PublicMenuItem {
  id: string;
  name: string;
  description: string | null;
  priceInSmallestUnit: number;
  imageUrl: string | null;
  foodType: FoodType;
  isPopular: boolean;
  modifiers?: PublicModifierGroup[];
}

/**
 * Public modifier group
 */
export interface PublicModifierGroup {
  id: string;
  name: string;
  description: string | null;
  isRequired: boolean;
  minSelection: number;
  maxSelection: number | null;
  options: PublicModifierOption[];
}

/**
 * Public modifier option
 */
export interface PublicModifierOption {
  id: string;
  name: string;
  priceInSmallestUnit: number;
}

/**
 * Public menu category with items
 */
export interface PublicMenuCategory {
  id: string;
  name: string;
  description: string | null;
  items: PublicMenuItem[];
}

/**
 * Public branch info (minimal for menu display)
 */
export interface PublicBranchInfo {
  id: string;
  name: string;
  address: string | null;
}

/**
 * Public restaurant info (minimal for menu display)
 */
export interface PublicRestaurantInfo {
  id: string;
  name: string;
  currency: string;
}

/**
 * Complete public menu response
 */
export interface PublicMenuResponse {
  restaurant: PublicRestaurantInfo;
  branch: PublicBranchInfo;
  categories: PublicMenuCategory[];
}
