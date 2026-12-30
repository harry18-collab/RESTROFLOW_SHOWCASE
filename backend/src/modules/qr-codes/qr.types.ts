/**
 * QR Code Types - Milestone 14
 * Type definitions for QR code management
 */

import { QRCode } from '@prisma/client';

/**
 * QR Code response DTO
 * Note: Does not expose internal database IDs unnecessarily
 */
export interface QRCodeDTO {
  id: string;
  token: string;
  tableId: string;
  tableLabel: string;
  branchId: string;
  branchName: string;
  isActive: boolean;
  createdAt: Date;
  expiresAt: Date | null;
}

/**
 * QR Code list item (minimal info)
 */
export interface QRCodeListItem {
  id: string;
  token: string;
  tableLabel: string;
  isActive: boolean;
  createdAt: Date;
}

/**
 * QR generation response (includes URL for QR code image generation)
 */
export interface QRGenerationResult {
  qrCode: QRCodeDTO;
  qrUrl: string;
}

/**
 * Map database entity to DTO
 */
export function toQRCodeDTO(
  qrCode: QRCode & {
    table: { label: string; branchId: string; branch: { name: string } };
  }
): QRCodeDTO {
  return {
    id: qrCode.id,
    token: qrCode.token,
    tableId: qrCode.tableId,
    tableLabel: qrCode.table.label,
    branchId: qrCode.table.branchId,
    branchName: qrCode.table.branch.name,
    isActive: qrCode.isActive,
    createdAt: qrCode.createdAt,
    expiresAt: qrCode.expiresAt,
  };
}

/**
 * Map database entity to list item
 */
export function toQRCodeListItem(
  qrCode: QRCode & { table: { label: string } }
): QRCodeListItem {
  return {
    id: qrCode.id,
    token: qrCode.token,
    tableLabel: qrCode.table.label,
    isActive: qrCode.isActive,
    createdAt: qrCode.createdAt,
  };
}
