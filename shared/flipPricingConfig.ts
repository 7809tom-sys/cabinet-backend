/**
 * Admin-editable Flip My Kitchen pricing knobs.
 *
 * These values live outside the schema: `flip_feature_settings` has no JSON
 * column, so the server stores them in a private JSON object and falls back
 * to these defaults when nothing has been saved yet.
 */

export const FLIP_DEFAULT_REFACE_MARGIN_PERCENT = 20;
export const FLIP_DEFAULT_NEW_KITCHEN_HOMEOWNER_MARKUP_PERCENT = 55;
export const FLIP_DEFAULT_NEW_KITCHEN_CONTRACTOR_MARGIN_PERCENT = 20;
export const FLIP_DEFAULT_REFACE_SUPPLIER_NAME = "Innovation (Eagle)";
export const FLIP_DEFAULT_NEW_KITCHEN_SUPPLIER_NAME = "RTA Catalog";
export const FLIP_MARGIN_PERCENT_MIN = 0;
export const FLIP_MARGIN_PERCENT_MAX = 80;
export const FLIP_MARKUP_PERCENT_MIN = 0;
export const FLIP_MARKUP_PERCENT_MAX = 200;

export type FlipPricingConfig = {
  refaceMarginPercent: number;
  refaceSupplierName: string;
  newKitchenHomeownerMarkupPercent: number;
  newKitchenContractorMarginPercent: number;
  newKitchenSupplierName: string;
};

export const FLIP_DEFAULT_PRICING_CONFIG: FlipPricingConfig = {
  refaceMarginPercent: FLIP_DEFAULT_REFACE_MARGIN_PERCENT,
  refaceSupplierName: FLIP_DEFAULT_REFACE_SUPPLIER_NAME,
  newKitchenHomeownerMarkupPercent: FLIP_DEFAULT_NEW_KITCHEN_HOMEOWNER_MARKUP_PERCENT,
  newKitchenContractorMarginPercent: FLIP_DEFAULT_NEW_KITCHEN_CONTRACTOR_MARGIN_PERCENT,
  newKitchenSupplierName: FLIP_DEFAULT_NEW_KITCHEN_SUPPLIER_NAME,
};

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed * 100) / 100));
}

function cleanName(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim().slice(0, 120);
  return trimmed || fallback;
}

export function normalizeFlipPricingConfig(input?: Partial<FlipPricingConfig> | null): FlipPricingConfig {
  return {
    refaceMarginPercent: clampNumber(
      input?.refaceMarginPercent,
      FLIP_DEFAULT_REFACE_MARGIN_PERCENT,
      FLIP_MARGIN_PERCENT_MIN,
      FLIP_MARGIN_PERCENT_MAX,
    ),
    refaceSupplierName: cleanName(input?.refaceSupplierName, FLIP_DEFAULT_REFACE_SUPPLIER_NAME),
    newKitchenHomeownerMarkupPercent: clampNumber(
      input?.newKitchenHomeownerMarkupPercent,
      FLIP_DEFAULT_NEW_KITCHEN_HOMEOWNER_MARKUP_PERCENT,
      FLIP_MARKUP_PERCENT_MIN,
      FLIP_MARKUP_PERCENT_MAX,
    ),
    newKitchenContractorMarginPercent: clampNumber(
      input?.newKitchenContractorMarginPercent,
      FLIP_DEFAULT_NEW_KITCHEN_CONTRACTOR_MARGIN_PERCENT,
      FLIP_MARGIN_PERCENT_MIN,
      FLIP_MARGIN_PERCENT_MAX,
    ),
    newKitchenSupplierName: cleanName(input?.newKitchenSupplierName, FLIP_DEFAULT_NEW_KITCHEN_SUPPLIER_NAME),
  };
}

/** Convert a gross-margin percent (20) into a sell multiplier (1.25). */
export function sellMultiplierFromGrossMarginPercent(marginPercent: number): number {
  const margin = clampNumber(marginPercent, 0, FLIP_MARGIN_PERCENT_MIN, FLIP_MARGIN_PERCENT_MAX) / 100;
  if (margin <= 0) return 1;
  if (margin >= 1) return 1;
  return 1 / (1 - margin);
}

/** Convert a markup percent (55) into a sell multiplier (1.55). */
export function sellMultiplierFromMarkupPercent(markupPercent: number): number {
  const markup = clampNumber(markupPercent, 0, FLIP_MARKUP_PERCENT_MIN, FLIP_MARKUP_PERCENT_MAX) / 100;
  return Math.round((1 + markup) * 10000) / 10000;
}

export function markupBpsFromMultiplier(multiplier: number): number {
  return Math.round(multiplier * 10000);
}
