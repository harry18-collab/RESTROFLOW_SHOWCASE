/**
 * Branch Types - Milestone 13
 */

import { Branch } from '@prisma/client';

/**
 * Branch response DTO
 */
export interface BranchDTO {
  id: string;
  restaurantId: string;
  name: string;
  address: string | null;
  phone: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Branch list item (minimal info)
 */
export interface BranchListItem {
  id: string;
  name: string;
  address: string | null;
  isActive: boolean;
}

/**
 * Create branch input
 */
export interface CreateBranchInput {
  name: string;
  address?: string | null;
  phone?: string | null;
  isActive?: boolean;
}

/**
 * Update branch input
 */
export interface UpdateBranchInput {
  name?: string;
  address?: string | null;
  phone?: string | null;
  isActive?: boolean;
}

/**
 * Map database entity to DTO
 */
export function toBranchDTO(branch: Branch): BranchDTO {
  return {
    id: branch.id,
    restaurantId: branch.restaurantId,
    name: branch.name,
    address: branch.address,
    phone: branch.phone,
    isActive: branch.isActive,
    createdAt: branch.createdAt,
    updatedAt: branch.updatedAt,
  };
}

/**
 * Map database entity to list item
 */
export function toBranchListItem(branch: Branch): BranchListItem {
  return {
    id: branch.id,
    name: branch.name,
    address: branch.address,
    isActive: branch.isActive,
  };
}
