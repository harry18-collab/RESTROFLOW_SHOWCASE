/**
 * Staff Management Tests
 * Restaurant-Admin-created staff accounts, scoped RBAC, portal separation,
 * branch isolation on orders/branches, deactivation and password reset.
 *
 * Runs only against the disposable test database (TEST_DATABASE_URL).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { SystemRole } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from './setup.js';
import { hashPassword } from '../src/utils/password.js';

const app = createApp();

const DOMAIN = '@staff-test.restroflow.test';
const SLUG_A = 'staff-test-restaurant-a';
const SLUG_B = 'staff-test-restaurant-b';
const ADMIN_PASSWORD = 'AdminPass-2026!x';
const STAFF_PASSWORD = 'Kitchen#Strong42';

const email = (local: string) => `${local}${DOMAIN}`;

interface Ctx {
  restaurantA: string;
  restaurantB: string;
  branchA1: string;
  branchA2: string;
  branchA3Inactive: string;
  branchB1: string;
  adminAId: string;
  adminBId: string;
  otherAdminAId: string;
  dualUserId: string;
  adminAToken: string;
  adminBToken: string;
}
const ctx = {} as Ctx;

async function cleanup(): Promise<void> {
  const slugs = [SLUG_A, SLUG_B];
  await prisma.orderStatusHistory.deleteMany({ where: { order: { restaurant: { slug: { in: slugs } } } } });
  await prisma.order.deleteMany({ where: { restaurant: { slug: { in: slugs } } } });
  await prisma.auditLog.deleteMany({ where: { restaurant: { slug: { in: slugs } } } });
  await prisma.authSession.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.branchStaffAssignment.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.restaurantUser.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.branch.deleteMany({ where: { restaurant: { slug: { in: slugs } } } });
  await prisma.restaurant.deleteMany({ where: { slug: { in: slugs } } });
}

async function roleId(systemRole: SystemRole): Promise<string> {
  const role = await prisma.role.findUnique({ where: { systemRole } });
  if (!role) throw new Error(`Role ${systemRole} missing; seed RBAC first`);
  return role.id;
}

async function seedUser(
  local: string,
  assignments: Array<{ restaurantId: string; branchId: string; role: SystemRole }>
): Promise<string> {
  const user = await prisma.user.create({
    data: { email: email(local), name: local, passwordHash: await hashPassword(ADMIN_PASSWORD) },
  });
  for (const rid of [...new Set(assignments.map((a) => a.restaurantId))]) {
    await prisma.restaurantUser.create({ data: { userId: user.id, restaurantId: rid } });
  }
  for (const a of assignments) {
    await prisma.branchStaffAssignment.create({
      data: { userId: user.id, branchId: a.branchId, roleId: await roleId(a.role) },
    });
  }
  return user.id;
}

function cookiesOf(res: request.Response): string[] {
  return (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
}

function accessTokenOf(res: request.Response): string {
  const c = cookiesOf(res).find((x) => x.startsWith('access_token='));
  if (!c) throw new Error(`No access token (status ${res.status}): ${JSON.stringify(res.body)}`);
  return c.split(';')[0]!.substring('access_token='.length);
}

function refreshCookieOf(res: request.Response): string {
  const c = cookiesOf(res).find((x) => x.startsWith('refresh_token='));
  if (!c) throw new Error('No refresh token cookie');
  return c.split(';')[0]!;
}

async function login(userEmail: string, password: string) {
  return request(app).post('/api/auth/login').send({ email: userEmail, password });
}

async function createOrder(branchId: string, restaurantId: string): Promise<string> {
  const order = await prisma.order.create({
    data: {
      restaurantId,
      branchId,
      source: 'POS',
      customerName: 'Isolation Test',
      customerPhone: '+919876500000',
      subtotalInSmallestUnit: 1000,
      totalInSmallestUnit: 1000,
    },
  });
  return order.id;
}

const staffUrl = (rid: string) => `/api/restaurants/${rid}/staff`;

describe('Staff Management', () => {
  beforeAll(async () => {
    await cleanup();

    const a = await prisma.restaurant.create({ data: { name: 'Staff Test A', slug: SLUG_A } });
    const b = await prisma.restaurant.create({ data: { name: 'Staff Test B', slug: SLUG_B } });
    ctx.restaurantA = a.id;
    ctx.restaurantB = b.id;
    ctx.branchA1 = (await prisma.branch.create({ data: { restaurantId: a.id, name: 'A1' } })).id;
    ctx.branchA2 = (await prisma.branch.create({ data: { restaurantId: a.id, name: 'A2' } })).id;
    ctx.branchA3Inactive = (
      await prisma.branch.create({ data: { restaurantId: a.id, name: 'A3', isActive: false } })
    ).id;
    ctx.branchB1 = (await prisma.branch.create({ data: { restaurantId: b.id, name: 'B1' } })).id;

    ctx.adminAId = await seedUser('admin-a', [
      { restaurantId: a.id, branchId: ctx.branchA1, role: 'RESTAURANT_ADMIN' },
    ]);
    ctx.adminBId = await seedUser('admin-b', [
      { restaurantId: b.id, branchId: ctx.branchB1, role: 'RESTAURANT_ADMIN' },
    ]);
    ctx.otherAdminAId = await seedUser('admin-a2', [
      { restaurantId: a.id, branchId: ctx.branchA2, role: 'RESTAURANT_ADMIN' },
    ]);
    // Kitchen staff in A but manager in B: roles must never leak across restaurants.
    ctx.dualUserId = await seedUser('dual', [
      { restaurantId: a.id, branchId: ctx.branchA1, role: 'KITCHEN_STAFF' },
      { restaurantId: b.id, branchId: ctx.branchB1, role: 'MANAGER' },
    ]);

    ctx.adminAToken = accessTokenOf(await login(email('admin-a'), ADMIN_PASSWORD));
    ctx.adminBToken = accessTokenOf(await login(email('admin-b'), ADMIN_PASSWORD));
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  // --------------------------------------------------------------------------
  describe('Create staff', () => {
    it('creates User + RestaurantUser + assignment with an Argon2id hash and audit log', async () => {
      const res = await request(app)
        .post(staffUrl(ctx.restaurantA))
        .set('Authorization', `Bearer ${ctx.adminAToken}`)
        .send({
          name: 'Casey Cashier',
          email: '  Cashier' + DOMAIN.toUpperCase() + ' ',
          password: STAFF_PASSWORD,
          role: 'CASHIER',
          branchId: ctx.branchA1,
        });

      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        name: 'Casey Cashier',
        email: email('cashier'),
        role: 'CASHIER',
        branchId: ctx.branchA1,
        isActive: true,
        isAdmin: false,
      });
      expect(JSON.stringify(res.body)).not.toContain('passwordHash');
      expect(JSON.stringify(res.body)).not.toContain(STAFF_PASSWORD);

      const user = await prisma.user.findUnique({
        where: { email: email('cashier') },
        include: { restaurantUsers: true, staffAssignments: { include: { role: true } } },
      });
      expect(user?.passwordHash.startsWith('$argon2id$')).toBe(true);
      expect(user?.restaurantUsers.map((m) => m.restaurantId)).toEqual([ctx.restaurantA]);
      expect(user?.staffAssignments).toHaveLength(1);
      expect(user?.staffAssignments[0]?.role.systemRole).toBe('CASHIER');

      const audit = await prisma.auditLog.findFirst({
        where: { resource: 'STAFF', resourceId: user!.id, action: 'CREATE' },
      });
      expect(audit?.userId).toBe(ctx.adminAId);
      expect(audit?.changes ?? '').not.toContain(STAFF_PASSWORD);
    });

    it('creates a manager for later checks', async () => {
      const res = await request(app)
        .post(staffUrl(ctx.restaurantA))
        .set('Authorization', `Bearer ${ctx.adminAToken}`)
        .send({ name: 'Mia Manager', email: email('manager'), password: STAFF_PASSWORD, role: 'MANAGER', branchId: ctx.branchA1 });
      expect(res.status).toBe(201);
    });

    it('returns 409 for an existing email and never overwrites its password', async () => {
      const before = await prisma.user.findUnique({ where: { email: email('admin-b') } });
      const res = await request(app)
        .post(staffUrl(ctx.restaurantA))
        .set('Authorization', `Bearer ${ctx.adminAToken}`)
        .send({ name: 'Hijack', email: email('ADMIN-B'), password: STAFF_PASSWORD, role: 'WAITER', branchId: ctx.branchA1 });
      expect(res.status).toBe(409);

      const after = await prisma.user.findUnique({
        where: { email: email('admin-b') },
        include: { restaurantUsers: true },
      });
      expect(after?.passwordHash).toBe(before?.passwordHash);
      expect(after?.restaurantUsers.map((m) => m.restaurantId)).toEqual([ctx.restaurantB]);
    });

    it.each([
      ['too short (7 characters)', 'Sh1!abc'],
      ['too few character classes', 'alllowercaseletters'],
      ['contains the email name', 'Weakpass-1-waiter1'],
    ])('rejects a weak password (%s)', async (_label, password) => {
      const res = await request(app)
        .post(staffUrl(ctx.restaurantA))
        .set('Authorization', `Bearer ${ctx.adminAToken}`)
        .send({ name: 'Weak', email: email('waiter1'), password, role: 'WAITER', branchId: ctx.branchA1 });
      expect(res.status).toBe(400);
      expect(await prisma.user.findUnique({ where: { email: email('waiter1') } })).toBeNull();
    });

    it('accepts an 8-character staff password', async () => {
      const res = await request(app)
        .post(staffUrl(ctx.restaurantA))
        .set('Authorization', `Bearer ${ctx.adminAToken}`)
        .send({ name: 'Eight Chars', email: email('eightchars'), password: 'Abcd123!', role: 'WAITER', branchId: ctx.branchA1 });
      expect(res.status).toBe(201);
      expect((await login(email('eightchars'), 'Abcd123!')).status).toBe(200);
    });

    it.each(['RESTAURANT_ADMIN', 'SUPER_ADMIN', 'OWNER'])('rejects assigning role %s', async (role) => {
      const res = await request(app)
        .post(staffUrl(ctx.restaurantA))
        .set('Authorization', `Bearer ${ctx.adminAToken}`)
        .send({ name: 'Esc', email: email('escalate'), password: STAFF_PASSWORD, role, branchId: ctx.branchA1 });
      expect(res.status).toBe(400);
      expect(await prisma.user.findUnique({ where: { email: email('escalate') } })).toBeNull();
    });

    it('rejects a branch from another restaurant and an inactive branch', async () => {
      for (const branchId of [ctx.branchB1, ctx.branchA3Inactive, 'does-not-exist']) {
        const res = await request(app)
          .post(staffUrl(ctx.restaurantA))
          .set('Authorization', `Bearer ${ctx.adminAToken}`)
          .send({ name: 'Bad', email: email('badbranch'), password: STAFF_PASSWORD, role: 'WAITER', branchId });
        expect(res.status).toBe(400);
      }
      expect(await prisma.user.findUnique({ where: { email: email('badbranch') } })).toBeNull();
    });
  });

  // --------------------------------------------------------------------------
  describe('Who can manage staff', () => {
    it('lists staff for the admin without password hashes', async () => {
      const res = await request(app)
        .get(staffUrl(ctx.restaurantA))
        .set('Authorization', `Bearer ${ctx.adminAToken}`);
      expect(res.status).toBe(200);
      const emails = res.body.data.map((s: { email: string }) => s.email);
      expect(emails).toEqual(expect.arrayContaining([email('cashier'), email('manager'), email('admin-a')]));
      expect(emails).not.toContain(email('admin-b'));
      const self = res.body.data.find((s: { email: string }) => s.email === email('admin-a'));
      expect(self).toMatchObject({ isSelf: true, isAdmin: true });
      expect(JSON.stringify(res.body)).not.toContain('passwordHash');
    });

    it('denies managers and cashiers (403)', async () => {
      for (const who of ['manager', 'cashier']) {
        const token = accessTokenOf(await login(email(who), STAFF_PASSWORD));
        const list = await request(app).get(staffUrl(ctx.restaurantA)).set('Authorization', `Bearer ${token}`);
        expect(list.status).toBe(403);
        const create = await request(app)
          .post(staffUrl(ctx.restaurantA))
          .set('Authorization', `Bearer ${token}`)
          .send({ name: 'X', email: email(`by-${who}`), password: STAFF_PASSWORD, role: 'WAITER', branchId: ctx.branchA1 });
        expect(create.status).toBe(403);
      }
    });

    it('denies a different restaurant admin (403 on their URL, 404 via their own URL)', async () => {
      const cashier = await prisma.user.findUnique({ where: { email: email('cashier') } });
      const list = await request(app).get(staffUrl(ctx.restaurantA)).set('Authorization', `Bearer ${ctx.adminBToken}`);
      expect(list.status).toBe(403);

      const viaOwn = await request(app)
        .post(`${staffUrl(ctx.restaurantB)}/${cashier!.id}/deactivate`)
        .set('Authorization', `Bearer ${ctx.adminBToken}`);
      expect(viaOwn.status).toBe(404);
    });

    it('blocks changing self, another admin, or a multi-restaurant account', async () => {
      const self = await request(app)
        .post(`${staffUrl(ctx.restaurantA)}/${ctx.adminAId}/deactivate`)
        .set('Authorization', `Bearer ${ctx.adminAToken}`);
      expect(self.status).toBe(403);

      const otherAdmin = await request(app)
        .post(`${staffUrl(ctx.restaurantA)}/${ctx.otherAdminAId}/reset-password`)
        .set('Authorization', `Bearer ${ctx.adminAToken}`)
        .send({ password: 'Another#Strong99' });
      expect(otherAdmin.status).toBe(403);

      const dual = await request(app)
        .patch(`${staffUrl(ctx.restaurantA)}/${ctx.dualUserId}`)
        .set('Authorization', `Bearer ${ctx.adminAToken}`)
        .send({ role: 'MANAGER' });
      expect(dual.status).toBe(403);
    });

    it('rejects promoting staff to an admin role via PATCH', async () => {
      const cashier = await prisma.user.findUnique({ where: { email: email('cashier') } });
      for (const role of ['RESTAURANT_ADMIN', 'SUPER_ADMIN']) {
        const res = await request(app)
          .patch(`${staffUrl(ctx.restaurantA)}/${cashier!.id}`)
          .set('Authorization', `Bearer ${ctx.adminAToken}`)
          .send({ role });
        expect(res.status).toBe(400);
      }
      const a = await prisma.branchStaffAssignment.findMany({ where: { userId: cashier!.id }, include: { role: true } });
      expect(a.map((x) => x.role.systemRole)).toEqual(['CASHIER']);
    });
  });

  // --------------------------------------------------------------------------
  describe('Portals and scoped permissions', () => {
    it('staff login returns portals=[staff]; admin login returns portals=[admin]', async () => {
      const staff = await login(email('cashier'), STAFF_PASSWORD);
      expect(staff.status).toBe(200);
      expect(staff.body.data.user.portals).toEqual(['staff']);

      const admin = await login(email('admin-a'), ADMIN_PASSWORD);
      expect(admin.body.data.user.portals).toEqual(['admin']);

      const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${ctx.adminAToken}`);
      expect(me.body.data.user.portals).toEqual(['admin']);
    });

    it('a role held in another restaurant does not apply here', async () => {
      const token = accessTokenOf(await login(email('dual'), ADMIN_PASSWORD));
      // Manager in B may update B's branch...
      const inB = await request(app)
        .patch(`/api/restaurants/${ctx.restaurantB}/branches/${ctx.branchB1}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ phone: '123' });
      expect(inB.status).toBe(200);
      // ...but as kitchen staff in A, not A's branch.
      const inA = await request(app)
        .patch(`/api/restaurants/${ctx.restaurantA}/branches/${ctx.branchA1}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ phone: '123' });
      expect(inA.status).toBe(403);
    });

    it('a manager role on one branch does not apply to another branch', async () => {
      const token = accessTokenOf(await login(email('manager'), STAFF_PASSWORD));
      const own = await request(app)
        .patch(`/api/restaurants/${ctx.restaurantA}/branches/${ctx.branchA1}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ phone: '555' });
      expect(own.status).toBe(200);
      const other = await request(app)
        .patch(`/api/restaurants/${ctx.restaurantA}/branches/${ctx.branchA2}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ phone: '555' });
      expect(other.status).toBe(403);
    });
  });

  // --------------------------------------------------------------------------
  describe('Branch isolation', () => {
    let orderA1: string;
    let orderA2: string;
    let cashierToken: string;

    beforeAll(async () => {
      orderA1 = await createOrder(ctx.branchA1, ctx.restaurantA);
      orderA2 = await createOrder(ctx.branchA2, ctx.restaurantA);
      cashierToken = accessTokenOf(await login(email('cashier'), STAFF_PASSWORD));
    });

    it('order list defaults to the assigned branch and rejects other branches', async () => {
      const base = `/api/restaurants/${ctx.restaurantA}/orders`;
      const list = await request(app).get(base).set('Authorization', `Bearer ${cashierToken}`);
      expect(list.status).toBe(200);
      const ids = list.body.data.map((o: { id?: string; orderId?: string }) => o.id ?? o.orderId);
      expect(ids).toContain(orderA1);
      expect(ids).not.toContain(orderA2);

      const other = await request(app)
        .get(`${base}?branchId=${ctx.branchA2}`)
        .set('Authorization', `Bearer ${cashierToken}`);
      expect(other.status).toBe(403);
    });

    it('order detail and actions outside the branch return 404', async () => {
      const base = `/api/restaurants/${ctx.restaurantA}/orders/${orderA2}`;
      const auth = { Authorization: `Bearer ${cashierToken}` };
      expect((await request(app).get(base).set(auth)).status).toBe(404);
      expect((await request(app).get(`${base}/history`).set(auth)).status).toBe(404);
      expect((await request(app).post(`${base}/accept`).set(auth)).status).toBe(404);
      expect((await request(app).post(`${base}/cancel`).set(auth).send({ reason: 'x' })).status).toBe(404);
      const unchanged = await prisma.order.findUnique({ where: { id: orderA2 } });
      expect(unchanged?.status).toBe('NEW');

      expect((await request(app).get(`/api/restaurants/${ctx.restaurantA}/orders/${orderA1}`).set(auth)).status).toBe(200);
    });

    it('order feed returns only changes after `since`, scoped to the staff branch', async () => {
      const feedUrl = `/api/restaurants/${ctx.restaurantA}/orders/feed`;
      const auth = { Authorization: `Bearer ${cashierToken}` };

      const start = await request(app).get(feedUrl).set(auth);
      expect(start.status).toBe(200);
      expect(start.body.data.orders).toEqual([]);
      const since = start.body.data.serverTime as string;
      expect(Number.isNaN(Date.parse(since))).toBe(false);

      await new Promise((r) => setTimeout(r, 20));
      const newA1 = await createOrder(ctx.branchA1, ctx.restaurantA);
      const newA2 = await createOrder(ctx.branchA2, ctx.restaurantA);

      const feed = await request(app).get(`${feedUrl}?since=${encodeURIComponent(since)}`).set(auth);
      expect(feed.status).toBe(200);
      const ids = feed.body.data.orders.map((o: { id: string }) => o.id);
      expect(ids).toContain(newA1);
      expect(ids).not.toContain(newA2);
      expect(ids).not.toContain(orderA1);
      expect(feed.body.data.orders[0]).toMatchObject({ branchId: ctx.branchA1, status: 'NEW' });

      expect((await request(app).get(`${feedUrl}?branchId=${ctx.branchA2}`).set(auth)).status).toBe(403);
      expect((await request(app).get(`${feedUrl}?since=not-a-date`).set(auth)).status).toBe(400);

      const adminFeed = await request(app)
        .get(`${feedUrl}?since=${encodeURIComponent(since)}`)
        .set('Authorization', `Bearer ${ctx.adminAToken}`);
      const adminIds = adminFeed.body.data.orders.map((o: { id: string }) => o.id);
      expect(adminIds).toEqual(expect.arrayContaining([newA1, newA2]));

      const otherRestaurant = await request(app)
        .get(`/api/restaurants/${ctx.restaurantB}/orders/feed`)
        .set(auth);
      expect(otherRestaurant.status).toBe(403);
      expect((await request(app).get(feedUrl)).status).toBe(401);
    });

    it('order stream pushes a change on the staff branch instantly and hides other branches', async () => {
      const server = app.listen(0);
      try {
        const port = (server.address() as { port: number }).port;
        const controller = new AbortController();
        const res = await fetch(`http://127.0.0.1:${port}/api/restaurants/${ctx.restaurantA}/orders/stream`, {
          headers: { Authorization: `Bearer ${cashierToken}` },
          signal: controller.signal,
        });
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toContain('text/event-stream');
        const reader = res.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        const readUntil = async (needle: string, timeoutMs: number) => {
          const deadline = Date.now() + timeoutMs;
          while (!buffer.includes(needle)) {
            const remaining = deadline - Date.now();
            if (remaining <= 0) return false;
            const chunk = await Promise.race([
              reader.read(),
              new Promise<null>((r) => setTimeout(() => r(null), remaining)),
            ]);
            if (!chunk || chunk.done) return buffer.includes(needle);
            buffer += decoder.decode(chunk.value, { stream: true });
          }
          return true;
        };

        expect(await readUntil('event: ready', 3000)).toBe(true);

        // Other branch: must not be pushed to this cashier.
        const otherBranchOrder = await createOrder(ctx.branchA2, ctx.restaurantA);
        // Own branch: changed through the API so the in-process event fires.
        const ownOrder = await createOrder(ctx.branchA1, ctx.restaurantA);
        const started = Date.now();
        const accept = await request(app)
          .post(`/api/restaurants/${ctx.restaurantA}/orders/${ownOrder}/accept`)
          .set('Authorization', `Bearer ${ctx.adminAToken}`);
        expect(accept.status).toBe(200);

        expect(await readUntil(ownOrder, 4000)).toBe(true);
        expect(Date.now() - started).toBeLessThan(2500);
        expect(buffer).toContain('event: orders');
        expect(buffer).not.toContain(otherBranchOrder);

        controller.abort();
        await reader.cancel().catch(() => {});
      } finally {
        await new Promise((r) => server.close(r));
      }

      const otherBranch = await request(app)
        .get(`/api/restaurants/${ctx.restaurantA}/orders/stream?branchId=${ctx.branchA2}`)
        .set('Authorization', `Bearer ${cashierToken}`);
      expect(otherBranch.status).toBe(403);
      expect((await request(app).get(`/api/restaurants/${ctx.restaurantA}/orders/stream`)).status).toBe(401);
    });

    it('creating an order on another branch is denied', async () => {
      const res = await request(app)
        .post(`/api/restaurants/${ctx.restaurantA}/branches/${ctx.branchA2}/orders`)
        .set('Authorization', `Bearer ${cashierToken}`)
        .send({});
      expect(res.status).toBe(403);
    });

    it('branch list and detail only show assigned branches to staff', async () => {
      const list = await request(app)
        .get(`/api/restaurants/${ctx.restaurantA}/branches`)
        .set('Authorization', `Bearer ${cashierToken}`);
      expect(list.status).toBe(200);
      expect(list.body.data.map((b: { id: string }) => b.id)).toEqual([ctx.branchA1]);

      const detail = await request(app)
        .get(`/api/restaurants/${ctx.restaurantA}/branches/${ctx.branchA2}`)
        .set('Authorization', `Bearer ${cashierToken}`);
      // Branch-scoped permission check rejects before the lookup.
      expect(detail.status).toBe(403);
    });

    it('the restaurant admin sees every branch', async () => {
      const list = await request(app)
        .get(`/api/restaurants/${ctx.restaurantA}/orders`)
        .set('Authorization', `Bearer ${ctx.adminAToken}`);
      const ids = list.body.data.map((o: { id?: string; orderId?: string }) => o.id ?? o.orderId);
      expect(ids).toEqual(expect.arrayContaining([orderA1, orderA2]));
    });

    it('cannot access another restaurant at all', async () => {
      const res = await request(app)
        .get(`/api/restaurants/${ctx.restaurantB}/orders`)
        .set('Authorization', `Bearer ${cashierToken}`);
      expect(res.status).toBe(403);
    });

    it('moving staff to another branch moves their order scope', async () => {
      const cashier = await prisma.user.findUnique({ where: { email: email('cashier') } });
      const patch = await request(app)
        .patch(`${staffUrl(ctx.restaurantA)}/${cashier!.id}`)
        .set('Authorization', `Bearer ${ctx.adminAToken}`)
        .send({ role: 'WAITER', branchId: ctx.branchA2, name: 'Casey Waiter' });
      expect(patch.status).toBe(200);
      expect(patch.body.data).toMatchObject({ role: 'WAITER', branchId: ctx.branchA2, name: 'Casey Waiter' });

      const auth = { Authorization: `Bearer ${cashierToken}` };
      expect((await request(app).get(`/api/restaurants/${ctx.restaurantA}/orders/${orderA2}`).set(auth)).status).toBe(200);
      expect((await request(app).get(`/api/restaurants/${ctx.restaurantA}/orders/${orderA1}`).set(auth)).status).toBe(404);

      const audit = await prisma.auditLog.findFirst({
        where: { resource: 'STAFF', resourceId: cashier!.id, action: 'UPDATE' },
      });
      expect(audit).not.toBeNull();
    });
  });

  // --------------------------------------------------------------------------
  describe('Deactivation and password reset', () => {
    it('deactivation blocks the current token, refresh and login; reactivation restores login', async () => {
      const loginRes = await login(email('manager'), STAFF_PASSWORD);
      const token = accessTokenOf(loginRes);
      const refreshCookie = refreshCookieOf(loginRes);
      const manager = await prisma.user.findUnique({ where: { email: email('manager') } });

      expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status).toBe(200);

      const deact = await request(app)
        .post(`${staffUrl(ctx.restaurantA)}/${manager!.id}/deactivate`)
        .set('Authorization', `Bearer ${ctx.adminAToken}`);
      expect(deact.status).toBe(200);
      expect(deact.body.data.isActive).toBe(false);

      expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`)).status).toBe(401);
      expect((await request(app).post('/api/auth/refresh').set('Cookie', refreshCookie)).status).toBe(401);
      expect((await login(email('manager'), STAFF_PASSWORD)).status).toBe(401);

      const live = await prisma.authSession.count({ where: { userId: manager!.id, revokedAt: null } });
      expect(live).toBe(0);

      const react = await request(app)
        .post(`${staffUrl(ctx.restaurantA)}/${manager!.id}/reactivate`)
        .set('Authorization', `Bearer ${ctx.adminAToken}`);
      expect(react.status).toBe(200);
      expect(react.body.data.isActive).toBe(true);
      expect((await login(email('manager'), STAFF_PASSWORD)).status).toBe(200);
    });

    it('password reset enforces policy, revokes sessions and swaps the credential', async () => {
      const loginRes = await login(email('manager'), STAFF_PASSWORD);
      const refreshCookie = refreshCookieOf(loginRes);
      const manager = await prisma.user.findUnique({ where: { email: email('manager') } });
      const url = `${staffUrl(ctx.restaurantA)}/${manager!.id}/reset-password`;

      const weak = await request(app).post(url).set('Authorization', `Bearer ${ctx.adminAToken}`).send({ password: 'short' });
      expect(weak.status).toBe(400);

      const NEW_PASSWORD = 'Brand-New#Pass77';
      const reset = await request(app).post(url).set('Authorization', `Bearer ${ctx.adminAToken}`).send({ password: NEW_PASSWORD });
      expect(reset.status).toBe(200);
      expect(JSON.stringify(reset.body)).not.toContain(NEW_PASSWORD);

      expect((await request(app).post('/api/auth/refresh').set('Cookie', refreshCookie)).status).toBe(401);
      expect((await login(email('manager'), STAFF_PASSWORD)).status).toBe(401);
      expect((await login(email('manager'), NEW_PASSWORD)).status).toBe(200);

      const audit = await prisma.auditLog.findFirst({
        where: { resource: 'STAFF', resourceId: manager!.id, changes: { contains: 'password_reset' } },
      });
      expect(audit?.changes ?? '').not.toContain(NEW_PASSWORD);
    });
  });
});
