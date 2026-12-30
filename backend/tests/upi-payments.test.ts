/**
 * UPI link payments (no gateway): restaurant UPI ID setting, payment details on
 * the guest tracking page, the guest "I have paid" claim (never marks paid),
 * staff confirmation with audit (who/when).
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
const SLUG = 'upi-link-payments-test';
const DOMAIN = '@upi-link-payments-test.restroflow.test';
const PASSWORD = 'UpiTest-2026!x';
const ctx = {} as { rid: string; b1: string; qrToken: string; dish: string; admin: string; manager: string; cashier: string; waiter: string };

async function cleanup() {
  const r = { restaurant: { slug: SLUG } };
  await prisma.payment.deleteMany({ where: r });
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

async function token(local: string, role: SystemRole) {
  const roleRow = await prisma.role.findUnique({ where: { systemRole: role } });
  const u = await prisma.user.create({ data: { email: `${local}${DOMAIN}`, name: `UPI ${local}`, passwordHash: await hashPassword(PASSWORD) } });
  await prisma.restaurantUser.create({ data: { userId: u.id, restaurantId: ctx.rid } });
  await prisma.branchStaffAssignment.create({ data: { userId: u.id, branchId: ctx.b1, roleId: roleRow!.id } });
  const res = await request(app).post('/api/auth/login').send({ email: `${local}${DOMAIN}`, password: PASSWORD });
  const c = (res.headers['set-cookie'] as unknown as string[]).find((x) => x.startsWith('access_token='))!;
  return c.split(';')[0]!.substring('access_token='.length);
}

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const base = () => `/api/restaurants/${ctx.rid}`;

async function placeOrder() {
  const res = await request(app).post('/api/public/orders').send({
    qrToken: ctx.qrToken,
    submissionToken: randomUUID(),
    branchId: ctx.b1,
    orderType: 'DINE_IN',
    items: [{ menuItemId: ctx.dish, quantity: 2 }],
    customer: { name: 'UPI Guest', phone: '+919833333333' },
  });
  expect(res.status).toBe(201);
  return { orderId: res.body.data.order.orderId as string, tracking: res.body.data.trackingToken as string };
}
const track = (t: string) => request(app).get(`/api/public/orders/track/${t}`);
const claim = (t: string) => request(app).post(`/api/public/orders/track/${t}/upi-paid`);

describe('UPI link payments', () => {
  beforeAll(async () => {
    await cleanup();
    ctx.rid = (await prisma.restaurant.create({ data: { name: 'UPI Test Hotel', slug: SLUG } })).id;
    ctx.b1 = (await prisma.branch.create({ data: { restaurantId: ctx.rid, name: 'Main' } })).id;
    const cat = await prisma.menuCategory.create({ data: { restaurantId: ctx.rid, name: 'Mains' } });
    ctx.dish = (await prisma.menuItem.create({ data: { restaurantId: ctx.rid, categoryId: cat.id, name: 'Dal Makhani', priceInSmallestUnit: 21000 } })).id;
    ctx.admin = await token('admin', 'RESTAURANT_ADMIN');
    ctx.manager = await token('manager', 'MANAGER');
    ctx.cashier = await token('cashier', 'CASHIER');
    ctx.waiter = await token('waiter', 'WAITER');
    const table = await request(app).post(`${base()}/branches/${ctx.b1}/tables`).set(auth(ctx.admin)).send({ label: 'U1', capacity: 2 });
    ctx.qrToken = table.body.data.qrCode?.token;
    if (!ctx.qrToken) {
      const qr = await request(app).post(`${base()}/branches/${ctx.b1}/tables/${table.body.data.id}/qr-codes/regenerate`).set(auth(ctx.admin));
      ctx.qrToken = qr.body.data.qrCode?.token ?? qr.body.data.token;
    }
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it('without a UPI ID the guest sees no UPI option and cannot claim', async () => {
    const { tracking } = await placeOrder();
    const t = await track(tracking);
    expect(t.body.data).toMatchObject({ paymentStatus: 'PENDING', upi: null, upiClaimedAt: null });
    expect((await claim(tracking)).status).toBe(400);
  });

  it('only the admin can set the UPI ID, and it is validated', async () => {
    expect((await request(app).patch(base()).set(auth(ctx.manager)).send({ upiId: 'hotel@ybl' })).status).toBe(403);
    for (const bad of ['not-a-upi', 'a@', '@ybl', 'hotel@ybl&am=1', 'hotel @ybl', 'x'.repeat(120) + '@ybl']) {
      const res = await request(app).patch(base()).set(auth(ctx.admin)).send({ upiId: bad });
      expect(res.status, bad).toBe(400);
    }
    expect((await request(app).patch(base()).set(auth(ctx.admin)).send({ upiPayeeName: 'Bad<script>' })).status).toBe(400);
    const ok = await request(app).patch(base()).set(auth(ctx.admin)).send({ upiId: '  MyHotel.Pay@YBL ', upiPayeeName: "Hotel Raj's & Sons" });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ upiId: 'myhotel.pay@ybl', upiPayeeName: "Hotel Raj's & Sons" });
  });

  it('guest sees where to pay; "I have paid" only flags the order for staff', async () => {
    const { orderId, tracking } = await placeOrder();
    const before = (await track(tracking)).body.data;
    expect(before).toMatchObject({ paymentStatus: 'PENDING', upiClaimedAt: null, upi: { payeeAddress: 'myhotel.pay@ybl', payeeName: "Hotel Raj's & Sons" } });
    expect(before.totalInSmallestUnit).toBe(42000);

    const since = new Date(Date.now() - 500).toISOString();
    const first = await claim(tracking);
    expect(first.status).toBe(200);
    expect(first.body.data.paymentStatus).toBe('PENDING'); // never marked paid by the guest
    expect(first.body.data.upiClaimedAt).toBeTruthy();
    const again = await claim(tracking);
    expect(again.body.data.upiClaimedAt).toBe(first.body.data.upiClaimedAt); // double tap: first claim kept

    // Staff screens learn about the claim live
    const feed = await request(app).get(`${base()}/orders/feed?since=${encodeURIComponent(since)}`).set(auth(ctx.waiter));
    expect(feed.body.data.orders.find((o: { id: string }) => o.id === orderId)?.upiClaimedAt).toBeTruthy();
    const detail = await request(app).get(`${base()}/orders/${orderId}`).set(auth(ctx.cashier));
    expect(detail.body.data).toMatchObject({ paymentStatus: 'PENDING', payment: null });
    expect(detail.body.data.upiClaimedAt).toBeTruthy();

    // Waiter cannot confirm payments; cashier can, and it is recorded who did it
    expect((await request(app).post(`${base()}/orders/${orderId}/payment`).set(auth(ctx.waiter)).send({ method: 'UPI' })).status).toBe(403);
    const paid = await request(app).post(`${base()}/orders/${orderId}/payment`).set(auth(ctx.cashier)).send({ method: 'UPI' });
    expect(paid.status).toBe(200);
    expect(paid.body.data.paymentStatus).toBe('PAID');
    expect(paid.body.data.payment).toMatchObject({ method: 'UPI', confirmedBy: 'UPI cashier' });
    const row = await prisma.payment.findFirst({ where: { orderId } });
    expect(row).toMatchObject({ method: 'UPI', status: 'PAID', amountInSmallestUnit: 42000 });
    expect(row!.recordedById).toBeTruthy();
    expect(row!.transactionId).toMatch(/^customer-claimed:/);

    // Guest now sees PAID; claiming again is refused
    expect((await track(tracking)).body.data.paymentStatus).toBe('PAID');
    expect((await claim(tracking)).status).toBe(409);
  });

  it('refuses claims on cancelled orders and unknown tracking tokens', async () => {
    const { orderId, tracking } = await placeOrder();
    await request(app).post(`${base()}/orders/${orderId}/reject`).set(auth(ctx.manager)).send({ reason: 'Closed' });
    expect((await claim(tracking)).status).toBe(400);
    expect((await claim('no-such-token')).status).toBe(404);
  });

  it('admin can turn UPI pay off again', async () => {
    const res = await request(app).patch(base()).set(auth(ctx.admin)).send({ upiId: '' });
    expect(res.status).toBe(200);
    expect(res.body.data.upiId).toBeNull();
  });
});
