/**
 * Platform owner onboarding, welcome / set-password links and forgot password.
 * Emails are captured in memory (MAIL_TRANSPORT defaults to memory in tests).
 * Runs only against the disposable test database (TEST_DATABASE_URL).
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from './setup.js';
import { hashPassword } from '../src/utils/password.js';
import { sentMail, welcomeEmail } from '../src/services/mail.service.js';
import { slugify } from '../src/modules/platform/platform.service.js';

const app = createApp();
const DOMAIN = '@platform-test.restroflow.test';
const OWNER_PASSWORD = 'Platform-Owner-2027!';
const email = (local: string) => `${local}${DOMAIN}`;

const ctx = {} as { ownerToken: string; restaurantId: string; ownerEmail: string; inviteToken: string };

async function cleanup(): Promise<void> {
  const users = { email: { endsWith: DOMAIN } };
  const restaurants = await prisma.restaurant.findMany({
    where: { restaurantUsers: { some: { user: users } } },
    select: { id: true },
  });
  const ids = restaurants.map((r) => r.id);
  await prisma.auditLog.deleteMany({ where: { OR: [{ restaurantId: { in: ids } }, { user: users }] } });
  await prisma.authSession.deleteMany({ where: { user: users } });
  await prisma.passwordToken.deleteMany({ where: { user: users } });
  await prisma.branchStaffAssignment.deleteMany({ where: { user: users } });
  await prisma.restaurantUser.deleteMany({ where: { user: users } });
  await prisma.user.deleteMany({ where: users });
  await prisma.branch.deleteMany({ where: { restaurantId: { in: ids } } });
  await prisma.restaurant.deleteMany({ where: { id: { in: ids } } });
}

function cookieValue(res: request.Response, name: string): string | null {
  const cookies = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  const c = cookies.find((x) => x.startsWith(`${name}=`));
  return c ? c.split(';')[0]!.substring(name.length + 1) : null;
}

async function login(address: string, password: string) {
  return request(app).post('/api/auth/login').send({ email: address, password });
}

async function loginToken(address: string, password: string): Promise<string> {
  const res = await login(address, password);
  const token = cookieValue(res, 'access_token');
  if (!token) throw new Error(`login failed (${res.status}): ${JSON.stringify(res.body)}`);
  return token;
}

function tokenFromLastMail(to: string): string {
  const mail = [...sentMail].reverse().find((m) => m.to === to);
  if (!mail) throw new Error(`no email sent to ${to}`);
  const match = /#token=([A-Za-z0-9_-]+)/.exec(mail.text);
  if (!match) throw new Error('no link in email');
  return match[1]!;
}

beforeAll(async () => {
  await cleanup();
  await prisma.user.create({
    data: {
      email: email('owner'),
      name: 'Platform Owner',
      passwordHash: await hashPassword(OWNER_PASSWORD),
      isPlatformAdmin: true,
      passwordSetAt: new Date(),
    },
  });
  ctx.ownerToken = await loginToken(email('owner'), OWNER_PASSWORD);
});

afterAll(async () => {
  await cleanup();
});

beforeEach(() => {
  sentMail.length = 0;
});

describe('platform owner onboarding', () => {
  it('makes readable, unique-ready slugs', () => {
    expect(slugify('Spice Garden Café & Bar')).toBe('spice-garden-cafe-bar');
    expect(slugify('!!')).toBe('restaurant');
    expect(slugify('A1')).toBe('restaurant-a1');
  });

  it('escapes names in the email HTML', () => {
    const mail = welcomeEmail({ to: 'a@b.co', ownerName: '<script>x</script>', restaurantName: 'Tom & "Jerry"', link: 'https://x.test/set-password#token=abc', loginUrl: 'https://x.test/admin/login', hours: 48 });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(mail.html).toContain('Tom &amp; &quot;Jerry&quot;');
  });

  it('gives the owner only the platform portal', async () => {
    const me = await request(app).get('/api/auth/me').set('Cookie', `access_token=${ctx.ownerToken}`);
    expect(me.status).toBe(200);
    expect(me.body.data.user.portals).toEqual(['platform']);
    expect(me.body.data.user.restaurants).toEqual([]);
  });

  it('is closed to everyone except the platform owner', async () => {
    expect((await request(app).get('/api/platform/restaurants')).status).toBe(401);
  });

  it('creates a restaurant, branch and owner account and emails a set-password link', async () => {
    ctx.ownerEmail = email('chef.anita');
    const res = await request(app)
      .post('/api/platform/restaurants')
      .set('Cookie', `access_token=${ctx.ownerToken}`)
      .send({ restaurantName: 'Platform Test Dhaba', ownerName: 'Anita Rao', ownerEmail: `  ${ctx.ownerEmail.toUpperCase()} ` });
    expect(res.status).toBe(201);
    expect(res.body.data.emailSent).toBe(true);
    expect(res.body.data.restaurant).toMatchObject({
      name: 'Platform Test Dhaba',
      slug: expect.stringMatching(/^platform-test-dhaba/),
      owner: { email: ctx.ownerEmail, name: 'Anita Rao', status: 'INVITE_PENDING' },
    });
    ctx.restaurantId = res.body.data.restaurant.id;

    const branches = await prisma.branch.findMany({ where: { restaurantId: ctx.restaurantId } });
    expect(branches.map((b) => b.name)).toEqual(['Main Branch']);
    const assignment = await prisma.branchStaffAssignment.findFirst({
      where: { branchId: branches[0]!.id, user: { email: ctx.ownerEmail } },
      include: { role: true },
    });
    expect(assignment?.role.systemRole).toBe('RESTAURANT_ADMIN');

    const mail = sentMail.find((m) => m.to === ctx.ownerEmail)!;
    expect(mail.subject).toContain('Welcome to RestroFlow');
    expect(mail.text).toContain('Thank you for joining RestroFlow');
    expect(mail.text).toMatch(/\/set-password#token=/);
    expect(mail.html).toContain('Platform Test Dhaba');

    // Only a hash of the token is stored.
    const token = tokenFromLastMail(ctx.ownerEmail);
    expect(await prisma.passwordToken.count({ where: { tokenHash: token } })).toBe(0);
    expect(await prisma.passwordToken.count({ where: { user: { email: ctx.ownerEmail }, purpose: 'INVITE', usedAt: null } })).toBe(1);
  });

  it('rejects an email that already has an account, and bad input', async () => {
    const dup = await request(app)
      .post('/api/platform/restaurants')
      .set('Cookie', `access_token=${ctx.ownerToken}`)
      .send({ restaurantName: 'Another Place', ownerName: 'X', ownerEmail: ctx.ownerEmail });
    expect(dup.status).toBe(409);
    const bad = await request(app)
      .post('/api/platform/restaurants')
      .set('Cookie', `access_token=${ctx.ownerToken}`)
      .send({ restaurantName: 'Ok Name', ownerName: 'X', ownerEmail: 'not-an-email' });
    expect(bad.status).toBe(400);
    expect(sentMail).toHaveLength(0);
  });

  it('a new owner cannot sign in before choosing a password', async () => {
    const res = await login(ctx.ownerEmail, 'anything-Guess1');
    expect(res.status).toBe(401);
  });

  it('resend replaces the old link', async () => {
    const first = (await prisma.passwordToken.findFirst({ where: { user: { email: ctx.ownerEmail }, usedAt: null } }))!;
    const res = await request(app)
      .post(`/api/platform/restaurants/${ctx.restaurantId}/resend-welcome`)
      .set('Cookie', `access_token=${ctx.ownerToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.emailSent).toBe(true);
    expect((await prisma.passwordToken.findUnique({ where: { id: first.id } }))!.usedAt).not.toBeNull();
    ctx.inviteToken = tokenFromLastMail(ctx.ownerEmail);
  });

  it('sets the password once from the link, then the owner signs in to the admin portal', async () => {
    const token = ctx.inviteToken;
    const check = await request(app).post('/api/auth/password-token').send({ token });
    expect(check.status).toBe(200);
    expect(check.body.data).toMatchObject({ purpose: 'INVITE', email: ctx.ownerEmail, name: 'Anita Rao', loginPath: '/admin/login', minLength: 8 });

    const weak = await request(app).post('/api/auth/set-password').send({ token, password: 'short' });
    expect(weak.status).toBe(400);

    const ok = await request(app).post('/api/auth/set-password').send({ token, password: 'Dhaba-Owner-77' });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual({ loginPath: '/admin/login', email: ctx.ownerEmail });

    const reuse = await request(app).post('/api/auth/set-password').send({ token, password: 'Another-Pass-88' });
    expect(reuse.status).toBe(400);
    expect((await request(app).post('/api/auth/password-token').send({ token })).status).toBe(400);

    const signIn = await login(ctx.ownerEmail, 'Dhaba-Owner-77');
    expect(signIn.status).toBe(200);
    expect(signIn.body.data.user.portals).toEqual(['admin']);

    const list = await request(app).get('/api/platform/restaurants').set('Cookie', `access_token=${ctx.ownerToken}`);
    const row = list.body.data.restaurants.find((r: { id: string }) => r.id === ctx.restaurantId);
    expect(row.owner.status).toBe('ACTIVE');

    const resend = await request(app)
      .post(`/api/platform/restaurants/${ctx.restaurantId}/resend-welcome`)
      .set('Cookie', `access_token=${ctx.ownerToken}`);
    expect(resend.status).toBe(409);
  });

  it('restaurant admins cannot use the platform page, and the platform owner cannot read restaurant data', async () => {
    const adminToken = await loginToken(ctx.ownerEmail, 'Dhaba-Owner-77');
    const asAdmin = await request(app).get('/api/platform/restaurants').set('Cookie', `access_token=${adminToken}`);
    expect(asAdmin.status).toBe(403);
    const asOwner = await request(app).get(`/api/restaurants/${ctx.restaurantId}/staff`).set('Cookie', `access_token=${ctx.ownerToken}`);
    expect(asOwner.status).toBe(403);
    const orders = await request(app).get(`/api/restaurants/${ctx.restaurantId}/orders`).set('Cookie', `access_token=${ctx.ownerToken}`);
    expect(orders.status).toBe(403);
  });
});

describe('forgot password', () => {
  it('answers the same for unknown emails and sends nothing', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ email: email('nobody') });
    expect(res.status).toBe(200);
    expect(res.body.data.message).toMatch(/If an account exists/);
    expect(sentMail).toHaveLength(0);
    expect((await request(app).post('/api/auth/forgot-password').send({ email: 'bad' })).status).toBe(400);
  });

  it('emails a 30-minute link, ignores quick repeats, resets the password and signs out other sessions', async () => {
    const oldLogin = await login(ctx.ownerEmail, 'Dhaba-Owner-77');
    const oldRefresh = cookieValue(oldLogin, 'refresh_token')!;

    const res = await request(app).post('/api/auth/forgot-password').send({ email: ctx.ownerEmail.toUpperCase() });
    expect(res.status).toBe(200);
    expect(sentMail).toHaveLength(1);
    expect(sentMail[0]!.subject).toBe('Reset your RestroFlow password');
    expect(sentMail[0]!.text).toMatch(/\/reset-password#token=/);
    const row = (await prisma.passwordToken.findFirst({ where: { user: { email: ctx.ownerEmail }, purpose: 'RESET', usedAt: null } }))!;
    const minutes = (row.expiresAt.getTime() - row.createdAt.getTime()) / 60_000;
    expect(Math.round(minutes)).toBe(30);

    await request(app).post('/api/auth/forgot-password').send({ email: ctx.ownerEmail });
    expect(sentMail).toHaveLength(1);

    const token = tokenFromLastMail(ctx.ownerEmail);
    expect((await request(app).post('/api/auth/password-token').send({ token })).body.data.purpose).toBe('RESET');
    const ok = await request(app).post('/api/auth/set-password').send({ token, password: 'Brand-New-Pass-9' });
    expect(ok.status).toBe(200);

    expect((await login(ctx.ownerEmail, 'Dhaba-Owner-77')).status).toBe(401);
    expect((await login(ctx.ownerEmail, 'Brand-New-Pass-9')).status).toBe(200);
    const refresh = await request(app).post('/api/auth/refresh').set('Cookie', `refresh_token=${oldRefresh}`);
    expect(refresh.status).toBe(401);
  });

  it('never emails staff accounts: their admin resets staff passwords', async () => {
    const branch = await prisma.branch.findFirstOrThrow({ where: { restaurantId: ctx.restaurantId } });
    const waiterRole = await prisma.role.findUniqueOrThrow({ where: { systemRole: 'WAITER' } });
    const waiter = await prisma.user.create({ data: { email: email('waiter.raju'), name: 'Raju', passwordHash: await hashPassword('Waiter-Pass-123'), passwordSetAt: new Date() } });
    await prisma.restaurantUser.create({ data: { userId: waiter.id, restaurantId: ctx.restaurantId } });
    await prisma.branchStaffAssignment.create({ data: { userId: waiter.id, branchId: branch.id, roleId: waiterRole.id } });
    const res = await request(app).post('/api/auth/forgot-password').send({ email: email('waiter.raju') });
    expect(res.status).toBe(200);
    expect(res.body.data.message).toMatch(/If an account exists/); // same answer as for anyone else
    expect(sentMail).toHaveLength(0);
    expect(await prisma.passwordToken.count({ where: { userId: waiter.id } })).toBe(0);
  });

  it('rejects expired and made-up links', async () => {
    await prisma.passwordToken.deleteMany({ where: { user: { email: ctx.ownerEmail } } });
    await request(app).post('/api/auth/forgot-password').send({ email: ctx.ownerEmail });
    const token = tokenFromLastMail(ctx.ownerEmail);
    await prisma.passwordToken.updateMany({ where: { user: { email: ctx.ownerEmail }, usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).post('/api/auth/set-password').send({ token, password: 'Brand-New-Pass-10' })).status).toBe(400);
    expect((await request(app).post('/api/auth/password-token').send({ token: 'x'.repeat(43) })).status).toBe(400);
    expect((await request(app).post('/api/auth/password-token').send({})).status).toBe(400);
  });
});

describe('pause restaurant', () => {
  const OWNER_PASS = 'Brand-New-Pass-9';
  const qr = { token: '' };

  beforeAll(async () => {
    const branch = await prisma.branch.findFirstOrThrow({ where: { restaurantId: ctx.restaurantId } });
    const table = await prisma.diningTable.create({ data: { branchId: branch.id, label: 'Pause T1', capacity: 2 } });
    qr.token = `pause-test-${Date.now()}-qr-token-value`;
    await prisma.qRCode.create({ data: { restaurantId: ctx.restaurantId, tableId: table.id, token: qr.token } });
  });

  afterAll(async () => {
    await prisma.qRCode.deleteMany({ where: { token: qr.token } });
    await prisma.diningTable.deleteMany({ where: { label: 'Pause T1', branch: { restaurantId: ctx.restaurantId } } });
  });

  it('only the owner can pause, and the demo is not in the list', async () => {
    const adminToken = await loginToken(ctx.ownerEmail, OWNER_PASS);
    expect((await request(app).post(`/api/platform/restaurants/${ctx.restaurantId}/pause`).set('Cookie', `access_token=${adminToken}`)).status).toBe(403);
    expect((await request(app).post('/api/platform/restaurants/does-not-exist/pause').set('Cookie', `access_token=${ctx.ownerToken}`)).status).toBe(404);
  });

  it('pausing blocks sign-in, open sessions and QR orders; resuming restores them', async () => {
    const adminToken = await loginToken(ctx.ownerEmail, OWNER_PASS);
    expect((await request(app).get(`/api/public/qr/${qr.token}`)).status).toBe(200);

    const paused = await request(app).post(`/api/platform/restaurants/${ctx.restaurantId}/pause`).set('Cookie', `access_token=${ctx.ownerToken}`);
    expect(paused.status).toBe(200);
    expect(paused.body.data.restaurant.pausedAt).toBeTruthy();
    const list = await request(app).get('/api/platform/restaurants').set('Cookie', `access_token=${ctx.ownerToken}`);
    expect(list.body.data.restaurants.find((r: { id: string }) => r.id === ctx.restaurantId).pausedAt).toBeTruthy();

    const signIn = await login(ctx.ownerEmail, OWNER_PASS);
    expect(signIn.status).toBe(403);
    expect(signIn.body.error.message).toMatch(/paused/);
    expect((await login(ctx.ownerEmail, 'Wrong-Password-1')).status).toBe(401);

    const me = await request(app).get('/api/auth/me').set('Cookie', `access_token=${adminToken}`);
    expect(me.body.data.user.restaurants).toEqual([]);
    expect(me.body.data.user.portals).toEqual([]);
    expect((await request(app).get(`/api/restaurants/${ctx.restaurantId}`).set('Cookie', `access_token=${adminToken}`)).status).toBe(403);

    const scan = await request(app).get(`/api/public/qr/${qr.token}`);
    expect(scan.status).toBe(403);
    expect(scan.body.error.message).toMatch(/not taking orders/);
    const restaurant = await prisma.restaurant.findUniqueOrThrow({ where: { id: ctx.restaurantId }, include: { branches: true } });
    const menuUrl = `/api/public/restaurants/${restaurant.slug}/branches/${restaurant.branches[0]!.id}/menu`;
    expect((await request(app).get(menuUrl)).status).toBe(403);
    const order = await request(app).post('/api/public/orders').send({
      qrToken: qr.token,
      submissionToken: '0c0b6a5e-3a52-4d5f-9e8a-5c1d2b3a4f60',
      branchId: restaurant.branches[0]!.id,
      orderType: 'DINE_IN',
      items: [{ menuItemId: 'cxxxxxxxxxxxxxxxxxxxxxxxx', quantity: 1 }],
      customer: { name: 'Guest', phone: '+919811100001' },
    });
    expect(order.status).toBe(403);

    const resumed = await request(app).post(`/api/platform/restaurants/${ctx.restaurantId}/resume`).set('Cookie', `access_token=${ctx.ownerToken}`);
    expect(resumed.status).toBe(200);
    expect(resumed.body.data.restaurant.pausedAt).toBeNull();
    expect((await login(ctx.ownerEmail, OWNER_PASS)).status).toBe(200);
    expect((await request(app).get(`/api/restaurants/${ctx.restaurantId}`).set('Cookie', `access_token=${adminToken}`)).status).toBe(200);
    expect((await request(app).get(`/api/public/qr/${qr.token}`)).status).toBe(200);
    expect((await request(app).get(menuUrl)).status).toBe(200);

    const audit = await prisma.auditLog.findMany({ where: { restaurantId: ctx.restaurantId, resource: 'PLATFORM_RESTAURANT_STATUS' }, orderBy: { createdAt: 'asc' } });
    expect(audit.map((a) => JSON.parse(a.changes!).event)).toEqual(['restaurant-paused', 'restaurant-resumed']);
  });
});
