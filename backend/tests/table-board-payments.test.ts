/**
 * Counter payments, table board states, clearing tables and the staff day summary.
 * Runs only against the disposable test database (TEST_DATABASE_URL).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { OrderStatus, SystemRole } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from './setup.js';
import { hashPassword } from '../src/utils/password.js';
import { deriveTableState } from '../src/modules/tables/table.board.js';

const app = createApp();
const SLUG = 'board-payments-test';
const DOMAIN = '@board-payments-test.restroflow.test';
const PASSWORD = 'BoardPay-2026!x';
const ctx = {} as { rid: string; b1: string; b2: string; t1: string; t2: string; t3: string; tOther: string; admin: string; cashier: string; waiter: string; kitchen: string; cashierB2: string };

async function cleanup() {
  const r = { restaurant: { slug: SLUG } };
  await prisma.payment.deleteMany({ where: r });
  await prisma.orderStatusHistory.deleteMany({ where: { order: r } });
  await prisma.order.deleteMany({ where: r });
  await prisma.diningTable.deleteMany({ where: { branch: r } });
  await prisma.authSession.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.branchStaffAssignment.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.restaurantUser.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.branch.deleteMany({ where: r });
  await prisma.restaurant.deleteMany({ where: { slug: SLUG } });
}

async function token(local: string, role: SystemRole, branchId: string) {
  const roleRow = await prisma.role.findUnique({ where: { systemRole: role } });
  const u = await prisma.user.create({ data: { email: `${local}${DOMAIN}`, name: local, passwordHash: await hashPassword(PASSWORD) } });
  await prisma.restaurantUser.create({ data: { userId: u.id, restaurantId: ctx.rid } });
  await prisma.branchStaffAssignment.create({ data: { userId: u.id, branchId, roleId: roleRow!.id } });
  const res = await request(app).post('/api/auth/login').send({ email: `${local}${DOMAIN}`, password: PASSWORD });
  const c = (res.headers['set-cookie'] as unknown as string[]).find((x) => x.startsWith('access_token='))!;
  return c.split(';')[0]!.substring('access_token='.length);
}

async function order(branchId: string, tableId: string | null, status: OrderStatus, total: number) {
  return (await prisma.order.create({
    data: { restaurantId: ctx.rid, branchId, tableId, source: 'QR', status, customerName: 'Board Guest', customerPhone: '+919800000001', subtotalInSmallestUnit: total, totalInSmallestUnit: total },
  })).id;
}

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const pay = (id: string, t: string, method: string) => request(app).post(`/api/restaurants/${ctx.rid}/orders/${id}/payment`).set(auth(t)).send({ method });
const board = (t: string, branchId = ctx.b1) => request(app).get(`/api/restaurants/${ctx.rid}/branches/${branchId}/tables/board`).set(auth(t));
const stateOf = (rows: Array<{ id: string; state: string }>, id: string) => rows.find((r) => r.id === id)?.state;

describe('Table board, payments and day summary', () => {
  beforeAll(async () => {
    await cleanup();
    ctx.rid = (await prisma.restaurant.create({ data: { name: 'Board Test', slug: SLUG } })).id;
    ctx.b1 = (await prisma.branch.create({ data: { restaurantId: ctx.rid, name: 'B1' } })).id;
    ctx.b2 = (await prisma.branch.create({ data: { restaurantId: ctx.rid, name: 'B2' } })).id;
    ctx.t1 = (await prisma.diningTable.create({ data: { branchId: ctx.b1, label: 'T1' } })).id;
    ctx.t2 = (await prisma.diningTable.create({ data: { branchId: ctx.b1, label: 'T2' } })).id;
    ctx.t3 = (await prisma.diningTable.create({ data: { branchId: ctx.b1, label: 'T3', isOccupied: true } })).id;
    ctx.tOther = (await prisma.diningTable.create({ data: { branchId: ctx.b2, label: 'X1' } })).id;
    ctx.admin = await token('admin', 'RESTAURANT_ADMIN', ctx.b1);
    ctx.cashier = await token('cashier', 'CASHIER', ctx.b1);
    ctx.waiter = await token('waiter', 'WAITER', ctx.b1);
    ctx.kitchen = await token('kitchen', 'KITCHEN_STAFF', ctx.b1);
    ctx.cashierB2 = await token('cashier2', 'CASHIER', ctx.b2);
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it('derives table states in priority order', () => {
    const o = (status: OrderStatus, paymentStatus = 'PENDING') => ({ status, paymentStatus });
    expect(deriveTableState(false, [])).toBe('EMPTY');
    expect(deriveTableState(true, [])).toBe('OCCUPIED');
    expect(deriveTableState(false, [o('SERVED', 'PAID'), o('NEW')])).toBe('NEW_ORDER');
    expect(deriveTableState(false, [o('PREPARING'), o('READY')])).toBe('PREPARING');
    expect(deriveTableState(false, [o('READY')])).toBe('READY');
    expect(deriveTableState(false, [o('SERVED')])).toBe('SERVED');
    expect(deriveTableState(false, [o('SERVED', 'PAID')])).toBe('PAID');
  });

  it('walks a table from new order to paid to cleared', async () => {
    let rows = (await board(ctx.waiter)).body.data;
    expect([stateOf(rows, ctx.t1), stateOf(rows, ctx.t3)]).toEqual(['EMPTY', 'OCCUPIED']);
    expect(stateOf(rows, ctx.tOther)).toBeUndefined(); // other branch not listed

    const id = await order(ctx.b1, ctx.t1, 'NEW', 50000);
    expect(stateOf((await board(ctx.waiter)).body.data, ctx.t1)).toBe('NEW_ORDER');
    for (const s of ['ACCEPTED', 'PREPARING', 'READY', 'SERVED'] as const) {
      expect((await request(app).patch(`/api/restaurants/${ctx.rid}/orders/${id}/status`).set(auth(ctx.admin)).send({ status: s })).status).toBe(200);
    }
    rows = (await board(ctx.waiter)).body.data;
    expect(stateOf(rows, ctx.t1)).toBe('SERVED');
    expect(rows.find((r: { id: string }) => r.id === ctx.t1)).toMatchObject({ openTotal: 50000, dueTotal: 50000 });

    // Cannot clear while unpaid
    expect((await request(app).post(`/api/restaurants/${ctx.rid}/branches/${ctx.b1}/tables/${ctx.t1}/clear`).set(auth(ctx.waiter))).status).toBe(409);

    const paid = await pay(id, ctx.cashier, 'UPI');
    expect(paid.status).toBe(200);
    expect(paid.body.data.paymentStatus).toBe('PAID');
    expect((await pay(id, ctx.cashier, 'CASH')).status).toBe(409); // only once
    rows = (await board(ctx.waiter)).body.data;
    expect(stateOf(rows, ctx.t1)).toBe('PAID');

    const cleared = await request(app).post(`/api/restaurants/${ctx.rid}/branches/${ctx.b1}/tables/${ctx.t1}/clear`).set(auth(ctx.waiter));
    expect(cleared.status).toBe(200);
    expect(stateOf((await board(ctx.waiter)).body.data, ctx.t1)).toBe('EMPTY');
    expect((await prisma.order.findUnique({ where: { id } }))?.status).toBe('COMPLETED');
  });

  it('refuses to clear a table with unfinished orders', async () => {
    await order(ctx.b1, ctx.t2, 'PREPARING', 30000);
    expect((await request(app).post(`/api/restaurants/${ctx.rid}/branches/${ctx.b1}/tables/${ctx.t2}/clear`).set(auth(ctx.waiter))).status).toBe(409);
  });

  it('enforces payment rules and permissions', async () => {
    const cancelled = await order(ctx.b1, null, 'CANCELLED', 1000);
    expect((await pay(cancelled, ctx.cashier, 'CASH')).status).toBe(400);
    const open = await order(ctx.b1, null, 'ACCEPTED', 1000);
    expect((await pay(open, ctx.cashier, 'BITCOIN')).status).toBe(400);
    expect((await pay(open, ctx.waiter, 'CASH')).status).toBe(403); // waiters have no PAYMENT permission
    expect((await pay(open, ctx.cashierB2, 'CASH')).status).toBe(404); // other branch
    expect((await board(ctx.kitchen)).status).toBe(403); // kitchen has no TABLE:READ
    expect((await board(ctx.cashierB2)).status).toBe(403);
  });

  it('summarises today: sales, cash to hand over, online and unpaid', async () => {
    // Fresh branch-2 orders so the numbers are exact.
    const a = await order(ctx.b2, ctx.tOther, 'SERVED', 40000);
    const b = await order(ctx.b2, null, 'ACCEPTED', 25000);
    await order(ctx.b2, null, 'SERVED', 10000); // unpaid
    await order(ctx.b2, null, 'NEW', 99900); // not a sale yet
    await order(ctx.b2, null, 'CANCELLED', 50000); // lost
    expect((await pay(a, ctx.cashierB2, 'CASH')).status).toBe(200);
    expect((await pay(b, ctx.cashierB2, 'CARD')).status).toBe(200);

    const res = await request(app).get(`/api/restaurants/${ctx.rid}/reports/today?tz=Asia%2FKolkata`).set(auth(ctx.cashierB2));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      totalSales: 75000,
      orders: 3,
      collected: { cash: 40000, online: 25000, total: 65000, payments: 2 },
      unpaid: 10000,
      unpaidOrders: 1,
    });

    // Admin sees the whole restaurant; the sales report includes collected totals.
    const all = await request(app).get(`/api/restaurants/${ctx.rid}/reports/today?tz=Asia%2FKolkata`).set(auth(ctx.admin));
    expect(all.body.data.collected.total).toBeGreaterThanOrEqual(65000);
    const today = all.body.data.date;
    const sales = await request(app).get(`/api/restaurants/${ctx.rid}/reports/sales?from=${today}&to=${today}&tz=Asia%2FKolkata&branchId=${ctx.b2}`).set(auth(ctx.admin));
    expect(sales.body.data.collected).toMatchObject({ cash: 40000, online: 25000 });

    expect((await request(app).get(`/api/restaurants/${ctx.rid}/reports/today?branchId=${ctx.b1}`).set(auth(ctx.cashierB2))).status).toBe(403);
    expect((await request(app).get(`/api/restaurants/${ctx.rid}/reports/today`).set(auth(ctx.waiter))).status).toBe(200);
  });
});
