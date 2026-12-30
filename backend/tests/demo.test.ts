/**
 * Recruiter demo: one-click logins, seeded history, live orders, locked
 * settings, nightly reset. Runs only against the disposable test database.
 */

import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from './setup.js';
import { hashPassword } from '../src/utils/password.js';
import { sentMail } from '../src/services/mail.service.js';
import { wipeDemo } from '../src/modules/demo/demo.seed.js';
import { DEMO_MENU, DEMO_STAFF, DEMO_TABLES } from '../src/modules/demo/demo.data.js';

const app = createApp();
const OWNER = 'demo-test-owner@demo-test.restroflow.test';
const OWNER_PW = 'Demo-Test-Owner-2027!';
const CRON = 'cron-secret-for-tests-0123456789';

const cookieValue = (res: request.Response, name: string) =>
  ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []).find((c) => c.startsWith(`${name}=`))?.split(';')[0]!.slice(name.length + 1) ?? null;
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

async function demoLogin(role: string) {
  const res = await request(app).post('/api/demo/login').send({ role });
  return { res, token: cookieValue(res, 'access_token') };
}

async function demoRestaurant() {
  return prisma.restaurant.findFirstOrThrow({ where: { isDemo: true }, include: { branches: true } });
}

async function cleanup() {
  await prisma.$transaction((tx) => wipeDemo(tx), { timeout: 60_000 });
  await prisma.authSession.deleteMany({ where: { user: { email: OWNER } } });
  await prisma.user.deleteMany({ where: { email: OWNER } });
}

beforeAll(async () => {
  await cleanup();
  await prisma.user.create({ data: { email: OWNER, name: 'Demo Test Owner', passwordHash: await hashPassword(OWNER_PW), isPlatformAdmin: true, passwordSetAt: new Date() } });
});

afterAll(async () => {
  await cleanup();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('demo switched off', () => {
  it('reports disabled and refuses demo sign-in', async () => {
    vi.stubEnv('DEMO_ENABLED', '');
    expect((await request(app).get('/api/demo/info')).body.data.enabled).toBe(false);
    expect((await request(app).post('/api/demo/login').send({ role: 'admin' })).status).toBe(404);
    expect(await prisma.restaurant.count({ where: { isDemo: true } })).toBe(0);
  });
});

describe('demo switched on', () => {
  const tokens: Record<string, string> = {};
  beforeEach(() => {
    vi.stubEnv('DEMO_ENABLED', 'true');
  });

  it('first sign-in builds the demo restaurant with a month of history', async () => {
    vi.stubEnv('DEMO_ENABLED', 'true');
    expect((await request(app).get('/api/demo/info')).body.data.enabled).toBe(true);
    const { res, token } = await demoLogin('admin');
    expect(res.status).toBe(200);
    expect(token).toBeTruthy();
    tokens.admin = token!;
    expect(res.body.data.user.portals).toEqual(['admin']);
    expect(res.body.data.user.restaurants[0]).toMatchObject({ restaurantName: 'Spice Route Kitchen', isDemo: true });

    const demo = await demoRestaurant();
    const dishes = DEMO_MENU.reduce((s, c) => s + c.dishes.length, 0);
    expect(await prisma.menuItem.count({ where: { restaurantId: demo.id } })).toBe(dishes);
    expect(await prisma.diningTable.count({ where: { branch: { restaurantId: demo.id } } })).toBe(DEMO_TABLES.length);
    expect(await prisma.qRCode.count({ where: { restaurantId: demo.id, isActive: true } })).toBe(DEMO_TABLES.length);
    expect(await prisma.restaurantUser.count({ where: { restaurantId: demo.id } })).toBe(DEMO_STAFF.length);
    const orders = await prisma.order.count({ where: { restaurantId: demo.id } });
    expect(orders).toBeGreaterThan(300);
    const days = await prisma.$queryRaw<Array<{ n: bigint }>>`SELECT COUNT(DISTINCT date_trunc('day', "createdAt"))::bigint AS n FROM "Order" WHERE "restaurantId" = ${demo.id}`;
    expect(Number(days[0]!.n)).toBeGreaterThanOrEqual(29);
  });

  it('seeded orders are consistent: paid completed orders, priced items, printed KOTs', async () => {
    const demo = await demoRestaurant();
    const completed = await prisma.order.findMany({
      where: { restaurantId: demo.id, status: 'COMPLETED' },
      select: { totalInSmallestUnit: true, subtotalInSmallestUnit: true, paymentStatus: true, payments: { select: { amountInSmallestUnit: true, status: true } }, orderItems: { select: { lineSubtotalInSmallestUnit: true } }, kot: { select: { printedAt: true } } },
    });
    expect(completed.length).toBeGreaterThan(250);
    for (const o of completed) {
      expect(o.paymentStatus).toBe('PAID');
      expect(o.payments.filter((p) => p.status === 'PAID').reduce((s, p) => s + p.amountInSmallestUnit, 0)).toBe(o.totalInSmallestUnit);
      expect(o.orderItems.reduce((s, i) => s + i.lineSubtotalInSmallestUnit, 0)).toBe(o.subtotalInSmallestUnit);
      expect(o.kot?.printedAt).toBeTruthy();
    }
    const sources = await prisma.order.groupBy({ by: ['source'], where: { restaurantId: demo.id }, _count: true });
    expect(sources.map((s) => s.source).sort()).toEqual(['POS', 'QR', 'SWIGGY', 'ZOMATO']);
    // Nothing is waiting in the kitchen print queue (no surprise print dialogs).
    const pending = await request(app).get(`/api/restaurants/${demo.id}/kots/pending`).set(auth(tokens.admin!));
    expect(pending.status).toBe(200);
    expect(pending.body.data.kots).toHaveLength(0);
  });

  it('adds live orders once and the dashboard and Sales reports have data', async () => {
    const demo = await demoRestaurant();
    const open = () => prisma.order.count({ where: { restaurantId: demo.id, status: { in: ['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED'] } } });
    expect(await open()).toBe(5);
    const statuses = (await prisma.order.findMany({ where: { restaurantId: demo.id, status: { in: ['NEW', 'ACCEPTED', 'PREPARING', 'READY', 'SERVED'] } }, select: { status: true } })).map((o) => o.status).sort();
    expect(statuses).toEqual(['ACCEPTED', 'NEW', 'PREPARING', 'READY', 'SERVED']);
    await demoLogin('admin');
    expect(await open()).toBe(5);

    const day = (offset: number) => new Date(Date.now() + 330 * 60_000 - offset * 86_400_000).toISOString().slice(0, 10);
    const sales = await request(app).get(`/api/restaurants/${demo.id}/reports/sales?tz=Asia%2FKolkata&from=${day(7)}&to=${day(0)}`).set(auth(tokens.admin!));
    expect(sales.status).toBe(200);
    expect(sales.body.data.summary.totalSales).toBeGreaterThan(0);
    expect(sales.body.data.summary.orders).toBeGreaterThan(60);
    expect(sales.body.data.items.length).toBeGreaterThan(10);
    expect(sales.body.data.collected.online).toBeGreaterThan(0);
  });

  it('every staff role gets a one-click login to the staff portal', async () => {
    for (const role of ['manager', 'cashier', 'waiter', 'kitchen']) {
      const { res, token } = await demoLogin(role);
      expect(res.status).toBe(200);
      expect(res.body.data.user.portals).toEqual(['staff']);
      tokens[role] = token!;
    }
    expect((await request(app).post('/api/demo/login').send({ role: 'owner' })).status).toBe(400);
  });

  it('staff can run the floor: QR guest order, accept, kitchen, serve, pay', async () => {
    const guest = await request(app).post('/api/demo/guest');
    expect(guest.status).toBe(200);
    const qrToken = String(guest.body.data.path).replace('/qr/', '');
    const resolved = await request(app).get(`/api/public/qr/${qrToken}`);
    expect(resolved.status).toBe(200);
    const demo = await demoRestaurant();
    const dish = await prisma.menuItem.findFirstOrThrow({ where: { restaurantId: demo.id, name: 'Butter Chicken' } });
    const placed = await request(app).post('/api/public/orders').send({
      qrToken,
      submissionToken: randomUUID(),
      branchId: demo.branches[0]!.id,
      orderType: 'DINE_IN',
      items: [{ menuItemId: dish.id, quantity: 1 }],
      customer: { name: 'Recruiter', phone: '+919811100000' },
    });
    expect(placed.status).toBe(201);
    const orderId = placed.body.data.order.orderId;
    expect(placed.body.data.order.status).toBe('NEW');
    expect(placed.body.data.order.tokenNumber).toBeGreaterThan(0);
    const base = `/api/restaurants/${demo.id}/orders/${orderId}`;
    expect((await request(app).post(`${base}/accept`).set(auth(tokens.waiter!))).status).toBe(200);
    for (const status of ['PREPARING', 'READY']) {
      expect((await request(app).patch(`${base}/status`).set(auth(tokens.kitchen!)).send({ status })).status).toBe(200);
    }
    expect((await request(app).patch(`${base}/status`).set(auth(tokens.waiter!)).send({ status: 'SERVED' })).status).toBe(200);
    expect((await request(app).post(`${base}/payment`).set(auth(tokens.cashier!)).send({ method: 'UPI' })).status).toBe(200);
  });

  it('locks settings that are shared by every visitor or cost money', async () => {
    const demo = await demoRestaurant();
    const base = `/api/restaurants/${demo.id}`;
    const t = auth(tokens.admin!);
    const staff = await request(app).post(`${base}/staff`).set(t).send({ name: 'X', email: 'x@example.com', password: 'Abcdef-12345', role: 'WAITER', branchId: demo.branches[0]!.id });
    expect(staff.status).toBe(403);
    expect(staff.body.error.message).toMatch(/live demo/);
    expect((await request(app).get(`${base}/staff`).set(t)).status).toBe(200);
    expect((await request(app).patch(`${base}`).set(t).send({ name: 'Hacked', upiId: 'someone@upi' })).status).toBe(403);
    const mode = await request(app).patch(`${base}`).set(t).send({ orderAcceptanceMode: 'AUTO_ACCEPT' });
    expect(mode.status).toBe(200);
    expect(mode.body.data.isDemo).toBe(true);
    expect((await request(app).post(`${base}/branches`).set(t).send({ name: 'Second' })).status).toBe(403);
    expect((await request(app).get(`${base}/branches`).set(t)).status).toBe(200);
    const importStatus = await request(app).get(`${base}/menu-import/status`).set(t);
    expect(importStatus.status).toBe(403);
    expect(importStatus.body.error.message).toMatch(/paid AI service/);
    // Normal admin work still works: add a dish.
    const category = await prisma.menuCategory.findFirstOrThrow({ where: { restaurantId: demo.id } });
    const dish = await request(app).post(`${base}/items`).set(t).send({ categoryId: category.id, name: 'Recruiter Special', priceInSmallestUnit: 19900 });
    expect(dish.status).toBe(201);
  });

  it('never emails demo accounts', async () => {
    sentMail.length = 0;
    expect((await request(app).post('/api/auth/forgot-password').send({ email: 'demo.admin@example.com' })).status).toBe(200);
    expect(sentMail).toHaveLength(0);
  });

  it('the owner page hides the demo from the client list and can reset it', async () => {
    const login = await request(app).post('/api/auth/login').send({ email: OWNER, password: OWNER_PW });
    const owner = cookieValue(login, 'access_token')!;
    const list = await request(app).get('/api/platform/restaurants').set(auth(owner));
    expect(list.status).toBe(200);
    expect(list.body.data.restaurants.some((r: { slug: string }) => r.slug === 'demo-spice-route')).toBe(false);
    expect(list.body.data.demo).toMatchObject({ enabled: true, exists: true, restaurantName: 'Spice Route Kitchen' });
    const before = (await demoRestaurant()).id;
    const reset = await request(app).post('/api/platform/demo/reset').set(auth(owner));
    expect(reset.status).toBe(200);
    expect(reset.body.data.orders).toBeGreaterThan(300);
    expect((await demoRestaurant()).id).not.toBe(before);
    expect(await prisma.menuItem.count({ where: { name: 'Recruiter Special' } })).toBe(0);
    // Demo visitors were signed out by the reset.
    expect((await request(app).get('/api/auth/me').set(auth(tokens.admin!))).status).toBe(401);
  });

  it('nightly reset needs the cron secret', async () => {
    vi.stubEnv('DEMO_ENABLED', 'true');
    expect((await request(app).get('/api/demo/reset')).status).toBe(401);
    vi.stubEnv('CRON_SECRET', CRON);
    expect((await request(app).get('/api/demo/reset').set('Authorization', 'Bearer wrong-secret-0123456789xx')).status).toBe(401);
    const before = (await demoRestaurant()).id;
    const ok = await request(app).get('/api/demo/reset').set('Authorization', `Bearer ${CRON}`);
    expect(ok.status).toBe(200);
    expect(ok.body.data.orders).toBeGreaterThan(300);
    const after = await prisma.restaurant.findMany({ where: { isDemo: true } });
    expect(after).toHaveLength(1);
    expect(after[0]!.id).not.toBe(before);
    expect(await prisma.user.count({ where: { email: { in: DEMO_STAFF.map((s) => s.email) } } })).toBe(DEMO_STAFF.length);
  });
});
