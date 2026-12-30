/**
 * Menu photo import tests. The AI provider is mocked (no network, no API key);
 * everything else (auth, validation, cleaning, saving) is real.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { SystemRole } from '@prisma/client';

const fakeItems = vi.hoisted(() => ({ value: [] as unknown[] }));
vi.mock('../src/modules/menu-import/menu-import.ai.js', () => ({
  menuAiProvider: () => 'gemini',
  extractMenuItemsFromImage: vi.fn(async () => fakeItems.value),
}));

import { createApp } from '../src/app.js';
import { prisma } from './setup.js';
import { hashPassword } from '../src/utils/password.js';
import { parsePrice } from '../src/modules/menu-import/menu-import.service.js';

const app = createApp();
const SLUG = 'menu-import-test-restaurant';
const SLUG_OTHER = 'menu-import-test-other';
const DOMAIN = '@menu-import-test.restroflow.test';
const PASSWORD = 'MenuImport-2026!x';
const PHOTO = { mimeType: 'image/jpeg', data: 'A'.repeat(400) };
const ctx = {} as { rid: string; other: string; adminToken: string; managerToken: string; startersId: string };

async function cleanup() {
  for (const slug of [SLUG, SLUG_OTHER]) {
    await prisma.menuItem.deleteMany({ where: { restaurant: { slug } } });
    await prisma.menuCategory.deleteMany({ where: { restaurant: { slug } } });
    await prisma.branch.deleteMany({ where: { restaurant: { slug } } });
  }
  await prisma.authSession.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.branchStaffAssignment.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.restaurantUser.deleteMany({ where: { user: { email: { endsWith: DOMAIN } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  await prisma.restaurant.deleteMany({ where: { slug: { in: [SLUG, SLUG_OTHER] } } });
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

const base = () => `/api/restaurants/${ctx.rid}/menu-import`;

describe('Menu photo import', () => {
  beforeAll(async () => {
    await cleanup();
    ctx.rid = (await prisma.restaurant.create({ data: { name: 'Import Test', slug: SLUG } })).id;
    ctx.other = (await prisma.restaurant.create({ data: { name: 'Other', slug: SLUG_OTHER } })).id;
    const branch = await prisma.branch.create({ data: { restaurantId: ctx.rid, name: 'Main' } });
    ctx.startersId = (await prisma.menuCategory.create({ data: { restaurantId: ctx.rid, name: 'Starters', sortOrder: 0 } })).id;
    await prisma.menuItem.create({ data: { restaurantId: ctx.rid, categoryId: ctx.startersId, name: 'Paneer Tikka', priceInSmallestUnit: 25000 } });
    ctx.adminToken = await token('admin', 'RESTAURANT_ADMIN', branch.id);
    ctx.managerToken = await token('manager', 'MANAGER', branch.id);
  });

  afterAll(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  it('parses printed prices', () => {
    expect(parsePrice('₹ 1,250/-')).toBe(1250);
    expect(parsePrice('Rs.249.50')).toBe(249.5);
    expect(parsePrice(180)).toBe(180);
    expect(parsePrice('MRP')).toBeNull();
    expect(parsePrice(-5)).toBeNull();
  });

  it('reads a photo into clean drafts without saving anything', async () => {
    fakeItems.value = [
      { name: '  Chicken  65 ', description: 'Spicy fried chicken', price: '₹ 220', category: 'Starters', foodType: null },
      { name: 'Paneer Tikka', description: null, price: 260, category: 'Starters', foodType: 'VEG' },
      { name: 'Dal Makhani', description: null, price: 'Rs. 199/-', category: 'Main Course', foodType: 'veg' },
      { name: 'Dal Makhani', price: 199 }, // repeated on the photo
      { name: '', price: 10 }, // junk
      { name: 'Masala Papad', price: null, category: null, foodType: null },
    ];
    const before = await prisma.menuItem.count({ where: { restaurantId: ctx.rid } });
    const res = await request(app).post(`${base()}/extract`).set('Authorization', `Bearer ${ctx.adminToken}`).send({ image: PHOTO });
    expect(res.status).toBe(200);
    expect(res.body.data.items).toEqual([
      { name: 'Chicken 65', description: 'Spicy fried chicken', price: 220, category: 'Starters', foodType: 'NON_VEG', duplicate: false },
      { name: 'Paneer Tikka', description: null, price: 260, category: 'Starters', foodType: 'VEG', duplicate: true },
      { name: 'Dal Makhani', description: null, price: 199, category: 'Main Course', foodType: 'VEG', duplicate: false },
      { name: 'Masala Papad', description: null, price: null, category: null, foodType: null, duplicate: false },
    ]);
    expect(await prisma.menuItem.count({ where: { restaurantId: ctx.rid } })).toBe(before);
  });

  it('rejects bad photos', async () => {
    const auth = { Authorization: `Bearer ${ctx.adminToken}` };
    expect((await request(app).post(`${base()}/extract`).set(auth).send({ image: { mimeType: 'application/pdf', data: PHOTO.data } })).status).toBe(400);
    expect((await request(app).post(`${base()}/extract`).set(auth).send({ image: { mimeType: 'image/png', data: 'not base64!!'.repeat(20) } })).status).toBe(400);
    expect((await request(app).post(`${base()}/extract`).set(auth).send({})).status).toBe(400);
  });

  it('saves approved dishes, reuses and creates categories, skips existing names', async () => {
    const res = await request(app).post(`${base()}/commit`).set('Authorization', `Bearer ${ctx.adminToken}`).send({
      items: [
        { name: 'Chicken 65', description: 'Spicy fried chicken', priceInSmallestUnit: 22000, category: 'starters', foodType: 'NON_VEG' },
        { name: 'Dal Makhani', priceInSmallestUnit: 19900, category: 'Main Course', foodType: 'VEG' },
        { name: 'paneer tikka', priceInSmallestUnit: 26000, category: 'Starters', foodType: 'VEG' },
        { name: 'Masala Papad', priceInSmallestUnit: 6000, category: null, foodType: null },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.data.created).toBe(3);
    expect(res.body.data.skipped).toEqual([{ name: 'paneer tikka', reason: 'A dish with this name already exists' }]);
    expect(res.body.data.categoriesCreated).toEqual(['Main Course', 'Imported']);

    const chicken = await prisma.menuItem.findFirst({ where: { restaurantId: ctx.rid, name: 'Chicken 65' } });
    expect(chicken).toMatchObject({ categoryId: ctx.startersId, priceInSmallestUnit: 22000, foodType: 'NON_VEG', description: 'Spicy fried chicken' });
    const papad = await prisma.menuItem.findFirst({ where: { restaurantId: ctx.rid, name: 'Masala Papad' }, include: { category: true } });
    expect(papad?.category.name).toBe('Imported');
    expect(papad?.foodType).toBe('VEG');

    // New dishes appear on the customer QR menu.
    const branch = await prisma.branch.findFirst({ where: { restaurantId: ctx.rid } });
    const menu = await request(app).get(`/api/public/restaurants/${SLUG}/branches/${branch!.id}/menu`);
    const names = menu.body.data.categories.flatMap((c: { items: Array<{ name: string }> }) => c.items.map((i) => i.name));
    expect(names).toEqual(expect.arrayContaining(['Chicken 65', 'Dal Makhani', 'Masala Papad']));
  });

  it('validates commit input', async () => {
    const auth = { Authorization: `Bearer ${ctx.adminToken}` };
    expect((await request(app).post(`${base()}/commit`).set(auth).send({ items: [] })).status).toBe(400);
    expect((await request(app).post(`${base()}/commit`).set(auth).send({ items: [{ name: 'X', priceInSmallestUnit: -1 }] })).status).toBe(400);
    expect((await request(app).post(`${base()}/commit`).set(auth).send({ items: [{ name: '', priceInSmallestUnit: 100 }] })).status).toBe(400);
  });

  it('requires MENU:CREATE in this restaurant', async () => {
    expect((await request(app).post(`${base()}/extract`).set('Authorization', `Bearer ${ctx.managerToken}`).send({ image: PHOTO })).status).toBe(403);
    expect((await request(app).post(`${base()}/commit`).set('Authorization', `Bearer ${ctx.managerToken}`).send({ items: [{ name: 'Y', priceInSmallestUnit: 100 }] })).status).toBe(403);
    expect((await request(app).post(`/api/restaurants/${ctx.other}/menu-import/commit`).set('Authorization', `Bearer ${ctx.adminToken}`).send({ items: [{ name: 'Y', priceInSmallestUnit: 100 }] })).status).toBe(403);
    expect((await request(app).post(`${base()}/extract`).send({ image: PHOTO })).status).toBe(401);
    expect((await request(app).get(`${base()}/status`).set('Authorization', `Bearer ${ctx.adminToken}`)).body.data).toEqual({ enabled: true });
  });
});
