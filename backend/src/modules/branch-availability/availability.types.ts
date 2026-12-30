/**
 * Branch Menu Availability Types - Milestone 13
 */

import { BranchMenuAvailability } from '@prisma/client';

/**
 * Availability response DTO
 */
export interface AvailabilityDTO {
  menuItemId: string;
  branchId: string;
  isAvailable: boolean;
  updatedAt: Date;
  menuItem?: {
    id: string;
    name: string;
    priceInSmallestUnit: number;
    isActive: boolean;
  };
}

/**
 * Availability list item (compact)
 */
export interface AvailabilityListItem {
  menuItemId: string;
  menuItemName: string;
  isAvailable: boolean;
  priceInSmallestUnit: number;
}

/**
 * Set availability input
 */
export interface SetAvailabilityInput {
  isAvailable: boolean;
}

/**
 * Bulk availability update input
 */
export interface BulkAvailabilityInput {
  items: Array<{
    menuItemId: string;
    isAvailable: boolean;
  }>;
}

/**
 * Map database entity to DTO
 */
export function toAvailabilityDTO(
  availability: BranchMenuAvailability & {
    menuItem?: {
      id: string;
      name: string;
      priceInSmallestUnit: number;
      isActive: boolean;
    };
  }
): AvailabilityDTO {
  return {
    menuItemId: availability.menuItemId,
    branchId: availability.branchId,
    isAvailable: availability.isAvailable,
    updatedAt: availability.updatedAt,
    ...(availability.menuItem && {
      menuItem: {
        id: availability.menuItem.id,
        name: availability.menuItem.name,
        priceInSmallestUnit: availability.menuItem.priceInSmallestUnit,
        isActive: availability.menuItem.isActive,
      },
    }),
  };
}
