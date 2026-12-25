import { describe, expect, it } from "vitest";
import {
  FLIP_ADA_BASE_HEIGHT_IN,
  FLIP_ADA_COUNTERTOP_THICKNESS_IN,
  FLIP_ADA_FINISHED_COUNTER_HEIGHT_IN,
  FLIP_ADA_NOTICE,
  flipAdaNotice,
  normalizeFlipIntake,
} from "./flipIntake";
import {
  FLIP_DEFAULT_CONTRACTOR_MARKUP_BPS,
  FLIP_DEFAULT_HOMEOWNER_MARKUP_BPS,
  FLIP_DEFAULT_WHOLESALE_MARKUP_BPS,
  FLIP_NEW_KITCHEN_LTL_FREIGHT_USD,
  FLIP_PLANNING_ALLOWANCES,
  REFACE_GROSS_MARGIN_FLOOR,
  REFACE_HOMEOWNER_MARKUP_MULTIPLIER,
  buildFlipDesignerHandoff,
  buildFlipNewKitchenQuote,
  buildFlipRefaceQuote,
  buildFlipSideBySideQuote,
  collectFlipNeedsInput,
  resolveFlipRefaceMarkupBps,
  resolveFlipTierMarkupBps,
  type FlipQuoteWall,
} from "./flipQuote";

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function sampleWalls(): FlipQuoteWall[] {
  return [
    {
      id: 2,
      label: "Right wall",
      kind: "right",
      lengthIn: 96,
      sortOrder: 1,
      ceilingHeightIn: 96,
      items: [
        {
          id: 20,
          kind: "wall_cabinet",
          label: "W30",
          leftIn: 12,
          widthIn: 30,
          heightIn: 30,
          bottomIn: 54,
          needsInput: false,
          needsInputReason: null,
          fronts: [
            {
              kind: "door",
              label: "Left door",
              widthIn: 15,
              heightIn: 30,
              needsInput: false,
              needsInputReason: null,
            },
            {
              kind: "door",
              label: "Right door",
              widthIn: 15,
              heightIn: 30,
              needsInput: false,
              needsInputReason: null,
            },
          ],
        },
      ],
    },
    {
      id: 1,
      label: "Back wall",
      kind: "back",
      lengthIn: 120,
      sortOrder: 0,
      ceilingHeightIn: 96,
      items: [
        {
          id: 11,
          kind: "base_cabinet",
          label: "B30",
          leftIn: 0,
          widthIn: 30,
          heightIn: 34.5,
          bottomIn: 0,
          needsInput: false,
          needsInputReason: null,
          fronts: [
            {
              kind: "drawer_front",
              label: "Top drawer",
              widthIn: 30,
              heightIn: 6,
              needsInput: false,
              needsInputReason: null,
            },
            {
              kind: "door",
              label: "Door",
              widthIn: 30,
              heightIn: 24,
              needsInput: false,
              needsInputReason: null,
            },
          ],
        },
        {
          id: 12,
          kind: "dishwasher",
          label: "DW",
          leftIn: 30,
          widthIn: 24,
          heightIn: 34.5,
          bottomIn: 0,
          needsInput: false,
          needsInputReason: null,
          fronts: [],
        },
        {
          id: 13,
          kind: "end_panel",
          label: "Exposed end",
          leftIn: 54,
          widthIn: 0.75,
          heightIn: 34.5,
          bottomIn: 0,
          needsInput: false,
          needsInputReason: null,
          fronts: [],
        },
        {
          id: 14,
          kind: "tall_cabinet",
          label: "Pantry",
          leftIn: 54.75,
          widthIn: 24,
          heightIn: 84,
          bottomIn: 0,
          needsInput: true,
          needsInputReason: "NEEDS INPUT",
          fronts: [
            {
              kind: "door",
              label: "Tall door",
              widthIn: 24,
              heightIn: 84,
              needsInput: false,
              needsInputReason: null,
            },
          ],
        },
        {
          id: 15,
          kind: "range",
          label: "Range",
          leftIn: 78.75,
          widthIn: 30,
          heightIn: 36,
          bottomIn: 0,
          needsInput: false,
          needsInputReason: null,
          fronts: [],
        },
      ],
    },
  ];
}

describe("Flip My Kitchen Phase 3 ADA intake", () => {
  it("defaults isAda to false and keeps the exact ADA notice only when requested", () => {
    expect(normalizeFlipIntake()).toEqual({
      isAda: false,
      goal: "compare",
      roomType: "kitchen",
      refaceMaterialId: "paint_grade_maple",
    });
    expect(normalizeFlipIntake({ isAda: true, goal: "reface", roomType: "bathroom_vanity" })).toEqual({
      isAda: true,
      goal: "reface",
      roomType: "bathroom_vanity",
      refaceMaterialId: "paint_grade_maple",
    });
    expect(flipAdaNotice(false)).toBeNull();
    expect(flipAdaNotice(true)).toBe("Designed to ADA guidelines. Verify with local code.");
    expect(FLIP_ADA_NOTICE).toBe("Designed to ADA guidelines. Verify with local code.");
    expect(FLIP_ADA_BASE_HEIGHT_IN + FLIP_ADA_COUNTERTOP_THICKNESS_IN).toBe(FLIP_ADA_FINISHED_COUNTER_HEIGHT_IN);
    expect(FLIP_ADA_FINISHED_COUNTER_HEIGHT_IN).toBe(34);
  });
});

describe("Flip My Kitchen Phase 3 side-by-side quote", () => {
  it("counts reface doors, drawers, end panels and hardware from detected fronts", () => {
    const quote = buildFlipRefaceQuote(sampleWalls());
    expect(quote.keepsExistingBoxes).toBe(true);
    expect(quote.estimateLabel).toBe("Estimate / starting range");
    expect(quote.pricingBasis).toBe("planning_allowances");
    expect(quote.counts).toMatchObject({
      baseCabinets: 1,
      wallCabinets: 1,
      tallCabinets: 1,
      doors: 4,
      drawerFronts: 1,
      endPanels: 1,
      hinges: 9,
      pulls: 5,
    });
    expect(quote.freightAllowanceUsd).toBe(0);
    expect(quote.markupFloorPercent).toBe(20);
    expect(quote.pricingTier).toBe("homeowner");
    expect(quote.tierLabel).toBe("Homeowner");
    expect(quote.markupPercent).toBe(25);
    expect(quote.totalUsd).toBe(roundMoney(quote.materialSubtotalUsd * REFACE_HOMEOWNER_MARKUP_MULTIPLIER));
    expect(quote.markupUsd).toBeCloseTo(quote.totalUsd - quote.materialSubtotalUsd, 2);
    expect(quote.materialCostUsd).toBe(quote.materialSubtotalUsd);
    expect(quote.freightCostUsd).toBe(0);
    expect(quote.totalCostUsd).toBe(quote.materialCostUsd);
    expect(quote.grossMarginPercent).toBe(20);
    expect(quote.marginPercent).toBe(20);
    expect(quote.marginUsd).toBe(quote.markupUsd);
    expect(quote.customerPriceUsd).toBe(quote.totalUsd);
    expect(quote.supplierName).toBe("Innovation (Eagle)");
    expect(quote.wholesalePriceUsd).toBe(quote.totalCostUsd);
    expect(quote.lines.every((line) => !/sku/i.test(line.label))).toBe(true);
  });

  it("adds the $800 RTA LTL freight allowance at cost and the homeowner markup on a new kitchen", () => {
    const reface = buildFlipRefaceQuote(sampleWalls());
    const next = buildFlipNewKitchenQuote(sampleWalls());
    expect(next.keepsExistingBoxes).toBe(false);
    expect(next.freightAllowanceUsd).toBe(800);
    expect(FLIP_NEW_KITCHEN_LTL_FREIGHT_USD).toBe(800);
    expect(next.markupFloorPercent).toBe(20);
    expect(next.pricingTier).toBe("homeowner");
    expect(next.markupPercent).toBe(55);
    expect(next.totalUsd).toBe(roundMoney(next.materialSubtotalUsd * 1.55 + 800));
    expect(next.materialCostUsd).toBe(next.materialSubtotalUsd);
    expect(next.freightCostUsd).toBe(800);
    expect(next.totalCostUsd).toBe(roundMoney(next.materialCostUsd + 800));
    expect(next.grossMarginPercent).toBe(35.48);
    expect(next.marginPercent).toBe(35.48);
    expect(next.customerPriceUsd).toBe(next.totalUsd);
    expect(next.supplierName).toBe("RTA Catalog");
    expect(next.wholesalePriceUsd).toBe(roundMoney(next.materialCostUsd + 800));
    expect(next.marginUsd).toBe(next.markupUsd);
    expect(reface.markupPercent).toBe(25);
    expect(reface.wholesalePriceUsd).toBe(reface.totalCostUsd);
    expect(next.materialSubtotalUsd).toBeGreaterThan(reface.materialSubtotalUsd);
    expect(next.areasSqFt.cabinetBoxes).toBeGreaterThan(0);
    expect(next.lines.some((line) => line.code === "new-base-boxes")).toBe(true);
  });

  it("returns a transparent side-by-side quote and flags NEEDS INPUT items", () => {
    const quote = buildFlipSideBySideQuote({
      projectId: 44,
      ceilingHeightIn: 96,
      isAda: true,
      goal: "compare",
      roomType: "kitchen",
      walls: sampleWalls(),
    });
    expect(quote.optionA.id).toBe("reface");
    expect(quote.optionB.id).toBe("new_kitchen");
    expect(quote.pricingTier).toBe("homeowner");
    expect(quote.tierLabel).toBe("Homeowner");
    expect(quote.markupPercent).toBe(55);
    expect(quote.optionA.pricingTier).toBe("homeowner");
    expect(quote.optionA.markupPercent).toBe(25);
    expect(quote.optionB.markupPercent).toBe(55);
    expect(quote.optionB.tierLabel).toBe("Homeowner");
    expect(quote.adaNotice).toBe("Designed to ADA guidelines. Verify with local code.");
    expect(quote.needsInput).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          itemLabel: "Pantry",
          reason: "NEEDS INPUT",
        }),
      ]),
    );
    expect(quote.newConstructionHandoff).toMatchObject({
      mode: "new_construction",
      isAda: true,
    });
    expect(quote.newConstructionHandoff.walls.map((wall) => wall.widthIn)).toEqual([120, 96]);
    expect(quote.newConstructionHandoff.walls.every((wall) => wall.ceilingHeightIn === 96)).toBe(true);
    expect(quote.newConstructionHandoff.appliances.map((item) => item.kind)).toEqual(["dishwasher", "range"]);
    expect(collectFlipNeedsInput(sampleWalls()).some((flag) => flag.reason.includes("NEEDS INPUT"))).toBe(true);
  });

  it("prices from measured area and unit allowances rather than invented SKU prices", () => {
    const quote = buildFlipRefaceQuote(sampleWalls());
    const doorLine = quote.lines.find((line) => line.code === "reface-doors");
    expect(doorLine?.unit).toBe("sq_ft");
    expect(doorLine?.allowanceUsd).toBe(FLIP_PLANNING_ALLOWANCES.refaceDoorPerSqFtUsd);
    expect(doorLine?.amountUsd).toBeCloseTo((doorLine?.quantity ?? 0) * FLIP_PLANNING_ALLOWANCES.refaceDoorPerSqFtUsd, 2);
    expect(quote.refaceMaterialId).toBe("paint_grade_maple");
    expect(quote.refaceMaterialLabel).toBe("Paint-Grade Hard Maple (MDF Center)");
    expect(quote.refaceDoorRatePerSqFtUsd).toBe(23.5);
    expect(quote.refaceMinPieceSqFt).toBe(1);
  });
});

function smallFrontWalls(): FlipQuoteWall[] {
  return [
    {
      id: 1,
      label: "Back wall",
      kind: "back",
      lengthIn: 48,
      sortOrder: 0,
      ceilingHeightIn: 96,
      items: [
        {
          id: 1,
          kind: "base_cabinet",
          label: "B12",
          leftIn: 0,
          widthIn: 12,
          heightIn: 34.5,
          bottomIn: 0,
          needsInput: false,
          needsInputReason: null,
          fronts: [
            {
              kind: "drawer_front",
              label: "Small drawer",
              widthIn: 12,
              heightIn: 6,
              needsInput: false,
              needsInputReason: null,
            },
            {
              kind: "door",
              label: "Small door",
              widthIn: 8,
              heightIn: 10,
              needsInput: false,
              needsInputReason: null,
            },
          ],
        },
      ],
    },
  ];
}

describe("Flip My Kitchen Innovation (Eagle) reface materials", () => {
  it("returns distinct square-foot pricing for every Eagle species in catalog order", () => {
    const species = [
      "mdf",
      "red_oak",
      "birch",
      "paint_grade_maple",
      "white_oak",
      "hard_maple",
      "cherry",
      "walnut",
      "rift_white_oak",
    ] as const;
    const totals = species.map((refaceMaterialId) => {
      const quote = buildFlipRefaceQuote(sampleWalls(), false, { refaceMaterialId });
      expect(quote.refaceMaterialId).toBe(refaceMaterialId);
      expect(quote.refaceDoorRatePerSqFtUsd).toBeGreaterThan(0);
      return quote.materialSubtotalUsd;
    });
    for (let index = 1; index < totals.length; index += 1) {
      expect(totals[index]).toBeGreaterThan(totals[index - 1]!);
    }
    expect(new Set(totals).size).toBe(species.length);
  });

  it("honors the Innovations 1 sq ft minimum on small doors and drawer fronts", () => {
    const quote = buildFlipRefaceQuote(smallFrontWalls());
    const drawerLine = quote.lines.find((line) => line.code === "reface-drawers");
    const doorLine = quote.lines.find((line) => line.code === "reface-doors");
    expect(12 * 6 / 144).toBeLessThan(1);
    expect(8 * 10 / 144).toBeLessThan(1);
    expect(drawerLine?.quantity).toBe(1);
    expect(doorLine?.quantity).toBe(1);
    expect(quote.areasSqFt.drawerFronts).toBe(1);
    expect(quote.areasSqFt.doors).toBe(1);
    expect(quote.refaceMinPieceSqFt).toBe(1);
  });

  it("flows admin-updated FlipPricingConfig rates directly into the Reface quote", () => {
    const quote = buildFlipRefaceQuote(sampleWalls(), false, {
      refaceMaterialId: "red_oak",
      pricingConfig: {
        refaceMaterials: [
          {
            id: "red_oak",
            label: "Red Oak (Solid Wood)",
            grade: "stain",
            doorPerSqFtUsd: 40,
            drawerFrontPerSqFtUsd: 30,
            endPanelPerSqFtUsd: 20,
            minPieceSqFt: 1,
          },
        ],
      },
    });
    const doorLine = quote.lines.find((line) => line.code === "reface-doors");
    const drawerLine = quote.lines.find((line) => line.code === "reface-drawers");
    const panelLine = quote.lines.find((line) => line.code === "reface-end-panels");
    expect(quote.refaceMaterialId).toBe("red_oak");
    expect(quote.refaceDoorRatePerSqFtUsd).toBe(40);
    expect(doorLine?.allowanceUsd).toBe(40);
    expect(drawerLine?.allowanceUsd).toBe(30);
    expect(panelLine?.allowanceUsd).toBe(20);
    expect(doorLine?.amountUsd).toBeCloseTo((doorLine?.quantity ?? 0) * 40, 2);
  });

  it("keeps New Kitchen RTA on the 55% homeowner markup and ignores refaceMaterialId", () => {
    const maple = buildFlipNewKitchenQuote(sampleWalls(), false, {
      pricingTier: "homeowner",
      refaceMaterialId: "paint_grade_maple",
    });
    const walnut = buildFlipNewKitchenQuote(sampleWalls(), false, {
      pricingTier: "homeowner",
      refaceMaterialId: "walnut",
    });
    const sideBySide = buildFlipSideBySideQuote({
      walls: sampleWalls(),
      pricingTier: "homeowner",
      refaceMaterialId: "walnut",
    });
    expect(maple.markupPercent).toBe(55);
    expect(walnut.markupPercent).toBe(55);
    expect(maple.totalUsd).toBe(roundMoney(maple.materialSubtotalUsd * 1.55 + 800));
    expect(walnut.totalUsd).toBe(maple.totalUsd);
    expect(walnut.materialSubtotalUsd).toBe(maple.materialSubtotalUsd);
    expect(sideBySide.optionB.markupPercent).toBe(55);
    expect(sideBySide.optionB.totalUsd).toBe(maple.totalUsd);
    expect(sideBySide.optionA.refaceMaterialId).toBe("walnut");
    expect(sideBySide.optionA.materialSubtotalUsd).toBeGreaterThan(
      buildFlipRefaceQuote(sampleWalls(), false, { refaceMaterialId: "mdf" }).materialSubtotalUsd,
    );
  });
});

describe("Flip My Kitchen Phase 3 designer handoff", () => {
  it("returns a deterministic payload with exact inches, ADA, and mode", () => {
    const handoff = buildFlipDesignerHandoff({
      ceilingHeightIn: 108,
      isAda: true,
      goal: "new_kitchen",
      roomType: "kitchen",
      walls: sampleWalls(),
    });
    expect(handoff.mode).toBe("new_construction");
    expect(handoff.isAda).toBe(true);
    expect(handoff.adaNotice).toBe("Designed to ADA guidelines. Verify with local code.");
    expect(handoff.ceilingHeightIn).toBe(108);
    expect(handoff.walls.map((wall) => wall.id)).toEqual([1, 2]);
    expect(handoff.walls[0]?.lengthIn).toBe(120);
    expect(handoff.walls[0]?.items.map((item) => item.label)).toEqual([
      "B30",
      "DW",
      "Exposed end",
      "Pantry",
      "Range",
    ]);
    expect(handoff.walls[0]?.items[0]).toMatchObject({
      leftIn: 0,
      widthIn: 30,
      heightIn: 34.5,
      bottomIn: 0,
    });

    const reface = buildFlipDesignerHandoff({
      ceilingHeightIn: 96,
      isAda: false,
      goal: "reface",
      walls: sampleWalls(),
      mode: "reface",
    });
    expect(reface.mode).toBe("reface");
    expect(reface.isAda).toBe(false);
    expect(reface.adaNotice).toBeNull();
    expect(handoff.pricingTier).toBe("homeowner");
    expect(handoff.refaceTotalUsd).toBe(buildFlipRefaceQuote(sampleWalls(), true).totalUsd);
    expect(handoff.newKitchenTotalUsd).toBe(buildFlipNewKitchenQuote(sampleWalls(), true).totalUsd);
    expect(handoff.refaceCostUsd).toBe(buildFlipRefaceQuote(sampleWalls(), true).totalCostUsd);
    expect(handoff.newKitchenCostUsd).toBe(buildFlipNewKitchenQuote(sampleWalls(), true).totalCostUsd);
    expect(reface.refaceTotalUsd).toBe(buildFlipRefaceQuote(sampleWalls()).totalUsd);
    expect(reface.newKitchenTotalUsd).toBe(buildFlipNewKitchenQuote(sampleWalls()).totalUsd);
    expect(reface.refaceCostUsd).toBe(buildFlipRefaceQuote(sampleWalls()).totalCostUsd);
    expect(reface.newKitchenCostUsd).toBe(buildFlipNewKitchenQuote(sampleWalls()).totalCostUsd);
  });
});

describe("Flip My Kitchen storefront pricing tiers", () => {
  it("keeps homeowner Reface on the 20% margin floor and applies +55% only to New Kitchen RTA", () => {
    const reface = buildFlipRefaceQuote(sampleWalls(), false, { pricingTier: "homeowner" });
    const next = buildFlipNewKitchenQuote(sampleWalls(), false, { pricingTier: "homeowner" });
    expect(REFACE_GROSS_MARGIN_FLOOR).toBe(0.2);
    expect(REFACE_HOMEOWNER_MARKUP_MULTIPLIER).toBe(1.25);
    expect(reface.pricingTier).toBe("homeowner");
    expect(reface.tierLabel).toBe("Homeowner");
    expect(reface.markupPercent).toBe(25);
    expect(reface.grossMarginPercent).toBe(20);
    expect(reface.totalUsd).toBe(roundMoney(reface.materialSubtotalUsd * 1.25));
    expect(reface.totalUsd).not.toBe(roundMoney(reface.materialSubtotalUsd * 1.55));
    expect(next.markupPercent).toBe(55);
    expect(next.totalUsd).toBe(roundMoney(next.materialSubtotalUsd * 1.55 + 800));
    expect(next.freightAllowanceUsd).toBe(800);
    expect(next.freightCostUsd).toBe(800);
    expect(resolveFlipRefaceMarkupBps("homeowner")).toBe(12500);
    expect(resolveFlipTierMarkupBps("homeowner")).toBe(FLIP_DEFAULT_HOMEOWNER_MARKUP_BPS);
    expect(resolveFlipTierMarkupBps("homeowner", { homeownerMarkupBps: 10000 })).toBe(15500);
  });

  it("applies contractorMarkupBps with a 20% margin floor (+25%) on New Kitchen and keeps Reface on the floor", () => {
    const live = buildFlipNewKitchenQuote(sampleWalls(), false, {
      pricingTier: "contractor",
      tierMarkupBps: { contractorMarkupBps: 12900 },
    });
    expect(live.pricingTier).toBe("contractor");
    expect(live.tierLabel).toBe("Contractor");
    expect(live.markupPercent).toBe(29);
    expect(live.totalUsd).toBe(roundMoney(live.materialSubtotalUsd * 1.29 + 800));
    expect(live.materialCostUsd).toBe(live.materialSubtotalUsd);
    expect(live.totalCostUsd).toBe(roundMoney(live.materialCostUsd + 800));

    const floored = buildFlipRefaceQuote(sampleWalls(), false, {
      pricingTier: "contractor",
      tierMarkupBps: { contractorMarkupBps: 12900 },
    });
    expect(floored.markupPercent).toBe(25);
    expect(floored.grossMarginPercent).toBe(20);
    expect(floored.totalUsd).toBe(roundMoney(floored.materialSubtotalUsd * 1.25));
    expect(resolveFlipTierMarkupBps("contractor")).toBe(FLIP_DEFAULT_CONTRACTOR_MARKUP_BPS);
    expect(resolveFlipTierMarkupBps("contractor", { contractorMarkupBps: 10000 })).toBe(12500);
    expect(resolveFlipRefaceMarkupBps("contractor")).toBe(12500);
  });

  it("applies wholesaleMarkupBps or base cost for New Kitchen and keeps Reface at cost", () => {
    const atCost = buildFlipNewKitchenQuote(sampleWalls(), false, { pricingTier: "wholesale" });
    expect(atCost.pricingTier).toBe("wholesale");
    expect(atCost.tierLabel).toBe("Wholesale");
    expect(atCost.markupPercent).toBe(0);
    expect(atCost.grossMarginPercent).toBe(0);
    expect(atCost.totalUsd).toBeCloseTo(atCost.materialSubtotalUsd + 800, 2);
    expect(atCost.totalCostUsd).toBe(atCost.totalUsd);

    const liveKitchen = buildFlipNewKitchenQuote(sampleWalls(), false, {
      pricingTier: "wholesale",
      tierMarkupBps: { wholesaleMarkupBps: 12500 },
    });
    expect(liveKitchen.markupPercent).toBe(25);
    expect(liveKitchen.totalUsd).toBe(roundMoney(liveKitchen.materialSubtotalUsd * 1.25 + 800));

    const reface = buildFlipRefaceQuote(sampleWalls(), false, {
      pricingTier: "wholesale",
      tierMarkupBps: { wholesaleMarkupBps: 12500 },
    });
    expect(reface.markupPercent).toBe(0);
    expect(reface.totalUsd).toBe(reface.materialSubtotalUsd);
    expect(reface.totalCostUsd).toBe(reface.totalUsd);
    expect(resolveFlipTierMarkupBps("wholesale")).toBe(FLIP_DEFAULT_WHOLESALE_MARKUP_BPS);
    expect(resolveFlipRefaceMarkupBps("wholesale")).toBe(10000);
  });

  it("carries reface and new kitchen totals plus costs and pricingTier on the designer handoff", () => {
    const quote = buildFlipSideBySideQuote({
      walls: sampleWalls(),
      pricingTier: "contractor",
      tierMarkupBps: { contractorMarkupBps: 12500 },
    });
    const handoff = buildFlipDesignerHandoff({
      walls: sampleWalls(),
      pricingTier: "contractor",
      tierMarkupBps: { contractorMarkupBps: 12500 },
    });
    expect(handoff.pricingTier).toBe("contractor");
    expect(handoff.refaceTotalUsd).toBe(quote.optionA.totalUsd);
    expect(handoff.newKitchenTotalUsd).toBe(quote.optionB.totalUsd);
    expect(handoff.refaceCostUsd).toBe(quote.optionA.totalCostUsd);
    expect(handoff.newKitchenCostUsd).toBe(quote.optionB.totalCostUsd);
    expect(handoff.refaceTotalUsd).toBeGreaterThan(0);
    expect(handoff.newKitchenTotalUsd).toBeGreaterThan(handoff.refaceTotalUsd);
    expect(quote.optionA.materialCostUsd).toBeGreaterThan(0);
    expect(quote.optionB.freightCostUsd).toBe(800);
    expect(quote.optionA.wholesalePriceUsd).toBe(quote.optionA.totalCostUsd);
    expect(quote.optionB.wholesalePriceUsd).toBe(roundMoney(quote.optionB.materialCostUsd + 800));
    expect(quote.optionA.totalUsd).toBeGreaterThan(quote.optionA.wholesalePriceUsd);
    expect(quote.optionB.totalUsd).toBeGreaterThan(quote.optionB.wholesalePriceUsd);
  });

  it("flows a typed reface margin and homeowner markup through to the customer price", () => {
    const reface = buildFlipRefaceQuote(sampleWalls(), false, {
      pricingTier: "homeowner",
      pricingConfig: { refaceMarginPercent: 30, refaceSupplierName: "Brad's Factory" },
    });
    const next = buildFlipNewKitchenQuote(sampleWalls(), false, {
      pricingTier: "homeowner",
      pricingConfig: { newKitchenHomeownerMarkupPercent: 60, newKitchenSupplierName: "RTA Catalog" },
    });
    expect(reface.marginPercent).toBe(30);
    expect(reface.supplierName).toBe("Brad's Factory");
    expect(reface.totalUsd).toBe(roundMoney(reface.materialCostUsd / 0.7));
    expect(reface.customerPriceUsd).toBe(reface.totalUsd);
    expect(next.markupPercent).toBe(60);
    expect(next.totalUsd).toBe(roundMoney(next.materialCostUsd * 1.6 + 800));
    expect(next.supplierName).toBe("RTA Catalog");
  });
});
