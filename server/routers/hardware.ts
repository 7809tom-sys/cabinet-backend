import { z } from "zod";
import { and, asc, count, eq, like, notInArray, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { hiddenNumericIds, loadAffiliateCatalogGate } from "../lib/affiliateCatalogGate";
import { guardAffiliateFeature } from "../lib/affiliateFeaturePublish";
import { router, publicProcedure, adminProcedure, distributorProcedure } from "../_core/trpc";
import { getDb } from "../db";
import { distributors, hardwareCategoryAffiliateMarkups, hardwareShippingProfiles, vendorProducts } from "../../drizzle/schema";
import {
  HARDWARE_LINE_CODE,
  hardwareCheckoutEligibility,
  hardwareProfileIsComplete,
  hardwareVendorOriginZip,
} from "@shared/hardwareCommerce";
import { groupHardwareConfigurations } from "@shared/hardwareCatalogGrouping";
import { hardwareValuePackUnitPriceCents, validateHardwareValuePackGroup } from "@shared/hardwareValuePacks";
import { hardwareValuePackCatalog } from "../lib/hardwareValuePacks";
import { createFreightQuoteToken } from "../_core/freightQuoteToken";
import { loadAffiliateStorefrontPricing } from "../lib/affiliateStorefrontPricing";
import {
  loadHardwareCategoryAffiliateBps,
  storeHardwareLinePrice,
  storeHardwareMarkupBps,
  storeHardwareSubtotalCents,
  storeHardwareUnitPrice,
  storeHardwareUnitPriceCents,
} from "../lib/storeHardwarePrice";
import { filterOpenOriginZips } from "@shared/warehouseOpen";
import { closedWarehouseZipsByDistributor } from "../lib/warehouseRecords";

const listInput = z.object({
  category: z.string().trim().min(1).max(128).optional(),
  search: z.string().trim().max(120).optional(),
  limit: z.number().int().min(1).max(60).default(24),
  offset: z.number().int().min(0).default(0),
  affiliateSlug: z.string().trim().min(1).max(64).optional(),
});

const configurationListInput = z.object({
  collection: z.string().trim().min(1).max(128).optional(),
  productType: z.string().trim().min(1).max(128).optional(),
  search: z.string().trim().max(120).optional(),
  limit: z.number().int().min(1).max(60).default(24),
  offset: z.number().int().min(0).default(0),
  affiliateSlug: z.string().trim().min(1).max(64).optional(),
});

const selectedHardwareInput = z.object({
  vendorProductId: z.number().int().positive(),
  affiliateSlug: z.string().trim().min(1).max(64).optional(),
});

const hardwareLineInput = z.object({
  vendorProductId: z.number().int().positive(),
  qty: z.number().int().min(1).max(999),
  valuePackId: z.string().trim().min(1).max(80).optional(),
  valuePackTemplate: z.enum(["starter", "kitchen", "bath"]).optional(),
  valuePackRole: z.enum(["knob", "pull"]).optional(),
});

const deliveryAddressInput = z.object({
  line1: z.string().trim().min(3).max(256),
  line2: z.string().trim().max(256).nullable().optional(),
  city: z.string().trim().min(2).max(128),
  state: z.string().trim().regex(/^[A-Za-z]{2}$/),
  zip: z.string().trim().regex(/^\d{5}(?:-\d{4})?$/),
});

const hardwareProfileInput = z.object({
  enabled: z.boolean(),
  packageLengthIn: z.number().positive().max(999).nullable(),
  packageWidthIn: z.number().positive().max(999).nullable(),
  packageHeightIn: z.number().positive().max(999).nullable(),
  packageWeightLbs: z.number().positive().max(5000).nullable(),
  standaloneShippingCents: z.number().int().min(0).max(10000000).nullable(),
  sourceReference: z.string().trim().max(512).nullable(),
});

function publicHardwareConditions() {
  return and(
    eq(distributors.code, HARDWARE_LINE_CODE),
    eq(distributors.isActive, true),
    eq(vendorProducts.status, "approved"),
    eq(vendorProducts.isPublished, true),
    eq(vendorProducts.isAvailable, true),
  );
}

async function hardwareLineAndProfile(db: NonNullable<Awaited<ReturnType<typeof getDb>>>) {
  const [line] = await db
    .select({ id: distributors.id, warehouseZips: distributors.warehouseZips })
    .from(distributors)
    .where(eq(distributors.code, HARDWARE_LINE_CODE))
    .limit(1);
  if (!line) return { lineId: null, vendorOriginZip: null, profile: null };
  const [profile] = await db
    .select()
    .from(hardwareShippingProfiles)
    .where(eq(hardwareShippingProfiles.distributorId, line.id))
    .limit(1);
  const closed = (await closedWarehouseZipsByDistributor(db, [line.id])).get(line.id) ?? new Set<string>();
  const openWarehouseZips = filterOpenOriginZips(line.warehouseZips, closed);
  return {
    lineId: line.id,
    vendorOriginZip: hardwareVendorOriginZip(openWarehouseZips),
    profile: profile ?? null,
  };
}

async function excludeHiddenHardware(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  affiliateSlug: string | undefined,
  conditions: unknown[],
) {
  const ids = hiddenNumericIds(await loadAffiliateCatalogGate(db, affiliateSlug), "hardware");
  if (ids.length > 0) conditions.push(notInArray(vendorProducts.id, ids));
}

/**
 * Catalog prices use the same store pricing as checkout (sale price, category
 * markup, then list + store markup), so the catalog shows what is charged.
 * The pricing fields are selected under `pricing*` names and stripped from every
 * response: `yourCost` never leaves the server.
 */
const catalogPricingColumns = {
  pricingCost: vendorProducts.yourCost,
  pricingSalePrice: vendorProducts.affiliateSalePrice,
  pricingCategory: vendorProducts.category,
} as const;

type CatalogPricingRow = {
  listPrice: string | number | null;
  pricingCost: string | number | null;
  pricingSalePrice: string | number | null;
  pricingCategory: string | null;
};

async function catalogHardwarePricing(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  affiliateSlug?: string,
) {
  const storePricing = await loadAffiliateStorefrontPricing(affiliateSlug);
  const categoryBps = await loadHardwareCategoryAffiliateBps(db, storePricing);
  return {
    markupBps: storeHardwareMarkupBps(storePricing),
    unitPriceCents: (row: CatalogPricingRow) => storeHardwareUnitPriceCents({
      listPrice: row.listPrice,
      yourCost: row.pricingCost,
      affiliateSalePrice: row.pricingSalePrice,
      category: row.pricingCategory,
    }, storePricing, categoryBps),
  };
}

function withoutCatalogPricing<T extends CatalogPricingRow>(row: T): Omit<T, keyof typeof catalogPricingColumns> {
  const { pricingCost: _cost, pricingSalePrice: _sale, pricingCategory: _category, ...rest } = row;
  return rest;
}

/**
 * The response deliberately excludes `yourCost`, package fields, and all internal
 * supplier settings. Hardware becomes purchasable only through the profile-aware
 * checkout quote below; catalog browsing never treats missing shipping facts as a
 * reason to invent a parcel rate.
 */
export const hardwareRouter = router({
  /** Read-only vendor catalog for the dedicated hardware supplier profile. */
  vendorCatalog: distributorProcedure
    .input(z.object({ distributorId: z.number().optional(), limit: z.number().int().min(1).max(500).default(100), offset: z.number().int().min(0).default(0) }))
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      const lineId = ctx.isAdmin ? input.distributorId : ctx.distributorId;
      if (!lineId) throw new Error("Select a hardware vendor line before viewing its catalog.");
      const [line] = await db.select({ id: distributors.id })
        .from(distributors)
        .where(and(eq(distributors.id, lineId), eq(distributors.code, HARDWARE_LINE_CODE)))
        .limit(1);
      if (!line) throw new Error("This vendor is not the configured hardware supplier.");
      const [items, totals] = await Promise.all([
        db.select({
          id: vendorProducts.id,
          sku: vendorProducts.vendorSku,
          name: vendorProducts.name,
          description: vendorProducts.description,
          category: vendorProducts.category,
          collection: vendorProducts.hardwareCollection,
          productType: vendorProducts.hardwareProductType,
          finish: vendorProducts.hardwareFinish,
          configurationLabel: vendorProducts.hardwareConfigurationLabel,
          isAvailable: vendorProducts.isAvailable,
          isPublished: vendorProducts.isPublished,
          status: vendorProducts.status,
        })
          .from(vendorProducts)
          .where(eq(vendorProducts.distributorId, lineId))
          .orderBy(asc(vendorProducts.category), asc(vendorProducts.vendorSku))
          .limit(input.limit)
          .offset(input.offset),
        db.select({ count: count() })
          .from(vendorProducts)
          .where(eq(vendorProducts.distributorId, lineId)),
      ]);
      return { items, total: Number(totals[0]?.count ?? 0) };
    }),

  categories: publicProcedure.query(async () => {
    const db = await getDb();
    if (!db) return [] as { category: string; count: number }[];
    const rows = await db
      .select({ category: vendorProducts.category, count: count() })
      .from(vendorProducts)
      .innerJoin(distributors, eq(vendorProducts.distributorId, distributors.id))
      .where(publicHardwareConditions())
      .groupBy(vendorProducts.category)
      .orderBy(asc(vendorProducts.category));
    return rows
      .filter((row): row is { category: string; count: number } => Boolean(row.category?.trim()))
      .map((row) => ({ category: row.category, count: Number(row.count) }));
  }),

  configurationFilters: publicProcedure.query(async () => {
    const db = await getDb();
    if (!db) return { collections: [], productTypes: [] };
    const rows = await db
      .select({
        collection: vendorProducts.hardwareCollection,
        productType: vendorProducts.hardwareProductType,
      })
      .from(vendorProducts)
      .innerJoin(distributors, eq(vendorProducts.distributorId, distributors.id))
      .where(publicHardwareConditions());
    return {
      collections: Array.from(new Set(rows.map((row) => row.collection?.trim()).filter((value): value is string => Boolean(value)))).sort((a, b) => a.localeCompare(b)),
      productTypes: Array.from(new Set(rows.map((row) => row.productType?.trim()).filter((value): value is string => Boolean(value)))).sort((a, b) => a.localeCompare(b)),
    };
  }),

  /**
   * Ready-made knob + pull bundles. One pack option exists for each collection
   * and finish that has both a knob and a pull, priced from the same store
   * pricing the catalog and checkout use. A shopper can switch style and finish;
   * the browser never supplies a pack price.
   */
  valuePacks: publicProcedure
    .input(z.object({
      collection: z.string().trim().min(1).max(128).optional(),
      finish: z.string().trim().min(1).max(128).optional(),
      affiliateSlug: z.string().trim().min(1).max(64).optional(),
    }))
    .query(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) return { collections: [], selected: null, packs: [] };
      await guardAffiliateFeature(db, { role: ctx.user?.role, slug: input.affiliateSlug, feature: "hardware_catalog" });
      const catalogPricing = await catalogHardwarePricing(db, input.affiliateSlug);
      const conditions = [publicHardwareConditions()];
      await excludeHiddenHardware(db, input.affiliateSlug, conditions);
      const rows = await db
        .select({
          id: vendorProducts.id,
          sku: vendorProducts.vendorSku,
          name: vendorProducts.name,
          collection: vendorProducts.hardwareCollection,
          productType: vendorProducts.hardwareProductType,
          finish: vendorProducts.hardwareFinish,
          configurationLabel: vendorProducts.hardwareConfigurationLabel,
          imageUrl: vendorProducts.imageUrl,
          listPrice: vendorProducts.listPrice,
          ...catalogPricingColumns,
        })
        .from(vendorProducts)
        .innerJoin(distributors, eq(vendorProducts.distributorId, distributors.id))
        .where(and(...conditions));
      return hardwareValuePackCatalog(rows.map((row) => ({
        id: row.id,
        sku: row.sku,
        name: row.name,
        collection: row.collection,
        productType: row.productType,
        finish: row.finish,
        configurationLabel: row.configurationLabel,
        imageUrl: row.imageUrl,
        unitPriceCents: catalogPricing.unitPriceCents(row),
      })), input);
    }),

  /**
   * Reprice one saved Designer hardware selection at read time. The saved design
   * retains only the exact product identity and visual specification; this route
   * deliberately obtains a current public sell price rather than trusting a
   * historical browser value.
   */
  selected: publicProcedure.input(selectedHardwareInput).query(async ({ input, ctx }) => {
    const db = await getDb();
    if (!db) return null;
    await guardAffiliateFeature(db, { role: ctx.user?.role, slug: input.affiliateSlug, feature: "hardware_catalog" });
    const catalogPricing = await catalogHardwarePricing(db, input.affiliateSlug);
    const hiddenIds = hiddenNumericIds(await loadAffiliateCatalogGate(db, input.affiliateSlug), "hardware");
    const [item] = await db
      .select({
        id: vendorProducts.id,
        sku: vendorProducts.vendorSku,
        name: vendorProducts.name,
        description: vendorProducts.description,
        collection: vendorProducts.hardwareCollection,
        productType: vendorProducts.hardwareProductType,
        finish: vendorProducts.hardwareFinish,
        configurationKey: vendorProducts.hardwareConfigurationKey,
        configurationLabel: vendorProducts.hardwareConfigurationLabel,
        listPrice: vendorProducts.listPrice,
        imageUrl: vendorProducts.imageUrl,
        ...catalogPricingColumns,
      })
      .from(vendorProducts)
      .innerJoin(distributors, eq(vendorProducts.distributorId, distributors.id))
      .where(and(publicHardwareConditions(), eq(vendorProducts.id, input.vendorProductId)))
      .limit(1);
    if (!item || hiddenIds.includes(item.id)) return null;
    const unitPriceCents = catalogPricing.unitPriceCents(item);
    if (unitPriceCents == null) return null;
    return {
      ...withoutCatalogPricing(item),
      unitPriceCents,
      affiliateMarkupBps: catalogPricing.markupBps,
    };
  }),

  listConfigurations: publicProcedure.input(configurationListInput).query(async ({ input, ctx }) => {
    const db = await getDb();
    if (!db) return { items: [], hasMore: false, affiliateMarkupBps: 0 };
    await guardAffiliateFeature(db, { role: ctx.user?.role, slug: input.affiliateSlug, feature: "hardware_catalog" });
    const catalogPricing = await catalogHardwarePricing(db, input.affiliateSlug);
    const conditions = [publicHardwareConditions()];
    await excludeHiddenHardware(db, input.affiliateSlug, conditions);
    if (input.collection) conditions.push(eq(vendorProducts.hardwareCollection, input.collection));
    if (input.productType) conditions.push(eq(vendorProducts.hardwareProductType, input.productType));
    const rows = await db
      .select({
        id: vendorProducts.id,
        vendorSku: vendorProducts.vendorSku,
        name: vendorProducts.name,
        description: vendorProducts.description,
        collection: vendorProducts.hardwareCollection,
        productType: vendorProducts.hardwareProductType,
        finish: vendorProducts.hardwareFinish,
        configurationKey: vendorProducts.hardwareConfigurationKey,
        configurationLabel: vendorProducts.hardwareConfigurationLabel,
        listPrice: vendorProducts.listPrice,
        imageUrl: vendorProducts.imageUrl,
        ...catalogPricingColumns,
      })
      .from(vendorProducts)
      .innerJoin(distributors, eq(vendorProducts.distributorId, distributors.id))
      .where(and(...conditions));
    const configurations = groupHardwareConfigurations(rows.map((row) => ({
      id: row.id,
      sku: row.vendorSku,
      name: row.name,
      description: row.description,
      collection: row.collection,
      productType: row.productType,
      finish: row.finish,
      configurationKey: row.configurationKey,
      configurationLabel: row.configurationLabel,
      imageUrl: row.imageUrl,
      unitPriceCents: catalogPricing.unitPriceCents(row),
    })), input.search);
    const items = configurations.slice(input.offset, input.offset + input.limit);
    return {
      items,
      hasMore: input.offset + items.length < configurations.length,
      affiliateMarkupBps: catalogPricing.markupBps,
    };
  }),

  list: publicProcedure.input(listInput).query(async ({ input, ctx }) => {
    const db = await getDb();
    if (!db) return { items: [], total: 0 };
    await guardAffiliateFeature(db, { role: ctx.user?.role, slug: input.affiliateSlug, feature: "hardware_catalog" });
    const catalogPricing = await catalogHardwarePricing(db, input.affiliateSlug);
    const conditions = [publicHardwareConditions()];
    await excludeHiddenHardware(db, input.affiliateSlug, conditions);
    if (input.category) conditions.push(eq(vendorProducts.category, input.category));
    if (input.search) {
      const term = `%${input.search}%`;
      conditions.push(or(
        like(vendorProducts.vendorSku, term),
        like(vendorProducts.name, term),
        like(vendorProducts.description, term),
        like(vendorProducts.category, term),
      ));
    }
    const where = and(...conditions);
    const [items, totals] = await Promise.all([
      db.select({
        id: vendorProducts.id,
        sku: vendorProducts.vendorSku,
        name: vendorProducts.name,
        description: vendorProducts.description,
        category: vendorProducts.category,
        listPrice: vendorProducts.listPrice,
        imageUrl: vendorProducts.imageUrl,
        ...catalogPricingColumns,
      })
        .from(vendorProducts)
        .innerJoin(distributors, eq(vendorProducts.distributorId, distributors.id))
        .where(where)
        .orderBy(asc(vendorProducts.category), asc(vendorProducts.name), asc(vendorProducts.vendorSku))
        .limit(input.limit)
        .offset(input.offset),
      db.select({ count: count() })
        .from(vendorProducts)
        .innerJoin(distributors, eq(vendorProducts.distributorId, distributors.id))
        .where(where),
    ]);
    return {
      items: items.map((item) => ({
        ...withoutCatalogPricing(item),
        unitPriceCents: catalogPricing.unitPriceCents(item),
      })),
      total: Number(totals[0]?.count ?? 0),
      affiliateMarkupBps: catalogPricing.markupBps,
    };
  }),

  checkoutStatus: publicProcedure
    .input(z.object({ containsKitchenMerchandise: z.boolean().default(false) }).optional())
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) return { checkoutEnabled: false, promotionAvailable: false };
      const { profile, vendorOriginZip } = await hardwareLineAndProfile(db);
      return {
        checkoutEnabled: hardwareProfileIsComplete(profile) && Boolean(vendorOriginZip),
        promotionAvailable: hardwareProfileIsComplete(profile) && Boolean(vendorOriginZip) && input?.containsKitchenMerchandise === true,
      };
    }),

  quote: publicProcedure
    .input(z.object({
      items: z.array(hardwareLineInput).min(1).max(100),
      affiliateSlug: z.string().trim().min(1).max(64).optional(),
      containsKitchenMerchandise: z.boolean().default(false),
      deliveryAddress: deliveryAddressInput,
    }))
    .query(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      await guardAffiliateFeature(db, { role: ctx.user?.role, slug: input.affiliateSlug, feature: "hardware_catalog" });
      const { lineId, profile, vendorOriginZip } = await hardwareLineAndProfile(db);
      // Priced exactly like order submit (lib/storeHardwarePrice), with the same
      // store pricing loader, so the token's subtotal matches at submit.
      const storePricing = await loadAffiliateStorefrontPricing(input.affiliateSlug);
      if (!lineId) return { available: false, totalCents: 0, merchandiseCents: 0, shippingCents: null, promotionApplied: false, reason: "Hardware Resources is not configured." };
      const requestedIds = input.items.map((item) => item.vendorProductId);
      const hiddenIds = new Set(hiddenNumericIds(await loadAffiliateCatalogGate(db, input.affiliateSlug), "hardware"));
      const ids = requestedIds.filter((id) => !hiddenIds.has(id));
      if (ids.length !== requestedIds.length) return { available: false, totalCents: 0, merchandiseCents: 0, shippingCents: null, promotionApplied: false, reason: "A hardware item is not offered on this storefront.", quoteToken: null, shipment: null };
      const products = await db
        .select({
          id: vendorProducts.id,
          listPrice: vendorProducts.listPrice,
          yourCost: vendorProducts.yourCost,
          affiliateSalePrice: vendorProducts.affiliateSalePrice,
          category: vendorProducts.category,
          hardwareCollection: vendorProducts.hardwareCollection,
          hardwareProductType: vendorProducts.hardwareProductType,
          hardwareFinish: vendorProducts.hardwareFinish,
        })
        .from(vendorProducts)
        .where(and(
          eq(vendorProducts.distributorId, lineId),
          eq(vendorProducts.status, "approved"),
          eq(vendorProducts.isPublished, true),
          eq(vendorProducts.isAvailable, true),
        ));
      const byId = new Map(products.map((product) => [product.id, product]));
      const categoryBps = await loadHardwareCategoryAffiliateBps(db, storePricing);
      const regularUnitById = new Map<number, number>();
      for (const item of input.items) {
        const product = byId.get(item.vendorProductId);
        // Submit refuses a product without a cost, so the quote does too.
        const unitPrice = product && product.yourCost != null
          ? storeHardwareUnitPrice(product, storePricing, categoryBps)
          : null;
        if (!product || unitPrice == null || unitPrice <= 0) return { available: false, totalCents: 0, merchandiseCents: 0, shippingCents: null, promotionApplied: false, reason: "One or more selected hardware items are no longer available at a current price." };
        regularUnitById.set(product.id, unitPrice);
      }

      // A Value Pack reduces the per-unit sell price, so the signed quote
      // subtotal must use the same discounted price order submit computes.
      const packUnitByKey = new Map<string, number>();
      const packGroups = new Map<string, typeof input.items>();
      for (const item of input.items) {
        if (!item.valuePackId) continue;
        const group = packGroups.get(item.valuePackId) ?? [];
        group.push(item);
        packGroups.set(item.valuePackId, group);
      }
      for (const [packId, group] of Array.from(packGroups)) {
        const validation = validateHardwareValuePackGroup(group.map((item) => {
          const product = byId.get(item.vendorProductId)!;
          return {
            valuePackId: packId,
            valuePackTemplate: item.valuePackTemplate,
            valuePackRole: item.valuePackRole,
            vendorProductId: product.id,
            qty: item.qty,
            collection: product.hardwareCollection,
            finish: product.hardwareFinish,
            productType: product.hardwareProductType,
            regularUnitCents: Math.round(regularUnitById.get(product.id)! * 100),
          };
        }));
        if (!validation.ok) {
          return { available: false, totalCents: 0, merchandiseCents: 0, shippingCents: null, promotionApplied: false, reason: validation.reason, quoteToken: null, shipment: null };
        }
        for (const item of group) {
          const product = byId.get(item.vendorProductId)!;
          const packUnitCents = hardwareValuePackUnitPriceCents(
            Math.round(regularUnitById.get(product.id)! * 100),
            validation.template.discountBps,
          );
          if (packUnitCents == null) {
            return { available: false, totalCents: 0, merchandiseCents: 0, shippingCents: null, promotionApplied: false, reason: "A Value Pack price is unavailable.", quoteToken: null, shipment: null };
          }
          packUnitByKey.set(`${packId}:${product.id}`, packUnitCents);
        }
      }
      const linePrices = input.items.map((item) => {
        const product = byId.get(item.vendorProductId)!;
        const packUnitCents = item.valuePackId
          ? packUnitByKey.get(`${item.valuePackId}:${product.id}`)
          : null;
        const unitPrice = packUnitCents == null ? regularUnitById.get(product.id)! : packUnitCents / 100;
        return storeHardwareLinePrice(unitPrice, item.qty);
      });
      const merchandiseCents = storeHardwareSubtotalCents(linePrices);
      const units = input.items.reduce((sum, item) => sum + item.qty, 0);
      // Site policy: hardware (knobs, pulls, hinges, and other hardware) ships free.
      const eligibility = units > 0
        ? { eligible: true, shippingCents: 0, promotionApplied: true, reason: "Hardware ships free." }
        : hardwareCheckoutEligibility({
            profile,
            vendorOriginZip,
            hardwareUnits: units,
            containsKitchenMerchandise: input.containsKitchenMerchandise,
          });
      const shippingCents = 0;
      const quoteToken = eligibility.eligible
          ? createFreightQuoteToken({
            totalCents: shippingCents,
            merchandiseSubtotalCents: merchandiseCents,
            deliveryAddress: input.deliveryAddress,
            residential: false,
            liftgate: false,
            quoteKind: "hardware",
            hardwareShippingMode: "policy_free",
            originZip: vendorOriginZip ?? undefined,
            items: input.items.map((item) => ({ vendorProductId: item.vendorProductId, qty: item.qty })),
          })
        : null;
      return {
        available: eligibility.eligible,
        merchandiseCents,
        shippingCents,
        totalCents: eligibility.eligible ? merchandiseCents + shippingCents : 0,
        promotionApplied: true,
        reason: eligibility.reason,
        quoteToken,
        shipment: eligibility.eligible ? {
          originZip: vendorOriginZip,
          packageCount: 1,
          packageLengthIn: profile?.packageLengthIn ?? null,
          packageWidthIn: profile?.packageWidthIn ?? null,
          packageHeightIn: profile?.packageHeightIn ?? null,
          packageWeightLbs: profile?.packageWeightLbs ?? null,
        } : null,
      };
    }),

  adminGetShippingProfile: adminProcedure.query(async () => {
    const db = await getDb();
    if (!db) return { profile: null, vendorOriginZip: null, checkoutEnabled: false };
    const { profile, vendorOriginZip } = await hardwareLineAndProfile(db);
    return { profile, vendorOriginZip, checkoutEnabled: hardwareProfileIsComplete(profile) && Boolean(vendorOriginZip) };
  }),

  adminSaveShippingProfile: adminProcedure
    .input(hardwareProfileInput)
    .mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new Error("Database not available");
      const { lineId, profile, vendorOriginZip } = await hardwareLineAndProfile(db);
      if (!lineId) throw new Error("Hardware Resources supplier line is not configured.");
      const values = {
        ...input,
        sourceReference: input.sourceReference?.trim() || null,
        packageLengthIn: input.packageLengthIn == null ? null : input.packageLengthIn.toFixed(2),
        packageWidthIn: input.packageWidthIn == null ? null : input.packageWidthIn.toFixed(2),
        packageHeightIn: input.packageHeightIn == null ? null : input.packageHeightIn.toFixed(2),
        packageWeightLbs: input.packageWeightLbs == null ? null : input.packageWeightLbs.toFixed(2),
        profileRevision: (profile?.profileRevision ?? 0) + 1,
      };
      if (input.enabled && (!hardwareProfileIsComplete(values) || !vendorOriginZip)) {
        throw new Error("Set the hardware vendor profile ZIP, one consolidated package’s dimensions and weight, a standalone shipping amount, and a source reference before enabling hardware checkout.");
      }
      if (profile) await db.update(hardwareShippingProfiles).set(values).where(eq(hardwareShippingProfiles.id, profile.id));
      else await db.insert(hardwareShippingProfiles).values({ distributorId: lineId, ...values });
      return { checkoutEnabled: hardwareProfileIsComplete(values) && Boolean(vendorOriginZip) };
    }),

  getAffiliateMarkups: adminProcedure.query(async () => {
    const db = await getDb();
    if (!db) return [] as Array<{ category: string; productCount: number; avgCost: number | null; affiliateMarkupBps: number | null }>;
    const [stats, stored] = await Promise.all([
      db.select({
        category: vendorProducts.category,
        productCount: count(),
        avgCost: sql<number>`avg(case when ${vendorProducts.yourCost} > 0 then ${vendorProducts.yourCost} when ${vendorProducts.listPrice} > 0 then ${vendorProducts.listPrice} else null end)`,
      })
        .from(vendorProducts)
        .innerJoin(distributors, eq(vendorProducts.distributorId, distributors.id))
        .where(publicHardwareConditions())
        .groupBy(vendorProducts.category)
        .orderBy(asc(vendorProducts.category)),
      db.select({
        category: hardwareCategoryAffiliateMarkups.category,
        affiliateMarkupBps: hardwareCategoryAffiliateMarkups.affiliateMarkupBps,
      }).from(hardwareCategoryAffiliateMarkups),
    ]);
    const affiliateByCategory = new Map(stored.map((row) => [row.category, row.affiliateMarkupBps]));
    return stats
      .filter((row): row is typeof row & { category: string } => Boolean(row.category?.trim()))
      .map((row) => ({
        category: row.category,
        productCount: Number(row.productCount),
        avgCost: row.avgCost == null ? null : Number(row.avgCost),
        affiliateMarkupBps: affiliateByCategory.get(row.category) ?? null,
      }));
  }),

  setAffiliateMarkup: adminProcedure
    .input(z.object({
      category: z.string().trim().min(1).max(128),
      affiliateMarkupBps: z.number().int().min(0).max(100000).nullable(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) return { success: false } as const;
      await db.insert(hardwareCategoryAffiliateMarkups).values({
        category: input.category,
        affiliateMarkupBps: input.affiliateMarkupBps,
        updatedByOpenId: ctx.user.openId,
      }).onDuplicateKeyUpdate({
        set: {
          affiliateMarkupBps: input.affiliateMarkupBps,
          updatedByOpenId: ctx.user.openId,
        },
      });
      return { success: true } as const;
    }),

  setAffiliateSalePrice: adminProcedure
    .input(z.object({
      id: z.number().int().positive(),
      affiliateSalePrice: z.number().positive().max(99_999_999.99).nullable(),
    }))
    .mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) return { success: false } as const;
      const [existing] = await db
        .select({ id: vendorProducts.id })
        .from(vendorProducts)
        .innerJoin(distributors, eq(vendorProducts.distributorId, distributors.id))
        .where(and(eq(vendorProducts.id, input.id), eq(distributors.code, HARDWARE_LINE_CODE)))
        .limit(1);
      if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "Hardware product not found." });
      await db.update(vendorProducts).set({
        affiliateSalePrice: input.affiliateSalePrice == null ? null : input.affiliateSalePrice.toFixed(2),
        affiliateSalePriceUpdatedAt: new Date(),
        affiliateSalePriceUpdatedByOpenId: ctx.user.openId,
      }).where(eq(vendorProducts.id, input.id));
      return { success: true } as const;
    }),

  adminSearchAffiliateSale: adminProcedure
    .input(z.object({
      query: z.string().trim().min(1).max(120),
      limit: z.number().int().min(1).max(20).default(8),
    }))
    .query(async ({ input }) => {
      const db = await getDb();
      if (!db) return [];
      const q = `%${input.query}%`;
      return db.select({
        id: vendorProducts.id,
        vendorSku: vendorProducts.vendorSku,
        name: vendorProducts.name,
        category: vendorProducts.category,
        yourCost: vendorProducts.yourCost,
        listPrice: vendorProducts.listPrice,
        affiliateSalePrice: vendorProducts.affiliateSalePrice,
      })
        .from(vendorProducts)
        .innerJoin(distributors, eq(vendorProducts.distributorId, distributors.id))
        .where(and(
          eq(distributors.code, HARDWARE_LINE_CODE),
          or(like(vendorProducts.vendorSku, q), like(vendorProducts.name, q), like(vendorProducts.category, q)),
        ))
        .orderBy(asc(vendorProducts.vendorSku))
        .limit(input.limit);
    }),
});
