/**
 * Menu photo import: turn what the AI read into clean draft dishes, and save
 * the dishes the admin approved (creating missing categories).
 */

import { FoodType, Prisma } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import type { RawMenuItem } from './menu-import.ai.js';
import type { CommitImportInput } from './menu-import.validation.js';

export interface DraftMenuItem {
  name: string;
  description: string | null;
  /** rupees (display units); null when no price could be read */
  price: number | null;
  category: string | null;
  foodType: 'VEG' | 'NON_VEG' | null;
  /** an active dish with this name already exists */
  duplicate: boolean;
}

const MAX_ITEMS_PER_PHOTO = 300;

/** "₹ 1,250/-", "Rs.250", "250.00" -> 250; ranges/garbage -> null */
export function parsePrice(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 && value < 10_000_000 ? Math.round(value * 100) / 100 : null;
  if (typeof value !== 'string') return null;
  const match = value.replace(/,/g, '').match(/\d+(?:\.\d{1,2})?/);
  if (!match) return null;
  return parsePrice(Number(match[0]));
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : null;
}

function normalizeFoodType(value: unknown, name: string): 'VEG' | 'NON_VEG' | null {
  const v = typeof value === 'string' ? value.toUpperCase().replace(/[\s-]/g, '_') : '';
  if (v === 'VEG' || v === 'VEGETARIAN' || v === 'VEGAN') return 'VEG';
  if (v === 'NON_VEG' || v === 'NONVEG' || v === 'NON_VEGETARIAN') return 'NON_VEG';
  if (/\b(chicken|mutton|lamb|fish|prawn|shrimp|egg|keema|beef|pork|crab|seafood)\b/i.test(name)) return 'NON_VEG';
  return null;
}

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Clean model output, drop junk, de-duplicate and flag dishes already on the menu. */
export async function toDraftItems(restaurantId: string, raw: RawMenuItem[]): Promise<DraftMenuItem[]> {
  const existing = await prisma.menuItem.findMany({
    where: { restaurantId, deletedAt: null },
    select: { name: true },
  });
  const existingNames = new Set(existing.map((e) => key(e.name)));
  const seen = new Set<string>();
  const drafts: DraftMenuItem[] = [];
  for (const item of raw.slice(0, MAX_ITEMS_PER_PHOTO)) {
    const name = cleanText(item?.name, 255);
    if (!name || name.length < 2) continue;
    if (seen.has(key(name))) continue;
    seen.add(key(name));
    drafts.push({
      name,
      description: cleanText(item.description, 1000),
      price: parsePrice(item.price),
      category: cleanText(item.category, 255),
      foodType: normalizeFoodType(item.foodType, name),
      duplicate: existingNames.has(key(name)),
    });
  }
  return drafts;
}

export interface CommitResult {
  created: number;
  skipped: Array<{ name: string; reason: string }>;
  categoriesCreated: string[];
}

/** Save approved dishes. Existing categories are reused by name; missing ones are created. */
export async function commitImport(restaurantId: string, input: CommitImportInput): Promise<CommitResult> {
  const result = await prisma.$transaction(async (tx) => {
    const [categories, existingItems, maxSort] = await Promise.all([
      tx.menuCategory.findMany({ where: { restaurantId }, select: { id: true, name: true, isActive: true } }),
      tx.menuItem.findMany({ where: { restaurantId, deletedAt: null }, select: { name: true } }),
      tx.menuCategory.aggregate({ where: { restaurantId }, _max: { sortOrder: true } }),
    ]);

    const categoryByName = new Map<string, { id: string; isActive: boolean }>();
    for (const c of categories) {
      const k = key(c.name);
      // Prefer an active category when names collide.
      if (!categoryByName.has(k) || c.isActive) categoryByName.set(k, { id: c.id, isActive: c.isActive });
    }
    const takenNames = new Set(existingItems.map((i) => key(i.name)));
    let nextSort = (maxSort._max.sortOrder ?? -1) + 1;
    const categoriesCreated: string[] = [];
    const skipped: CommitResult['skipped'] = [];
    const rows: Prisma.MenuItemCreateManyInput[] = [];

    for (const item of input.items) {
      const k = key(item.name);
      if (takenNames.has(k)) {
        skipped.push({ name: item.name, reason: 'A dish with this name already exists' });
        continue;
      }
      const categoryName = item.category?.trim() || 'Imported';
      let category = categoryByName.get(key(categoryName));
      if (!category) {
        const created = await tx.menuCategory.create({
          data: { restaurantId, name: categoryName.slice(0, 255), sortOrder: nextSort++, isActive: true },
          select: { id: true, isActive: true },
        });
        category = created;
        categoryByName.set(key(categoryName), created);
        categoriesCreated.push(categoryName);
      } else if (!category.isActive) {
        // An archived category with this name: bring it back so the dishes are visible.
        await tx.menuCategory.update({ where: { id: category.id }, data: { isActive: true } });
        category.isActive = true;
      }
      takenNames.add(k);
      rows.push({
        restaurantId,
        categoryId: category.id,
        name: item.name,
        description: item.description ?? null,
        priceInSmallestUnit: item.priceInSmallestUnit,
        foodType: (item.foodType ?? 'VEG') as FoodType,
        isActive: true,
      });
    }

    const created = rows.length ? (await tx.menuItem.createMany({ data: rows })).count : 0;
    return { created, skipped, categoriesCreated };
  }, { maxWait: 10_000, timeout: 25_000 });

  if (result.created === 0 && result.skipped.length === 0) {
    throw new AppError('No dishes to add', 400);
  }
  return result;
}
