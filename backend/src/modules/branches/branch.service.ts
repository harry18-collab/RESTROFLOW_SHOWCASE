/**
 * Branch Service - Milestone 13
 * Business logic for branch operations
 */

import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { parsePaginationParams, buildPaginatedResponse, PaginatedResponse } from '../../utils/pagination.js';
import {
  BranchDTO,
  BranchListItem,
  CreateBranchInput,
  UpdateBranchInput,
  toBranchDTO,
  toBranchListItem,
} from './branch.types.js';

/**
 * List branches for a restaurant with pagination
 */
export async function listBranches(
  restaurantId: string,
  query: Record<string, unknown>,
  onlyBranchIds: string[] | null = null
): Promise<PaginatedResponse<BranchListItem>> {
  const { page, pageSize, skip, take } = parsePaginationParams(query);

  // Staff see only the branches they are assigned to (null = all branches)
  const where = {
    restaurantId,
    deletedAt: null,
    ...(onlyBranchIds !== null && { id: { in: onlyBranchIds } }),
  };

  const [branches, total] = await Promise.all([
    prisma.branch.findMany({
      where,
      orderBy: { name: 'asc' },
      skip,
      take,
    }),
    prisma.branch.count({ where }),
  ]);

  return buildPaginatedResponse(
    branches.map(toBranchListItem),
    page,
    pageSize,
    total
  );
}

/**
 * Get a single branch by ID
 */
export async function getBranchById(
  restaurantId: string,
  branchId: string
): Promise<BranchDTO> {
  const branch = await prisma.branch.findFirst({
    where: {
      id: branchId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!branch) {
    throw new AppError('Branch not found', 404);
  }

  return toBranchDTO(branch);
}

/**
 * Create a new branch
 */
export async function createBranch(
  restaurantId: string,
  input: CreateBranchInput
): Promise<BranchDTO> {
  // Check restaurant exists
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
  });

  if (!restaurant || restaurant.deletedAt !== null) {
    throw new AppError('Restaurant not found', 404);
  }

  // Check for duplicate name within restaurant
  const existingName = await prisma.branch.findFirst({
    where: {
      restaurantId,
      name: input.name,
      deletedAt: null,
    },
  });

  if (existingName) {
    throw new AppError('Branch name already exists', 409);
  }

  // Create branch
  const branch = await prisma.branch.create({
    data: {
      restaurantId,
      name: input.name,
      address: input.address ?? null,
      phone: input.phone ?? null,
      isActive: input.isActive ?? true,
    },
  });

  return toBranchDTO(branch);
}

/**
 * Update a branch
 */
export async function updateBranch(
  restaurantId: string,
  branchId: string,
  input: UpdateBranchInput
): Promise<BranchDTO> {
  // Check branch exists and belongs to restaurant
  const existing = await prisma.branch.findFirst({
    where: {
      id: branchId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!existing) {
    throw new AppError('Branch not found', 404);
  }

  // Check for duplicate name if changing
  if (input.name && input.name !== existing.name) {
    const duplicateName = await prisma.branch.findFirst({
      where: {
        restaurantId,
        name: input.name,
        id: { not: branchId },
        deletedAt: null,
      },
    });

    if (duplicateName) {
      throw new AppError('Branch name already exists', 409);
    }
  }

  // Update branch
  const branch = await prisma.branch.update({
    where: { id: branchId },
    data: input,
  });

  return toBranchDTO(branch);
}

/**
 * Soft delete a branch
 */
export async function deleteBranch(
  restaurantId: string,
  branchId: string
): Promise<void> {
  // Check branch exists and belongs to restaurant
  const existing = await prisma.branch.findFirst({
    where: {
      id: branchId,
      restaurantId,
      deletedAt: null,
    },
  });

  if (!existing) {
    throw new AppError('Branch not found', 404);
  }

  // Soft delete
  await prisma.branch.update({
    where: { id: branchId },
    data: {
      deletedAt: new Date(),
      isActive: false,
    },
  });
}
