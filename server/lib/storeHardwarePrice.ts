/**
 * One hardware price for a store, used by BOTH the hardware shipping quote
 * (hardware.quote) and order submit (orders.createRequest).
 *
 * Submit only accepts a hardware quote token whose merchandise subtotal equals
 * the subtotal it prices itself. The quote used to price affiliate hardware as
 * list + store markup only, while submit also applied the product's affiliate
 * sale price and the per-category affiliate markup. On any store with either
 * set, every fresh quote was rejected ("The Hardware Resources shipping quote
 * no longer matches this order") and checkout looped. Pricing both from here
 * keeps them equal.
 */
import { hardwareRetailCents } from "@shared/hardwareCommerce";
import { hardwareCategoryAffiliateMarkups } from "../../drizzle/schema";
import type { getDb } from "../db";
import { affiliateHardwareUnitPrice } from "./affiliateNonCabinetPrice";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type StoreHardwarePricing = { hardwareMarkupBps?: number | null } | null | undefined;

export type StoreHardwareProduct = {
  listPrice: string | number | null;
  yourCost: string | number | null;
  affiliateSalePrice?: string | number | null;
  category?: string | null;
};

/** The store's hardware markup, never negative. Zero on the platform store. */
export function storeHardwareMarkupBps(pricing: StoreHardwarePricing): number {
  return Math.max(0, pricing?.hardwareMarkupBps ?? 0);
}

/** Per-category affiliate hardware markups. Only read for an affiliate store. */
export async function loadHardwareCategoryAffiliateBps(db: Db, pricing: StoreHardwarePricing): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!pricing) return out;
  const rows = await db
    .select({
      category: hardwareCategoryAffiliateMarkups.category,
      affiliateMarkupBps: hardwareCategoryAffiliateMarkups.affiliateMarkupBps,
    })
    .from(hardwareCategoryAffiliateMarkups);
  for (const row of rows) {
    if (row.affiliateMarkupBps != null) out.set(row.category, row.affiliateMarkupBps);
  }
  return out;
}

/** Unit price in dollars, or null when the product has no current price. */
export function storeHardwareUnitPrice(
  product: StoreHardwareProduct,
  pricing: StoreHardwarePricing,
  categoryBps: ReadonlyMap<string, number>,
): number | null {
  const markupBps = storeHardwareMarkupBps(pricing);
  if (pricing) {
    return affiliateHardwareUnitPrice(
      product,
      markupBps,
      product.category ? categoryBps.get(product.category) ?? null : null,
    );
  }
  const automaticCents = hardwareRetailCents(product.listPrice, markupBps);
  return automaticCents == null ? null : automaticCents / 100;
}

/**
 * Catalog display price in cents: the same unit price checkout charges, so a
 * store's sale price or category markup shows in the catalog too.
 */
export function storeHardwareUnitPriceCents(
  product: StoreHardwareProduct,
  pricing: StoreHardwarePricing,
  categoryBps: ReadonlyMap<string, number>,
): number | null {
  const unitPrice = storeHardwareUnitPrice(product, pricing, categoryBps);
  return unitPrice == null ? null : Math.round(unitPrice * 100);
}

/** Line price in dollars, rounded exactly as the stored order line is. */
export function storeHardwareLinePrice(unitPrice: number, qty: number): number {
  return Number((unitPrice * qty).toFixed(2));
}

/** Merchandise subtotal in cents, computed exactly as submit computes it. */
export function storeHardwareSubtotalCents(linePrices: readonly number[]): number {
  return Math.max(0, Math.round(linePrices.reduce((sum, price) => sum + price, 0) * 100));
}
