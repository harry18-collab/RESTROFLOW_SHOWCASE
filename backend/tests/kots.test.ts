/**
 * KOT (Kitchen Order Ticket) system: tokens, ticket creation on acceptance
 * (manual, automatic, POS), the print queue (claim once, reprint), Dine-in/Pack,
 * the acceptance-mode setting and branch isolation.
 * Runs only against the disposable test database (TEST_DATABASE_URL).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { SystemRole } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from './setup.js';
import { hashPassword } from '../src/utils/password.js';
import { businessDateFor } from '../src/modules/kots/kot.service.js';

const app = createApp();
const SLUG = 'kot-system-test';
const DOMAIN = '@kot-system-test.restroflow.test';
const PASSWORD = 'KotTest-2026!x';
const ctx = {} as {
  rid: string; b1: string; b2: string; table: string; qrToken: string; dish: string; dish2: string;
  admin: string; manager: string; kitchen: string; kitchenB2: string; waiter: string;
};

async function cleanup() {
  const r = { restaurant: { slug: SLUG } };
  await prisma.order.deleteMany({ where: r });
  await prisma.orderSubmissionToken.deleteMany({ where: { order: null } });
  await prisma.customer.deleteMany({ where: r });
  await prisma.qRCode.deleteMany({ where: r });
  await prisma.diningTable.deleteMany({ where: { branch: r } });
  await prisma.menuItem.deleteMany({ where: r });
  await prisma.menuCategory.deleteMany({ where: r });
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

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const base = () => `/api/restaurants/${ctx.rid}`;

function guestOrder(orderType: 'DINE_IN' | 'TAKEAWAY' = 'DINE_IN', note?: string) {
  return request(app).post('/api/public/orders').send({
    qrToken: ctx.qrToken,
    submissionToken: randomUUID(),
    branchId: ctx.b1,
    orderType,
    items: [
      { menuItemId: ctx.dish, quantity: 2, specialInstructions: 'less spicy' },
      { menuItemId: ctx.dish2, quantity: 1 },
    ],
    customer: { name: 'KOT Guest', phone: '+919811111111' },
    ...(note ? { specialInstructions: note } : {}),
  });
}

function posOrder(t: string, orderType: 'DINE_IN' | 'TAKEAWAY' = 'TAKEAWAY') {
  return request(app).post(`${base()}/branches/${ctx.b1}/orders`).set(auth(t)).send({
    branchId: ctx.b1,
    orderType,
    items: [{ menuItemId: ctx.dish2, quantity: 1 }],
    customer: { name: 'Counter Guest', phone: '+919822222222' },
  });
}

const pending = (t: string, branchId?: string) =>
  request(app).get(`${base()}/kots/pending${branchId ? `?branchId=${branchId}` : ''}`).set(auth(t));

describe('KOT system', () => {
  beforeAll(async () => {
    await cleanup();
    ctx.rid = (await prisma.restaurant.create({ data: { name: 'KOT Test Hotel', slug: SLUG } })).id;
    ctx.b1 = (await prisma.branch.create({ data: { restaurantId: ctx.rid, name: 'Main' } })).id;
    ctx.b2 = (await prisma.branch.create({ data: { restaurantId: ctx.rid, name: 'Second' } })).id;
    const cat = await prisma.menuCategory.create({ data: { restaurantId: ctx.rid, name: 'Mains' } });
    ctx.dish = (await prisma.menuItem.create({ data: { restaurantId: ctx.rid, categoryId: cat.id, name: 'Chicken Lababdar', priceInSmallestUnit: 32000 } })).id;
    ctx.dish2 = (await prisma.menuItem.create({ data: { restaurantId: ctx.rid, categoryId: cat.id, name: 'Butter Naan', priceInSmallestUnit: 6000 } })).id;
    ctx.admin = await token('admin', 'RESTAURANT_ADMIN', ctx.b1);
    ctx.manager = await token('manager', 'MANAGER', ctx.b1);
    ctx.kitchen = await token('kitchen', 'KITCHEN_STAFF', ctx.b1);
    ctx.kitchenB2 = await token('kitchen2', 'KITCHEN_STAFF', ctx.b2);
    ctx.waiter = await token('waiter', 'WAITER', ctx.b1);

    const table = await request(app).post(`${base()}/branches/${ctx.b1}/tables`).set(auth(ctx.admin)).send({ label: 'T7', capacity: 4 });
    expect(table.status).toBe(201);
    ctx.table = table.body.data.id;
    ctx.qrToken = table.body.data.qrCode?.token;
    if (!ctx.qrToken) {
      const qr = await request(app).post(`${base()}/branches/${ctx.b1}/tables/${ctx.table}/qr-codes/regenerate`).set(auth(ctx.admin));
      ctx.qrToken = qr.body.data.qrCode?.token ?? qr.body.data.token;
    }
    expect(ctx.qrToken).toBeTruthy();
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it('manual accept: token on placing, KOT only after staff accepts', async () => {
    const placed = await guestOrder('DINE_IN', 'Birthday table');
    expect(placed.status).toBe(201);
    expect(placed.body.data.order.status).toBe('NEW');
    expect(placed.body.data.order.tokenNumber).toBe(1);
    const orderId = placed.body.data.order.orderId as string;

    // Not in the kitchen yet
    expect((await pending(ctx.kitchen)).body.data.kots).toHaveLength(0);
    const before = await request(app).get(`${base()}/orders/${orderId}`).set(auth(ctx.manager));
    expect(before.body.data).toMatchObject({ tokenNumber: 1, kot: null });

    const accepted = await request(app).post(`${base()}/orders/${orderId}/accept`).set(auth(ctx.manager));
    expect(accepted.status).toBe(200);
    expect(accepted.body.data.kot).toMatchObject({ kotNumber: 1, printedAt: null, printCount: 0 });

    const queue = (await pending(ctx.kitchen)).body.data.kots;
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({
      kotNumber: 1,
      businessDate: businessDateFor(),
      restaurantName: 'KOT Test Hotel',
      branchName: 'Main',
      duplicate: false,
      order: {
        id: orderId,
        tokenNumber: 1,
        orderType: 'DINE_IN',
        source: 'QR',
        tableLabel: 'T7',
        specialInstructions: 'Birthday table',
      },
    });
    expect(queue[0].order.items).toEqual(expect.arrayContaining([
      { name: 'Chicken Lababdar', quantity: 2, modifiers: [], specialInstructions: 'less spicy' },
      { name: 'Butter Naan', quantity: 1, modifiers: [], specialInstructions: null },
    ]));
    // Kitchen slips never carry prices
    expect(JSON.stringify(queue[0])).not.toMatch(/price|total/i);

    // Feed and list carry the KOT for the kitchen screen
    const list = await request(app).get(`${base()}/orders`).set(auth(ctx.kitchen));
    expect(list.body.data.find((o: { id: string }) => o.id === orderId)).toMatchObject({ tokenNumber: 1, kot: { kotNumber: 1 } });
  });

  it('a ticket is claimed for printing exactly once, then reprints are duplicates', async () => {
    const [kot] = (await pending(ctx.kitchen)).body.data.kots;
    const since = new Date(Date.now() - 500).toISOString();
    const claims = await Promise.all([
      request(app).post(`${base()}/kots/${kot.id}/claim`).set(auth(ctx.kitchen)),
      request(app).post(`${base()}/kots/${kot.id}/claim`).set(auth(ctx.manager)),
    ]);
    expect(claims.map((c) => c.status)).toEqual([200, 200]);
    expect(claims.filter((c) => c.body.data.claimed)).toHaveLength(1);
    expect((await pending(ctx.kitchen)).body.data.kots).toHaveLength(0);

    // Every screen learns about the print through the live order feed
    const feed = await request(app).get(`${base()}/orders/feed?since=${encodeURIComponent(since)}`).set(auth(ctx.manager));
    const changed = feed.body.data.orders.find((o: { id: string }) => o.id === kot.order.id);
    expect(changed?.kot?.printedAt).toBeTruthy();

    const reprint = await request(app).post(`${base()}/kots/${kot.id}/reprint`).set(auth(ctx.kitchen));
    expect(reprint.status).toBe(200);
    expect(reprint.body.data.kot).toMatchObject({ duplicate: true, printCount: 2 });
  });

  it('admin can switch to auto accept; managers cannot', async () => {
    const denied = await request(app).patch(base()).set(auth(ctx.manager)).send({ orderAcceptanceMode: 'AUTO_ACCEPT' });
    expect(denied.status).toBe(403);
    const bad = await request(app).patch(base()).set(auth(ctx.admin)).send({ orderAcceptanceMode: 'SOMETIMES' });
    expect(bad.status).toBe(400);
    const ok = await request(app).patch(base()).set(auth(ctx.admin)).send({ orderAcceptanceMode: 'AUTO_ACCEPT' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.orderAcceptanceMode).toBe('AUTO_ACCEPT');
    expect((await request(app).get(base()).set(auth(ctx.admin))).body.data.orderAcceptanceMode).toBe('AUTO_ACCEPT');
  });

  it('auto accept: a Pack order goes straight to the kitchen with its KOT', async () => {
    const placed = await guestOrder('TAKEAWAY');
    expect(placed.status).toBe(201);
    expect(placed.body.data.order).toMatchObject({ status: 'ACCEPTED', orderType: 'TAKEAWAY', tokenNumber: 2 });
    const queue = (await pending(ctx.kitchen)).body.data.kots;
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ kotNumber: 2, order: { tokenNumber: 2, orderType: 'TAKEAWAY' } });
    await request(app).post(`${base()}/kots/${queue[0].id}/claim`).set(auth(ctx.kitchen));
    await request(app).patch(base()).set(auth(ctx.admin)).send({ orderAcceptanceMode: 'MANUAL_ACCEPT' });
  });

  it('POS orders get a KOT immediately; parallel orders never share a number', async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => posOrder(ctx.manager)));
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    const tokens = results.map((r) => r.body.data.tokenNumber).sort((a, b) => a - b);
    const kots = results.map((r) => r.body.data.kot.kotNumber).sort((a, b) => a - b);
    expect(tokens).toEqual([3, 4, 5, 6, 7]);
    expect(kots).toEqual([3, 4, 5, 6, 7]);
    expect((await pending(ctx.kitchen)).body.data.kots).toHaveLength(5);
  });

  it('cancelled orders are not printed', async () => {
    const queue = (await pending(ctx.kitchen)).body.data.kots;
    const cancel = await request(app).post(`${base()}/orders/${queue[0].order.id}/cancel`).set(auth(ctx.manager)).send({ reason: 'Customer left' });
    expect(cancel.status).toBe(200);
    expect((await pending(ctx.kitchen)).body.data.kots).toHaveLength(4);
  });

  it('keeps tickets inside their branch and requires order permissions', async () => {
    const [kot] = (await pending(ctx.kitchen)).body.data.kots;
    expect((await pending(ctx.kitchenB2)).body.data.kots).toHaveLength(0);
    expect((await pending(ctx.kitchenB2, ctx.b1)).status).toBe(403);
    expect((await request(app).post(`${base()}/kots/${kot.id}/claim`).set(auth(ctx.kitchenB2))).status).toBe(404);
    expect((await request(app).post(`${base()}/kots/${kot.id}/reprint`).set(auth(ctx.kitchenB2))).status).toBe(404);
    expect((await request(app).get(`${base()}/kots/pending`)).status).toBe(401);
    expect((await request(app).post(`${base()}/kots/not-a-cuid/claim`).set(auth(ctx.kitchen))).status).toBe(400);
  });

  it('numbers restart each day per branch', async () => {
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const { nextTokenNumber } = await import('../src/modules/kots/kot.service.js');
    const next = await prisma.$transaction((tx) => nextTokenNumber(tx, ctx.b1, tomorrow));
    expect(next).toBe(1);
    const otherBranch = await prisma.$transaction((tx) => nextTokenNumber(tx, ctx.b2));
    expect(otherBranch).toBe(1);
  });
});
