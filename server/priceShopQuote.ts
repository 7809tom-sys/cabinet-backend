import { and, eq, inArray, ne } from "drizzle-orm";
import { normalizeCode } from "@shared/cabinetCodeMatch";
import {
  sellPriceForTier,
  type PricingTier,
  type TierMarkupBps,
} from "@shared/margins";
import {
  cabinetCouldSupplyLine,
  choosePriceShopLines,
  exactKeysForLayoutLine,
  priceShopCartName,
  summarizePriceShopChoices,
  type PriceShopLayoutLine,
  type PriceShopOffer,
} from "@shared/priceShopLayout";
import {
  cabinets,
  distributors,
  distributorSkus,
  doorStyles,
} from "../drizzle/schema";
import { positiveAuthorizedSurfaceBase } from "../shared/surfacePricing";
import { getDb } from "./db";
import { loadCodeEquivalenceGroups } from "./lib/codeEquivalenceLoader";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type PriceShopBreakdownLine = {
  masterCode: string;
  label: string;
  qty: number;
  unitPrice: string | null;
  lineTotal: string | null;
  unitCost: string | null;
  lineCost: string | null;
  available: boolean;
  /** True when this line is a same-style substitute rather than the requested cabinet. */
  isAlternative: boolean;
  alternativeMasterCode: string | null;
  alternativeReason: string | null;
  /** Master code of the published SKU. This is the code the cart must add. */
  pricedMasterCode: string | null;
  cabinetId: number | null;
  skuId: number | null;
  platformSku: string | null;
  distributorId: number | null;
  description: string | null;
  category: string | null;
  catalogImageUrl: string | null;
  /** CartContext name. Alternative lines end with "Suggested alternative". */
  cartName: string | null;
};

export type PriceShopStyleQuote = {
  styleId: number;
  styleCode: string | null;
  name: string | null;
  doorStyle: string | null;
  finish: string | null;
  color: string | null;
  thumbnailImageUrl: string | null;
  doorSampleImageUrl: string | null;
  totalPrice: string | null;
  totalCost: string | null;
  breakdown: PriceShopBreakdownLine[];
  completeness: number;
  /** Amber-badge signal: at least one priced line is a suggested alternative. */
  hasAlternative: boolean;
};

function viewerSellTier(tier: PricingTier | null | undefined): PricingTier {
  if (tier === "contractor" || tier === "wholesale" || tier === "homeowner")
    return tier;
  return "homeowner";
}

function inches(value: string | number | null | undefined): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function unavailableLine(line: PriceShopLayoutLine): PriceShopBreakdownLine {
  return {
    masterCode: line.masterCodes[0] ?? line.label,
    label: line.label,
    qty: line.qty,
    unitPrice: null,
    lineTotal: null,
    unitCost: null,
    lineCost: null,
    available: false,
    isAlternative: false,
    alternativeMasterCode: null,
    alternativeReason: null,
    pricedMasterCode: null,
    cabinetId: null,
    skuId: null,
    platformSku: null,
    distributorId: null,
    description: null,
    category: null,
    catalogImageUrl: null,
    cartName: null,
  };
}

/**
 * Price every layout line for every style that publishes at least one of the
 * cabinets. Alias SKUs (BER36 for ERB36, WDC2430 for DCW2430, LS3612 for LSB36)
 * stay on their own cabinet rows, so this load includes those rows instead of
 * dropping them as non-canonical. Substitutes are chosen only inside one style.
 */
export async function quotePriceShopStyles(args: {
  db: Db;
  lines: readonly PriceShopLayoutLine[];
  viewerTier: PricingTier | null | undefined;
  isAdmin: boolean;
  pricingSettings: TierMarkupBps;
}): Promise<PriceShopStyleQuote[]> {
  const { db, lines, isAdmin, pricingSettings } = args;
  const sellTier = viewerSellTier(args.viewerTier);
  const groups = await loadCodeEquivalenceGroups(db);
  const spellingsFor = (code: string) => groups.groupSpellings(code);
  const exactKeys = lines.map(line =>
    exactKeysForLayoutLine(line, spellingsFor)
  );

  const cabinetRows = await db
    .select({
      id: cabinets.id,
      masterCode: cabinets.masterCode,
      description: cabinets.description,
      category: cabinets.category,
      subCategory: cabinets.subCategory,
      width: cabinets.width,
      height: cabinets.height,
      catalogImageUrl: cabinets.catalogImageUrl,
    })
    .from(cabinets)
    .where(
      and(eq(cabinets.isActive, true), ne(cabinets.conflictStatus, "conflict"))
    );

  type CabinetFact = {
    masterCode: string;
    description: string;
    category: string | null;
    subCategory: string | null;
    width: number | null;
    height: number | null;
    catalogImageUrl: string | null;
  };
  const cabinetsById = new Map<number, CabinetFact>();
  const exactIds: number[] = [];
  const alternativeCabinets: Array<{ id: number; cabinet: CabinetFact }> = [];
  for (const row of cabinetRows) {
    const cabinet: CabinetFact = {
      masterCode: row.masterCode,
      description: row.description,
      category: row.category,
      subCategory: row.subCategory,
      width: inches(row.width),
      height: inches(row.height),
      catalogImageUrl: row.catalogImageUrl,
    };
    const code = normalizeCode(row.masterCode);
    const exact =
      code.length > 0 &&
      !code.includes("ADA") &&
      exactKeys.some(keys => keys.has(code));
    if (exact) {
      exactIds.push(row.id);
      cabinetsById.set(row.id, cabinet);
      continue;
    }
    const alternative = lines.some((line, index) =>
      cabinetCouldSupplyLine(line, cabinet, exactKeys[index]!)
    );
    if (alternative) alternativeCabinets.push({ id: row.id, cabinet });
  }
  if (exactIds.length === 0 && alternativeCabinets.length === 0) return [];

  const loadSkus = (ids: number[]) =>
    db
      .select({
        skuId: distributorSkus.id,
        cabinetId: distributorSkus.cabinetId,
        styleId: distributorSkus.styleId,
        distributorId: distributorSkus.distributorId,
        platformSku: distributorSkus.platformSku,
        listPrice: distributorSkus.listPrice,
        adjustedListPrice: distributorSkus.adjustedListPrice,
        wholesalePrice: distributorSkus.wholesalePrice,
        contractorPrice: distributorSkus.contractorPrice,
        yourCost: distributorSkus.yourCost,
        category: cabinets.category,
        retailPriceBasis: distributors.retailPriceBasis,
      })
      .from(distributorSkus)
      .innerJoin(
        distributors,
        eq(distributorSkus.distributorId, distributors.id)
      )
      .innerJoin(cabinets, eq(distributorSkus.cabinetId, cabinets.id))
      .where(
        and(
          inArray(distributorSkus.cabinetId, ids),
          eq(distributorSkus.isAvailable, true),
          eq(distributorSkus.isPublished, true),
          eq(distributors.isActive, true),
          eq(cabinets.isActive, true),
          ne(cabinets.conflictStatus, "conflict")
        )
      );

  const skuRows = exactIds.length > 0 ? await loadSkus(exactIds) : [];

  const offersByStyle = new Map<number, PriceShopOffer[]>();
  const addSkuRows = (rows: typeof skuRows) => {
    for (const row of rows) {
      const cabinet = cabinetsById.get(row.cabinetId);
      if (!cabinet) continue;
      const costRow = {
        wholesalePrice: row.wholesalePrice,
        adjustedListPrice: row.adjustedListPrice,
        yourCost: row.yourCost,
        listPrice: row.listPrice,
        retailPriceBasis: row.retailPriceBasis,
        category: row.category,
      };
      const sellPrice = sellPriceForTier(costRow, pricingSettings, sellTier);
      if (sellPrice == null || !(sellPrice > 0)) continue;
      const tradeRaw = row.contractorPrice ?? row.wholesalePrice;
      const trade =
        tradeRaw == null || tradeRaw === "" ? null : Number(tradeRaw);
      const offer: PriceShopOffer = {
        cabinetId: row.cabinetId,
        masterCode: cabinet.masterCode,
        description: cabinet.description,
        category: cabinet.category,
        subCategory: cabinet.subCategory,
        width: cabinet.width,
        height: cabinet.height,
        skuId: row.skuId,
        platformSku: row.platformSku,
        distributorId: row.distributorId,
        comparePrice:
          trade != null && Number.isFinite(trade) ? trade : sellPrice,
        sellPrice,
        unitCost: positiveAuthorizedSurfaceBase({
          yourCost: row.yourCost == null ? null : String(row.yourCost),
          listPrice: row.listPrice == null ? null : String(row.listPrice),
        }),
        catalogImageUrl: cabinet.catalogImageUrl,
      };
      const list = offersByStyle.get(row.styleId) ?? [];
      list.push(offer);
      offersByStyle.set(row.styleId, list);
    }
  };
  addSkuRows(skuRows);

  const missingLineIndexes = new Set<number>();
  for (const offers of offersByStyle.values()) {
    choosePriceShopLines(lines, offers, spellingsFor).forEach(
      (choice, index) => {
        if (!choice) missingLineIndexes.add(index);
      }
    );
  }
  if (missingLineIndexes.size > 0 && alternativeCabinets.length > 0) {
    const alternativeIds = alternativeCabinets
      .filter(({ cabinet }) =>
        [...missingLineIndexes].some(index =>
          cabinetCouldSupplyLine(lines[index]!, cabinet, exactKeys[index]!)
        )
      )
      .map(({ id, cabinet }) => {
        cabinetsById.set(id, cabinet);
        return id;
      });
    if (alternativeIds.length > 0) addSkuRows(await loadSkus(alternativeIds));
  }

  const styleIds = Array.from(offersByStyle.keys());
  if (styleIds.length === 0) return [];
  const styleRows = await db
    .select({
      id: doorStyles.id,
      styleCode: doorStyles.styleCode,
      ourName: doorStyles.ourName,
      doorStyle: doorStyles.doorStyle,
      finish: doorStyles.finish,
      color: doorStyles.color,
      thumbnailImageUrl: doorStyles.thumbnailImageUrl,
      doorSampleImageUrl: doorStyles.doorSampleImageUrl,
    })
    .from(doorStyles)
    .where(
      and(inArray(doorStyles.id, styleIds), eq(doorStyles.isActive, true))
    );

  const results: PriceShopStyleQuote[] = [];
  for (const style of styleRows) {
    const offers = offersByStyle.get(style.id) ?? [];
    const choices = choosePriceShopLines(lines, offers, spellingsFor);
    const summary = summarizePriceShopChoices(lines, choices);
    let total = 0;
    let totalCost = 0;
    const breakdown = lines.map((line, index) => {
      const choice = choices[index];
      if (!choice) return unavailableLine(line);
      const lineTotal = choice.offer.sellPrice * line.qty;
      total += lineTotal;
      if (choice.offer.unitCost != null)
        totalCost += choice.offer.unitCost * line.qty;
      return {
        masterCode: line.masterCodes[0] ?? line.label,
        label: line.label,
        qty: line.qty,
        unitPrice: choice.offer.sellPrice.toFixed(2),
        lineTotal: lineTotal.toFixed(2),
        unitCost:
          isAdmin && choice.offer.unitCost != null
            ? choice.offer.unitCost.toFixed(2)
            : null,
        lineCost:
          isAdmin && choice.offer.unitCost != null
            ? (choice.offer.unitCost * line.qty).toFixed(2)
            : null,
        available: true,
        isAlternative: choice.isAlternative,
        alternativeMasterCode: choice.alternativeMasterCode,
        alternativeReason: choice.alternativeReason,
        pricedMasterCode: choice.offer.masterCode,
        cabinetId: choice.offer.cabinetId,
        skuId: choice.offer.skuId,
        platformSku: choice.offer.platformSku,
        distributorId: choice.offer.distributorId,
        description: choice.offer.description,
        category: choice.offer.category,
        catalogImageUrl: choice.offer.catalogImageUrl,
        cartName: priceShopCartName(choice),
      };
    });
    results.push({
      styleId: style.id,
      styleCode: style.styleCode,
      name: style.ourName,
      doorStyle: style.doorStyle,
      finish: style.finish,
      color: style.color,
      thumbnailImageUrl: style.thumbnailImageUrl,
      doorSampleImageUrl: style.doorSampleImageUrl,
      totalPrice: summary.completeness > 0 ? total.toFixed(2) : null,
      totalCost: isAdmin && totalCost > 0 ? totalCost.toFixed(2) : null,
      breakdown,
      completeness: summary.completeness,
      hasAlternative: summary.hasAlternative,
    });
  }

  return results
    .filter(row => row.completeness > 0)
    .sort((a, b) => {
      if (a.completeness === 1 && b.completeness < 1) return -1;
      if (b.completeness === 1 && a.completeness < 1) return 1;
      return (
        Number(a.totalPrice ?? Infinity) - Number(b.totalPrice ?? Infinity)
      );
    });
}
