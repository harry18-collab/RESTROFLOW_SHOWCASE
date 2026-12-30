/**
 * Sales & analytics report tests with known orders.
 * Runs only against the disposable test database (TEST_DATABASE_URL).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { OrderStatus, OrderSource, SystemRole } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from './setup.js';
import { hashPassword } from '../src/utils/password.js';

const app = createApp();
const SLUG = 'reports-test-restaurant';
const DOMAIN = '@reports-test.restroflow.test';
const PASSWORD = 'Reports-2026!x';

const ctx = {} as {
  rid: string; b1: string; b2: string; paneer: string; dal: string; lassi: string;
  adminToken: string; managerToken: string; waiterToken: string;
};

async function cleanup() {
  const where = { order: { restaurant: { slug: SLUG } } };
  await prisma.orderItem.deleteMany({ where });
  await prisma.order.deleteMany({ where: { restaurant: { slug: SLUG } } });
  await prisma.menuItem.deleteMany({ where: { restaurant: { slug: SLUG } } });
  await prisma.menuCategory.deleteMany({ where: { restaurant: { slug: SLUG } } });
  await prisma.authSession.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.branchStaffAssignment.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.restaurantUser.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.branch.deleteMany({ where: { restaurant: { slug: SLUG } } });
  await prisma.restaurant.deleteMany({ where: { slug: SLUG } });
}

async function user(local: string, branchId: string, role: SystemRole) {
  const roleRow = await prisma.role.findUnique({ where: { systemRole: role } });
  const u = await prisma.user.create({ data: { email: `${local}${DOMAIN}`, name: local, passwordHash: await hashPassword(PASSWORD) } });
  await prisma.restaurantUser.create({ data: { userId: u.id, restaurantId: ctx.rid } });
  await prisma.branchStaffAssignment.create({ data: { userId: u.id, branchId, roleId: roleRow!.id } });
  const res = await request(app).post('/api/auth/login').send({ email: `${local}${DOMAIN}`, password: PASSWORD });
  const c = (res.headers['set-cookie'] as unknown as string[]).find((x) => x.startsWith('access_token='))!;
  return c.split(';')[0]!.substring('access_token='.length);
}

/** istLocal like '2026-03-02T13:30' (Asia/Kolkata, UTC+5:30). */
async function order(branchId: string, istLocal: string, status: OrderStatus, lines: Array<[string, number, number]>, source: OrderSource = 'QR') {
  const createdAt = new Date(new Date(`${istLocal}:00Z`).getTime() - 330 * 60_000);
  const total = lines.reduce((s, [, qty, price]) => s + qty * price, 0);
  await prisma.order.create({
    data: {
      restaurantId: ctx.rid, branchId, source, status, createdAt,
      customerName: 'Report Guest', customerPhone: '+919800000000',
      subtotalInSmallestUnit: total, totalInSmallestUnit: total,
      orderItems: {
        create: lines.map(([menuItemId, quantity, price]) => ({
          menuItemId, snapshotName: 'snap', priceInSmallestUnit: price, quantity, lineSubtotalInSmallestUnit: quantity * price,
        })),
      },
    },
  });
}

const url = (q: string) => `/api/restaurants/${ctx.rid}/reports/sales?tz=Asia%2FKolkata&${q}`;

describe('Sales & analytics report', () => {
  beforeAll(async () => {
    await cleanup();
    ctx.rid = (await prisma.restaurant.create({ data: { name: 'Reports Test', slug: SLUG } })).id;
    ctx.b1 = (await prisma.branch.create({ data: { restaurantId: ctx.rid, name: 'R1' } })).id;
    ctx.b2 = (await prisma.branch.create({ data: { restaurantId: ctx.rid, name: 'R2' } })).id;
    const cat = await prisma.menuCategory.create({ data: { restaurantId: ctx.rid, name: 'Mains' } });
    const item = (name: string, price: number) => prisma.menuItem.create({ data: { restaurantId: ctx.rid, categoryId: cat.id, name, priceInSmallestUnit: price } });
    ctx.paneer = (await item('Paneer Tikka', 25000)).id;
    ctx.dal = (await item('Dal Makhani', 20000)).id;
    ctx.lassi = (await item('Lassi', 8000)).id; // never ordered

    // Week of Mon 2026-03-02 .. Sun 2026-03-08 (IST)
    await order(ctx.b1, '2026-03-02T13:30', 'SERVED', [[ctx.paneer, 2, 25000]]);            // 50000
    await order(ctx.b1, '2026-03-02T20:15', 'ACCEPTED', [[ctx.dal, 1, 20000]], 'POS');      // 20000
    await order(ctx.b2, '2026-03-04T13:05', 'COMPLETED', [[ctx.paneer, 1, 25000], [ctx.dal, 1, 20000]]); // 45000
    await order(ctx.b1, '2026-03-05T12:00', 'NEW', [[ctx.dal, 3, 20000]]);                  // pending 60000
    await order(ctx.b1, '2026-03-06T19:00', 'CANCELLED', [[ctx.paneer, 4, 25000]]);         // lost 100000
    // 00:30 IST on 03-09 is 19:00 UTC on 03-08: must count as 03-09, outside this week.
    await order(ctx.b1, '2026-03-09T00:30', 'SERVED', [[ctx.paneer, 1, 25000]]);
    // Previous week
    await order(ctx.b1, '2026-02-25T13:00', 'SERVED', [[ctx.dal, 1, 20000]]);

    ctx.adminToken = await user('admin', ctx.b1, 'RESTAURANT_ADMIN');
    ctx.managerToken = await user('manager', ctx.b1, 'MANAGER');
    ctx.waiterToken = await user('waiter', ctx.b1, 'WAITER');
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it('computes totals, pending, lost and the previous period', async () => {
    const res = await request(app).get(url('from=2026-03-02&to=2026-03-08')).set('Authorization', `Bearer ${ctx.adminToken}`);
    expect(res.status).toBe(200);
    const r = res.body.data;
    expect(r.summary).toEqual({
      totalSales: 115000, orders: 3, averageOrderValue: 38333, itemsSold: 5,
      pendingOrders: 1, pendingValue: 60000, lostOrders: 1, lostValue: 100000,
    });
    expect(r.previous).toMatchObject({ from: '2026-02-23', to: '2026-03-01', totalSales: 20000, orders: 1 });
  });

  it('groups by local day, week and hour', async () => {
    const r = (await request(app).get(url('from=2026-03-02&to=2026-03-09')).set('Authorization', `Bearer ${ctx.adminToken}`)).body.data;
    expect(r.daily).toHaveLength(8);
    expect(r.daily[0]).toEqual({ date: '2026-03-02', sales: 70000, orders: 2 });
    expect(r.daily[1]).toEqual({ date: '2026-03-03', sales: 0, orders: 0 });
    expect(r.daily[7]).toEqual({ date: '2026-03-09', sales: 25000, orders: 1 });
    expect(r.weekly).toEqual([
      { weekStart: '2026-03-02', sales: 115000, orders: 3 },
      { weekStart: '2026-03-09', sales: 25000, orders: 1 },
    ]);
    expect(r.hourly.find((h: { hour: number }) => h.hour === 13)).toEqual({ hour: 13, orders: 2, sales: 95000 });
    expect(r.hourly.find((h: { hour: number }) => h.hour === 0)).toEqual({ hour: 0, orders: 1, sales: 25000 });
    expect(r.bySource).toEqual([
      { source: 'QR', orders: 3, sales: 120000 },
      { source: 'POS', orders: 1, sales: 20000 },
    ]);
  });

  it('ranks items from most to least ordered, including dishes never ordered', async () => {
    const r = (await request(app).get(url('from=2026-03-02&to=2026-03-08')).set('Authorization', `Bearer ${ctx.adminToken}`)).body.data;
    expect(r.items.map((i: { name: string; quantity: number }) => [i.name, i.quantity])).toEqual([
      ['Paneer Tikka', 3], ['Dal Makhani', 2], ['Lassi', 0],
    ]);
    expect(r.items[0]).toMatchObject({ sales: 75000, orders: 2, category: 'Mains' });
  });

  it('scopes by branch: admin can pick a branch, manager only sees their own', async () => {
    const b2 = (await request(app).get(url(`from=2026-03-02&to=2026-03-08&branchId=${ctx.b2}`)).set('Authorization', `Bearer ${ctx.adminToken}`)).body.data;
    expect(b2.summary.totalSales).toBe(45000);

    const mgr = await request(app).get(url('from=2026-03-02&to=2026-03-08')).set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(mgr.status).toBe(200);
    expect(mgr.body.data.summary.totalSales).toBe(70000);
    const mgrOther = await request(app).get(url(`from=2026-03-02&to=2026-03-08&branchId=${ctx.b2}`)).set('Authorization', `Bearer ${ctx.managerToken}`);
    expect(mgrOther.status).toBe(403);
  });

  it('rejects roles without REPORT access, bad input and anonymous users', async () => {
    expect((await request(app).get(url('from=2026-03-02&to=2026-03-08')).set('Authorization', `Bearer ${ctx.waiterToken}`)).status).toBe(403);
    expect((await request(app).get(url('from=2026-03-08&to=2026-03-02')).set('Authorization', `Bearer ${ctx.adminToken}`)).status).toBe(400);
    expect((await request(app).get(`/api/restaurants/${ctx.rid}/reports/sales?from=2026-03-02&to=2026-03-08&tz=Not%2FAZone`).set('Authorization', `Bearer ${ctx.adminToken}`)).status).toBe(400);
    expect((await request(app).get(url('from=2026-03-02&to=2026-03-08'))).status).toBe(401);
  });
});
