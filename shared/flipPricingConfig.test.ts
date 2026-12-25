import { describe, expect, it } from "vitest";
import {
  FLIP_DEFAULT_PRICING_CONFIG,
  FLIP_DEFAULT_REFACE_MATERIAL_ID,
  FLIP_DEFAULT_REFACE_MATERIALS,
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
      defaultRefaceMaterialId: "paint_grade_maple",
    });
    expect(normalizeFlipPricingConfig({}).refaceMaterials.map((material) => material.id)).toEqual(
      FLIP_DEFAULT_REFACE_MATERIALS.map((material) => material.id),
    );
  });

  it("seeds the Innovation (Eagle) catalog and falls back when older JSON omits refaceMaterials", () => {
    expect(FLIP_DEFAULT_REFACE_MATERIAL_ID).toBe("paint_grade_maple");
    expect(FLIP_DEFAULT_REFACE_MATERIALS).toHaveLength(9);
    expect(FLIP_DEFAULT_REFACE_MATERIALS[0]).toMatchObject({
      id: "paint_grade_maple",
      label: "Paint-Grade Hard Maple (MDF Center)",
      grade: "paint",
      doorPerSqFtUsd: 23.5,
      drawerFrontPerSqFtUsd: 18,
      endPanelPerSqFtUsd: 14,
      minPieceSqFt: 1,
    });
    const restored = normalizeFlipPricingConfig({
      refaceMarginPercent: 20,
      refaceSupplierName: "Innovation (Eagle)",
    });
    expect(restored.refaceMaterials).toHaveLength(9);
    expect(restored.defaultRefaceMaterialId).toBe("paint_grade_maple");
    expect(restored.refaceMaterials.find((material) => material.id === "walnut")?.doorPerSqFtUsd).toBe(29.9);
  });

  it("preserves and clamps admin-edited Eagle rates", () => {
    const next = normalizeFlipPricingConfig({
      defaultRefaceMaterialId: "walnut",
      refaceMaterials: [
        {
          id: "walnut",
          label: "  Walnut (Solid Wood)  ",
          grade: "stain",
          doorPerSqFtUsd: 31.456,
          drawerFrontPerSqFtUsd: -4,
          endPanelPerSqFtUsd: 900,
          minPieceSqFt: 1.25,
        },
      ],
    });
    const walnut = next.refaceMaterials.find((material) => material.id === "walnut");
    expect(next.defaultRefaceMaterialId).toBe("walnut");
    expect(walnut).toMatchObject({
      label: "Walnut (Solid Wood)",
      doorPerSqFtUsd: 31.46,
      drawerFrontPerSqFtUsd: 0,
      endPanelPerSqFtUsd: 500,
      minPieceSqFt: 1.25,
    });
    expect(next.refaceMaterials.find((material) => material.id === "mdf")?.doorPerSqFtUsd).toBe(15);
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
