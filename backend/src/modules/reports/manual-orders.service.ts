/**
 * Zomato / Swiggy orders typed in by staff: who entered each one, when, and
 * every detail (platform order ID, items, menu value vs platform bill, payment,
 * status), plus totals per platform. Read-only.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../../config/database.js';

export const MANUAL_ORDER_SOURCES = ['ZOMATO', 'SWIGGY'] as const;
export type ManualOrderSource = (typeof MANUAL_ORDER_SOURCES)[number];
const MAX_ROWS = 500;

export interface ManualOrderRow {
  id: string;
  orderNumber: string;
  source: ManualOrderSource;
  externalOrderId: string | null;
  orderType: string;
  status: string;
  branchName: string;
  tokenNumber: number | null;
  kotNumber: number | null;
  kotPrintedAt: Date | null;
  enteredAt: Date;
  enteredBy: { name: string; email: string } | null;
  customerName: string;
  customerPhone: string | null;
  specialInstructions: string | null;
  items: Array<{ name: string; quantity: number; lineTotalInSmallestUnit: number; modifiers: string[]; note: string | null }>;
  /** Value of the items at menu prices */
  menuValueInSmallestUnit: number;
  /** Amount on the platform bill (what the order is counted at) */
  billInSmallestUnit: number;
  differenceInSmallestUnit: number;
  paidOnPlatform: boolean;
  paymentStatus: string;
  payment: { method: string; amountInSmallestUnit: number; paidAt: Date | null; recordedBy: string | null } | null;
  cancelledAt: Date | null;
  cancellationReason: string | null;
}

export interface ManualOrdersReport {
  from: string;
  to: string;
  totals: Array<{ source: ManualOrderSource; orders: number; cancelled: number; billTotal: number; paidOnline: number; cashOnDelivery: number; unpaid: number }>;
  orders: ManualOrderRow[];
  truncated: boolean;
}

export async function getManualOrders(
  restaurantId: string,
  branchIds: string[] | null,
  q: { from: string; to: string; tz: string; source?: ManualOrderSource }
): Promise<ManualOrdersReport> {
  // Local calendar days → UTC instants (handles any time zone)
  const bounds = await prisma.$queryRaw<Array<{ start: Date; end: Date }>>`
    SELECT (${q.from}::date::timestamp AT TIME ZONE ${q.tz}) AS start,
           ((${q.to}::date + 1)::timestamp AT TIME ZONE ${q.tz}) AS "end"`;
  const { start, end } = bounds[0]!;

  const where: Prisma.OrderWhereInput = {
    restaurantId,
    source: q.source ? q.source : { in: [...MANUAL_ORDER_SOURCES] },
    createdAt: { gte: start, lt: end },
    ...(branchIds ? { branchId: { in: branchIds } } : {}),
  };

  const rows = await prisma.order.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: MAX_ROWS + 1,
    include: {
      branch: { select: { name: true } },
      createdBy: { select: { name: true, email: true } },
      kot: { select: { kotNumber: true, printedAt: true } },
      orderItems: { include: { modifiers: true }, orderBy: { createdAt: 'asc' } },
      payments: {
        where: { status: 'PAID' },
        orderBy: { paidAt: 'desc' },
        take: 1,
        select: { method: true, amountInSmallestUnit: true, paidAt: true, recordedBy: { select: { name: true } } },
      },
    },
  });

  const truncated = rows.length > MAX_ROWS;
  const orders: ManualOrderRow[] = rows.slice(0, MAX_ROWS).map((o) => {
    const payment = o.payments[0] ?? null;
    return {
      id: o.id,
      orderNumber: o.id.slice(-8).toUpperCase(),
      source: o.source as ManualOrderSource,
      externalOrderId: o.externalOrderId,
      orderType: o.orderType,
      status: o.status,
      branchName: o.branch.name,
      tokenNumber: o.tokenNumber,
      kotNumber: o.kot?.kotNumber ?? null,
      kotPrintedAt: o.kot?.printedAt ?? null,
      enteredAt: o.createdAt,
      enteredBy: o.createdBy ? { name: o.createdBy.name, email: o.createdBy.email } : null,
      customerName: o.customerName,
      customerPhone: o.customerPhone || null,
      specialInstructions: o.specialInstructions,
      items: o.orderItems.map((i) => ({
        name: i.snapshotName,
        quantity: i.quantity,
        lineTotalInSmallestUnit: i.lineSubtotalInSmallestUnit,
        modifiers: i.modifiers.map((m) => m.snapshotName),
        note: i.specialInstructions,
      })),
      menuValueInSmallestUnit: o.subtotalInSmallestUnit,
      billInSmallestUnit: o.totalInSmallestUnit,
      differenceInSmallestUnit: o.totalInSmallestUnit - o.subtotalInSmallestUnit,
      paidOnPlatform: payment?.method === 'PLATFORM',
      paymentStatus: o.paymentStatus,
      payment: payment ? { method: payment.method, amountInSmallestUnit: payment.amountInSmallestUnit, paidAt: payment.paidAt, recordedBy: payment.recordedBy?.name ?? null } : null,
      cancelledAt: o.cancelledAt,
      cancellationReason: o.cancellationReason,
    };
  });

  // Totals over the whole range (not limited by MAX_ROWS)
  const grouped = await prisma.order.findMany({
    where,
    select: { source: true, status: true, paymentStatus: true, totalInSmallestUnit: true, payments: { where: { status: 'PAID' }, select: { method: true }, take: 1 } },
  });
  const totals = MANUAL_ORDER_SOURCES.filter((s) => !q.source || q.source === s).map((source) => {
    const list = grouped.filter((o) => o.source === source);
    const live = list.filter((o) => o.status !== 'CANCELLED' && o.status !== 'REJECTED');
    const sum = (xs: typeof live) => xs.reduce((s, o) => s + o.totalInSmallestUnit, 0);
    return {
      source,
      orders: live.length,
      cancelled: list.length - live.length,
      billTotal: sum(live),
      paidOnline: sum(live.filter((o) => o.payments[0]?.method === 'PLATFORM')),
      cashOnDelivery: sum(live.filter((o) => o.payments[0] && o.payments[0].method !== 'PLATFORM')),
      unpaid: sum(live.filter((o) => o.paymentStatus !== 'PAID')),
    };
  });

  return { from: q.from, to: q.to, totals, orders, truncated };
}
