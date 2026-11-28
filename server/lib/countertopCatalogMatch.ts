/**
 * Countertop material → catalog match.
 *
 * The design carries the surface the customer picked (its Pelican code and
 * name). This resolves that pick to the supplier's product row so a quote can
 * show cost and sales per slab even when the order did not carry them:
 *
 *   cost  = what the supplier charges us (yourCost, else the list price)
 *   sales = cost × (1 + pelican_category_markups.markupBps / 10000)
 *
 * The markup is the same Admin → Pricing & Margins value the storefront uses,
 * so the quote never invents a price that checkout would not charge.
 */
import { eq, like } from "drizzle-orm";
import { pelicanCategoryMarkups, vendorProducts } from "../../drizzle/schema";
import type { getDb } from "../db";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type CountertopCatalogMatch = {
  vendorProductId: number;
  sku: string;
  name: string;
  category: string | null;
  /** Supplier cost per slab. */
  cost: number | null;
  /** Storefront sell price per slab, from the category markup. */
  salePrice: number | null;
  markupBps: number;
};

/** Sell price from cost and a basis-point markup, rounded to cents. */
export function salePriceFromCost(cost: number | null, markupBps: number): number | null {
  if (cost == null || !Number.isFinite(cost)) return null;
  const bps = Number.isFinite(markupBps) ? markupBps : 0;
  // The epsilon keeps a half-cent (87.5 × 1.15 = 100.625) rounding up instead
  // of falling to 100.62 from binary floating point.
  return Math.round((cost * (1 + bps / 10000) + 1e-9) * 100) / 100;
}

/** Escape LIKE wildcards so a material name cannot match half the catalog. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Match by exact vendor SKU first (the Pelican code the designer saved), then
 * by product name. Returns null rather than guessing when nothing matches.
 */
export async function findCountertopCatalogMatch(
  db: Db,
  input: { sku?: string | null; name?: string | null },
): Promise<CountertopCatalogMatch | null> {
  const sku = input.sku?.trim();
  const name = input.name?.trim();
  if (!sku && !name) return null;

  const columns = {
    id: vendorProducts.id,
    vendorSku: vendorProducts.vendorSku,
    name: vendorProducts.name,
    category: vendorProducts.category,
    listPrice: vendorProducts.listPrice,
    yourCost: vendorProducts.yourCost,
  };
  type CatalogRow = {
    id: number;
    vendorSku: string;
    name: string;
    category: string | null;
    listPrice: string | null;
    yourCost: string | null;
  };

  let row: CatalogRow | undefined;
  if (sku) {
    [row] = await db.select(columns).from(vendorProducts).where(eq(vendorProducts.vendorSku, sku)).limit(1);
  }
  if (!row && name) {
    [row] = await db
      .select(columns)
      .from(vendorProducts)
      .where(like(vendorProducts.name, `%${escapeLikePattern(name)}%`))
      .limit(1);
  }
  if (!row) return null;

  const cost = row.yourCost != null ? Number(row.yourCost) : row.listPrice != null ? Number(row.listPrice) : null;
  let markupBps = 0;
  if (row.category) {
    const [markup] = await db
      .select({ markupBps: pelicanCategoryMarkups.markupBps })
      .from(pelicanCategoryMarkups)
      .where(eq(pelicanCategoryMarkups.category, row.category))
      .limit(1);
    markupBps = markup?.markupBps ?? 0;
  }

  return {
    vendorProductId: row.id,
    sku: row.vendorSku,
    name: row.name,
    category: row.category ?? null,
    cost,
    salePrice: salePriceFromCost(cost, markupBps),
    markupBps,
  };
}
