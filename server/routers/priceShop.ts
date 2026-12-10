import { z } from "zod";
import { eq, and, or, isNull, inArray, desc } from "drizzle-orm";
import { publicProcedure, protectedProcedure, router } from "../_core/trpc";
import { getDb, notInConflict, getPricingSettings } from "../db";
import { getPricingSettingsForViewer } from "../lib/affiliateContractorPricing";
import {
  cabinets,
  distributors,
  doorStyles,
  distributorSkus,
  pelicanCategoryMarkups,
  priceShopSnapshots,
  bundleDeals,
  kitchenDesigns,
} from "../../drizzle/schema";
import { pelicanProducts } from "../../drizzle/pelicanSchema";
import { positiveAuthorizedSurfaceBase } from "../../shared/surfacePricing";
import { resolveStorefrontTier, visiblePricesForViewer } from "../../shared/pricingTier";
import { sellPriceForTier } from "@shared/margins";
import { TRPCError } from "@trpc/server";
import { resolveAffiliateAccess } from "../lib/affiliateAccess";
import { guardAffiliateFeature } from "../lib/affiliateFeaturePublish";
import { resolveRequestStoreScope } from "../lib/affiliateHostScope";
import { storagePut } from "../storage";
import { bundlePricePairs, bundleSurfaceIds, calculateCurrentBundlePrice, publishedBundlePrice, type BundlePriceCandidate, type BundleSnapshotLike } from "../lib/bundleDealPricing";
import { decidePackageAccess, planKitchenPackageCopy, resolvePackagePrice, type PackageLineItem } from "@shared/kitchenPackage";
import { decideAssistAccess } from "@shared/customerDirectory";
import { LAYOUT_10X10, LAYOUT_19L } from "@shared/priceShopLayout";
import { quotePriceShopStyles } from "../priceShopQuote";

/**
 * A package row without its cost. `bundle_deals.yourCost` is the package's
 * business cost; a public read (getBundleDeal, opened by any shopper) must
 * never return it.
 */
export function withoutBundleCost<T extends { yourCost?: unknown }>(row: T): Omit<T, "yourCost"> {
  const { yourCost: _cost, ...rest } = row;
  return rest;
}

type BundlePricingRow = {
  designSnapshot: unknown;
  styleId: number | null;
  lockedDistributorId: number | null;
  homeownerPrice: string | null;
  bomSnapshotTotal?: string | null;
};

const DEFAULT_PELICAN_MARKUP_BPS: Record<string, number> = {
  Flooring: 6500,
  "Tile & Mosaic": 5500,
  "Sinks & Faucets": 3800,
  "Toilets & Bidets": 3500,
  "Shower & Bath": 2200,
  "Quartz Slabs (Countertops)": 1800,
};

/** Admin margin cost. A positive landed cost wins; otherwise a positive list price. */
export function priceShopMarginUnitCost(row: { yourCost: string | number | null; listPrice: string | number | null }): number | null {
  return positiveAuthorizedSurfaceBase({
    yourCost: row.yourCost == null ? null : String(row.yourCost),
    listPrice: row.listPrice == null ? null : String(row.listPrice),
  });
}

export function currentSurfaceHomeownerPrice(
  product: { listPrice: string | null; yourCost: string | null; category: string },
  markupByCategory: Map<string, number>,
): number | null {
  const cost = positiveAuthorizedSurfaceBase(product);
  if (cost == null) return null;
  const markupBps = markupByCategory.get(product.category) ?? DEFAULT_PELICAN_MARKUP_BPS[product.category] ?? 0;
  return Math.round(cost * (1 + markupBps / 10000) * 100) / 100;
}

/**
 * Reprices a list of saved bundle snapshots at read time. This deliberately
 * does not use the total saved when the bundle was created: storefronts and
 * dashboards always display the current active catalog total instead.
 */
async function withCurrentBundleHomeownerPrices<T extends BundlePricingRow>(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  rows: T[],
) {
  const requestedPairs = rows.flatMap((row) => bundlePricePairs(row.designSnapshot as BundleSnapshotLike, row.styleId));
  const requestedSurfaceIds = Array.from(new Set(rows.flatMap((row) => bundleSurfaceIds(row.designSnapshot as BundleSnapshotLike))));
  const masterCodes = Array.from(new Set(requestedPairs.map((pair) => pair.masterCode)));
  const styleIds = Array.from(new Set(requestedPairs.map((pair) => pair.styleId)));
  const pricingSettings = await getPricingSettings();

  let candidates: BundlePriceCandidate[] = [];
  let surfaceCandidates: Array<{ id: number; homeownerPrice: number | null }> = [];
  if (masterCodes.length > 0 && styleIds.length > 0) {
    const currentRows = await db
      .select({
        masterCode: cabinets.masterCode,
        styleId: distributorSkus.styleId,
        distributorId: distributorSkus.distributorId,
        listPrice: distributorSkus.listPrice,
        adjustedListPrice: distributorSkus.adjustedListPrice,
        wholesalePrice: distributorSkus.wholesalePrice,
        contractorPrice: distributorSkus.contractorPrice,
        homeownerPrice: distributorSkus.homeownerPrice,
      })
      .from(distributorSkus)
      .innerJoin(cabinets, eq(cabinets.id, distributorSkus.cabinetId))
      .innerJoin(distributors, eq(distributors.id, distributorSkus.distributorId))
      .where(
        and(
          inArray(cabinets.masterCode, masterCodes),
          inArray(distributorSkus.styleId, styleIds),
          eq(distributorSkus.isAvailable, true),
          eq(distributorSkus.isPublished, true),
          eq(distributors.isActive, true),
          notInConflict(),
        ),
      );

    candidates = currentRows.map((row) => ({
      masterCode: row.masterCode,
      styleId: Number(row.styleId),
      distributorId: Number(row.distributorId),
      homeownerPrice: sellPriceForTier(row, pricingSettings, "homeowner"),
    }));
  }

  if (requestedSurfaceIds.length > 0) {
    const [surfaceRows, markupRows] = await Promise.all([
      db.select({
        id: pelicanProducts.id,
        category: pelicanProducts.category,
        listPrice: pelicanProducts.listPrice,
        yourCost: pelicanProducts.yourCost,
      }).from(pelicanProducts).where(and(inArray(pelicanProducts.id, requestedSurfaceIds), eq(pelicanProducts.isActive, true))),
      db.select({ category: pelicanCategoryMarkups.category, markupBps: pelicanCategoryMarkups.markupBps }).from(pelicanCategoryMarkups),
    ]);
    const markupByCategory = new Map(markupRows.map((row) => [row.category, row.markupBps]));
    surfaceCandidates = surfaceRows.map((row) => ({
      id: row.id,
      homeownerPrice: currentSurfaceHomeownerPrice(row, markupByCategory),
    }));
  }

  return rows.map((row) => {
    const livePrice = calculateCurrentBundlePrice({
      snapshot: row.designSnapshot as BundleSnapshotLike,
      bundleStyleId: row.styleId,
      lockedDistributorId: row.lockedDistributorId,
      candidates,
      surfaceCandidates,
    });
    const savedHomeownerPrice = publishedBundlePrice(row.homeownerPrice);
    const bomBaseline = publishedBundlePrice(row.bomSnapshotTotal);
    const currentHomeownerPrice = livePrice.total?.toFixed(2) ?? null;
    const compared = bomBaseline ?? savedHomeownerPrice;
    const currentPriceStatus = currentHomeownerPrice === null
      ? "incomplete" as const
      : compared === null || Number(compared) !== Number(currentHomeownerPrice)
        ? "needs_refresh" as const
        : "current" as const;
    return {
      ...row,
      // A package intentionally keeps its approved storefront amount. A cost,
      // price, or SKU mapping change therefore requires its owner to refresh
      // the package instead of silently changing a shopper's kit total.
      homeownerPrice: savedHomeownerPrice,
      displayPrice: savedHomeownerPrice,
      currentHomeownerPrice,
      currentPriceStatus,
      currentPriceMissingItemCount: livePrice.missingItemCount,
      fixtureCount: bundleSurfaceIds(row.designSnapshot as BundleSnapshotLike).length,
    };
  });
}

export const priceShopRouter = router({
  // Returns the layout definition (no pricing) for the UI to render the diagram
  getLayout: publicProcedure.query(() => {
    return {
      name: "The 19'L",
      description:
        "A common L-shaped kitchen layout (90\" × 138\") used across all styles and brands for easy comparison.",
      totalLinearFeet: 19,
      items: LAYOUT_19L.map((i) => ({
        masterCode: i.masterCodes[0],
        label: i.label,
        qty: i.qty,
      })),
    };
  }),

  // Prices the full 19'L layout across all available door styles.
  // Returns one entry per style with total price and per-cabinet breakdown.
  // Admin users also see yourCost for margin visibility.
  priceAllStyles: publicProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return [];
    return quotePriceShopStyles({
      db,
      lines: LAYOUT_19L,
      viewerTier: resolveStorefrontTier(ctx.user),
      isAdmin: ctx.user?.role === "admin",
      pricingSettings: await getPricingSettingsForViewer(ctx.user),
    });
  }),

  // ─── 10×10 Layout Pricing ────────────────────────────────────────────────────
  get10x10Layout: publicProcedure.query(() => {
    return {
      name: "The 10×10",
      description: "Industry-standard 10×10 kitchen benchmark (120\" × 120\"). No trim, crown, or lazy Susan. Standard 30\" wall cabinets. Shipping not included.",
      totalLinearFeet: 20,
      items: LAYOUT_10X10.map((i) => ({
        masterCode: i.masterCodes[0],
        label: i.label,
        qty: i.qty,
      })),
    };
  }),

  price10x10Styles: publicProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return [];
    return quotePriceShopStyles({
      db,
      lines: LAYOUT_10X10,
      viewerTier: resolveStorefrontTier(ctx.user),
      isAdmin: ctx.user?.role === "admin",
      pricingSettings: await getPricingSettingsForViewer(ctx.user),
    });
  }),

  // Whole Price Shop kitchen as cart lines. The shopper cart is client-side
  // (CartContext.addItem). Call this, then addItem once per returned line.
  // masterCode is the published cabinet that owns the SKU. priceLocked keeps
  // the Price Shop price through design.priceForCartItems and checkout.
  //
  //   const kitchen = await trpc.priceShop.cartForStyle.query({ layout: "19L", styleId })
  //   for (const line of kitchen.lines) addItem({
  //     masterCode: line.masterCode, name: line.name, styleId: line.styleId,
  //     styleLabel: kitchen.styleLabel ?? "", distributorId: line.distributorId,
  //     tier, unitPrice: line.unitPrice, qty: line.qty, priceLocked: true,
  //     catalogImageUrl: line.catalogImageUrl, category: line.category,
  //   })
  cartForStyle: publicProcedure
    .input(z.object({
      layout: z.enum(["19L", "10x10"]),
      styleId: z.number().int().positive(),
    }))
    .query(async ({ ctx, input }) => {
      const lines = input.layout === "19L" ? LAYOUT_19L : LAYOUT_10X10;
      const db = await getDb();
      const empty = {
        layout: input.layout,
        styleId: input.styleId,
        styleLabel: null as string | null,
        hasAlternative: false,
        completeness: 0,
        totalPrice: null as string | null,
        missingLabels: lines.map((line) => line.label),
        lines: [] as Array<{
          cabinetId: number;
          skuId: number;
          platformSku: string | null;
          masterCode: string;
          name: string;
          styleId: number;
          distributorId: number;
          unitPrice: number;
          qty: number;
          priceLocked: true;
          isAlternative: boolean;
          alternativeMasterCode: string | null;
          alternativeReason: string | null;
          requestedMasterCode: string;
          requestedLabel: string;
          category: string | null;
          catalogImageUrl: string | null;
        }>,
      };
      if (!db) return empty;
      const styles = await quotePriceShopStyles({
        db,
        lines,
        viewerTier: resolveStorefrontTier(ctx.user),
        isAdmin: ctx.user?.role === "admin",
        pricingSettings: await getPricingSettingsForViewer(ctx.user),
      });
      const style = styles.find((row) => row.styleId === input.styleId);
      if (!style) return empty;
      return {
        layout: input.layout,
        styleId: style.styleId,
        styleLabel: style.name,
        hasAlternative: style.hasAlternative,
        completeness: style.completeness,
        totalPrice: style.totalPrice,
        missingLabels: style.breakdown.filter((line) => !line.available).map((line) => line.label),
        lines: style.breakdown.flatMap((line) => {
          if (!line.available || line.cabinetId == null || line.skuId == null || line.distributorId == null || line.pricedMasterCode == null || line.unitPrice == null || line.cartName == null) return [];
          return [{
            cabinetId: line.cabinetId,
            skuId: line.skuId,
            platformSku: line.platformSku,
            masterCode: line.pricedMasterCode,
            name: line.cartName,
            styleId: style.styleId,
            distributorId: line.distributorId,
            unitPrice: Number(line.unitPrice),
            qty: line.qty,
            priceLocked: true as const,
            isAlternative: line.isAlternative,
            alternativeMasterCode: line.alternativeMasterCode,
            alternativeReason: line.alternativeReason,
            requestedMasterCode: line.masterCode,
            requestedLabel: line.label,
            category: line.category,
            catalogImageUrl: line.catalogImageUrl,
          }];
        }),
      };
    }),

  // ─── Price Shop Snapshots ─────────────────────────────────────────────────────
  saveSnapshot: protectedProcedure
    .input(z.object({
      name: z.string().min(1).max(200),
      layoutType: z.enum(["10x10", "19L"]).default("10x10"),
      data: z.array(z.any()),
    }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      await db.insert(priceShopSnapshots).values({
        name: input.name,
        layoutType: input.layoutType,
        snapshotData: input.data,
        totalStyles: input.data.length,
        createdBy: ctx.user.id,
      });
      return { ok: true };
    }),

  listSnapshots: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
    const db = await getDb();
    if (!db) return [];
    return db.select().from(priceShopSnapshots).orderBy(desc(priceShopSnapshots.createdAt));
  }),

  deleteSnapshot: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      await db.delete(priceShopSnapshots).where(eq(priceShopSnapshots.id, input.id));
      return { ok: true };
    }),

  // ─── Bundle Deals ─────────────────────────────────────────────────────────────
  saveBundleDeal: protectedProcedure
    .input(z.object({
      name: z.string().min(1).max(200),
      description: z.string().optional(),
      designSnapshot: z.any(),
      styleId: z.number().optional(),
      styleName: z.string().optional(),
      homeownerPrice: z.number().optional(),
      yourCost: z.number().optional(),
      roomWidthInches: z.number().optional(),
      roomDepthInches: z.number().optional(),
      cabinetCount: z.number().default(0),
      floorPlanImageUrl: z.string().optional(),
      heroImageUrl: z.string().max(512).optional(),
      affiliateId: z.number().optional(),
      distributorId: z.number().optional(),
      lockedDistributorId: z.number().optional(),
      sourceDesignId: z.number().int().positive().nullable().optional(),
      lineItems: z.array(z.object({
        label: z.string(),
        code: z.string(),
        category: z.string(),
        supplier: z.string(),
        qty: z.number(),
        unitPrice: z.number().nullable(),
        lineTotal: z.number().nullable(),
        section: z.enum(["cabinet", "other"]),
      })).optional(),
      priceOverride: z.number().min(0).nullable().optional(),
      discountAmount: z.number().min(0).nullable().optional(),
      layoutLabel: z.string().max(64).optional(),
      doorColor: z.string().max(128).optional(),
      featuredOnHome: z.boolean().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const access = ctx.user.role === "admin" ? null : await resolveAffiliateAccess(db, ctx.user);
      const packageAccess = decidePackageAccess({
        role: ctx.user.role,
        access,
        requestedAffiliateId: input.affiliateId ?? null,
      });
      let ownerAffiliateId: number | null = null;
      let ownerDistributorId: number | null = null;
      if (packageAccess.ok) {
        ownerAffiliateId = packageAccess.affiliateId;
      } else if (ctx.user.distributorId) {
        ownerDistributorId = ctx.user.distributorId;
      } else {
        throw new TRPCError({ code: "FORBIDDEN", message: packageAccess.message });
      }
      const lineItems = (input.lineItems ?? []) as PackageLineItem[];
      const price = resolvePackagePrice({
        lineItems,
        override: input.priceOverride,
        discount: input.discountAmount,
      });
      const finalPrice = lineItems.length > 0 ? price.finalPrice : (input.homeownerPrice ?? price.finalPrice);
      const planned = planKitchenPackageCopy({
        sourceDesignId: input.sourceDesignId ?? null,
        snapshot: input.designSnapshot as Record<string, unknown>,
        lineItems,
        price: { autoSum: lineItems.length > 0 ? price.autoSum : finalPrice, finalPrice },
        affiliateId: ownerAffiliateId,
        name: input.name,
      });
      if (planned.updatesSourceDesign || planned.movesSourceDesign) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "A kitchen package is a copy and cannot move the source design." });
      }
      const [result] = await db.insert(bundleDeals).values({
        name: planned.bundle.name,
        description: input.description,
        designSnapshot: planned.bundle.designSnapshot,
        styleId: input.styleId,
        styleName: input.styleName,
        homeownerPrice: planned.bundle.homeownerPrice,
        yourCost: input.yourCost?.toFixed(2),
        roomWidthInches: input.roomWidthInches,
        roomDepthInches: input.roomDepthInches,
        cabinetCount: input.cabinetCount,
        floorPlanImageUrl: input.floorPlanImageUrl,
        heroImageUrl: input.heroImageUrl,
        affiliateId: ownerAffiliateId,
        distributorId: ownerDistributorId,
        lockedDistributorId: input.lockedDistributorId ?? (ownerDistributorId ? ownerDistributorId : null),
        sourceDesignId: planned.bundle.sourceDesignId,
        lineItemsJson: lineItems,
        bomSnapshotTotal: planned.bundle.bomSnapshotTotal,
        priceOverride: input.priceOverride != null ? input.priceOverride.toFixed(2) : null,
        discountAmount: input.discountAmount != null ? input.discountAmount.toFixed(2) : null,
        priceSnapshottedAt: new Date(),
        layoutLabel: input.layoutLabel,
        doorColor: input.doorColor,
        featuredOnHome: input.featuredOnHome ?? false,
        createdBy: ctx.user.id,
      });
      return { ok: true, id: (result as { insertId?: number }).insertId ?? (result as unknown as [{ insertId: number }])[0]?.insertId };
    }),

  listBundleDeals: protectedProcedure
    .input(z.object({ affiliateId: z.number().optional(), distributorId: z.number().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return [];
      const selectFields = {
        id: bundleDeals.id,
        name: bundleDeals.name,
        description: bundleDeals.description,
        styleName: bundleDeals.styleName,
        styleId: bundleDeals.styleId,
        homeownerPrice: bundleDeals.homeownerPrice,
        yourCost: bundleDeals.yourCost,
        designSnapshot: bundleDeals.designSnapshot,
        lockedDistributorId: bundleDeals.lockedDistributorId,
        cabinetCount: bundleDeals.cabinetCount,
        isPublished: bundleDeals.isPublished,
        heroImageUrl: bundleDeals.heroImageUrl,
        floorPlanImageUrl: bundleDeals.floorPlanImageUrl,
        roomWidthInches: bundleDeals.roomWidthInches,
        roomDepthInches: bundleDeals.roomDepthInches,
        sortOrder: bundleDeals.sortOrder,
        affiliateId: bundleDeals.affiliateId,
        distributorId: bundleDeals.distributorId,
        bomSnapshotTotal: bundleDeals.bomSnapshotTotal,
        featuredOnHome: bundleDeals.featuredOnHome,
        lineItemsJson: bundleDeals.lineItemsJson,
        sourceDesignId: bundleDeals.sourceDesignId,
        layoutLabel: bundleDeals.layoutLabel,
        doorColor: bundleDeals.doorColor,
        priceOverride: bundleDeals.priceOverride,
        discountAmount: bundleDeals.discountAmount,
        createdAt: bundleDeals.createdAt,
      };
      // Admin sees all; affiliate/vendor sees only their own
      if (ctx.user.role === "admin" && !input?.affiliateId && !input?.distributorId) {
        return withCurrentBundleHomeownerPrices(db, await db.select(selectFields).from(bundleDeals).orderBy(desc(bundleDeals.createdAt)));
      }
      if (input?.affiliateId && ctx.user.role === "admin") {
        return withCurrentBundleHomeownerPrices(db, await db.select(selectFields).from(bundleDeals).where(eq(bundleDeals.affiliateId, input.affiliateId)).orderBy(desc(bundleDeals.createdAt)));
      }
      if (input?.distributorId && ctx.user.role === "admin") {
        return withCurrentBundleHomeownerPrices(db, await db.select(selectFields).from(bundleDeals).where(eq(bundleDeals.distributorId, input.distributorId)).orderBy(desc(bundleDeals.createdAt)));
      }
      // Non-admin: resolve their affiliate or distributor
      const access = await resolveAffiliateAccess(db, ctx.user);
      if (access && (access.isOwner || access.accessDesigner)) {
        await guardAffiliateFeature(db, { role: ctx.user.role, affiliateId: access.affiliateId, feature: "kitchen_packages" });
        return withCurrentBundleHomeownerPrices(db, await db.select(selectFields).from(bundleDeals).where(eq(bundleDeals.affiliateId, access.affiliateId)).orderBy(desc(bundleDeals.createdAt)));
      }
      if (ctx.user.distributorId) {
        return withCurrentBundleHomeownerPrices(db, await db.select(selectFields).from(bundleDeals).where(eq(bundleDeals.distributorId, ctx.user.distributorId)).orderBy(desc(bundleDeals.createdAt)));
      }
      throw new TRPCError({ code: "FORBIDDEN" });
    }),

  toggleBundlePublished: protectedProcedure
    .input(z.object({ id: z.number(), published: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      // Verify ownership
      if (ctx.user.role !== "admin") {
        const [row] = await db.select({ affiliateId: bundleDeals.affiliateId, distributorId: bundleDeals.distributorId }).from(bundleDeals).where(eq(bundleDeals.id, input.id)).limit(1);
        if (!row) throw new TRPCError({ code: "NOT_FOUND" });
        const access = await resolveAffiliateAccess(db, ctx.user);
        const ownsBundle = (access && (access.isOwner || access.accessDesigner) && row.affiliateId === access.affiliateId) || (ctx.user.distributorId && row.distributorId === ctx.user.distributorId);
        if (!ownsBundle) throw new TRPCError({ code: "FORBIDDEN" });
      }
      await db.update(bundleDeals).set({ isPublished: input.published }).where(eq(bundleDeals.id, input.id));
      return { ok: true };
    }),

  deleteBundleDeal: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      // Verify ownership
      if (ctx.user.role !== "admin") {
        const [row] = await db.select({ affiliateId: bundleDeals.affiliateId, distributorId: bundleDeals.distributorId }).from(bundleDeals).where(eq(bundleDeals.id, input.id)).limit(1);
        if (!row) throw new TRPCError({ code: "NOT_FOUND" });
        const access = await resolveAffiliateAccess(db, ctx.user);
        const ownsBundle = (access && (access.isOwner || access.accessDesigner) && row.affiliateId === access.affiliateId) || (ctx.user.distributorId && row.distributorId === ctx.user.distributorId);
        if (!ownsBundle) throw new TRPCError({ code: "FORBIDDEN" });
      }
      await db.delete(bundleDeals).where(eq(bundleDeals.id, input.id));
      return { ok: true };
    }),

  saveDesignAsPackage: protectedProcedure
    .input(z.object({
      designId: z.number().int().positive(),
      name: z.string().min(1).max(200),
      description: z.string().max(4000).optional(),
      priceOverride: z.number().min(0).nullable().optional(),
      discountAmount: z.number().min(0).nullable().optional(),
      layoutLabel: z.string().max(64).optional(),
      doorColor: z.string().max(128).optional(),
      heroImageUrl: z.string().max(512).optional(),
      lineItems: z.array(z.object({
        label: z.string(),
        code: z.string(),
        category: z.string(),
        supplier: z.string(),
        qty: z.number(),
        unitPrice: z.number().nullable(),
        lineTotal: z.number().nullable(),
        section: z.enum(["cabinet", "other"]),
      })).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      // Price a saved plan only inside the store this request arrived on. The
      // admin branch below is otherwise store-blind, exactly like the Designer
      // assist branch that leaked across affiliates.
      const hostScope = await resolveRequestStoreScope(ctx.req);
      const [design] = await db.select().from(kitchenDesigns).where(eq(kitchenDesigns.id, input.designId)).limit(1);
      if (!design) throw new TRPCError({ code: "NOT_FOUND", message: "Design not found." });
      if (hostScope.pinned && design.affiliateId !== hostScope.affiliateId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Design not found in this store." });
      }
      const access = ctx.user.role === "admin" ? null : await resolveAffiliateAccess(db, ctx.user);
      const assist = decideAssistAccess({ role: ctx.user.role, access, designAffiliateId: design.affiliateId });
      const ownDesign = design.userId === ctx.user.id && access && (access.isOwner || access.accessDesigner) && access.affiliateId === design.affiliateId;
      if (!assist.ok && !ownDesign) throw new TRPCError({ code: "FORBIDDEN", message: assist.ok ? "Forbidden" : assist.message });
      const placed = Array.isArray(design.placedCabinets) ? design.placedCabinets as Array<{ masterCode?: string }> : [];
      const grouped = new Map<string, PackageLineItem>();
      for (const item of placed) {
        const code = item.masterCode?.trim() ?? "";
        if (!code) continue;
        const existing = grouped.get(code);
        if (existing) existing.qty += 1;
        else grouped.set(code, { label: code, code, category: "Cabinet", supplier: "", qty: 1, unitPrice: null, lineTotal: null, section: "cabinet" });
      }
      const lineItems = (input.lineItems?.length ? input.lineItems : Array.from(grouped.values())) as PackageLineItem[];
      const price = resolvePackagePrice({ lineItems, override: input.priceOverride, discount: input.discountAmount });
      const snapshot = {
        room: design.roomData,
        placed: design.placedCabinets,
        styleId: design.selectedStyleId,
        lockedDistributorId: design.selectedDistributorId,
        roomType: design.roomType,
        selectedSurfaces: design.selectedSurfaces,
        threeDPresentation: design.threeDPresentation,
      };
      const planned = planKitchenPackageCopy({
        sourceDesignId: design.id,
        snapshot,
        lineItems,
        price,
        affiliateId: design.affiliateId,
        name: input.name,
      });
      if (planned.updatesSourceDesign) throw new TRPCError({ code: "BAD_REQUEST", message: "Packages copy a design; they do not move it." });
      const [result] = await db.insert(bundleDeals).values({
        name: input.name,
        description: input.description,
        designSnapshot: snapshot,
        styleId: design.selectedStyleId,
        homeownerPrice: planned.bundle.homeownerPrice,
        cabinetCount: placed.length,
        heroImageUrl: input.heroImageUrl ?? design.thumbnailUrl,
        affiliateId: design.affiliateId,
        lockedDistributorId: design.selectedDistributorId,
        sourceDesignId: design.id,
        lineItemsJson: lineItems,
        bomSnapshotTotal: planned.bundle.bomSnapshotTotal,
        priceOverride: input.priceOverride != null ? input.priceOverride.toFixed(2) : null,
        discountAmount: input.discountAmount != null ? input.discountAmount.toFixed(2) : null,
        priceSnapshottedAt: new Date(),
        layoutLabel: input.layoutLabel,
        doorColor: input.doorColor,
        createdBy: ctx.user.id,
      });
      return { ok: true as const, id: (result as { insertId?: number }).insertId ?? (result as unknown as [{ insertId: number }])[0]?.insertId, sourceDesignId: design.id };
    }),

  refreshBundlePrices: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), updatePackagePrice: z.boolean().default(false) }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const [row] = await db.select().from(bundleDeals).where(eq(bundleDeals.id, input.id)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      if (ctx.user.role !== "admin") {
        const access = await resolveAffiliateAccess(db, ctx.user);
        const owns = (access && (access.isOwner || access.accessDesigner) && row.affiliateId === access.affiliateId) || (ctx.user.distributorId != null && row.distributorId === ctx.user.distributorId);
        if (!owns) throw new TRPCError({ code: "FORBIDDEN" });
      }
      const [priced] = await withCurrentBundleHomeownerPrices(db, [row]);
      const live = priced.currentHomeownerPrice;
      const changed = priced.currentPriceStatus === "needs_refresh";
      if (live != null) {
        const patch: { bomSnapshotTotal: string; priceSnapshottedAt: Date; homeownerPrice?: string } = {
          bomSnapshotTotal: live,
          priceSnapshottedAt: new Date(),
        };
        if (input.updatePackagePrice) {
          const discount = row.discountAmount != null ? Number(row.discountAmount) : 0;
          const next = row.priceOverride != null ? Number(row.priceOverride) : Math.max(0, Number(live) - (Number.isFinite(discount) ? discount : 0));
          patch.homeownerPrice = next.toFixed(2);
        }
        await db.update(bundleDeals).set(patch).where(eq(bundleDeals.id, row.id));
      }
      return { changed, live, previous: row.bomSnapshotTotal ?? row.homeownerPrice };
    }),

  toggleBundleFeatured: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), featured: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const [row] = await db.select({ affiliateId: bundleDeals.affiliateId, distributorId: bundleDeals.distributorId }).from(bundleDeals).where(eq(bundleDeals.id, input.id)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      if (ctx.user.role !== "admin") {
        const access = await resolveAffiliateAccess(db, ctx.user);
        const owns = (access && (access.isOwner || access.accessDesigner) && row.affiliateId === access.affiliateId) || (ctx.user.distributorId != null && row.distributorId === ctx.user.distributorId);
        if (!owns) throw new TRPCError({ code: "FORBIDDEN" });
      }
      await db.update(bundleDeals).set({ featuredOnHome: input.featured }).where(eq(bundleDeals.id, input.id));
      return { ok: true };
    }),

  // Public: list all published bundles for the storefront
  listPublishedBundles: publicProcedure
    .input(z.object({ affiliateId: z.number().optional() }).optional())
    .query(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) return [];
      if (input?.affiliateId) {
        await guardAffiliateFeature(db, { role: ctx.user?.role, affiliateId: input.affiliateId, feature: "kitchen_packages" });
      }
      const conditions = [eq(bundleDeals.isPublished, true)];
      // A storefront shows only its own packages. The main site shows unscoped packages.
      conditions.push(input?.affiliateId ? eq(bundleDeals.affiliateId, input.affiliateId) : isNull(bundleDeals.affiliateId));
      const publishedBundles = await db.select({
        id: bundleDeals.id,
        name: bundleDeals.name,
        description: bundleDeals.description,
        styleName: bundleDeals.styleName,
        styleId: bundleDeals.styleId,
        homeownerPrice: bundleDeals.homeownerPrice,
        designSnapshot: bundleDeals.designSnapshot,
        lockedDistributorId: bundleDeals.lockedDistributorId,
        cabinetCount: bundleDeals.cabinetCount,
        heroImageUrl: bundleDeals.heroImageUrl,
        floorPlanImageUrl: bundleDeals.floorPlanImageUrl,
        roomWidthInches: bundleDeals.roomWidthInches,
        roomDepthInches: bundleDeals.roomDepthInches,
        sortOrder: bundleDeals.sortOrder,
        featuredOnHome: bundleDeals.featuredOnHome,
        lineItemsJson: bundleDeals.lineItemsJson,
        layoutLabel: bundleDeals.layoutLabel,
        doorColor: bundleDeals.doorColor,
        bomSnapshotTotal: bundleDeals.bomSnapshotTotal,
        createdAt: bundleDeals.createdAt,
      }).from(bundleDeals)
        .where(and(...conditions))
        .orderBy(bundleDeals.sortOrder, desc(bundleDeals.createdAt));
      return withCurrentBundleHomeownerPrices(db, publishedBundles);
    }),

  // Public: get a single bundle's full snapshot for loading into the designer
  uploadBundleFloorPlan: protectedProcedure
    .input(z.object({
      bundleId: z.number(),
      imageBase64: z.string(),
      target: z.enum(["floor", "hero"]).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      // Verify ownership
      const [row] = await db.select({ affiliateId: bundleDeals.affiliateId, distributorId: bundleDeals.distributorId, createdBy: bundleDeals.createdBy }).from(bundleDeals).where(eq(bundleDeals.id, input.bundleId)).limit(1);
      if (!row) throw new TRPCError({ code: "NOT_FOUND" });
      if (ctx.user.role !== "admin" && row.createdBy !== ctx.user.id) {
        const access = await resolveAffiliateAccess(db, ctx.user);
        const owns = (access && (access.isOwner || access.accessDesigner) && row.affiliateId === access.affiliateId) || (ctx.user.distributorId && row.distributorId === ctx.user.distributorId);
        if (!owns) throw new TRPCError({ code: "FORBIDDEN" });
      }
      const buffer = Buffer.from(input.imageBase64.replace(/^data:image\/\w+;base64,/, ""), "base64");
      const key = `bundle-floor-plans/${input.bundleId}_${Date.now()}.png`;
      const { url } = await storagePut(key, buffer, "image/png");
      await db.update(bundleDeals).set(input.target === "hero" ? { heroImageUrl: url } : { floorPlanImageUrl: url }).where(eq(bundleDeals.id, input.bundleId));
      return { ok: true, url };
    }),

  getBundleDeal: publicProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
      const [selected] = await db.select().from(bundleDeals)
        .where(and(eq(bundleDeals.id, input.id), eq(bundleDeals.isPublished, true)))
        .limit(1);
      if (!selected) throw new TRPCError({ code: "NOT_FOUND" });
      // Public: anyone can open a published package, so cost never leaves here.
      const row = withoutBundleCost(selected);
      if (row.affiliateId != null) {
        await guardAffiliateFeature(db, { role: ctx.user?.role, affiliateId: row.affiliateId, feature: "kitchen_packages" });
      }
      const [pricedBundle] = await withCurrentBundleHomeownerPrices(db, [row]);
      if (pricedBundle.currentPriceStatus !== "current") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: pricedBundle.currentPriceStatus === "needs_refresh"
            ? "This Kitchen Package needs the affiliate to refresh its price or SKU mapping before checkout."
            : "This Kitchen Package has an incomplete current BOM and cannot be checked out.",
        });
      }
      return pricedBundle;
    }),
});
