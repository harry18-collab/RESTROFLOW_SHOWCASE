/**
 * Sales & analytics computed from real orders.
 *
 * "Sales" counts orders the restaurant took on: ACCEPTED, PREPARING, READY,
 * SERVED and COMPLETED. NEW orders are reported as pending; CANCELLED and
 * REJECTED as lost. No payment gateway exists yet, so figures are order value,
 * not money collected.
 *
 * Day/week/hour grouping uses the restaurant's local time zone.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../../config/database.js';
import type { SalesReportQuery } from './report.validation.js';

const SOLD = ['ACCEPTED', 'PREPARING', 'READY', 'SERVED', 'COMPLETED'];
const LOST = ['CANCELLED', 'REJECTED'];

export interface SalesReport {
  range: { from: string; to: string; tz: string; days: number };
  summary: {
    totalSales: number;
    orders: number;
    averageOrderValue: number;
    itemsSold: number;
    pendingOrders: number;
    pendingValue: number;
    lostOrders: number;
    lostValue: number;
  };
  /** payments recorded in the range (by payment date) */
  collected: CollectedTotals;
  previous: { from: string; to: string; totalSales: number; orders: number };
  daily: Array<{ date: string; sales: number; orders: number }>;
  weekly: Array<{ weekStart: string; sales: number; orders: number }>;
  hourly: Array<{ hour: number; orders: number; sales: number }>;
  bySource: Array<{ source: string; orders: number; sales: number }>;
  byStatus: Array<{ status: string; orders: number; value: number }>;
  byOrderType: Array<{ orderType: string; orders: number; sales: number }>;
  items: Array<{
    menuItemId: string | null;
    name: string;
    category: string | null;
    quantity: number;
    sales: number;
    orders: number;
    isActive: boolean;
  }>;
}

const n = (v: unknown) => (typeof v === 'bigint' ? Number(v) : Number(v ?? 0));

function addDays(day: string, delta: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export interface CollectedTotals {
  cash: number;
  online: number;
  total: number;
  /** count of payments */
  payments: number;
}

/** Payments recorded in the local-day range, split into cash and online (UPI/card/other). */
async function getCollected(restaurantId: string, branchIds: string[] | null, from: string, to: string, tz: string): Promise<CollectedTotals> {
  const localPaid = Prisma.sql`(p."paidAt" AT TIME ZONE 'UTC' AT TIME ZONE ${tz})`;
  const branchFilter = branchIds ? Prisma.sql`AND o."branchId" IN (${Prisma.join(branchIds)})` : Prisma.empty;
  const rows = await prisma.$queryRaw<Array<{ cash: boolean; amount: bigint | null; payments: bigint }>>`
    SELECT (p."method"::text = 'CASH') AS cash, SUM(p."amountInSmallestUnit") AS amount, COUNT(*) AS payments
    FROM "Payment" p JOIN "Order" o ON o."id" = p."orderId"
    WHERE p."restaurantId" = ${restaurantId} ${branchFilter}
      AND p."status"::text = 'PAID' AND p."paidAt" IS NOT NULL
      AND ${localPaid} >= ${from}::date AND ${localPaid} < (${to}::date + 1)
    GROUP BY 1`;
  const cash = n(rows.find((r) => r.cash)?.amount);
  const online = n(rows.find((r) => !r.cash)?.amount);
  return { cash, online, total: cash + online, payments: rows.reduce((s, r) => s + n(r.payments), 0) };
}

export interface DaySummary {
  date: string;
  tz: string;
  totalSales: number;
  orders: number;
  collected: CollectedTotals;
  /** value of today's sold orders not yet marked paid */
  unpaid: number;
  unpaidOrders: number;
}

/** Today's totals for the staff dashboard (cash to hand over, online, still unpaid). */
export async function getDaySummary(restaurantId: string, branchIds: string[] | null, day: string, tz: string): Promise<DaySummary> {
  const local = Prisma.sql`(o."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${tz})`;
  const branchFilter = branchIds ? Prisma.sql`AND o."branchId" IN (${Prisma.join(branchIds)})` : Prisma.empty;
  const [salesRows, collected] = await Promise.all([
    prisma.$queryRaw<Array<{ paid: boolean; orders: bigint; value: bigint | null }>>`
      SELECT (o."paymentStatus"::text = 'PAID') AS paid, COUNT(*) AS orders, SUM(o."totalInSmallestUnit") AS value
      FROM "Order" o
      WHERE o."restaurantId" = ${restaurantId} ${branchFilter}
        AND ${local} >= ${day}::date AND ${local} < (${day}::date + 1)
        AND o."status"::text IN (${Prisma.join(SOLD)})
      GROUP BY 1`,
    getCollected(restaurantId, branchIds, day, day, tz),
  ]);
  const totalSales = salesRows.reduce((s, r) => s + n(r.value), 0);
  const unpaidRow = salesRows.find((r) => !r.paid);
  return {
    date: day,
    tz,
    totalSales,
    orders: salesRows.reduce((s, r) => s + n(r.orders), 0),
    collected,
    unpaid: n(unpaidRow?.value),
    unpaidOrders: n(unpaidRow?.orders),
  };
}

export async function getSalesReport(
  restaurantId: string,
  branchIds: string[] | null,
  query: SalesReportQuery
): Promise<SalesReport> {
  const { from, to, tz } = query;
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(from, -days);

  // Local time of an order (createdAt is stored as UTC without a zone).
  const local = Prisma.sql`(o."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${tz})`;
  const branchFilter = branchIds ? Prisma.sql`AND o."branchId" IN (${Prisma.join(branchIds)})` : Prisma.empty;
  const inRange = (a: string, b: string) =>
    Prisma.sql`o."restaurantId" = ${restaurantId} ${branchFilter}
      AND ${local} >= ${a}::date AND ${local} < (${b}::date + 1)`;
  const where = inRange(from, to);
  const sold = Prisma.sql`o."status"::text IN (${Prisma.join(SOLD)})`;

  const [byStatusRows, prevRows, dailyRows, weeklyRows, hourlyRows, sourceRows, typeRows, itemRows, menuRows, collected] =
    await Promise.all([
      prisma.$queryRaw<Array<{ status: string; orders: bigint; value: bigint | null }>>`
        SELECT o."status"::text AS status, COUNT(*) AS orders, SUM(o."totalInSmallestUnit") AS value
        FROM "Order" o WHERE ${where} GROUP BY 1`,
      prisma.$queryRaw<Array<{ orders: bigint; sales: bigint | null }>>`
        SELECT COUNT(*) AS orders, SUM(o."totalInSmallestUnit") AS sales
        FROM "Order" o WHERE ${inRange(prevFrom, prevTo)} AND ${sold}`,
      prisma.$queryRaw<Array<{ day: string; orders: bigint; sales: bigint | null }>>`
        SELECT to_char(date_trunc('day', ${local}), 'YYYY-MM-DD') AS day,
               COUNT(*) AS orders, SUM(o."totalInSmallestUnit") AS sales
        FROM "Order" o WHERE ${where} AND ${sold} GROUP BY 1 ORDER BY 1`,
      prisma.$queryRaw<Array<{ week: string; orders: bigint; sales: bigint | null }>>`
        SELECT to_char(date_trunc('week', ${local}), 'YYYY-MM-DD') AS week,
               COUNT(*) AS orders, SUM(o."totalInSmallestUnit") AS sales
        FROM "Order" o WHERE ${where} AND ${sold} GROUP BY 1 ORDER BY 1`,
      prisma.$queryRaw<Array<{ hour: number; orders: bigint; sales: bigint | null }>>`
        SELECT EXTRACT(HOUR FROM ${local})::int AS hour,
               COUNT(*) AS orders, SUM(o."totalInSmallestUnit") AS sales
        FROM "Order" o WHERE ${where} AND ${sold} GROUP BY 1 ORDER BY 1`,
      prisma.$queryRaw<Array<{ source: string; orders: bigint; sales: bigint | null }>>`
        SELECT o."source"::text AS source, COUNT(*) AS orders, SUM(o."totalInSmallestUnit") AS sales
        FROM "Order" o WHERE ${where} AND ${sold} GROUP BY 1 ORDER BY 3 DESC NULLS LAST`,
      prisma.$queryRaw<Array<{ type: string; orders: bigint; sales: bigint | null }>>`
        SELECT o."orderType"::text AS type, COUNT(*) AS orders, SUM(o."totalInSmallestUnit") AS sales
        FROM "Order" o WHERE ${where} AND ${sold} GROUP BY 1 ORDER BY 3 DESC NULLS LAST`,
      prisma.$queryRaw<Array<{ menuItemId: string | null; name: string; quantity: bigint; sales: bigint | null; orders: bigint }>>`
        SELECT oi."menuItemId" AS "menuItemId", MAX(oi."snapshotName") AS name,
               SUM(oi."quantity") AS quantity, SUM(oi."lineSubtotalInSmallestUnit") AS sales,
               COUNT(DISTINCT oi."orderId") AS orders
        FROM "OrderItem" oi JOIN "Order" o ON o."id" = oi."orderId"
        WHERE ${where} AND ${sold}
        GROUP BY oi."menuItemId"`,
      // Every current dish, so dishes with zero orders also appear (least ordered).
      prisma.menuItem.findMany({
        where: { restaurantId, deletedAt: null },
        select: { id: true, name: true, isActive: true, category: { select: { name: true } } },
      }),
      getCollected(restaurantId, branchIds, from, to, tz),
    ]);

  // Summary
  let totalSales = 0, orders = 0, pendingOrders = 0, pendingValue = 0, lostOrders = 0, lostValue = 0;
  for (const r of byStatusRows) {
    if (SOLD.includes(r.status)) { totalSales += n(r.value); orders += n(r.orders); }
    else if (r.status === 'NEW') { pendingOrders += n(r.orders); pendingValue += n(r.value); }
    else if (LOST.includes(r.status)) { lostOrders += n(r.orders); lostValue += n(r.value); }
  }

  // Daily series with zero-filled days
  const dailyMap = new Map(dailyRows.map((r) => [r.day, r]));
  const daily: SalesReport['daily'] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i);
    const r = dailyMap.get(date);
    daily.push({ date, sales: n(r?.sales), orders: n(r?.orders) });
  }

  // Items: sold dishes merged with all current dishes (zero if never ordered)
  const menuById = new Map(menuRows.map((m) => [m.id, m]));
  const items: SalesReport['items'] = itemRows.map((r) => {
    const m = r.menuItemId ? menuById.get(r.menuItemId) : undefined;
    return {
      menuItemId: r.menuItemId,
      name: m?.name ?? r.name,
      category: m?.category?.name ?? null,
      quantity: n(r.quantity),
      sales: n(r.sales),
      orders: n(r.orders),
      isActive: m?.isActive ?? false,
    };
  });
  const soldIds = new Set(itemRows.map((r) => r.menuItemId));
  for (const m of menuRows) {
    if (!soldIds.has(m.id)) {
      items.push({ menuItemId: m.id, name: m.name, category: m.category?.name ?? null, quantity: 0, sales: 0, orders: 0, isActive: m.isActive });
    }
  }
  items.sort((a, b) => b.quantity - a.quantity || b.sales - a.sales || a.name.localeCompare(b.name));

  return {
    range: { from, to, tz, days },
    summary: {
      totalSales,
      orders,
      averageOrderValue: orders ? Math.round(totalSales / orders) : 0,
      itemsSold: items.reduce((s, i) => s + i.quantity, 0),
      pendingOrders,
      pendingValue,
      lostOrders,
      lostValue,
    },
    collected,
    previous: { from: prevFrom, to: prevTo, totalSales: n(prevRows[0]?.sales), orders: n(prevRows[0]?.orders) },
    daily,
    weekly: weeklyRows.map((r) => ({ weekStart: r.week, sales: n(r.sales), orders: n(r.orders) })),
    hourly: hourlyRows.map((r) => ({ hour: n(r.hour), orders: n(r.orders), sales: n(r.sales) })),
    bySource: sourceRows.map((r) => ({ source: r.source, orders: n(r.orders), sales: n(r.sales) })),
    byStatus: byStatusRows
      .map((r) => ({ status: r.status, orders: n(r.orders), value: n(r.value) }))
      .sort((a, b) => b.orders - a.orders),
    byOrderType: typeRows.map((r) => ({ orderType: r.type, orders: n(r.orders), sales: n(r.sales) })),
    items,
  };
}
