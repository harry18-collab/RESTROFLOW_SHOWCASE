/**
 * Modifier Service - Milestone 13
 * Business logic for modifier groups and options
 */

import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { parsePaginationParams, buildPaginatedResponse, PaginatedResponse } from '../../utils/pagination.js';
import {
  ModifierGroupDTO,
  ModifierGroupListItem,
  ModifierOptionDTO,
  CreateModifierGroupInput,
  UpdateModifierGroupInput,
  CreateModifierOptionInput,
  UpdateModifierOptionInput,
  toModifierGroupDTO,
  toModifierOptionDTO,
  toModifierGroupListItem,
} from './modifier.types.js';

// ============ Modifier Groups ============

/**
 * List modifier groups for a restaurant with pagination
 */
export async function listModifierGroups(
  restaurantId: string,
  query: Record<string, unknown>
): Promise<PaginatedResponse<ModifierGroupListItem>> {
  const { page, pageSize, skip, take } = parsePaginationParams(query);

  const [groups, total] = await Promise.all([
    prisma.modifierGroup.findMany({
      where: { restaurantId },
      orderBy: { name: 'asc' },
      skip,
      take,
      include: {
        _count: { select: { options: true } },
      },
    }),
    prisma.modifierGroup.count({ where: { restaurantId } }),
  ]);

  return buildPaginatedResponse(
    groups.map((g) => toModifierGroupListItem(g, g._count.options)),
    page,
    pageSize,
    total
  );
}

/**
 * Get a single modifier group by ID with options
 */
export async function getModifierGroupById(
  restaurantId: string,
  groupId: string
): Promise<ModifierGroupDTO> {
  const group = await prisma.modifierGroup.findFirst({
    where: {
      id: groupId,
      restaurantId,
    },
    include: {
      options: {
        orderBy: { sortOrder: 'asc' },
      },
    },
  });

  if (!group) {
    throw new AppError('Modifier group not found', 404);
  }

  return toModifierGroupDTO(group);
}

/**
 * Create a new modifier group
 */
export async function createModifierGroup(
  restaurantId: string,
  input: CreateModifierGroupInput
): Promise<ModifierGroupDTO> {
  // Verify restaurant exists
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
  });

  if (!restaurant || restaurant.deletedAt !== null) {
    throw new AppError('Restaurant not found', 404);
  }

  // Check for duplicate name
  const existingName = await prisma.modifierGroup.findFirst({
    where: {
      restaurantId,
      name: input.name,
    },
  });

  if (existingName) {
    throw new AppError('Modifier group name already exists', 409);
  }

  // Create group with options in a transaction
  const group = await prisma.$transaction(async (tx) => {
    const modifierGroup = await tx.modifierGroup.create({
      data: {
        restaurantId,
        name: input.name,
        description: input.description ?? null,
        isRequired: input.isRequired ?? false,
        minSelection: input.minSelection ?? 0,
        maxSelection: input.maxSelection ?? null,
      },
    });

    // Create options if provided
    if (input.options && input.options.length > 0) {
      await tx.modifierOption.createMany({
        data: input.options.map((o, index) => ({
          modifierGroupId: modifierGroup.id,
          name: o.name,
          priceInSmallestUnit: o.priceInSmallestUnit ?? 0,
          sortOrder: o.sortOrder ?? index,
          isActive: o.isActive ?? true,
        })),
      });
    }

    return modifierGroup;
  });

  return getModifierGroupById(restaurantId, group.id);
}

/**
 * Update a modifier group
 */
export async function updateModifierGroup(
  restaurantId: string,
  groupId: string,
  input: UpdateModifierGroupInput
): Promise<ModifierGroupDTO> {
  // Check group exists and belongs to restaurant
  const existing = await prisma.modifierGroup.findFirst({
    where: {
      id: groupId,
      restaurantId,
    },
  });

  if (!existing) {
    throw new AppError('Modifier group not found', 404);
  }

  // Check for duplicate name if changing
  if (input.name && input.name !== existing.name) {
    const duplicateName = await prisma.modifierGroup.findFirst({
      where: {
        restaurantId,
        name: input.name,
        id: { not: groupId },
      },
    });

    if (duplicateName) {
      throw new AppError('Modifier group name already exists', 409);
    }
  }

  // Update group
  await prisma.modifierGroup.update({
    where: { id: groupId },
    data: input,
  });

  return getModifierGroupById(restaurantId, groupId);
}

/**
 * Delete a modifier group and its options
 */
export async function deleteModifierGroup(
  restaurantId: string,
  groupId: string
): Promise<void> {
  // Check group exists and belongs to restaurant
  const existing = await prisma.modifierGroup.findFirst({
    where: {
      id: groupId,
      restaurantId,
    },
  });

  if (!existing) {
    throw new AppError('Modifier group not found', 404);
  }

  // Delete in transaction (options have cascade delete, but explicit for clarity)
  await prisma.$transaction([
    prisma.menuItemModifierGroup.deleteMany({ where: { modifierGroupId: groupId } }),
    prisma.modifierOption.deleteMany({ where: { modifierGroupId: groupId } }),
    prisma.modifierGroup.delete({ where: { id: groupId } }),
  ]);
}

// ============ Modifier Options ============

/**
 * Add an option to a modifier group
 */
export async function createModifierOption(
  restaurantId: string,
  groupId: string,
  input: CreateModifierOptionInput
): Promise<ModifierOptionDTO> {
  // Verify group belongs to restaurant
  const group = await prisma.modifierGroup.findFirst({
    where: {
      id: groupId,
      restaurantId,
    },
  });

  if (!group) {
    throw new AppError('Modifier group not found', 404);
  }

  // Check for duplicate name in group
  const existingName = await prisma.modifierOption.findFirst({
    where: {
      modifierGroupId: groupId,
      name: input.name,
    },
  });

  if (existingName) {
    throw new AppError('Option name already exists in this group', 409);
  }

  // Get max sort order if not provided
  let sortOrder = input.sortOrder;
  if (sortOrder === undefined) {
    const maxSortOrder = await prisma.modifierOption.aggregate({
      where: { modifierGroupId: groupId },
      _max: { sortOrder: true },
    });
    sortOrder = (maxSortOrder._max.sortOrder ?? -1) + 1;
  }

  const option = await prisma.modifierOption.create({
    data: {
      modifierGroupId: groupId,
      name: input.name,
      priceInSmallestUnit: input.priceInSmallestUnit ?? 0,
      sortOrder,
      isActive: input.isActive ?? true,
    },
  });

  return toModifierOptionDTO(option);
}

/**
 * Update a modifier option
 */
export async function updateModifierOption(
  restaurantId: string,
  groupId: string,
  optionId: string,
  input: UpdateModifierOptionInput
): Promise<ModifierOptionDTO> {
  // Verify group belongs to restaurant
  const group = await prisma.modifierGroup.findFirst({
    where: {
      id: groupId,
      restaurantId,
    },
  });

  if (!group) {
    throw new AppError('Modifier group not found', 404);
  }

  // Verify option belongs to group
  const existing = await prisma.modifierOption.findFirst({
    where: {
      id: optionId,
      modifierGroupId: groupId,
    },
  });

  if (!existing) {
    throw new AppError('Modifier option not found', 404);
  }

  // Check for duplicate name if changing
  if (input.name && input.name !== existing.name) {
    const duplicateName = await prisma.modifierOption.findFirst({
      where: {
        modifierGroupId: groupId,
        name: input.name,
        id: { not: optionId },
      },
    });

    if (duplicateName) {
      throw new AppError('Option name already exists in this group', 409);
    }
  }

  const option = await prisma.modifierOption.update({
    where: { id: optionId },
    data: input,
  });

  return toModifierOptionDTO(option);
}

/**
 * Delete a modifier option
 */
export async function deleteModifierOption(
  restaurantId: string,
  groupId: string,
  optionId: string
): Promise<void> {
  // Verify group belongs to restaurant
  const group = await prisma.modifierGroup.findFirst({
    where: {
      id: groupId,
      restaurantId,
    },
  });

  if (!group) {
    throw new AppError('Modifier group not found', 404);
  }

  // Verify option belongs to group
  const existing = await prisma.modifierOption.findFirst({
    where: {
      id: optionId,
      modifierGroupId: groupId,
    },
  });

  if (!existing) {
    throw new AppError('Modifier option not found', 404);
  }

  await prisma.modifierOption.delete({
    where: { id: optionId },
  });
}

// ============ Menu Item Modifiers ============

/**
 * Get modifier groups attached to a menu item
 */
export async function getMenuItemModifiers(
  restaurantId: string,
  itemId: string
): Promise<ModifierGroupDTO[]> {
  // Verify item belongs to restaurant
  const item = await prisma.menuItem.findFirst({
    where: {
      id: itemId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!item) {
    throw new AppError('Menu item not found', 404);
  }

  const attachments = await prisma.menuItemModifierGroup.findMany({
    where: { menuItemId: itemId },
    include: {
      modifierGroup: {
        include: {
          options: {
            orderBy: { sortOrder: 'asc' },
          },
        },
      },
    },
  });

  return attachments.map((a) => toModifierGroupDTO(a.modifierGroup));
}

/**
 * Attach a modifier group to a menu item
 */
export async function attachModifierToItem(
  restaurantId: string,
  itemId: string,
  modifierGroupId: string
): Promise<ModifierGroupDTO[]> {
  // Verify item belongs to restaurant
  const item = await prisma.menuItem.findFirst({
    where: {
      id: itemId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!item) {
    throw new AppError('Menu item not found', 404);
  }

  // Verify modifier group belongs to restaurant
  const group = await prisma.modifierGroup.findFirst({
    where: {
      id: modifierGroupId,
      restaurantId,
    },
  });

  if (!group) {
    throw new AppError('Modifier group not found', 404);
  }

  // Check if already attached
  const existing = await prisma.menuItemModifierGroup.findUnique({
    where: {
      menuItemId_modifierGroupId: {
        menuItemId: itemId,
        modifierGroupId,
      },
    },
  });

  if (existing) {
    throw new AppError('Modifier group already attached to this item', 409);
  }

  await prisma.menuItemModifierGroup.create({
    data: {
      menuItemId: itemId,
      modifierGroupId,
    },
  });

  return getMenuItemModifiers(restaurantId, itemId);
}

/**
 * Detach a modifier group from a menu item
 */
export async function detachModifierFromItem(
  restaurantId: string,
  itemId: string,
  modifierGroupId: string
): Promise<void> {
  // Verify item belongs to restaurant
  const item = await prisma.menuItem.findFirst({
    where: {
      id: itemId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!item) {
    throw new AppError('Menu item not found', 404);
  }

  // Check if attached
  const existing = await prisma.menuItemModifierGroup.findUnique({
    where: {
      menuItemId_modifierGroupId: {
        menuItemId: itemId,
        modifierGroupId,
      },
    },
  });

  if (!existing) {
    throw new AppError('Modifier group not attached to this item', 404);
  }

  await prisma.menuItemModifierGroup.delete({
    where: {
      menuItemId_modifierGroupId: {
        menuItemId: itemId,
        modifierGroupId,
      },
    },
  });
}
