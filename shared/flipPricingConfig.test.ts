import { describe, expect, it } from "vitest";
import {
  FLIP_DEFAULT_PRICING_CONFIG,
  normalizeFlipPricingConfig,
  sellMultiplierFromGrossMarginPercent,
  sellMultiplierFromMarkupPercent,
} from "./flipPricingConfig";

describe("Flip pricing config defaults", () => {
  it("falls back to the typed Flip defaults when nothing is saved", () => {
    expect(normalizeFlipPricingConfig()).toEqual(FLIP_DEFAULT_PRICING_CONFIG);
    expect(normalizeFlipPricingConfig({})).toMatchObject({
      refaceMarginPercent: 20,
      refaceSupplierName: "Innovation (Eagle)",
      newKitchenHomeownerMarkupPercent: 55,
      newKitchenContractorMarginPercent: 20,
      newKitchenSupplierName: "RTA Catalog",
    });
  });

  it("clamps admin-typed percents and keeps a custom supplier name", () => {
    expect(
      normalizeFlipPricingConfig({
        refaceMarginPercent: 95,
        refaceSupplierName: "  Brad's Factory  ",
        newKitchenHomeownerMarkupPercent: -4,
        newKitchenContractorMarginPercent: 25,
      }),
    ).toMatchObject({
      refaceMarginPercent: 80,
      refaceSupplierName: "Brad's Factory",
      newKitchenHomeownerMarkupPercent: 0,
      newKitchenContractorMarginPercent: 25,
    });
  });

  it("converts margin and markup percents into sell multipliers", () => {
    expect(sellMultiplierFromGrossMarginPercent(20)).toBe(1.25);
    expect(sellMultiplierFromGrossMarginPercent(30)).toBeCloseTo(1 / 0.7, 10);
    expect(sellMultiplierFromGrossMarginPercent(0)).toBe(1);
    expect(sellMultiplierFromMarkupPercent(55)).toBe(1.55);
  });
});
