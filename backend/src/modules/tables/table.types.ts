/**
 * Table Types - Milestone 14
 * Type definitions for dining table management
 */

import { DiningTable } from '@prisma/client';

/**
 * Table response DTO
 */
export interface TableDTO {
  id: string;
  branchId: string;
  label: string;
  capacity: number | null;
  isEnabled: boolean;
  isOccupied: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Table list item (minimal info)
 */
export interface TableListItem {
  id: string;
  label: string;
  capacity: number | null;
  isEnabled: boolean;
  isOccupied: boolean;
}

/**
 * Table with QR code info
 */
export interface TableWithQR extends TableDTO {
  qrCode: {
    id: string;
    token: string;
    isActive: boolean;
    expiresAt: Date | null;
  } | null;
}

/**
 * Create table input
 */
export interface CreateTableInput {
  label: string;
  capacity?: number | null;
  isEnabled?: boolean;
}

/**
 * Update table input
 */
export interface UpdateTableInput {
  label?: string;
  capacity?: number | null;
  isEnabled?: boolean;
  isOccupied?: boolean;
}

/**
 * Map database entity to DTO
 */
export function toTableDTO(table: DiningTable): TableDTO {
  return {
    id: table.id,
    branchId: table.branchId,
    label: table.label,
    capacity: table.capacity,
    isEnabled: table.isEnabled,
    isOccupied: table.isOccupied,
    createdAt: table.createdAt,
    updatedAt: table.updatedAt,
  };
}

/**
 * Map database entity to list item
 */
export function toTableListItem(table: DiningTable): TableListItem {
  return {
    id: table.id,
    label: table.label,
    capacity: table.capacity,
    isEnabled: table.isEnabled,
    isOccupied: table.isOccupied,
  };
}
