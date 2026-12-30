/**
 * Menu Item (Add / Edit Dish) Tests
 * Replays the Admin → Menu Management "Add dish" flow with the exact payloads
 * the frontend sends, starting from a freshly bootstrapped restaurant that has
 * no categories, and checks persistence, the customer QR menu and edits.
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

const DOMAIN = '@menu-items-test.restroflow.test';
const SLUG = 'menu-items-test-restaurant';
const SLUG_OTHER = 'menu-items-test-other';
const PASSWORD = 'MenuAdmin-2026!x';

interface Ctx {
  restaurantId: string;
  otherRestaurantId: string;
  branchId: string;
  otherCategoryId: string;
  adminToken: string;
  managerToken: string;
  categoryId: string;
  itemId: string;
}
const ctx = {} as Ctx;

async function cleanup(): Promise<void> {
  const slugs = [SLUG, SLUG_OTHER];
  await prisma.branchMenuAvailability.deleteMany({ where: { menuItem: { restaurant: { slug: { in: slugs } } } } });
  await prisma.menuItem.deleteMany({ where: { restaurant: { slug: { in: slugs } } } });
  await prisma.menuCategory.deleteMany({ where: { restaurant: { slug: { in: slugs } } } });
  await prisma.authSession.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.branchStaffAssignment.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.restaurantUser.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.branch.deleteMany({ where: { restaurant: { slug: { in: slugs } } } });
  await prisma.restaurant.deleteMany({ where: { slug: { in: slugs } } });
}

async function seedUser(local: string, restaurantId: string, branchId: string, role: SystemRole): Promise<void> {
  const roleRow = await prisma.role.findUnique({ where: { systemRole: role } });
  if (!roleRow) throw new Error(`Role ${role} missing; seed RBAC first`);
  const user = await prisma.user.create({
    data: { email: `${local}${DOMAIN}`, name: local, passwordHash: await hashPassword(PASSWORD) },
  });
  await prisma.restaurantUser.create({ data: { userId: user.id, restaurantId } });
  await prisma.branchStaffAssignment.create({ data: { userId: user.id, branchId, roleId: roleRow.id } });
}

async function loginToken(local: string): Promise<string> {
  const res = await request(app).post('/api/auth/login').send({ email: `${local}${DOMAIN}`, password: PASSWORD });
  const cookies = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
  const c = cookies.find((x) => x.startsWith('access_token='));
  if (!c) throw new Error(`Login failed for ${local}: ${res.status}`);
  return c.split(';')[0]!.substring('access_token='.length);
}

const base = () => `/api/restaurants/${ctx.restaurantId}`;
const auth = () => ({ Authorization: `Bearer ${ctx.adminToken}` });

describe('Admin → Menu Management: Add dish', () => {
  beforeAll(async () => {
    await cleanup();
    // Mirrors bootstrap-admin: restaurant + branch + admin, and NO categories.
    const r = await prisma.restaurant.create({ data: { name: 'Menu Items Test', slug: SLUG } });
    const b = await prisma.branch.create({ data: { restaurantId: r.id, name: 'Main Branch' } });
    ctx.restaurantId = r.id;
    ctx.branchId = b.id;
    await seedUser('admin', r.id, b.id, 'RESTAURANT_ADMIN');
    await seedUser('manager', r.id, b.id, 'MANAGER');

    const other = await prisma.restaurant.create({ data: { name: 'Other', slug: SLUG_OTHER } });
    ctx.otherRestaurantId = other.id;
    ctx.otherCategoryId = (await prisma.menuCategory.create({ data: { restaurantId: other.id, name: 'Foreign' } })).id;

    ctx.adminToken = await loginToken('admin');
    ctx.managerToken = await loginToken('manager');
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it('a bootstrapped restaurant starts with no categories (why Add dish used to do nothing)', async () => {
    const res = await request(app).get(`${base()}/categories?pageSize=100`).set(auth());
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
  });

  it('creates the first category, then the dish, with the frontend payload', async () => {
    const cat = await request(app).post(`${base()}/categories`).set(auth()).send({ name: 'Starters', sortOrder: 0 });
    expect(cat.status).toBe(201);
    ctx.categoryId = cat.body.data.id;

    const res = await request(app).post(`${base()}/items`).set(auth()).send({
      categoryId: ctx.categoryId,
      name: 'Paneer Tikka',
      description: 'Smoky cottage cheese skewers',
      priceInSmallestUnit: Math.round(Number('249.50') * 100),
      foodType: 'VEG',
      imageUrl: 'https://images.example.com/paneer.jpg',
      isActive: true,
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      categoryId: ctx.categoryId,
      name: 'Paneer Tikka',
      description: 'Smoky cottage cheese skewers',
      priceInSmallestUnit: 24950,
      foodType: 'VEG',
      imageUrl: 'https://images.example.com/paneer.jpg',
      isActive: true,
      category: { id: ctx.categoryId, name: 'Starters' },
    });
    ctx.itemId = res.body.data.id;

    const row = await prisma.menuItem.findUnique({ where: { id: ctx.itemId } });
    expect(row).toMatchObject({ restaurantId: ctx.restaurantId, priceInSmallestUnit: 24950, deletedAt: null });
  });

  it('lists the new dish with its description so Edit does not blank it', async () => {
    const res = await request(app).get(`${base()}/items?pageSize=500`).set(auth());
    expect(res.status).toBe(200);
    const item = res.body.data.find((i: { id: string }) => i.id === ctx.itemId);
    expect(item).toMatchObject({ name: 'Paneer Tikka', description: 'Smoky cottage cheese skewers', categoryName: 'Starters' });
  });

  it('shows on the customer QR menu, and hides when marked unavailable at the branch', async () => {
    const menuUrl = `/api/public/restaurants/${SLUG}/branches/${ctx.branchId}/menu`;
    const visible = await request(app).get(menuUrl);
    expect(visible.status).toBe(200);
    const names = (visible.body.data.categories as Array<{ items: Array<{ name: string }> }>).flatMap((c) => c.items.map((i) => i.name));
    expect(names).toContain('Paneer Tikka');

    const off = await request(app)
      .put(`${base()}/branches/${ctx.branchId}/availability/${ctx.itemId}`)
      .set(auth())
      .send({ isAvailable: false });
    expect(off.status).toBe(200);
    const hidden = await request(app).get(menuUrl);
    const hiddenNames = (hidden.body.data?.categories ?? []).flatMap((c: { items: Array<{ name: string }> }) => c.items.map((i) => i.name));
    expect(hiddenNames).not.toContain('Paneer Tikka');

    await request(app).put(`${base()}/branches/${ctx.branchId}/availability/${ctx.itemId}`).set(auth()).send({ isAvailable: true });
  });

  it('edits a dish (non-veg, new price) and keeps the description', async () => {
    const res = await request(app).patch(`${base()}/items/${ctx.itemId}`).set(auth()).send({
      categoryId: ctx.categoryId,
      name: 'Paneer Tikka',
      description: 'Smoky cottage cheese skewers',
      priceInSmallestUnit: 27900,
      foodType: 'NON_VEG',
      imageUrl: null,
      isActive: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ priceInSmallestUnit: 27900, foodType: 'NON_VEG', imageUrl: null, description: 'Smoky cottage cheese skewers' });
  });

  it('returns meaningful errors', async () => {
    const dup = await request(app).post(`${base()}/items`).set(auth()).send({ categoryId: ctx.categoryId, name: 'Paneer Tikka', priceInSmallestUnit: 100 });
    expect(dup.status).toBe(409);
    expect(dup.body.error.message).toMatch(/already exists/i);

    const blank = await request(app).post(`${base()}/items`).set(auth()).send({ categoryId: ctx.categoryId, name: '   ', priceInSmallestUnit: 100 });
    expect(blank.status).toBe(400);

    const badUrl = await request(app).post(`${base()}/items`).set(auth()).send({ categoryId: ctx.categoryId, name: 'Bad URL', priceInSmallestUnit: 100, imageUrl: 'not a url' });
    expect(badUrl.status).toBe(400);
    expect(JSON.stringify(badUrl.body.error.details)).toMatch(/valid URL/i);

    const negative = await request(app).post(`${base()}/items`).set(auth()).send({ categoryId: ctx.categoryId, name: 'Negative', priceInSmallestUnit: -1 });
    expect(negative.status).toBe(400);

    const inactive = await prisma.menuCategory.create({ data: { restaurantId: ctx.restaurantId, name: 'Old', isActive: false } });
    const toInactive = await request(app).post(`${base()}/items`).set(auth()).send({ categoryId: inactive.id, name: 'Ghost', priceInSmallestUnit: 100 });
    expect(toInactive.status).toBe(400);
    expect(toInactive.body.error.message).toMatch(/inactive/i);
  });

  it('enforces category ownership and permissions', async () => {
    const foreign = await request(app).post(`${base()}/items`).set(auth()).send({ categoryId: ctx.otherCategoryId, name: 'Cross', priceInSmallestUnit: 100 });
    expect(foreign.status).toBe(404);
    expect(await prisma.menuItem.count({ where: { name: 'Cross' } })).toBe(0);

    const otherRestaurant = await request(app)
      .post(`/api/restaurants/${ctx.otherRestaurantId}/items`)
      .set(auth())
      .send({ categoryId: ctx.otherCategoryId, name: 'Cross', priceInSmallestUnit: 100 });
    expect(otherRestaurant.status).toBe(403);

    const manager = await request(app)
      .post(`${base()}/items`)
      .set('Authorization', `Bearer ${ctx.managerToken}`)
      .send({ categoryId: ctx.categoryId, name: 'By Manager', priceInSmallestUnit: 100 });
    expect(manager.status).toBe(403);

    const anonymous = await request(app).post(`${base()}/items`).send({ categoryId: ctx.categoryId, name: 'Anon', priceInSmallestUnit: 100 });
    expect(anonymous.status).toBe(401);
  });

  it('archive and delete still work', async () => {
    const archived = await request(app).patch(`${base()}/items/${ctx.itemId}/deactivate`).set(auth());
    expect(archived.status).toBe(200);
    expect(archived.body.data.isActive).toBe(false);
    const restored = await request(app).patch(`${base()}/items/${ctx.itemId}/activate`).set(auth());
    expect(restored.body.data.isActive).toBe(true);

    const del = await request(app).delete(`${base()}/items/${ctx.itemId}`).set(auth());
    expect(del.status).toBe(204);
    const row = await prisma.menuItem.findUnique({ where: { id: ctx.itemId } });
    expect(row?.deletedAt).not.toBeNull();
  });
});
