/**
 * Zomato/Swiggy orders typed in by staff at the POS: platform order ID,
 * no table, optional customer, prepaid-on-platform payment, optional platform
 * bill amount, duplicate protection, KOT, and Sales by channel.
 * Runs only against the disposable test database (TEST_DATABASE_URL).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { randomUUID } from 'crypto';
import { SystemRole } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from './setup.js';
import { hashPassword } from '../src/utils/password.js';

const app = createApp();
const SLUG = 'aggregator-orders-test';
const DOMAIN = '@aggregator-orders-test.restroflow.test';
const PASSWORD = 'AggTest-2026!x';
const ctx = {} as { rid: string; b1: string; table: string; dish: string; cashier: string; waiter: string; kitchen: string; admin: string };

async function cleanup() {
  const r = { restaurant: { slug: SLUG } };
  await prisma.payment.deleteMany({ where: r });
  await prisma.order.deleteMany({ where: r });
  await prisma.customer.deleteMany({ where: r });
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

async function token(local: string, role: SystemRole) {
  const roleRow = await prisma.role.findUnique({ where: { systemRole: role } });
  const u = await prisma.user.create({ data: { email: `${local}${DOMAIN}`, name: `Agg ${local}`, passwordHash: await hashPassword(PASSWORD) } });
  await prisma.restaurantUser.create({ data: { userId: u.id, restaurantId: ctx.rid } });
  await prisma.branchStaffAssignment.create({ data: { userId: u.id, branchId: ctx.b1, roleId: roleRow!.id } });
  const res = await request(app).post('/api/auth/login').send({ email: `${local}${DOMAIN}`, password: PASSWORD });
  const c = (res.headers['set-cookie'] as unknown as string[]).find((x) => x.startsWith('access_token='))!;
  return c.split(';')[0]!.substring('access_token='.length);
}

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const base = () => `/api/restaurants/${ctx.rid}`;
const create = (t: string, body: Record<string, unknown>) =>
  request(app).post(`${base()}/branches/${ctx.b1}/orders`).set(auth(t)).send({
    branchId: ctx.b1,
    items: [{ menuItemId: ctx.dish, quantity: 2 }],
    customer: {},
    submissionToken: randomUUID(),
    ...body,
  });

describe('Zomato / Swiggy manual entry', () => {
  beforeAll(async () => {
    await cleanup();
    ctx.rid = (await prisma.restaurant.create({ data: { name: 'Agg Test Hotel', slug: SLUG } })).id;
    ctx.b1 = (await prisma.branch.create({ data: { restaurantId: ctx.rid, name: 'Main' } })).id;
    ctx.table = (await prisma.diningTable.create({ data: { branchId: ctx.b1, label: 'A1' } })).id;
    const cat = await prisma.menuCategory.create({ data: { restaurantId: ctx.rid, name: 'Mains' } });
    ctx.dish = (await prisma.menuItem.create({ data: { restaurantId: ctx.rid, categoryId: cat.id, name: 'Paneer Butter Masala', priceInSmallestUnit: 25000 } })).id;
    ctx.cashier = await token('cashier', 'CASHIER');
    ctx.waiter = await token('waiter', 'WAITER');
    ctx.kitchen = await token('kitchen', 'KITCHEN_STAFF');
    ctx.admin = await token('admin', 'RESTAURANT_ADMIN');
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it('a prepaid Zomato order needs no customer details, prints a KOT and is recorded as paid on the platform', async () => {
    const res = await create(ctx.cashier, { source: 'ZOMATO', externalOrderId: ' 7012345678 ', orderType: 'DELIVERY', specialInstructions: 'Extra spoons' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      source: 'ZOMATO',
      externalOrderId: '7012345678',
      orderType: 'DELIVERY',
      status: 'ACCEPTED',
      paymentStatus: 'PAID',
      customerName: 'Zomato customer',
      totalInSmallestUnit: 50000,
      tokenNumber: 1,
      kot: { kotNumber: 1 },
    });
    const payment = await prisma.payment.findFirst({ where: { orderId: res.body.data.id } });
    expect(payment).toMatchObject({ method: 'PLATFORM', status: 'PAID', amountInSmallestUnit: 50000, transactionId: 'ZOMATO:7012345678' });
    expect(payment!.recordedById).toBeTruthy();

    // Kitchen slip data carries the platform and its order number
    const pending = await request(app).get(`${base()}/kots/pending`).set(auth(ctx.kitchen));
    expect(pending.body.data.kots[0].order).toMatchObject({ source: 'ZOMATO', externalOrderId: '7012345678', orderType: 'DELIVERY', tableLabel: null });
  });

  it('the same Zomato order number cannot be entered twice (Swiggy may reuse it)', async () => {
    const dup = await create(ctx.cashier, { source: 'ZOMATO', externalOrderId: '7012345678', orderType: 'DELIVERY' });
    expect(dup.status).toBe(409);
    expect(dup.body.error?.message ?? dup.body.message).toMatch(/already been entered/);
    const swiggy = await create(ctx.cashier, { source: 'SWIGGY', externalOrderId: '7012345678', orderType: 'TAKEAWAY', paidOnPlatform: false, customer: { name: 'Ravi' } });
    expect(swiggy.status).toBe(201);
    expect(swiggy.body.data).toMatchObject({ source: 'SWIGGY', orderType: 'TAKEAWAY', paymentStatus: 'PENDING', customerName: 'Ravi' });
    expect(await prisma.payment.count({ where: { orderId: swiggy.body.data.id } })).toBe(0);
  });

  it('uses the platform bill amount when given, and validates aggregator orders', async () => {
    const res = await create(ctx.waiter, { source: 'SWIGGY', externalOrderId: 'SW-99812', orderType: 'DELIVERY', platformTotalInSmallestUnit: 45500 });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ subtotalInSmallestUnit: 50000, discountInSmallestUnit: 4500, totalInSmallestUnit: 45500, paymentStatus: 'PAID' });

    const bad = async (body: Record<string, unknown>, field: string) => {
      const r = await create(ctx.cashier, body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(JSON.stringify(r.body)).toContain(field);
    };
    await bad({ source: 'ZOMATO', orderType: 'DELIVERY' }, 'externalOrderId');
    await bad({ source: 'ZOMATO', externalOrderId: 'Z1001', orderType: 'DINE_IN' }, 'orderType');
    await bad({ source: 'SWIGGY', externalOrderId: 'S1001', orderType: 'TAKEAWAY', tableId: ctx.table }, 'tableId');
    await bad({ source: 'ZOMATO', externalOrderId: 'Z1002<script>', orderType: 'DELIVERY' }, 'externalOrderId');
    await bad({ source: 'ZOMATO', externalOrderId: 'Z1003', orderType: 'DELIVERY', platformTotalInSmallestUnit: 50 }, 'platformTotalInSmallestUnit');
    await bad({ source: 'UBER', externalOrderId: 'U1', orderType: 'DELIVERY' }, 'source');
    // Counter orders still need a customer name and phone, and cannot set a platform amount
    await bad({ source: 'POS', orderType: 'TAKEAWAY', customer: { name: 'Asha' } }, 'phone');
    await bad({ source: 'POS', orderType: 'TAKEAWAY', customer: { name: 'Asha', phone: '+919811100000' }, platformTotalInSmallestUnit: 1000 }, 'platformTotalInSmallestUnit');
    // Kitchen staff cannot enter orders
    expect((await create(ctx.kitchen, { source: 'ZOMATO', externalOrderId: 'Z2001', orderType: 'DELIVERY' })).status).toBe(403);
  });

  it('a normal counter order still works as before', async () => {
    const res = await create(ctx.cashier, { orderType: 'DINE_IN', tableId: ctx.table, customer: { name: 'Asha', phone: '+919811100000' } });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ source: 'POS', externalOrderId: null, paymentStatus: 'PENDING', customerName: 'Asha' });
  });

  it('records who entered each order and shows it in the admin manual-entry log', async () => {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const log = await request(app).get(`${base()}/reports/manual-orders?tz=Asia%2FKolkata&from=${day}&to=${day}`).set(auth(ctx.admin));
    expect(log.status).toBe(200);
    const rows = log.body.data.orders as Array<Record<string, any>>;
    expect(rows).toHaveLength(3); // POS order not included
    const zomato = rows.find((r) => r.source === 'ZOMATO')!;
    expect(zomato).toMatchObject({
      externalOrderId: '7012345678',
      orderType: 'DELIVERY',
      enteredBy: { name: 'Agg cashier', email: `cashier${DOMAIN}` },
      menuValueInSmallestUnit: 50000,
      billInSmallestUnit: 50000,
      paidOnPlatform: true,
      paymentStatus: 'PAID',
      payment: { method: 'PLATFORM', amountInSmallestUnit: 50000, recordedBy: 'Agg cashier' },
      kotNumber: 1,
      specialInstructions: 'Extra spoons',
      items: [{ name: 'Paneer Butter Masala', quantity: 2, lineTotalInSmallestUnit: 50000, modifiers: [], note: null }],
    });
    expect(new Date(zomato.enteredAt).getTime()).toBeGreaterThan(Date.now() - 5 * 60_000);
    const discounted = rows.find((r) => r.externalOrderId === 'SW-99812')!;
    expect(discounted).toMatchObject({ enteredBy: { name: 'Agg waiter' }, menuValueInSmallestUnit: 50000, billInSmallestUnit: 45500, differenceInSmallestUnit: -4500 });
    const cod = rows.find((r) => r.source === 'SWIGGY' && r.orderType === 'TAKEAWAY')!;
    expect(cod).toMatchObject({ paidOnPlatform: false, paymentStatus: 'PENDING', payment: null, customerName: 'Ravi' });
    expect(log.body.data.totals).toEqual([
      { source: 'ZOMATO', orders: 1, cancelled: 0, billTotal: 50000, paidOnline: 50000, cashOnDelivery: 0, unpaid: 0 },
      { source: 'SWIGGY', orders: 2, cancelled: 0, billTotal: 95500, paidOnline: 45500, cashOnDelivery: 0, unpaid: 50000 },
    ]);

    // Filter by platform; order detail shows who entered it
    const onlySwiggy = await request(app).get(`${base()}/reports/manual-orders?tz=Asia%2FKolkata&from=${day}&to=${day}&source=SWIGGY`).set(auth(ctx.admin));
    expect(onlySwiggy.body.data.orders.every((r: { source: string }) => r.source === 'SWIGGY')).toBe(true);
    const detail = await request(app).get(`${base()}/orders/${zomato.id}`).set(auth(ctx.admin));
    expect(detail.body.data.createdBy).toMatchObject({ name: 'Agg cashier' });

    // Staff without REPORT:READ cannot open the log
    expect((await request(app).get(`${base()}/reports/manual-orders?tz=Asia%2FKolkata&from=${day}&to=${day}`).set(auth(ctx.cashier))).status).toBe(403);
    expect((await request(app).get(`${base()}/reports/manual-orders?tz=Asia%2FKolkata&from=${day}&to=${day}&source=UBER`).set(auth(ctx.admin))).status).toBe(400);
  });

  it('lists every order with items and payment for the Excel export', async () => {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const res = await request(app).get(`${base()}/reports/orders?tz=Asia%2FKolkata&from=${day}&to=${day}`).set(auth(ctx.admin));
    expect(res.status).toBe(200);
    expect(res.body.data.truncated).toBe(false);
    const orders = res.body.data.orders as Array<Record<string, any>>;
    expect(orders).toHaveLength(4);
    expect(orders.map((o) => o.source)).toEqual(['ZOMATO', 'SWIGGY', 'SWIGGY', 'POS']); // oldest first
    expect(orders[0]).toMatchObject({ externalOrderId: '7012345678', enteredBy: 'Agg cashier', total: 50000, itemCount: 2, paymentStatus: 'PAID', paymentMethod: 'PLATFORM', paymentConfirmedBy: 'Agg cashier', items: [{ name: 'Paneer Butter Masala', quantity: 2, unitPrice: 25000, lineTotal: 50000, modifiers: [] }] });
    expect(orders[3]).toMatchObject({ source: 'POS', tableLabel: 'A1', customerName: 'Asha', paymentStatus: 'PENDING', paymentMethod: null });
    expect((await request(app).get(`${base()}/reports/orders?tz=Asia%2FKolkata&from=${day}&to=${day}`).set(auth(ctx.cashier))).status).toBe(403);
    expect((await request(app).get(`${base()}/reports/orders?tz=Asia%2FKolkata&from=${day}`).set(auth(ctx.admin))).status).toBe(400);
  });

  it('Sales shows Zomato and Swiggy as channels and counts platform payments as online', async () => {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const res = await request(app).get(`${base()}/reports/sales?tz=Asia%2FKolkata&from=${day}&to=${day}`).set(auth(ctx.admin));
    expect(res.status).toBe(200);
    const bySource = Object.fromEntries(res.body.data.bySource.map((s: { source: string; orders: number; sales: number }) => [s.source, s]));
    expect(bySource.ZOMATO).toMatchObject({ orders: 1, sales: 50000 });
    expect(bySource.SWIGGY).toMatchObject({ orders: 2, sales: 95500 });
    expect(bySource.POS).toMatchObject({ orders: 1, sales: 50000 });
    expect(res.body.data.collected).toMatchObject({ cash: 0, online: 95500 }); // Zomato 500 + Swiggy 455 prepaid; COD and POS unpaid
  });
});
