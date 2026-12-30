/**
 * Builds and removes the recruiter demo restaurant.
 *
 * seedDemo():  restaurant, branch, five staff logins, menu, tables + QR codes,
 *              customers and ~30 days of finished orders (with KOTs, payments
 *              and status history) so the dashboard and Sales pages have data.
 * wipeDemo():  removes every demo restaurant and the accounts that belong only
 *              to it. Real restaurants are never touched (isDemo = false).
 * topUpLiveOrders(): adds a few orders "happening now" (new, preparing, ready,
 *              served, Zomato) using the real token/KOT counters, and closes
 *              demo orders left open for hours, so the kitchen and table
 *              screens always look alive.
 *
 * All callers run these inside one transaction.
 */

import crypto from 'node:crypto';
import type { OrderSource, OrderStatus, OrderType, PaymentMethod, Prisma } from '@prisma/client';
import { businessDateFor, createKotForOrder, nextTokenNumber } from '../kots/kot.service.js';
import { unusablePasswordHash } from '../../services/password-token.service.js';
import {
  DEMO_CUSTOMERS,
  DEMO_MENU,
  DEMO_MODIFIERS,
  DEMO_RESTAURANT,
  DEMO_STAFF,
  DEMO_TABLES,
  demoCustomerPhone,
  type DemoRoleKey,
} from './demo.data.js';

type Tx = Prisma.TransactionClient;

/** cuid-shaped id ("c" + 24 hex), accepted by the app's z.string().cuid() checks. */
export function demoId(): string {
  return `c${crypto.randomBytes(12).toString('hex')}`;
}

/** Small deterministic PRNG so every reset produces a similar-looking history. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MIN = 60_000;
const IST_OFFSET_MS = 330 * MIN;

/** UTC instant of local (IST) midnight, `daysAgo` days before `now`. */
function istDayStart(now: Date, daysAgo: number): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - daysAgo) - IST_OFFSET_MS;
}

interface Dish {
  id: string;
  name: string;
  description: string | null;
  price: number;
  weight: number;
  bread: boolean;
  spice: Array<{ id: string; name: string; price: number }>;
  extras: Array<{ id: string; name: string; price: number }>;
}

interface Ctx {
  restaurantId: string;
  branchId: string;
  staff: Record<DemoRoleKey, string>;
  tables: Array<{ id: string; label: string }>;
  dishes: Dish[];
  customers: Array<{ id: string; name: string; phone: string }>;
}

type Kind = 'QR' | 'POS_DINE' | 'POS_TAKEAWAY' | 'ZOMATO' | 'SWIGGY';

interface Rows {
  orders: Prisma.OrderCreateManyInput[];
  items: Prisma.OrderItemCreateManyInput[];
  modifiers: Prisma.OrderItemModifierCreateManyInput[];
  history: Prisma.OrderStatusHistoryCreateManyInput[];
  payments: Prisma.PaymentCreateManyInput[];
  kots: Prisma.KitchenOrderTicketCreateManyInput[];
}

const emptyRows = (): Rows => ({ orders: [], items: [], modifiers: [], history: [], payments: [], kots: [] });

function pick<T>(r: () => number, list: T[]): T {
  return list[Math.floor(r() * list.length)]!;
}

function pickWeighted(r: () => number, dishes: Dish[]): Dish {
  const total = dishes.reduce((s, d) => s + d.weight, 0);
  let x = r() * total;
  for (const d of dishes) {
    x -= d.weight;
    if (x <= 0) return d;
  }
  return dishes[dishes.length - 1]!;
}

function between(r: () => number, lo: number, hi: number): number {
  return lo + Math.floor(r() * (hi - lo + 1));
}

/** Adds one order and its items (no status/timestamps yet). Returns the order row. */
function addOrderBase(
  rows: Rows,
  ctx: Ctx,
  r: () => number,
  kind: Kind,
  createdAt: Date,
  externalSeq: number
): Prisma.OrderCreateManyInput {
  const orderId = demoId();
  const aggregator = kind === 'ZOMATO' || kind === 'SWIGGY';
  const dishes = new Map<string, { dish: Dish; qty: number }>();
  const count = aggregator ? between(r, 1, 3) : between(r, 2, 4);
  while (dishes.size < count) {
    const dish = pickWeighted(r, ctx.dishes);
    if (!dishes.has(dish.id)) dishes.set(dish.id, { dish, qty: dish.bread ? between(r, 2, 4) : r() < 0.25 ? 2 : 1 });
  }
  let subtotal = 0;
  for (const { dish, qty } of dishes.values()) {
    const itemId = demoId();
    const mods: Array<{ id: string; name: string; price: number }> = [];
    if (dish.spice.length && r() < 0.45) mods.push(pick(r, dish.spice));
    if (dish.extras.length && r() < 0.15) mods.push(dish.extras[0]!);
    const line = (dish.price + mods.reduce((s, m) => s + m.price, 0)) * qty;
    subtotal += line;
    rows.items.push({
      id: itemId,
      orderId,
      menuItemId: dish.id,
      snapshotName: dish.name,
      snapshotDescription: dish.description,
      priceInSmallestUnit: dish.price,
      quantity: qty,
      lineSubtotalInSmallestUnit: line,
      createdAt,
    });
    for (const m of mods) {
      rows.modifiers.push({ id: demoId(), orderItemId: itemId, modifierOptionId: m.id, snapshotName: m.name, priceInSmallestUnit: m.price, createdAt });
    }
  }

  const source: OrderSource = kind === 'QR' ? 'QR' : kind === 'ZOMATO' ? 'ZOMATO' : kind === 'SWIGGY' ? 'SWIGGY' : 'POS';
  const orderType: OrderType = kind === 'POS_TAKEAWAY' ? 'TAKEAWAY' : aggregator ? 'DELIVERY' : 'DINE_IN';
  const withCustomer = kind === 'QR' || (kind === 'POS_TAKEAWAY' && r() < 0.6) || (kind === 'POS_DINE' && r() < 0.35);
  const customer = withCustomer ? pick(r, ctx.customers) : null;
  const platform = kind === 'ZOMATO' ? 'Zomato' : kind === 'SWIGGY' ? 'Swiggy' : null;
  const order: Prisma.OrderCreateManyInput = {
    id: orderId,
    restaurantId: ctx.restaurantId,
    branchId: ctx.branchId,
    tableId: orderType === 'DINE_IN' ? pick(r, ctx.tables).id : null,
    source,
    orderType,
    status: 'NEW',
    paymentStatus: 'PENDING',
    customerName: customer?.name ?? `${platform ?? 'Walk-in'} customer`,
    customerPhone: customer?.phone ?? '',
    customerId: customer?.id ?? null,
    subtotalInSmallestUnit: subtotal,
    discountInSmallestUnit: 0,
    taxInSmallestUnit: 0,
    totalInSmallestUnit: subtotal,
    createdAt,
    acceptanceMode: kind === 'QR' ? 'MANUAL_ACCEPT' : null,
    externalOrderId: kind === 'ZOMATO' ? String(6_100_000_000 + externalSeq * 37) : kind === 'SWIGGY' ? String(184_000_000 + externalSeq * 41) : null,
    createdById: kind === 'QR' ? null : aggregator ? (r() < 0.5 ? ctx.staff.cashier : ctx.staff.manager) : r() < 0.5 ? ctx.staff.waiter : ctx.staff.cashier,
  };
  rows.orders.push(order);
  if (aggregator) {
    rows.payments.push({
      id: demoId(),
      orderId,
      restaurantId: ctx.restaurantId,
      method: 'PLATFORM',
      status: 'PAID',
      amountInSmallestUnit: subtotal,
      paidAt: createdAt,
      recordedById: order.createdById,
      transactionId: `${source}:${order.externalOrderId}`,
      createdAt,
    });
    order.paymentStatus = 'PAID';
  }
  return order;
}

type Step = { status: OrderStatus; at: Date; by: string | null; reason?: string };

/** Applies a status path to an order: timestamps, history rows and KOT/payment as needed. */
function applyPath(rows: Rows, ctx: Ctx, order: Prisma.OrderCreateManyInput, steps: Step[], kotNumbers: Map<string, number>, opts: { kotPrinted: boolean }) {
  for (const s of steps) {
    rows.history.push({ id: demoId(), orderId: order.id!, status: s.status, changedBy: s.by, reason: s.reason ?? null, createdAt: s.at });
    switch (s.status) {
      case 'ACCEPTED': {
        order.acceptedAt = s.at;
        const day = businessDateFor(s.at);
        const next = (kotNumbers.get(day) ?? 0) + 1;
        kotNumbers.set(day, next);
        rows.kots.push({
          id: demoId(),
          restaurantId: ctx.restaurantId,
          branchId: ctx.branchId,
          orderId: order.id!,
          kotNumber: next,
          businessDate: day,
          printedAt: opts.kotPrinted ? new Date(s.at.getTime() + 4_000) : null,
          printCount: opts.kotPrinted ? 1 : 0,
          createdAt: s.at,
        });
        break;
      }
      case 'PREPARING': order.preparingAt = s.at; break;
      case 'READY': order.readyAt = s.at; break;
      case 'SERVED': order.servedAt = s.at; break;
      case 'COMPLETED': order.completedAt = s.at; break;
      case 'CANCELLED':
      case 'REJECTED':
        order.cancelledAt = s.at;
        order.cancellationReason = s.reason ?? null;
        break;
    }
    order.status = s.status;
  }
}

function kindOf(order: Prisma.OrderCreateManyInput): Kind {
  if (order.source === 'QR') return 'QR';
  if (order.source === 'ZOMATO') return 'ZOMATO';
  if (order.source === 'SWIGGY') return 'SWIGGY';
  return order.orderType === 'TAKEAWAY' ? 'POS_TAKEAWAY' : 'POS_DINE';
}

/** Full path of a finished order: completed, or (rarely) cancelled / rejected. */
function finishedSteps(r: () => number, ctx: Ctx, order: Prisma.OrderCreateManyInput): Step[] {
  const kind = kindOf(order);
  const t0 = (order.createdAt as Date).getTime();
  const at = (ms: number) => new Date(ms);
  const steps: Step[] = [];
  const x = r();
  if (kind === 'QR') {
    steps.push({ status: 'NEW', at: at(t0), by: null, reason: 'Order placed by guest via QR' });
    if (x < 0.025) {
      steps.push({ status: 'REJECTED', at: at(t0 + between(r, 1, 3) * MIN), by: ctx.staff.manager, reason: 'Kitchen is out of this dish today' });
      return steps;
    }
  }
  let t = kind === 'QR' ? t0 + between(r, 1, 3) * MIN : t0;
  steps.push({ status: 'ACCEPTED', at: at(t), by: kind === 'QR' ? (r() < 0.5 ? ctx.staff.manager : ctx.staff.waiter) : (order.createdById as string), reason: kind === 'QR' ? undefined : 'Created via POS' });
  if (x > 0.975) {
    steps.push({ status: 'CANCELLED', at: at(t + between(r, 3, 9) * MIN), by: ctx.staff.manager, reason: 'Customer changed their mind' });
    return steps;
  }
  t += between(r, 1, 2) * MIN;
  steps.push({ status: 'PREPARING', at: at(t), by: ctx.staff.kitchen });
  t += between(r, 11, 21) * MIN;
  steps.push({ status: 'READY', at: at(t), by: ctx.staff.kitchen });
  if (kind === 'QR' || kind === 'POS_DINE') {
    t += between(r, 2, 5) * MIN;
    steps.push({ status: 'SERVED', at: at(t), by: ctx.staff.waiter });
    t += between(r, 22, 45) * MIN;
  } else {
    t += between(r, 3, 10) * MIN;
  }
  steps.push({ status: 'COMPLETED', at: at(t), by: kind === 'QR' || kind === 'POS_DINE' ? ctx.staff.cashier : ctx.staff.kitchen });
  return steps;
}

function addCounterPayment(rows: Rows, ctx: Ctx, r: () => number, order: Prisma.OrderCreateManyInput, paidAt: Date) {
  const x = r();
  const method: PaymentMethod = x < 0.36 ? 'CASH' : x < 0.86 ? 'UPI' : 'CARD';
  rows.payments.push({
    id: demoId(),
    orderId: order.id!,
    restaurantId: ctx.restaurantId,
    method,
    status: 'PAID',
    amountInSmallestUnit: order.totalInSmallestUnit,
    paidAt,
    recordedById: r() < 0.7 ? ctx.staff.cashier : ctx.staff.waiter,
    createdAt: paidAt,
  });
  order.paymentStatus = 'PAID';
}

/** Order times for one local day: lunch and dinner rushes, a few in the afternoon. */
function dayTimes(r: () => number, dayStart: number, count: number): number[] {
  const times: number[] = [];
  for (let i = 0; i < count; i++) {
    const x = r();
    const minuteOfDay = x < 0.42 ? between(r, 12 * 60, 15 * 60) : x < 0.92 ? between(r, 19 * 60, 23 * 60) : between(r, 16 * 60, 18 * 60 + 30);
    times.push(dayStart + minuteOfDay * MIN + between(r, 0, 59) * 1000);
  }
  return times.sort((a, b) => a - b);
}

async function insertRows(tx: Tx, rows: Rows): Promise<void> {
  const chunk = <T>(list: T[], size = 1000) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
  for (const part of chunk(rows.orders)) await tx.order.createMany({ data: part });
  for (const part of chunk(rows.items)) await tx.orderItem.createMany({ data: part });
  for (const part of chunk(rows.modifiers)) await tx.orderItemModifier.createMany({ data: part });
  for (const part of chunk(rows.history)) await tx.orderStatusHistory.createMany({ data: part });
  for (const part of chunk(rows.payments)) await tx.payment.createMany({ data: part });
  for (const part of chunk(rows.kots)) await tx.kitchenOrderTicket.createMany({ data: part });
}

/** Assigns daily token numbers in creation order. Returns the last token per business day. */
function assignTokens(orders: Prisma.OrderCreateManyInput[]): Map<string, number> {
  const last = new Map<string, number>();
  for (const o of [...orders].sort((a, b) => (a.createdAt as Date).getTime() - (b.createdAt as Date).getTime())) {
    const day = businessDateFor(o.createdAt as Date);
    const next = (last.get(day) ?? 0) + 1;
    last.set(day, next);
    o.tokenNumber = next;
  }
  return last;
}

// ============================================================================
// SEED / WIPE
// ============================================================================

export const HISTORY_DAYS = 30;

export async function seedDemo(tx: Tx, now: Date = new Date()): Promise<{ restaurantId: string; orders: number }> {
  const r = prng(20_270_104);
  const restaurant = await tx.restaurant.create({
    data: {
      name: DEMO_RESTAURANT.name,
      slug: DEMO_RESTAURANT.slug,
      location: DEMO_RESTAURANT.location,
      description: DEMO_RESTAURANT.description,
      isDemo: true,
      orderAcceptanceMode: 'MANUAL_ACCEPT',
      createdAt: new Date(istDayStart(now, HISTORY_DAYS + 5)),
    },
    select: { id: true },
  });
  const branch = await tx.branch.create({
    data: { restaurantId: restaurant.id, name: DEMO_RESTAURANT.branchName, address: DEMO_RESTAURANT.branchAddress, phone: DEMO_RESTAURANT.branchPhone, isActive: true },
    select: { id: true },
  });

  // Staff logins (no usable password: the demo signs in with one click)
  const roles = await tx.role.findMany({ where: { systemRole: { in: DEMO_STAFF.map((s) => s.role) } }, select: { id: true, systemRole: true } });
  const roleId = new Map(roles.map((x) => [x.systemRole, x.id]));
  const passwordHash = await unusablePasswordHash();
  const staff = {} as Record<DemoRoleKey, string>;
  for (const s of DEMO_STAFF) {
    const id = demoId();
    staff[s.key] = id;
    const rid = roleId.get(s.role);
    if (!rid) throw new Error(`Role ${s.role} is not configured`);
    await tx.user.create({ data: { id, email: s.email, name: s.name, passwordHash, passwordSetAt: now, isActive: true } });
    await tx.restaurantUser.create({ data: { restaurantId: restaurant.id, userId: id } });
    await tx.branchStaffAssignment.create({ data: { branchId: branch.id, userId: id, roleId: rid, isActive: true } });
  }

  // Menu
  const spiceGroupId = demoId();
  const extrasGroupId = demoId();
  await tx.modifierGroup.createMany({
    data: [
      { id: spiceGroupId, restaurantId: restaurant.id, name: DEMO_MODIFIERS.spice.name, minSelection: DEMO_MODIFIERS.spice.minSelection, maxSelection: DEMO_MODIFIERS.spice.maxSelection, isRequired: false },
      { id: extrasGroupId, restaurantId: restaurant.id, name: DEMO_MODIFIERS.extras.name, minSelection: DEMO_MODIFIERS.extras.minSelection, maxSelection: DEMO_MODIFIERS.extras.maxSelection, isRequired: false },
    ],
  });
  const spice = DEMO_MODIFIERS.spice.options.map(([name, price], i) => ({ id: demoId(), modifierGroupId: spiceGroupId, name, priceInSmallestUnit: price, sortOrder: i }));
  const extras = DEMO_MODIFIERS.extras.options.map(([name, price], i) => ({ id: demoId(), modifierGroupId: extrasGroupId, name, priceInSmallestUnit: price, sortOrder: i }));
  await tx.modifierOption.createMany({ data: [...spice, ...extras] });

  const dishes: Dish[] = [];
  const itemRows: Prisma.MenuItemCreateManyInput[] = [];
  const linkRows: Prisma.MenuItemModifierGroupCreateManyInput[] = [];
  const categoryRows: Prisma.MenuCategoryCreateManyInput[] = [];
  DEMO_MENU.forEach((section, sortOrder) => {
    const categoryId = demoId();
    categoryRows.push({ id: categoryId, restaurantId: restaurant.id, name: section.category, description: section.description, sortOrder, isActive: true });
    for (const d of section.dishes) {
      const id = demoId();
      itemRows.push({ id, restaurantId: restaurant.id, categoryId, name: d.name, description: d.description ?? null, priceInSmallestUnit: d.price, foodType: d.foodType, isPopular: d.popular === true, isActive: true });
      for (const m of d.modifiers ?? []) linkRows.push({ id: demoId(), menuItemId: id, modifierGroupId: m === 'spice' ? spiceGroupId : extrasGroupId });
      dishes.push({
        id,
        name: d.name,
        description: d.description ?? null,
        price: d.price,
        weight: d.popular ? 3 : section.category === 'Breads' ? 2.5 : 1,
        bread: section.category === 'Breads',
        spice: d.modifiers?.includes('spice') ? spice.map((o) => ({ id: o.id, name: o.name, price: o.priceInSmallestUnit })) : [],
        extras: d.modifiers?.includes('extras') ? extras.map((o) => ({ id: o.id, name: o.name, price: o.priceInSmallestUnit })) : [],
      });
    }
  });
  await tx.menuCategory.createMany({ data: categoryRows });
  await tx.menuItem.createMany({ data: itemRows });
  await tx.menuItemModifierGroup.createMany({ data: linkRows });

  // Tables, one active QR code each
  const tables = DEMO_TABLES.map(([label, capacity]) => ({ id: demoId(), branchId: branch.id, label, capacity, isEnabled: true }));
  await tx.diningTable.createMany({ data: tables });
  await tx.qRCode.createMany({
    data: tables.map((t) => ({ id: demoId(), restaurantId: restaurant.id, tableId: t.id, token: crypto.randomBytes(32).toString('base64url'), isActive: true })),
  });

  const customers = DEMO_CUSTOMERS.map((name, i) => ({ id: demoId(), restaurantId: restaurant.id, name, phone: demoCustomerPhone(i) }));
  await tx.customer.createMany({ data: customers });

  const ctx: Ctx = { restaurantId: restaurant.id, branchId: branch.id, staff, tables: tables.map((t) => ({ id: t.id, label: t.label })), dishes, customers };

  // History: finished orders for the last HISTORY_DAYS days and earlier today
  const rows = emptyRows();
  const kotNumbers = new Map<string, number>();
  const cutoff = now.getTime() - 90 * MIN; // anything later is still "in progress"
  let externalSeq = 1;
  for (let daysAgo = HISTORY_DAYS; daysAgo >= 0; daysAgo--) {
    const start = istDayStart(now, daysAgo);
    const weekday = new Date(start + IST_OFFSET_MS).getUTCDay(); // 0 Sun .. 6 Sat (IST)
    const busy = weekday === 0 || weekday === 5 || weekday === 6 ? 6 : 0;
    const trend = Math.floor((HISTORY_DAYS - daysAgo) / 10);
    const count = 9 + busy + trend + between(r, 0, 4);
    for (const ms of dayTimes(r, start, count)) {
      if (ms > cutoff) continue;
      const x = r();
      const kind: Kind = x < 0.42 ? 'QR' : x < 0.62 ? 'POS_DINE' : x < 0.72 ? 'POS_TAKEAWAY' : x < 0.88 ? 'ZOMATO' : 'SWIGGY';
      const order = addOrderBase(rows, ctx, r, kind, new Date(ms), externalSeq++);
      const steps = finishedSteps(r, ctx, order);
      applyPath(rows, ctx, order, steps, kotNumbers, { kotPrinted: true });
      if (order.status === 'COMPLETED' && order.paymentStatus !== 'PAID') {
        addCounterPayment(rows, ctx, r, order, order.completedAt as Date);
      }
    }
  }
  const tokens = assignTokens(rows.orders);
  await insertRows(tx, rows);

  // Today's counters continue after the seeded orders, so new orders get the next token / KOT.
  const today = businessDateFor(now);
  await tx.branchDailyCounter.create({
    data: { branchId: branch.id, businessDate: today, lastToken: tokens.get(today) ?? 0, lastKot: kotNumbers.get(today) ?? 0 },
  });

  return { restaurantId: restaurant.id, orders: rows.orders.length };
}

/** Removes every demo restaurant and the accounts that belong only to demo restaurants. */
export async function wipeDemo(tx: Tx): Promise<number> {
  const demos = await tx.restaurant.findMany({ where: { isDemo: true }, select: { id: true } });
  const ids = demos.map((d) => d.id);
  // Demo accounts: members of a demo restaurant (or a leftover demo email) with no real restaurant and not the owner.
  const candidates = await tx.user.findMany({
    where: {
      isPlatformAdmin: false,
      OR: [{ restaurantUsers: { some: { restaurantId: { in: ids } } } }, { email: { in: DEMO_STAFF.map((s) => s.email) } }],
    },
    select: { id: true, restaurantUsers: { select: { restaurantId: true } } },
  });
  const userIds = candidates.filter((u) => u.restaurantUsers.every((m) => ids.includes(m.restaurantId))).map((u) => u.id);

  if (ids.length) {
    const inDemo = { restaurantId: { in: ids } };
    await tx.refund.deleteMany({ where: { payment: inDemo } });
    await tx.payment.deleteMany({ where: inDemo });
    await tx.orderSubmissionToken.deleteMany({ where: { order: inDemo } });
    await tx.order.deleteMany({ where: inDemo });
    await tx.settlement.deleteMany({ where: inDemo });
    await tx.menuItem.deleteMany({ where: inDemo }); // categories RESTRICT deleting items first
    await tx.restaurant.deleteMany({ where: { id: { in: ids } } }); // cascades branches, tables, QR, menu, customers...
  }
  if (userIds.length) await tx.user.deleteMany({ where: { id: { in: userIds } } });
  return ids.length;
}

// ============================================================================
// LIVE ORDERS
// ============================================================================

const OPEN_STATUSES: OrderStatus[] = ['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED'];
/** Open demo orders older than this are closed by the next top-up. */
const STALE_MS = 2 * 60 * MIN;

async function loadCtx(tx: Tx, restaurantId: string): Promise<Ctx | null> {
  const branch = await tx.branch.findFirst({ where: { restaurantId, deletedAt: null, isActive: true }, select: { id: true }, orderBy: { createdAt: 'asc' } });
  if (!branch) return null;
  const users = await tx.user.findMany({
    where: { email: { in: DEMO_STAFF.map((s) => s.email) }, restaurantUsers: { some: { restaurantId } } },
    select: { id: true, email: true },
  });
  const staff = {} as Record<DemoRoleKey, string>;
  for (const s of DEMO_STAFF) {
    const u = users.find((x) => x.email === s.email);
    if (!u) return null;
    staff[s.key] = u.id;
  }
  const tables = await tx.diningTable.findMany({ where: { branchId: branch.id, isEnabled: true }, select: { id: true, label: true }, orderBy: { label: 'asc' } });
  const items = await tx.menuItem.findMany({
    where: { restaurantId, isActive: true, deletedAt: null },
    select: {
      id: true, name: true, description: true, priceInSmallestUnit: true, isPopular: true, category: { select: { name: true } },
      modifierGroups: { select: { modifierGroup: { select: { name: true, options: { where: { isActive: true }, select: { id: true, name: true, priceInSmallestUnit: true } } } } } },
    },
  });
  const customers = await tx.customer.findMany({ where: { restaurantId }, select: { id: true, name: true, phone: true }, take: 30 });
  if (!tables.length || !items.length || !customers.length) return null;
  const groupOptions = (item: (typeof items)[number], name: string) =>
    item.modifierGroups.filter((g) => g.modifierGroup.name === name).flatMap((g) => g.modifierGroup.options.map((o) => ({ id: o.id, name: o.name, price: o.priceInSmallestUnit })));
  return {
    restaurantId,
    branchId: branch.id,
    staff,
    tables,
    customers,
    dishes: items.map((i) => ({
      id: i.id,
      name: i.name,
      description: i.description,
      price: i.priceInSmallestUnit,
      weight: i.isPopular ? 3 : 1,
      bread: i.category.name === 'Breads',
      spice: groupOptions(i, DEMO_MODIFIERS.spice.name),
      extras: groupOptions(i, DEMO_MODIFIERS.extras.name),
    })),
  };
}

/** Close demo orders left open for hours (as if the restaurant finished them). */
async function closeStaleOrders(tx: Tx, ctx: Ctx, now: Date): Promise<number> {
  const stale = await tx.order.findMany({
    where: { restaurantId: ctx.restaurantId, status: { in: OPEN_STATUSES }, createdAt: { lt: new Date(now.getTime() - STALE_MS) } },
    select: { id: true, status: true, paymentStatus: true, totalInSmallestUnit: true },
  });
  for (const o of stale) {
    if (o.status === 'NEW') {
      await tx.order.update({ where: { id: o.id }, data: { status: 'CANCELLED', cancelledAt: now, cancellationReason: 'Closed automatically (demo)' } });
      await tx.orderStatusHistory.create({ data: { orderId: o.id, status: 'CANCELLED', reason: 'Closed automatically (demo)' } });
      continue;
    }
    await tx.order.update({
      where: { id: o.id },
      data: { status: 'COMPLETED', completedAt: now, paymentStatus: 'PAID' },
    });
    await tx.orderStatusHistory.create({ data: { orderId: o.id, status: 'COMPLETED', changedBy: ctx.staff.cashier, reason: 'Closed automatically (demo)' } });
    if (o.paymentStatus !== 'PAID') {
      await tx.payment.create({
        data: { orderId: o.id, restaurantId: ctx.restaurantId, method: 'CASH', status: 'PAID', amountInSmallestUnit: o.totalInSmallestUnit, paidAt: now, recordedById: ctx.staff.cashier },
      });
    }
  }
  return stale.length;
}

/**
 * Keep the demo lively: when fewer than two orders are in progress from the
 * last two hours, close stale ones and add five fresh orders in different
 * stages. Returns how many orders were added (0 when nothing was needed).
 */
export async function topUpLiveOrders(tx: Tx, restaurantId: string, now: Date = new Date()): Promise<number> {
  const recentOpen = await tx.order.count({
    where: { restaurantId, status: { in: OPEN_STATUSES }, createdAt: { gte: new Date(now.getTime() - STALE_MS) } },
  });
  if (recentOpen >= 2) return 0;
  const ctx = await loadCtx(tx, restaurantId);
  if (!ctx) return 0;
  await closeStaleOrders(tx, ctx, now);

  // Tables still busy with someone's open order are left alone.
  const busy = new Set(
    (await tx.order.findMany({ where: { restaurantId, status: { in: OPEN_STATUSES }, tableId: { not: null } }, select: { tableId: true } })).map((o) => o.tableId!)
  );
  const free = ctx.tables.filter((t) => !busy.has(t.id));
  const r = prng(now.getTime() % 2_147_483_647);
  const ago = (min: number) => new Date(now.getTime() - min * MIN);
  const plans: Array<{ kind: Kind; minutesAgo: number; path: OrderStatus[]; paid?: boolean }> = [
    { kind: 'QR', minutesAgo: 2, path: ['NEW'] },
    { kind: 'ZOMATO', minutesAgo: 6, path: ['ACCEPTED'] },
    { kind: 'QR', minutesAgo: 14, path: ['NEW', 'ACCEPTED', 'PREPARING'] },
    { kind: 'POS_DINE', minutesAgo: 22, path: ['ACCEPTED', 'PREPARING', 'READY'] },
    { kind: 'QR', minutesAgo: 38, path: ['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED'] },
  ];

  let added = 0;
  for (const plan of plans) {
    const dineIn = plan.kind === 'QR' || plan.kind === 'POS_DINE';
    const table = dineIn ? free.shift() : undefined;
    if (dineIn && !table) continue;
    const rows = emptyRows();
    const createdAt = ago(plan.minutesAgo);
    const order = addOrderBase(rows, ctx, r, plan.kind, createdAt, Number(now.getTime() % 1_000_000) + added);
    order.tableId = table?.id ?? null;
    order.tokenNumber = await nextTokenNumber(tx, ctx.branchId, now);
    // Status path spread between creation and now; the KOT uses the real counter below.
    const gap = (plan.minutesAgo * MIN) / (plan.path.length + 1);
    const steps: Step[] = plan.path.map((status, i) => ({
      status,
      at: new Date(createdAt.getTime() + Math.round(gap * i)),
      by: status === 'NEW' ? null : status === 'PREPARING' || status === 'READY' ? ctx.staff.kitchen : status === 'SERVED' ? ctx.staff.waiter : ctx.staff.manager,
      reason: status === 'NEW' ? 'Order placed by guest via QR' : undefined,
    }));
    applyPath(rows, ctx, order, steps, new Map(), { kotPrinted: true });
    const kotRows = rows.kots;
    rows.kots = [];
    await insertRows(tx, rows);
    if (kotRows.length) {
      await createKotForOrder(tx, { id: order.id!, restaurantId: ctx.restaurantId, branchId: ctx.branchId }, now);
      // Already "printed" so kitchen print stations do not open print dialogs for demo data.
      await tx.kitchenOrderTicket.update({ where: { orderId: order.id! }, data: { printedAt: now, printCount: 1 } });
    }
    added++;
  }
  return added;
}
