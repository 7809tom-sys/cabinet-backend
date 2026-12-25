/**
 * Flip My Kitchen Phase 3 quote engine and 3D Designer handoff.
 *
 * Prices here are planning allowances derived from detected door, drawer,
 * panel and hardware quantities. They are an estimate / starting range, not
 * catalog SKU prices. Reface uses the selected Innovation (Eagle) material
 * rates from FlipPricingConfig. This module never invents a SKU or a fake
 * catalog line.
 */

import {
  FLIP_ADA_BASE_HEIGHT_IN,
  FLIP_ADA_COUNTERTOP_THICKNESS_IN,
  FLIP_ADA_FINISHED_COUNTER_HEIGHT_IN,
  FLIP_ADA_NOTICE,
  FLIP_STANDARD_BASE_HEIGHT_IN,
  designerModeFromGoal,
  flipAdaNotice,
  type FlipDesignerMode,
  type FlipGoal,
  type FlipIntakePreferences,
  type FlipRoomType,
} from "./flipIntake";
import {
  FLIP_APPLIANCE_KINDS,
  FLIP_CABINET_KINDS,
  type FlipFront,
  type FlipItemKind,
} from "./flipLayout";
import {
  clampBps,
  NEUTRAL_BPS,
  type TierMarkupBps,
} from "./margins";
import {
  DEFAULT_PRICING_TIER,
  normalizeTier,
  tierLabel,
  type PricingTier,
} from "./pricingTier";
import {
  FLIP_DEFAULT_PRICING_CONFIG,
  markupBpsFromMultiplier,
  normalizeFlipPricingConfig,
  resolveFlipRefaceMaterial,
  sellMultiplierFromGrossMarginPercent,
  sellMultiplierFromMarkupPercent,
  type FlipPricingConfig,
  type FlipRefaceMaterial,
} from "./flipPricingConfig";
import { stitchFlipWallLayout } from "./flipLayoutStitch";
import { resolveFlipWallKind } from "./flipMyKitchen";
import {
  resolveFlipWallGraph,
  type FlipKitchenShape,
  type FlipWallConnection,
} from "./flipWallGraph";

export const FLIP_QUOTE_MARKUP_FLOOR = 0.2;
export const FLIP_NEW_KITCHEN_LTL_FREIGHT_USD = 800;
export const FLIP_QUOTE_ESTIMATE_LABEL = "Estimate / starting range";

/**
 * Reface uses its own margin rate and never the 55% RTA Homeowner markup.
 * 20% gross margin = sell at cost / 0.80 = ×1.25.
 */
export const REFACE_GROSS_MARGIN_FLOOR = 0.2;
export const REFACE_HOMEOWNER_MARKUP_MULTIPLIER = 1.25;
export const REFACE_CONTRACTOR_MARKUP_MULTIPLIER = 1.25;
export const REFACE_WHOLESALE_MARKUP_MULTIPLIER = 1;

/** 20% gross-margin floor: sell ≥ cost × 1.25. */
export const FLIP_GROSS_MARGIN_FLOOR_BPS = 12500;
export const FLIP_DEFAULT_HOMEOWNER_MARKUP_BPS = 15500;
export const FLIP_DEFAULT_CONTRACTOR_MARKUP_BPS = 12500;
export const FLIP_DEFAULT_WHOLESALE_MARKUP_BPS = 10000;

export const FLIP_DEFAULT_TIER_MARKUP_BPS: TierMarkupBps = {
  homeownerMarkupBps: FLIP_DEFAULT_HOMEOWNER_MARKUP_BPS,
  contractorMarkupBps: FLIP_DEFAULT_CONTRACTOR_MARKUP_BPS,
  wholesaleMarkupBps: FLIP_DEFAULT_WHOLESALE_MARKUP_BPS,
};

export type FlipQuotePricingInput = {
  pricingTier?: PricingTier | string | null;
  tierMarkupBps?: Partial<TierMarkupBps> | null;
  pricingConfig?: Partial<FlipPricingConfig> | null;
  refaceMaterialId?: string | null;
};

export type FlipResolvedQuotePricing = {
  pricingTier: PricingTier;
  tierLabel: string;
  markupBps: number;
  markupPercent: number;
  sellMultiplier: number;
};

/**
 * Planning unit allowances used only because live catalog SKU prices are not
 * loaded. Reface door rates now come from the selected Innovation (Eagle)
 * material. New Kitchen still uses these RTA planning figures. Each figure is
 * a starting allowance per measured square foot or hardware piece, never a
 * catalog SKU price.
 */
export const FLIP_PLANNING_ALLOWANCES = {
  refaceDoorPerSqFtUsd: 23.5,
  refaceDrawerFrontPerSqFtUsd: 18,
  refaceEndPanelPerSqFtUsd: 14,
  hingeEachUsd: 4.5,
  pullEachUsd: 7,
  newBaseBoxPerSqFtUsd: 42,
  newWallBoxPerSqFtUsd: 36,
  newTallBoxPerSqFtUsd: 48,
  newDoorPerSqFtUsd: 32,
  newDrawerFrontPerSqFtUsd: 24,
  newEndPanelPerSqFtUsd: 18,
} as const;

export type FlipQuoteFront = Pick<
  FlipFront,
  "kind" | "label" | "widthIn" | "heightIn" | "needsInput" | "needsInputReason"
>;

export type FlipQuoteItem = {
  id?: number;
  kind: FlipItemKind;
  label: string;
  leftIn: number | null;
  widthIn: number | null;
  heightIn: number | null;
  bottomIn: number | null;
  needsInput: boolean;
  needsInputReason: string | null;
  fronts?: readonly FlipQuoteFront[] | null;
};

export type FlipQuoteWall = {
  id: number;
  label: string;
  kind: string;
  lengthIn: number | null;
  sortOrder?: number;
  ceilingHeightIn?: number | null;
  items: readonly FlipQuoteItem[];
};

export type FlipQuoteProjectInput = {
  projectId?: number;
  name?: string;
  ceilingHeightIn?: number | null;
  isAda?: boolean;
  goal?: FlipGoal;
  roomType?: FlipRoomType;
  walls: readonly FlipQuoteWall[];
  pricingTier?: PricingTier | string | null;
  tierMarkupBps?: Partial<TierMarkupBps> | null;
  pricingConfig?: Partial<FlipPricingConfig> | null;
  refaceMaterialId?: string | null;
  kitchenShape?: FlipKitchenShape | null;
  wallConnections?: readonly FlipWallConnection[] | null;
};

export type FlipNeedsInputFlag = {
  wallId: number;
  wallLabel: string;
  itemId: number | null;
  itemLabel: string;
  kind: FlipItemKind | "front";
  reason: string;
};

export type FlipQuoteLine = {
  code: string;
  label: string;
  quantity: number;
  unit: "each" | "sq_ft";
  allowanceUsd: number;
  amountUsd: number;
};

export type FlipQuoteOption = {
  id: "reface" | "new_kitchen";
  title: string;
  estimateLabel: typeof FLIP_QUOTE_ESTIMATE_LABEL;
  pricingBasis: "planning_allowances";
  keepsExistingBoxes: boolean;
  counts: {
    baseCabinets: number;
    wallCabinets: number;
    tallCabinets: number;
    doors: number;
    drawerFronts: number;
    endPanels: number;
    hinges: number;
    pulls: number;
  };
  areasSqFt: {
    doors: number;
    drawerFronts: number;
    endPanels: number;
    cabinetBoxes: number;
  };
  lines: FlipQuoteLine[];
  materialSubtotalUsd: number;
  markupFloorPercent: 20;
  markupUsd: number;
  freightAllowanceUsd: number;
  totalUsd: number;
  customerPriceUsd: number;
  pricingTier: PricingTier;
  tierLabel: string;
  markupPercent: number;
  materialCostUsd: number;
  freightCostUsd: number;
  totalCostUsd: number;
  wholesalePriceUsd: number;
  marginUsd: number;
  marginPercent: number;
  grossMarginPercent: number;
  supplierName: string;
  refaceMaterialId?: string;
  refaceMaterialLabel?: string;
  refaceDoorRatePerSqFtUsd?: number;
  refaceMinPieceSqFt?: number;
};

export type FlipNewConstructionHandoff = {
  mode: "new_construction";
  isAda: boolean;
  roomType: FlipRoomType;
  walls: Array<{
    id: number;
    label: string;
    kind: string;
    widthIn: number | null;
    ceilingHeightIn: number | null;
  }>;
  appliances: Array<{
    wallId: number;
    kind: FlipItemKind;
    label: string;
    leftIn: number | null;
    widthIn: number | null;
    heightIn: number | null;
    bottomIn: number | null;
  }>;
};

export type FlipSideBySideQuote = {
  projectId: number | null;
  isAda: boolean;
  goal: FlipGoal;
  roomType: FlipRoomType;
  adaNotice: string | null;
  estimateLabel: typeof FLIP_QUOTE_ESTIMATE_LABEL;
  needsInput: FlipNeedsInputFlag[];
  optionA: FlipQuoteOption;
  optionB: FlipQuoteOption;
  newConstructionHandoff: FlipNewConstructionHandoff;
  pricingTier: PricingTier;
  tierLabel: string;
  markupPercent: number;
};

export type FlipDesignerHandoffItem = {
  id: number | null;
  kind: FlipItemKind;
  label: string;
  leftIn: number | null;
  widthIn: number | null;
  heightIn: number | null;
  bottomIn: number | null;
  needsInput: boolean;
};

export type FlipDesignerHandoff = {
  mode: FlipDesignerMode;
  isAda: boolean;
  roomType: FlipRoomType;
  adaNotice: string | null;
  ceilingHeightIn: number | null;
  pricingTier: PricingTier;
  refaceTotalUsd: number;
  newKitchenTotalUsd: number;
  refaceCostUsd: number;
  newKitchenCostUsd: number;
  walls: Array<{
    id: number;
    label: string;
    kind: string;
    lengthIn: number | null;
    ceilingHeightIn: number | null;
    items: FlipDesignerHandoffItem[];
    standalone?: boolean;
  }>;
    stitch: {
    corners: Array<{
      wallIds: [number, number];
      kinds: [string, string];
      sharedItemLabels: string[];
      returnDepthIn: { base: number; upper: number };
      angleDeg: number;
    }>;
    islands: Array<{
      wallId: number;
      label: string;
      standalone: true;
      aisleClearanceIn: number;
    }>;
    uniqueCabinetCount: number;
  };
  kitchenShape: FlipKitchenShape;
  wallConnections: FlipWallConnection[];
  unconnectedPerimeterWallIds: number[];
};

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundSqFt(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function finitePositive(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function inchesToSqFt(widthIn: number, heightIn: number): number {
  return (widthIn * heightIn) / 144;
}

function isCabinetKind(kind: FlipItemKind): boolean {
  return (FLIP_CABINET_KINDS as readonly string[]).includes(kind);
}

function defaultFrontHeightIn(kind: FlipItemKind, itemHeightIn: number | null, isAda: boolean): number {
  if (itemHeightIn != null && itemHeightIn > 0) return itemHeightIn;
  if (kind === "wall_cabinet") return 30;
  if (kind === "tall_cabinet") return 84;
  return isAda ? FLIP_ADA_BASE_HEIGHT_IN : FLIP_STANDARD_BASE_HEIGHT_IN;
}

function hingeCountForDoor(heightIn: number | null): number {
  return heightIn != null && heightIn > 40 ? 3 : 2;
}

function sortedWalls(walls: readonly FlipQuoteWall[]): FlipQuoteWall[] {
  return [...walls].sort((a, b) => {
    const order = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    return order !== 0 ? order : a.id - b.id;
  });
}

function sortedItems(items: readonly FlipQuoteItem[]): FlipQuoteItem[] {
  return [...items].sort((a, b) => {
    const left = (a.leftIn ?? Number.POSITIVE_INFINITY) - (b.leftIn ?? Number.POSITIVE_INFINITY);
    if (left !== 0) return left;
    return (a.id ?? 0) - (b.id ?? 0);
  });
}

export function collectFlipNeedsInput(walls: readonly FlipQuoteWall[]): FlipNeedsInputFlag[] {
  const flags: FlipNeedsInputFlag[] = [];
  for (const wall of sortedWalls(walls)) {
    for (const item of sortedItems(wall.items)) {
      if (item.needsInput || item.kind === "unknown") {
        flags.push({
          wallId: wall.id,
          wallLabel: wall.label,
          itemId: item.id ?? null,
          itemLabel: item.label,
          kind: item.kind,
          reason: item.needsInputReason?.trim() || "NEEDS INPUT",
        });
      }
      for (const front of item.fronts ?? []) {
        if (!front.needsInput) continue;
        flags.push({
          wallId: wall.id,
          wallLabel: wall.label,
          itemId: item.id ?? null,
          itemLabel: `${item.label} / ${front.label}`,
          kind: "front",
          reason: front.needsInputReason?.trim() || "NEEDS INPUT",
        });
      }
      if (isCabinetKind(item.kind) && (item.fronts ?? []).length === 0) {
        flags.push({
          wallId: wall.id,
          wallLabel: wall.label,
          itemId: item.id ?? null,
          itemLabel: item.label,
          kind: item.kind,
          reason: "NEEDS INPUT: confirm door and drawer fronts before ordering.",
        });
      }
    }
  }
  return flags;
}

type CountedLayout = {
  baseCabinets: number;
  wallCabinets: number;
  tallCabinets: number;
  doors: number;
  drawerFronts: number;
  endPanels: number;
  hinges: number;
  pulls: number;
  doorSqFt: number;
  drawerSqFt: number;
  endPanelSqFt: number;
  baseBoxSqFt: number;
  wallBoxSqFt: number;
  tallBoxSqFt: number;
};

function wallsForCounting(
  walls: readonly FlipQuoteWall[],
  options?: { kitchenShape?: FlipKitchenShape | null; wallConnections?: readonly FlipWallConnection[] | null },
): FlipQuoteWall[] {
  return stitchFlipWallLayout(walls, options).walls.map((wall) => ({
    ...wall,
    items: wall.items,
  }));
}

function billablePieceSqFt(widthIn: number, heightIn: number, minPieceSqFt: number): number {
  const measured = inchesToSqFt(widthIn, heightIn);
  return minPieceSqFt > 0 ? Math.max(measured, minPieceSqFt) : measured;
}

function countLayout(
  walls: readonly FlipQuoteWall[],
  isAda: boolean,
  minPieceSqFt = 0,
): CountedLayout {
  const counts: CountedLayout = {
    baseCabinets: 0,
    wallCabinets: 0,
    tallCabinets: 0,
    doors: 0,
    drawerFronts: 0,
    endPanels: 0,
    hinges: 0,
    pulls: 0,
    doorSqFt: 0,
    drawerSqFt: 0,
    endPanelSqFt: 0,
    baseBoxSqFt: 0,
    wallBoxSqFt: 0,
    tallBoxSqFt: 0,
  };

  for (const wall of wallsForCounting(walls)) {
    for (const item of wall.items) {
      const widthIn = finitePositive(item.widthIn);
      const heightIn = finitePositive(item.heightIn);
      if (item.kind === "base_cabinet") counts.baseCabinets += 1;
      if (item.kind === "wall_cabinet") counts.wallCabinets += 1;
      if (item.kind === "tall_cabinet") counts.tallCabinets += 1;

      if (isCabinetKind(item.kind) && widthIn != null) {
        const boxHeight = defaultFrontHeightIn(item.kind, heightIn, isAda);
        const boxArea = inchesToSqFt(widthIn, boxHeight);
        if (item.kind === "base_cabinet") counts.baseBoxSqFt += boxArea;
        if (item.kind === "wall_cabinet") counts.wallBoxSqFt += boxArea;
        if (item.kind === "tall_cabinet") counts.tallBoxSqFt += boxArea;
      }

      if (item.kind === "end_panel") {
        counts.endPanels += 1;
        const panelHeight = heightIn ?? (isAda ? FLIP_ADA_BASE_HEIGHT_IN : FLIP_STANDARD_BASE_HEIGHT_IN);
        if (widthIn != null) counts.endPanelSqFt += inchesToSqFt(widthIn, panelHeight);
      }

      if (!isCabinetKind(item.kind)) continue;
      const fronts = item.fronts ?? [];
      if (fronts.length === 0 && widthIn != null) {
        const inferredDoors = widthIn >= 24 ? 2 : 1;
        const doorWidth = widthIn / inferredDoors;
        const doorHeight = defaultFrontHeightIn(item.kind, heightIn, isAda);
        counts.doors += inferredDoors;
        counts.hinges += inferredDoors * hingeCountForDoor(doorHeight);
        counts.pulls += inferredDoors;
        counts.doorSqFt += inferredDoors * billablePieceSqFt(doorWidth, doorHeight, minPieceSqFt);
        continue;
      }
      for (const front of fronts) {
        const frontWidth = finitePositive(front.widthIn) ?? (widthIn != null && fronts.length > 0 ? widthIn / fronts.length : null);
        const frontHeight = finitePositive(front.heightIn) ?? defaultFrontHeightIn(item.kind, heightIn, isAda);
        if (front.kind === "drawer_front") {
          counts.drawerFronts += 1;
          counts.pulls += 1;
          if (frontWidth != null) counts.drawerSqFt += billablePieceSqFt(frontWidth, frontHeight, minPieceSqFt);
        } else {
          counts.doors += 1;
          counts.hinges += hingeCountForDoor(frontHeight);
          counts.pulls += 1;
          if (frontWidth != null) counts.doorSqFt += billablePieceSqFt(frontWidth, frontHeight, minPieceSqFt);
        }
      }
    }
  }

  counts.doorSqFt = roundSqFt(counts.doorSqFt);
  counts.drawerSqFt = roundSqFt(counts.drawerSqFt);
  counts.endPanelSqFt = roundSqFt(counts.endPanelSqFt);
  counts.baseBoxSqFt = roundSqFt(counts.baseBoxSqFt);
  counts.wallBoxSqFt = roundSqFt(counts.wallBoxSqFt);
  counts.tallBoxSqFt = roundSqFt(counts.tallBoxSqFt);
  return counts;
}

function line(
  code: string,
  label: string,
  quantity: number,
  unit: "each" | "sq_ft",
  allowanceUsd: number,
): FlipQuoteLine {
  return {
    code,
    label,
    quantity,
    unit,
    allowanceUsd,
    amountUsd: roundMoney(quantity * allowanceUsd),
  };
}

function finiteBps(value: unknown): number | null {
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
}

function isNeutralOrUnsetBps(value: unknown): boolean {
  const bps = finiteBps(value);
  return bps == null || bps === NEUTRAL_BPS;
}

/** Convert multiplier bps (15500 = ×1.55) to a markup percent (55). */
export function flipMarkupPercentFromBps(bps: number): number {
  return Math.round(((bps - NEUTRAL_BPS) / 100) * 100) / 100;
}

/**
 * Resolve the New Kitchen RTA multiplier for a storefront tier.
 *
 * Live `pricing_settings` values win when they are set. Neutral/unset
 * homeowner markup (10000) falls back to +55% / ×1.55. Contractor markup is
 * clamped to the 20% gross-margin floor (12500). Wholesale defaults to cost.
 * Reface does not use this resolver.
 */
export function resolveFlipTierMarkupBps(
  tier: PricingTier,
  settings?: Partial<TierMarkupBps> | null,
): number {
  if (tier === "homeowner") {
    const live = finiteBps(settings?.homeownerMarkupBps);
    const raw = isNeutralOrUnsetBps(live) ? FLIP_DEFAULT_HOMEOWNER_MARKUP_BPS : live!;
    return Math.max(clampBps(raw), FLIP_GROSS_MARGIN_FLOOR_BPS);
  }
  if (tier === "contractor") {
    const live = finiteBps(settings?.contractorMarkupBps);
    const raw = isNeutralOrUnsetBps(live) ? FLIP_DEFAULT_CONTRACTOR_MARKUP_BPS : live!;
    return Math.max(clampBps(raw), FLIP_GROSS_MARGIN_FLOOR_BPS);
  }
  const live = finiteBps(settings?.wholesaleMarkupBps);
  if (live == null) return FLIP_DEFAULT_WHOLESALE_MARKUP_BPS;
  return clampBps(live);
}

function resolveFlipConfig(input?: FlipQuotePricingInput | null): FlipPricingConfig {
  return normalizeFlipPricingConfig(input?.pricingConfig ?? FLIP_DEFAULT_PRICING_CONFIG);
}

function resolveQuoteRefaceMaterial(pricing?: FlipQuotePricingInput | null): FlipRefaceMaterial {
  const config = resolveFlipConfig(pricing);
  return resolveFlipRefaceMaterial(
    config.refaceMaterials,
    pricing?.refaceMaterialId,
    config.defaultRefaceMaterialId,
  );
}

function resolveFlipRefaceSellMultiplier(
  tier: PricingTier,
  config?: Partial<FlipPricingConfig> | null,
): number {
  if (tier === "wholesale") return REFACE_WHOLESALE_MARKUP_MULTIPLIER;
  return sellMultiplierFromGrossMarginPercent(normalizeFlipPricingConfig(config).refaceMarginPercent);
}

function resolveFlipNewKitchenSellMultiplier(
  tier: PricingTier,
  settings?: Partial<TierMarkupBps> | null,
  config?: Partial<FlipPricingConfig> | null,
): number {
  const resolved = normalizeFlipPricingConfig(config);
  if (tier === "wholesale") return resolveFlipTierMarkupBps("wholesale", settings) / NEUTRAL_BPS;
  if (tier === "contractor") {
    const floor = sellMultiplierFromGrossMarginPercent(resolved.newKitchenContractorMarginPercent);
    return Math.max(resolveFlipTierMarkupBps("contractor", settings) / NEUTRAL_BPS, floor);
  }
  return sellMultiplierFromMarkupPercent(resolved.newKitchenHomeownerMarkupPercent);
}

/** Reface margin is independent of the 55% RTA Homeowner markup. */
export function resolveFlipRefaceMarkupBps(
  tier: PricingTier,
  config?: Partial<FlipPricingConfig> | null,
): number {
  return markupBpsFromMultiplier(resolveFlipRefaceSellMultiplier(tier, config));
}

export function resolveFlipNewKitchenMarkupBps(
  tier: PricingTier,
  settings?: Partial<TierMarkupBps> | null,
  config?: Partial<FlipPricingConfig> | null,
): number {
  return markupBpsFromMultiplier(resolveFlipNewKitchenSellMultiplier(tier, settings, config));
}

export function resolveFlipQuotePricing(
  input?: FlipQuotePricingInput | null,
  track: "reface" | "new_kitchen" = "new_kitchen",
): FlipResolvedQuotePricing {
  const pricingTier = input?.pricingTier == null ? DEFAULT_PRICING_TIER : normalizeTier(input.pricingTier);
  const config = resolveFlipConfig(input);
  const sellMultiplier =
    track === "reface"
      ? resolveFlipRefaceSellMultiplier(pricingTier, config)
      : resolveFlipNewKitchenSellMultiplier(pricingTier, input?.tierMarkupBps, config);
  const markupBps = markupBpsFromMultiplier(sellMultiplier);
  return {
    pricingTier,
    tierLabel: tierLabel(pricingTier),
    markupBps,
    markupPercent: flipMarkupPercentFromBps(markupBps),
    sellMultiplier,
  };
}

function applyTierMarkup(
  materialSubtotalUsd: number,
  sellMultiplier: number,
): { markupUsd: number; markedUpUsd: number } {
  const markedUpUsd = roundMoney(materialSubtotalUsd * sellMultiplier);
  return { markupUsd: roundMoney(markedUpUsd - materialSubtotalUsd), markedUpUsd };
}

function grossMarginPercent(sellUsd: number, costUsd: number): number {
  if (!(sellUsd > 0)) return 0;
  return Math.round(((sellUsd - costUsd) / sellUsd) * 10000) / 100;
}

function wholesalePriceUsdForTrack(
  materialCostUsd: number,
  freightCostUsd: number,
  pricing: FlipQuotePricingInput | null | undefined,
  track: "reface" | "new_kitchen",
): number {
  const wholesale = resolveFlipQuotePricing({ ...pricing, pricingTier: "wholesale" }, track);
  return roundMoney(materialCostUsd * wholesale.sellMultiplier + freightCostUsd);
}

function quoteCostFields(
  materialCostUsd: number,
  freightCostUsd: number,
  markedUpUsd: number,
  totalUsd: number,
  markupPercent: number,
  supplierName: string,
  wholesalePriceUsd: number,
): Pick<
  FlipQuoteOption,
  | "customerPriceUsd"
  | "materialCostUsd"
  | "freightCostUsd"
  | "totalCostUsd"
  | "wholesalePriceUsd"
  | "markupPercent"
  | "marginUsd"
  | "marginPercent"
  | "grossMarginPercent"
  | "supplierName"
> {
  const marginPercent = grossMarginPercent(markedUpUsd, materialCostUsd);
  return {
    customerPriceUsd: totalUsd,
    materialCostUsd,
    freightCostUsd,
    totalCostUsd: roundMoney(materialCostUsd + freightCostUsd),
    wholesalePriceUsd,
    markupPercent,
    marginUsd: roundMoney(markedUpUsd - materialCostUsd),
    marginPercent,
    grossMarginPercent: marginPercent,
    supplierName,
  };
}

function optionCounts(counts: CountedLayout): FlipQuoteOption["counts"] {
  return {
    baseCabinets: counts.baseCabinets,
    wallCabinets: counts.wallCabinets,
    tallCabinets: counts.tallCabinets,
    doors: counts.doors,
    drawerFronts: counts.drawerFronts,
    endPanels: counts.endPanels,
    hinges: counts.hinges,
    pulls: counts.pulls,
  };
}

export function buildFlipRefaceQuote(
  walls: readonly FlipQuoteWall[],
  isAda = false,
  pricing?: FlipQuotePricingInput | null,
): FlipQuoteOption {
  const resolved = resolveFlipQuotePricing(pricing, "reface");
  const config = resolveFlipConfig(pricing);
  const material = resolveQuoteRefaceMaterial(pricing);
  const counts = countLayout(walls, isAda, material.minPieceSqFt);
  const lines = [
    line("reface-doors", `Replacement doors (${material.label})`, counts.doorSqFt, "sq_ft", material.doorPerSqFtUsd),
    line("reface-drawers", `Replacement drawer fronts (${material.label})`, counts.drawerSqFt, "sq_ft", material.drawerFrontPerSqFtUsd),
    line("reface-end-panels", `Exposed end panels (${material.label})`, counts.endPanelSqFt, "sq_ft", material.endPanelPerSqFtUsd),
    line("reface-hinges", "Hinge hardware (planning allowance)", counts.hinges, "each", FLIP_PLANNING_ALLOWANCES.hingeEachUsd),
    line("reface-pulls", "Pull hardware (planning allowance)", counts.pulls, "each", FLIP_PLANNING_ALLOWANCES.pullEachUsd),
  ];
  const materialSubtotalUsd = roundMoney(lines.reduce((sum, entry) => sum + entry.amountUsd, 0));
  const { markupUsd, markedUpUsd } = applyTierMarkup(materialSubtotalUsd, resolved.sellMultiplier);
  return {
    id: "reface",
    title: "Cabinet Refacing (Keep Existing Boxes)",
    estimateLabel: FLIP_QUOTE_ESTIMATE_LABEL,
    pricingBasis: "planning_allowances",
    keepsExistingBoxes: true,
    counts: optionCounts(counts),
    areasSqFt: {
      doors: counts.doorSqFt,
      drawerFronts: counts.drawerSqFt,
      endPanels: counts.endPanelSqFt,
      cabinetBoxes: 0,
    },
    lines,
    materialSubtotalUsd,
    markupFloorPercent: 20,
    markupUsd,
    freightAllowanceUsd: 0,
    totalUsd: markedUpUsd,
    pricingTier: resolved.pricingTier,
    tierLabel: resolved.tierLabel,
    refaceMaterialId: material.id,
    refaceMaterialLabel: material.label,
    refaceDoorRatePerSqFtUsd: material.doorPerSqFtUsd,
    refaceMinPieceSqFt: material.minPieceSqFt,
    ...quoteCostFields(
      materialSubtotalUsd,
      0,
      markedUpUsd,
      markedUpUsd,
      resolved.markupPercent,
      config.refaceSupplierName,
      wholesalePriceUsdForTrack(materialSubtotalUsd, 0, pricing, "reface"),
    ),
  };
}

export function buildFlipNewKitchenQuote(
  walls: readonly FlipQuoteWall[],
  isAda = false,
  pricing?: FlipQuotePricingInput | null,
): FlipQuoteOption {
  const resolved = resolveFlipQuotePricing(pricing, "new_kitchen");
  const config = resolveFlipConfig(pricing);
  const counts = countLayout(walls, isAda);
  const lines = [
    line("new-base-boxes", "New base cabinet boxes (planning allowance)", counts.baseBoxSqFt, "sq_ft", FLIP_PLANNING_ALLOWANCES.newBaseBoxPerSqFtUsd),
    line("new-wall-boxes", "New wall cabinet boxes (planning allowance)", counts.wallBoxSqFt, "sq_ft", FLIP_PLANNING_ALLOWANCES.newWallBoxPerSqFtUsd),
    line("new-tall-boxes", "New tall cabinet boxes (planning allowance)", counts.tallBoxSqFt, "sq_ft", FLIP_PLANNING_ALLOWANCES.newTallBoxPerSqFtUsd),
    line("new-doors", "New doors (planning allowance)", counts.doorSqFt, "sq_ft", FLIP_PLANNING_ALLOWANCES.newDoorPerSqFtUsd),
    line("new-drawers", "New drawer fronts (planning allowance)", counts.drawerSqFt, "sq_ft", FLIP_PLANNING_ALLOWANCES.newDrawerFrontPerSqFtUsd),
    line("new-end-panels", "Exposed end panels (planning allowance)", counts.endPanelSqFt, "sq_ft", FLIP_PLANNING_ALLOWANCES.newEndPanelPerSqFtUsd),
    line("new-hinges", "Hinge hardware (planning allowance)", counts.hinges, "each", FLIP_PLANNING_ALLOWANCES.hingeEachUsd),
    line("new-pulls", "Pull hardware (planning allowance)", counts.pulls, "each", FLIP_PLANNING_ALLOWANCES.pullEachUsd),
  ];
  const materialSubtotalUsd = roundMoney(lines.reduce((sum, entry) => sum + entry.amountUsd, 0));
  const { markupUsd, markedUpUsd } = applyTierMarkup(materialSubtotalUsd, resolved.sellMultiplier);
  return {
    id: "new_kitchen",
    title: "New Kitchen (Full Replacement)",
    estimateLabel: FLIP_QUOTE_ESTIMATE_LABEL,
    pricingBasis: "planning_allowances",
    keepsExistingBoxes: false,
    counts: optionCounts(counts),
    areasSqFt: {
      doors: counts.doorSqFt,
      drawerFronts: counts.drawerSqFt,
      endPanels: counts.endPanelSqFt,
      cabinetBoxes: roundSqFt(counts.baseBoxSqFt + counts.wallBoxSqFt + counts.tallBoxSqFt),
    },
    lines,
    materialSubtotalUsd,
    markupFloorPercent: 20,
    markupUsd,
    freightAllowanceUsd: FLIP_NEW_KITCHEN_LTL_FREIGHT_USD,
    totalUsd: roundMoney(markedUpUsd + FLIP_NEW_KITCHEN_LTL_FREIGHT_USD),
    pricingTier: resolved.pricingTier,
    tierLabel: resolved.tierLabel,
    ...quoteCostFields(
      materialSubtotalUsd,
      FLIP_NEW_KITCHEN_LTL_FREIGHT_USD,
      markedUpUsd,
      roundMoney(markedUpUsd + FLIP_NEW_KITCHEN_LTL_FREIGHT_USD),
      resolved.markupPercent,
      config.newKitchenSupplierName,
      wholesalePriceUsdForTrack(
        materialSubtotalUsd,
        FLIP_NEW_KITCHEN_LTL_FREIGHT_USD,
        pricing,
        "new_kitchen",
      ),
    ),
  };
}

function wallCeiling(wall: FlipQuoteWall, projectCeiling: number | null | undefined): number | null {
  return finitePositive(wall.ceilingHeightIn) ?? finitePositive(projectCeiling) ?? null;
}

export function buildFlipNewConstructionHandoff(input: FlipQuoteProjectInput): FlipNewConstructionHandoff {
  const isAda = input.isAda === true;
  const walls = stitchFlipWallLayout(sortedWalls(input.walls), {
    kitchenShape: input.kitchenShape,
    wallConnections: input.wallConnections,
  }).walls;
  return {
    mode: "new_construction",
    isAda,
    roomType: input.roomType ?? "kitchen",
    walls: walls.map((wall) => ({
      id: wall.id,
      label: wall.label,
      kind: resolveFlipWallKind(wall.kind, wall.label),
      widthIn: finitePositive(wall.lengthIn),
      ceilingHeightIn: wallCeiling(wall, input.ceilingHeightIn),
    })),
    appliances: walls.flatMap((wall) =>
      sortedItems(wall.items)
        .filter((item) => (FLIP_APPLIANCE_KINDS as readonly string[]).includes(item.kind) || item.kind === "sink")
        .map((item) => ({
          wallId: wall.id,
          kind: item.kind,
          label: item.label,
          leftIn: item.leftIn,
          widthIn: item.widthIn,
          heightIn: item.heightIn,
          bottomIn: item.bottomIn,
        })),
    ),
  };
}

export function buildFlipSideBySideQuote(input: FlipQuoteProjectInput): FlipSideBySideQuote {
  const isAda = input.isAda === true;
  const goal = input.goal ?? "compare";
  const roomType = input.roomType ?? "kitchen";
  const pricing: FlipQuotePricingInput = {
    pricingTier: input.pricingTier,
    tierMarkupBps: input.tierMarkupBps,
    pricingConfig: input.pricingConfig,
    refaceMaterialId: input.refaceMaterialId,
  };
  const resolved = resolveFlipQuotePricing(pricing, "new_kitchen");
  const optionA = buildFlipRefaceQuote(input.walls, isAda, pricing);
  const optionB = buildFlipNewKitchenQuote(input.walls, isAda, pricing);
  return {
    projectId: input.projectId ?? null,
    isAda,
    goal,
    roomType,
    adaNotice: flipAdaNotice(isAda),
    estimateLabel: FLIP_QUOTE_ESTIMATE_LABEL,
    needsInput: collectFlipNeedsInput(input.walls),
    optionA,
    optionB,
    newConstructionHandoff: buildFlipNewConstructionHandoff({ ...input, isAda, roomType }),
    pricingTier: resolved.pricingTier,
    tierLabel: resolved.tierLabel,
    markupPercent: optionB.markupPercent,
  };
}

export function buildFlipDesignerHandoff(
  input: FlipQuoteProjectInput & { mode?: FlipDesignerMode | null },
): FlipDesignerHandoff {
  const intake: FlipIntakePreferences = {
    isAda: input.isAda === true,
    goal: input.goal ?? "compare",
    roomType: input.roomType ?? "kitchen",
    refaceMaterialId: input.refaceMaterialId,
  };
  const mode = designerModeFromGoal(intake.goal, input.mode);
  const pricing: FlipQuotePricingInput = {
    pricingTier: input.pricingTier,
    tierMarkupBps: input.tierMarkupBps,
    pricingConfig: input.pricingConfig,
    refaceMaterialId: input.refaceMaterialId,
  };
  const resolved = resolveFlipQuotePricing(pricing);
  const reface = buildFlipRefaceQuote(input.walls, intake.isAda, pricing);
  const newKitchen = buildFlipNewKitchenQuote(input.walls, intake.isAda, pricing);
  const graph = resolveFlipWallGraph({
    kitchenShape: input.kitchenShape,
    wallConnections: input.wallConnections,
    walls: sortedWalls(input.walls),
  });
  const stitched = stitchFlipWallLayout(sortedWalls(input.walls), graph);
  const islandIds = new Set(stitched.islands.map((island) => island.wallId));
  return {
    mode,
    isAda: intake.isAda,
    roomType: intake.roomType,
    adaNotice: flipAdaNotice(intake.isAda),
    ceilingHeightIn: finitePositive(input.ceilingHeightIn) ?? null,
    pricingTier: resolved.pricingTier,
    refaceTotalUsd: reface.totalUsd,
    newKitchenTotalUsd: newKitchen.totalUsd,
    refaceCostUsd: reface.totalCostUsd,
    newKitchenCostUsd: newKitchen.totalCostUsd,
    walls: stitched.walls.map((wall) => ({
      id: wall.id,
      label: wall.label,
      kind: resolveFlipWallKind(wall.kind, wall.label),
      lengthIn: finitePositive(wall.lengthIn),
      ceilingHeightIn: wallCeiling(wall, input.ceilingHeightIn),
      standalone: islandIds.has(wall.id) ? true : undefined,
      items: sortedItems(wall.items).map((item) => ({
        id: item.id ?? null,
        kind: item.kind,
        label: item.label,
        leftIn: item.leftIn,
        widthIn: item.widthIn,
        heightIn: item.heightIn,
        bottomIn: item.bottomIn,
        needsInput: item.needsInput,
      })),
    })),
    stitch: {
      corners: stitched.corners.map((corner) => ({
        wallIds: corner.wallIds,
        kinds: corner.kinds,
        sharedItemLabels: corner.sharedItems.map((item) => item.keepItem.label),
        returnDepthIn: corner.returnDepthIn,
        angleDeg: corner.angleDeg,
      })),
      islands: stitched.islands.map((island) => ({
        wallId: island.wallId,
        label: island.label,
        standalone: true as const,
        aisleClearanceIn: island.aisleClearanceIn,
      })),
      uniqueCabinetCount: stitched.uniqueCabinetCount,
    },
    kitchenShape: graph.kitchenShape,
    wallConnections: graph.wallConnections,
    unconnectedPerimeterWallIds: graph.unconnectedPerimeterWallIds,
  };
}

export const FLIP_ADA_QUOTE_HEIGHTS = {
  baseHeightIn: FLIP_ADA_BASE_HEIGHT_IN,
  countertopThicknessIn: FLIP_ADA_COUNTERTOP_THICKNESS_IN,
  finishedCounterHeightIn: FLIP_ADA_FINISHED_COUNTER_HEIGHT_IN,
  notice: FLIP_ADA_NOTICE,
} as const;
