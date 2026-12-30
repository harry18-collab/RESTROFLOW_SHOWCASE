/**
 * Order-by-order list for the Sales Excel export: every order in the local-day
 * range (all statuses), with items, payment, who entered it and the platform
 * order ID. Read-only, capped at MAX_ROWS.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../../config/database.js';

const MAX_ROWS = 5000;

export interface ExportOrderRow {
  orderNumber: string;
  createdAt: Date;
  branchName: string;
  source: string;
  externalOrderId: string | null;
  orderType: string;
  status: string;
  tableLabel: string | null;
  tokenNumber: number | null;
  customerName: string;
  customerPhone: string | null;
  enteredBy: string | null;
  itemCount: number;
  subtotal: number;
  discount: number;
  total: number;
  paymentStatus: string;
  paymentMethod: string | null;
  paidAt: Date | null;
  paymentConfirmedBy: string | null;
  cancellationReason: string | null;
  items: Array<{ name: string; quantity: number; unitPrice: number; lineTotal: number; modifiers: string[] }>;
}

export async function getOrdersForExport(
  restaurantId: string,
  branchIds: string[] | null,
  q: { from: string; to: string; tz: string }
): Promise<{ orders: ExportOrderRow[]; truncated: boolean }> {
  const bounds = await prisma.$queryRaw<Array<{ start: Date; end: Date }>>`
    SELECT (${q.from}::date::timestamp AT TIME ZONE ${q.tz}) AS start,
           ((${q.to}::date + 1)::timestamp AT TIME ZONE ${q.tz}) AS "end"`;
  const { start, end } = bounds[0]!;
  const where: Prisma.OrderWhereInput = {
    restaurantId,
    createdAt: { gte: start, lt: end },
    ...(branchIds ? { branchId: { in: branchIds } } : {}),
  };
  const rows = await prisma.order.findMany({
    where,
    orderBy: { createdAt: 'asc' },
    take: MAX_ROWS + 1,
    include: {
      branch: { select: { name: true } },
      table: { select: { label: true } },
      createdBy: { select: { name: true } },
      orderItems: { include: { modifiers: true }, orderBy: { createdAt: 'asc' } },
      payments: { where: { status: 'PAID' }, orderBy: { paidAt: 'desc' }, take: 1, select: { method: true, paidAt: true, recordedBy: { select: { name: true } } } },
    },
  });
  return {
    truncated: rows.length > MAX_ROWS,
    orders: rows.slice(0, MAX_ROWS).map((o) => {
      const p = o.payments[0];
      return {
        orderNumber: o.id.slice(-8).toUpperCase(),
        createdAt: o.createdAt,
        branchName: o.branch.name,
        source: o.source,
        externalOrderId: o.externalOrderId,
        orderType: o.orderType,
        status: o.status,
        tableLabel: o.table?.label ?? null,
        tokenNumber: o.tokenNumber,
        customerName: o.customerName,
        customerPhone: o.customerPhone || null,
        enteredBy: o.createdBy?.name ?? null,
        itemCount: o.orderItems.reduce((s, i) => s + i.quantity, 0),
        subtotal: o.subtotalInSmallestUnit,
        discount: o.discountInSmallestUnit,
        total: o.totalInSmallestUnit,
        paymentStatus: o.paymentStatus,
        paymentMethod: p?.method ?? null,
        paidAt: p?.paidAt ?? null,
        paymentConfirmedBy: p?.recordedBy?.name ?? null,
        cancellationReason: o.cancellationReason,
        items: o.orderItems.map((i) => ({
          name: i.snapshotName,
          quantity: i.quantity,
          unitPrice: i.priceInSmallestUnit + i.modifiers.reduce((s, m) => s + m.priceInSmallestUnit, 0),
          lineTotal: i.lineSubtotalInSmallestUnit,
          modifiers: i.modifiers.map((m) => m.snapshotName),
        })),
      };
    }),
  };
}
