/**
 * KOT (Kitchen Order Ticket) service.
 *
 * - Every order gets a daily token number per branch when it is placed
 *   (QR, POS, any source). Customers see it on their tracking screen.
 * - Every order gets a KOT with a daily KOT number per branch when it is
 *   accepted: by staff, automatically (AUTO_ACCEPT), or at creation (POS).
 * - A kitchen device in "KOT printer" mode polls the unprinted tickets, claims
 *   each one atomically (so two printers never print the same ticket) and
 *   prints it. Reprints are counted and marked DUPLICATE on the slip.
 *
 * Numbers restart every day in BUSINESS_TIME_ZONE (default Asia/Kolkata).
 */

import { OrderSource, OrderStatus, OrderType, Prisma } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { emitOrderChanged } from '../orders/order.events.js';

type Tx = Prisma.TransactionClient;

/** Tickets older than this are not auto-printed (e.g. a printer that was off overnight). */
const PENDING_WINDOW_MS = 12 * 60 * 60 * 1000;
const PENDING_LIMIT = 20;

function businessTimeZone(): string {
  const tz = process.env.BUSINESS_TIME_ZONE?.trim();
  if (tz) {
    try {
      new Intl.DateTimeFormat('en-CA', { timeZone: tz });
      return tz;
    } catch {
      /* invalid zone: fall back */
    }
  }
  return 'Asia/Kolkata';
}

/** Calendar day (YYYY-MM-DD) in the restaurant's local time. */
export function businessDateFor(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: businessTimeZone(),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Next customer token for the branch today. Atomic: the row lock taken by
 * INSERT ... ON CONFLICT DO UPDATE serialises concurrent orders.
 */
export async function nextTokenNumber(tx: Tx, branchId: string, now: Date = new Date()): Promise<number> {
  const businessDate = businessDateFor(now);
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "BranchDailyCounter" ("branchId", "businessDate", "lastToken", "lastKot")
    VALUES (${branchId}, ${businessDate}, 1, 0)
    ON CONFLICT ("branchId", "businessDate")
    DO UPDATE SET "lastToken" = "BranchDailyCounter"."lastToken" + 1
    RETURNING "lastToken" AS value`;
  return Number(rows[0]!.value);
}

async function nextKotNumber(tx: Tx, branchId: string, businessDate: string): Promise<number> {
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "BranchDailyCounter" ("branchId", "businessDate", "lastToken", "lastKot")
    VALUES (${branchId}, ${businessDate}, 0, 1)
    ON CONFLICT ("branchId", "businessDate")
    DO UPDATE SET "lastKot" = "BranchDailyCounter"."lastKot" + 1
    RETURNING "lastKot" AS value`;
  return Number(rows[0]!.value);
}

/**
 * Create the KOT for an order that has just become ACCEPTED.
 * Runs inside the caller's transaction. Idempotent per order.
 */
export async function createKotForOrder(
  tx: Tx,
  order: { id: string; restaurantId: string; branchId: string },
  now: Date = new Date()
): Promise<void> {
  const existing = await tx.kitchenOrderTicket.findUnique({ where: { orderId: order.id }, select: { id: true } });
  if (existing) return;
  const businessDate = businessDateFor(now);
  const kotNumber = await nextKotNumber(tx, order.branchId, businessDate);
  await tx.kitchenOrderTicket.create({
    data: {
      restaurantId: order.restaurantId,
      branchId: order.branchId,
      orderId: order.id,
      kotNumber,
      businessDate,
      createdAt: now,
    },
  });
}

// ============================================================================
// PRINT QUEUE
// ============================================================================

export interface KotSummary {
  id: string;
  kotNumber: number;
  printedAt: Date | null;
  printCount: number;
}

export function toKotSummary(kot: { id: string; kotNumber: number; printedAt: Date | null; printCount: number } | null | undefined): KotSummary | null {
  return kot ? { id: kot.id, kotNumber: kot.kotNumber, printedAt: kot.printedAt, printCount: kot.printCount } : null;
}

/** Everything a kitchen slip shows. No prices. */
export interface KotPrintDTO {
  id: string;
  kotNumber: number;
  businessDate: string;
  createdAt: Date;
  printedAt: Date | null;
  printCount: number;
  /** True when this copy is a reprint. */
  duplicate: boolean;
  restaurantName: string;
  branchId: string;
  branchName: string;
  order: {
    id: string;
    orderNumber: string;
    tokenNumber: number | null;
    /** Zomato/Swiggy order number, for matching the parcel to the rider */
    externalOrderId: string | null;
    orderType: OrderType;
    source: OrderSource;
    status: OrderStatus;
    tableLabel: string | null;
    customerName: string;
    specialInstructions: string | null;
    items: { name: string; quantity: number; modifiers: string[]; specialInstructions: string | null }[];
  };
}

const PRINT_INCLUDE = {
  branch: { select: { name: true } },
  order: {
    include: {
      restaurant: { select: { name: true } },
      table: { select: { label: true } },
      orderItems: { include: { modifiers: true }, orderBy: { createdAt: 'asc' as const } },
    },
  },
} satisfies Prisma.KitchenOrderTicketInclude;

type KotWithPrintData = Prisma.KitchenOrderTicketGetPayload<{ include: typeof PRINT_INCLUDE }>;

function toKotPrintDTO(kot: KotWithPrintData, duplicate: boolean): KotPrintDTO {
  const { order } = kot;
  return {
    id: kot.id,
    kotNumber: kot.kotNumber,
    businessDate: kot.businessDate,
    createdAt: kot.createdAt,
    printedAt: kot.printedAt,
    printCount: kot.printCount,
    duplicate,
    restaurantName: order.restaurant.name,
    branchId: kot.branchId,
    branchName: kot.branch.name,
    order: {
      id: order.id,
      orderNumber: order.id.slice(-8).toUpperCase(),
      tokenNumber: order.tokenNumber,
      externalOrderId: order.externalOrderId,
      orderType: order.orderType,
      source: order.source,
      status: order.status,
      tableLabel: order.table?.label ?? null,
      customerName: order.customerName,
      specialInstructions: order.specialInstructions,
      items: order.orderItems.map((item) => ({
        name: item.snapshotName,
        quantity: item.quantity,
        modifiers: item.modifiers.map((m) => m.snapshotName),
        specialInstructions: item.specialInstructions,
      })),
    },
  };
}

/**
 * A print changes the ticket, not the order. Touch the order's updatedAt and
 * wake the live stream so every Admin/Staff screen sees "printed" at once.
 */
async function announcePrinted(kotId: string): Promise<void> {
  const kot = await prisma.kitchenOrderTicket.findUnique({ where: { id: kotId }, select: { orderId: true, restaurantId: true, branchId: true } });
  if (!kot) return;
  await prisma.order.update({ where: { id: kot.orderId }, data: { updatedAt: new Date() } });
  emitOrderChanged({ restaurantId: kot.restaurantId, branchId: kot.branchId, orderId: kot.orderId });
}

function branchWhere(branchFilter: string | string[] | undefined): Prisma.KitchenOrderTicketWhereInput {
  if (branchFilter === undefined) return {};
  return Array.isArray(branchFilter) ? { branchId: { in: branchFilter } } : { branchId: branchFilter };
}

/** Unprinted tickets of the last 12 hours, oldest first. Cancelled orders are skipped. */
export async function listPendingKots(
  restaurantId: string,
  branchFilter: string | string[] | undefined
): Promise<KotPrintDTO[]> {
  const kots = await prisma.kitchenOrderTicket.findMany({
    where: {
      restaurantId,
      ...branchWhere(branchFilter),
      printedAt: null,
      createdAt: { gte: new Date(Date.now() - PENDING_WINDOW_MS) },
      order: { status: { notIn: ['CANCELLED', 'REJECTED'] } },
    },
    orderBy: { createdAt: 'asc' },
    take: PENDING_LIMIT,
    include: PRINT_INCLUDE,
  });
  return kots.map((kot) => toKotPrintDTO(kot, false));
}

/**
 * Claim an unprinted ticket for printing. Only the first device to claim it
 * gets `claimed: true`; others must not print it.
 */
export async function claimKot(
  restaurantId: string,
  branchFilter: string | string[] | undefined,
  kotId: string
): Promise<{ claimed: boolean; kot: KotPrintDTO }> {
  const kot = await prisma.kitchenOrderTicket.findFirst({
    where: { id: kotId, restaurantId, ...branchWhere(branchFilter) },
    select: { id: true },
  });
  if (!kot) throw new AppError('Ticket not found', 404);

  const changed = await prisma.kitchenOrderTicket.updateMany({
    where: { id: kotId, printedAt: null },
    data: { printedAt: new Date(), printCount: { increment: 1 } },
  });
  if (changed.count === 1) await announcePrinted(kotId);
  const full = await prisma.kitchenOrderTicket.findUniqueOrThrow({ where: { id: kotId }, include: PRINT_INCLUDE });
  return { claimed: changed.count === 1, kot: toKotPrintDTO(full, false) };
}

/** Print another copy of a ticket (counted, marked DUPLICATE). */
export async function reprintKot(
  restaurantId: string,
  branchFilter: string | string[] | undefined,
  kotId: string
): Promise<KotPrintDTO> {
  const kot = await prisma.kitchenOrderTicket.findFirst({
    where: { id: kotId, restaurantId, ...branchWhere(branchFilter) },
    select: { id: true, printedAt: true },
  });
  if (!kot) throw new AppError('Ticket not found', 404);

  const updated = await prisma.kitchenOrderTicket.update({
    where: { id: kotId },
    data: { printCount: { increment: 1 }, ...(kot.printedAt ? {} : { printedAt: new Date() }) },
    include: PRINT_INCLUDE,
  });
  await announcePrinted(kotId);
  // The first physical copy is the original; any later copy is a duplicate.
  return toKotPrintDTO(updated, updated.printCount > 1);
}
