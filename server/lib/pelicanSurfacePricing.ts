/**
 * One place that turns a Pelican catalog COST into the Designer SELL price.
 *
 * `pelican_products.listPrice` (and priceTier2..4) are our cost, not a shelf
 * price. Sell = cost x (1 + the markup for the product's own category), from
 * `pelican_category_markups`. The sink + bottom-grid package must price each
 * member with its own category markup, so the surfaces router and the package
 * reader have to share this exact function rather than re-implement it.
 */
import type { getDb } from "../db";
import { pelicanCategoryMarkups } from "../../drizzle/schema";
import { positiveAuthorizedSurfaceBase } from "../../shared/surfacePricing";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export const DEFAULT_MARKUP_BPS: Record<string, number> = {
  Flooring: 6500,
  "Tile & Mosaic": 5500,
  "Sinks & Faucets": 3800,
  "Toilets & Bidets": 3500,
  "Shower & Bath": 2200,
  "Quartz Slabs (Countertops)": 1800,
};

export type MarkupMap = Record<string, number>;

export async function loadMarkupMap(db: Db): Promise<MarkupMap> {
  const rows = await db
    .select({ category: pelicanCategoryMarkups.category, markupBps: pelicanCategoryMarkups.markupBps })
    .from(pelicanCategoryMarkups);
  const map: MarkupMap = {};
  for (const r of rows) map[r.category] = r.markupBps;
  return map;
}

export function markupBpsFor(map: MarkupMap, category: string): number {
  if (map[category] !== undefined) return map[category];
  return DEFAULT_MARKUP_BPS[category] ?? 0;
}

export function sellPriceOf(
  p: { listPrice: string | null; yourCost: string | null; category: string },
  map: MarkupMap,
): number | null {
  const cost = positiveAuthorizedSurfaceBase(p);
  if (cost == null) return null;
  const bps = markupBpsFor(map, p.category);
  return Math.round(cost * (1 + bps / 10000) * 100) / 100;
}
