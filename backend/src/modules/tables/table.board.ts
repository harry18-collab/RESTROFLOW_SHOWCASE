/**
 * Table board: the live state of every table in a branch, derived from its
 * open orders, so staff can see at a glance which tables need attention.
 *
 * States (first match wins):
 *   NEW_ORDER  an order is waiting to be accepted
 *   PREPARING  an order is accepted or being prepared
 *   READY      food is ready to serve
 *   SERVED     food served, payment still due
 *   PAID       everything served and paid; table can be cleared
 *   OCCUPIED   guests seated, no order yet (marked by staff)
 *   EMPTY      free
 *
 * "Open" orders are those not COMPLETED, CANCELLED or REJECTED. Clearing a
 * table completes its served-and-paid orders and marks it free.
 */

import { Request, Response, NextFunction } from 'express';
import { OrderStatus } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { sendSuccess } from '../../utils/response.js';
import { emitOrderChanged } from '../orders/order.events.js';

export type TableState = 'NEW_ORDER' | 'PREPARING' | 'READY' | 'SERVED' | 'PAID' | 'OCCUPIED' | 'EMPTY';

const OPEN: OrderStatus[] = ['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED'];

export interface BoardTable {
  id: string;
  label: string;
  capacity: number | null;
  isOccupied: boolean;
  state: TableState;
  /** sum of open orders */
  openTotal: number;
  /** sum of open orders not yet paid */
  dueTotal: number;
  orders: Array<{ id: string; status: OrderStatus; paymentStatus: string; total: number; createdAt: Date; customerName: string }>;
  /** when the current state began (oldest open order), for "waiting 12 min" */
  since: Date | null;
}

export function deriveTableState(
  isOccupied: boolean,
  orders: Array<{ status: OrderStatus; paymentStatus: string }>
): TableState {
  if (orders.some((o) => o.status === 'NEW')) return 'NEW_ORDER';
  if (orders.some((o) => o.status === 'ACCEPTED' || o.status === 'PREPARING')) return 'PREPARING';
  if (orders.some((o) => o.status === 'READY')) return 'READY';
  if (orders.some((o) => o.status === 'SERVED' && o.paymentStatus !== 'PAID')) return 'SERVED';
  if (orders.length > 0) return 'PAID';
  return isOccupied ? 'OCCUPIED' : 'EMPTY';
}

export async function getTableBoard(branchId: string): Promise<BoardTable[]> {
  const tables = await prisma.diningTable.findMany({
    where: { branchId, isEnabled: true },
    orderBy: { label: 'asc' },
    select: {
      id: true,
      label: true,
      capacity: true,
      isOccupied: true,
      orders: {
        where: { status: { in: OPEN } },
        orderBy: { createdAt: 'asc' },
        select: { id: true, status: true, paymentStatus: true, totalInSmallestUnit: true, createdAt: true, customerName: true },
      },
    },
  });

  return tables.map((t) => ({
    id: t.id,
    label: t.label,
    capacity: t.capacity,
    isOccupied: t.isOccupied,
    state: deriveTableState(t.isOccupied, t.orders),
    openTotal: t.orders.reduce((s, o) => s + o.totalInSmallestUnit, 0),
    dueTotal: t.orders.filter((o) => o.paymentStatus !== 'PAID').reduce((s, o) => s + o.totalInSmallestUnit, 0),
    orders: t.orders.map((o) => ({ id: o.id, status: o.status, paymentStatus: o.paymentStatus, total: o.totalInSmallestUnit, createdAt: o.createdAt, customerName: o.customerName })),
    since: t.orders[0]?.createdAt ?? null,
  }));
}

/** Complete served+paid orders and free the table. Refuses while anything is unfinished or unpaid. */
export async function clearTable(restaurantId: string, branchId: string, tableId: string, staffUserId: string): Promise<void> {
  const table = await prisma.diningTable.findFirst({
    where: { id: tableId, branchId },
    select: { id: true, orders: { where: { status: { in: OPEN } }, select: { id: true, status: true, paymentStatus: true } } },
  });
  if (!table) throw new AppError('Table not found', 404);

  const unfinished = table.orders.filter((o) => o.status !== 'SERVED');
  if (unfinished.length) throw new AppError('This table still has orders that are not served yet', 409);
  const unpaid = table.orders.filter((o) => o.paymentStatus !== 'PAID');
  if (unpaid.length) throw new AppError('This table has served orders that are not paid yet', 409);

  const ids = table.orders.map((o) => o.id);
  const now = new Date();
  await prisma.$transaction([
    prisma.order.updateMany({ where: { id: { in: ids }, status: 'SERVED' }, data: { status: 'COMPLETED', completedAt: now } }),
    prisma.orderStatusHistory.createMany({ data: ids.map((orderId) => ({ orderId, status: 'COMPLETED' as OrderStatus, changedBy: staffUserId, reason: 'Table cleared' })) }),
    prisma.diningTable.update({ where: { id: tableId }, data: { isOccupied: false } }),
  ]);
  for (const orderId of ids) emitOrderChanged({ restaurantId, branchId, orderId });
}

// ── HTTP handlers ───────────────────────────────────────────────────────────

export async function boardHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.setHeader('Cache-Control', 'no-store');
    sendSuccess(res, await getTableBoard(req.branchId!));
  } catch (error) {
    next(error);
  }
}

export async function clearHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await clearTable(req.restaurantId!, req.branchId!, req.params.tableId as string, req.user!.id);
    sendSuccess(res, { cleared: true });
  } catch (error) {
    next(error);
  }
}
