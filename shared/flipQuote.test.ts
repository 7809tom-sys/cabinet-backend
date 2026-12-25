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
  buildFlipDesignerHandoff,
  buildFlipNewKitchenQuote,
  buildFlipRefaceQuote,
  buildFlipSideBySideQuote,
  collectFlipNeedsInput,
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
    });
    expect(normalizeFlipIntake({ isAda: true, goal: "reface", roomType: "bathroom_vanity" })).toEqual({
      isAda: true,
      goal: "reface",
      roomType: "bathroom_vanity",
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
    expect(quote.markupPercent).toBe(55);
    expect(quote.totalUsd).toBe(roundMoney(quote.materialSubtotalUsd * 1.55));
    expect(quote.markupUsd).toBeCloseTo(quote.totalUsd - quote.materialSubtotalUsd, 2);
    expect(quote.totalUsd).toBeGreaterThanOrEqual(quote.materialSubtotalUsd * 1.25);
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
    expect(reface.refaceTotalUsd).toBe(buildFlipRefaceQuote(sampleWalls()).totalUsd);
    expect(reface.newKitchenTotalUsd).toBe(buildFlipNewKitchenQuote(sampleWalls()).totalUsd);
  });
});

describe("Flip My Kitchen storefront pricing tiers", () => {
  it("applies the homeowner +55% markup to product lines and passes $800 freight at cost", () => {
    const reface = buildFlipRefaceQuote(sampleWalls(), false, { pricingTier: "homeowner" });
    const next = buildFlipNewKitchenQuote(sampleWalls(), false, { pricingTier: "homeowner" });
    expect(reface.pricingTier).toBe("homeowner");
    expect(reface.tierLabel).toBe("Homeowner");
    expect(reface.markupPercent).toBe(55);
    expect(reface.totalUsd).toBe(roundMoney(reface.materialSubtotalUsd * 1.55));
    expect(reface.totalUsd).toBeGreaterThanOrEqual(reface.materialSubtotalUsd * 1.25);
    expect(next.totalUsd).toBe(roundMoney(next.materialSubtotalUsd * 1.55 + 800));
    expect(next.freightAllowanceUsd).toBe(800);
    expect(resolveFlipTierMarkupBps("homeowner")).toBe(FLIP_DEFAULT_HOMEOWNER_MARKUP_BPS);
    expect(resolveFlipTierMarkupBps("homeowner", { homeownerMarkupBps: 10000 })).toBe(15500);
  });

  it("applies contractorMarkupBps with a 20% margin floor (+25%)", () => {
    const live = buildFlipNewKitchenQuote(sampleWalls(), false, {
      pricingTier: "contractor",
      tierMarkupBps: { contractorMarkupBps: 12900 },
    });
    expect(live.pricingTier).toBe("contractor");
    expect(live.tierLabel).toBe("Contractor");
    expect(live.markupPercent).toBe(29);
    expect(live.totalUsd).toBe(roundMoney(live.materialSubtotalUsd * 1.29 + 800));

    const floored = buildFlipRefaceQuote(sampleWalls(), false, {
      pricingTier: "contractor",
      tierMarkupBps: { contractorMarkupBps: 11000 },
    });
    expect(floored.markupPercent).toBe(25);
    expect(floored.totalUsd).toBe(roundMoney(floored.materialSubtotalUsd * 1.25));
    expect(resolveFlipTierMarkupBps("contractor")).toBe(FLIP_DEFAULT_CONTRACTOR_MARKUP_BPS);
    expect(resolveFlipTierMarkupBps("contractor", { contractorMarkupBps: 10000 })).toBe(12500);
  });

  it("applies wholesaleMarkupBps or base cost for the wholesale tier", () => {
    const atCost = buildFlipNewKitchenQuote(sampleWalls(), false, { pricingTier: "wholesale" });
    expect(atCost.pricingTier).toBe("wholesale");
    expect(atCost.tierLabel).toBe("Wholesale");
    expect(atCost.markupPercent).toBe(0);
    expect(atCost.totalUsd).toBeCloseTo(atCost.materialSubtotalUsd + 800, 2);

    const live = buildFlipRefaceQuote(sampleWalls(), false, {
      pricingTier: "wholesale",
      tierMarkupBps: { wholesaleMarkupBps: 12500 },
    });
    expect(live.markupPercent).toBe(25);
    expect(live.totalUsd).toBe(roundMoney(live.materialSubtotalUsd * 1.25));
    expect(resolveFlipTierMarkupBps("wholesale")).toBe(FLIP_DEFAULT_WHOLESALE_MARKUP_BPS);
  });

  it("carries refaceTotalUsd, newKitchenTotalUsd and pricingTier on the designer handoff", () => {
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
    expect(handoff.refaceTotalUsd).toBeGreaterThan(0);
    expect(handoff.newKitchenTotalUsd).toBeGreaterThan(handoff.refaceTotalUsd);
  });
});
