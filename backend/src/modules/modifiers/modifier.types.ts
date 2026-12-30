/**
 * Modifier Types - Milestone 13
 */

import { ModifierGroup, ModifierOption } from '@prisma/client';

/**
 * Modifier group response DTO
 */
export interface ModifierGroupDTO {
  id: string;
  restaurantId: string;
  name: string;
  description: string | null;
  isRequired: boolean;
  minSelection: number;
  maxSelection: number | null;
  createdAt: Date;
  updatedAt: Date;
  options?: ModifierOptionDTO[];
}

/**
 * Modifier option DTO
 */
export interface ModifierOptionDTO {
  id: string;
  modifierGroupId: string;
  name: string;
  priceInSmallestUnit: number;
  sortOrder: number;
  isActive: boolean;
}

/**
 * Modifier group list item
 */
export interface ModifierGroupListItem {
  id: string;
  name: string;
  isRequired: boolean;
  minSelection: number;
  maxSelection: number | null;
  optionCount: number;
}

/**
 * Create modifier group input
 */
export interface CreateModifierGroupInput {
  name: string;
  description?: string | null;
  isRequired?: boolean;
  minSelection?: number;
  maxSelection?: number | null;
  options?: CreateModifierOptionInput[];
}

/**
 * Create modifier option input
 */
export interface CreateModifierOptionInput {
  name: string;
  priceInSmallestUnit?: number;
  sortOrder?: number;
  isActive?: boolean;
}

/**
 * Update modifier group input
 */
export interface UpdateModifierGroupInput {
  name?: string;
  description?: string | null;
  isRequired?: boolean;
  minSelection?: number;
  maxSelection?: number | null;
}

/**
 * Update modifier option input
 */
export interface UpdateModifierOptionInput {
  name?: string;
  priceInSmallestUnit?: number;
  sortOrder?: number;
  isActive?: boolean;
}

/**
 * Map modifier group to DTO
 */
export function toModifierGroupDTO(
  group: ModifierGroup & { options?: ModifierOption[] }
): ModifierGroupDTO {
  return {
    id: group.id,
    restaurantId: group.restaurantId,
    name: group.name,
    description: group.description,
    isRequired: group.isRequired,
    minSelection: group.minSelection,
    maxSelection: group.maxSelection,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
    ...(group.options && {
      options: group.options.map(toModifierOptionDTO),
    }),
  };
}

/**
 * Map modifier option to DTO
 */
export function toModifierOptionDTO(option: ModifierOption): ModifierOptionDTO {
  return {
    id: option.id,
    modifierGroupId: option.modifierGroupId,
    name: option.name,
    priceInSmallestUnit: option.priceInSmallestUnit,
    sortOrder: option.sortOrder,
    isActive: option.isActive,
  };
}

/**
 * Map modifier group to list item
 */
export function toModifierGroupListItem(
  group: ModifierGroup,
  optionCount: number
): ModifierGroupListItem {
  return {
    id: group.id,
    name: group.name,
    isRequired: group.isRequired,
    minSelection: group.minSelection,
    maxSelection: group.maxSelection,
    optionCount,
  };
}
