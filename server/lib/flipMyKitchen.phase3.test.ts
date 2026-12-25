import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FLIP_ADA_NOTICE } from "../../shared/flipIntake";
import {
  buildFlipDesignerHandoff,
  buildFlipNewKitchenQuote,
  buildFlipRefaceQuote,
  buildFlipSideBySideQuote,
  type FlipQuoteWall,
} from "../../shared/flipQuote";
import { resolveStorefrontTier } from "../../shared/pricingTier";
import { buildFlipWallDetection, type FlipDetectionAiResult } from "./flipWallDetection";
import { calibrateFlipKitchenDetection } from "./flipKitchenCalibration";
import type { FlipPreparedItem } from "./flipWallDetection";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

function sampleAi(): FlipDetectionAiResult {
  return {
    wall: {
      corners: [
        [0.1, 0.1],
        [0.9, 0.1],
        [0.9, 0.9],
        [0.1, 0.9],
      ],
      ceilingHeightIn: 96,
      ceilingConfidence: 0.8,
      wallConfidence: 0.87,
      notes: ["Straight-on photo."],
    },
    items: [
      {
        kind: "base_cabinet",
        label: "Base cabinet",
        bbox: [0.2, 0.64, 0.2, 0.26],
        confidence: 0.92,
        needsInput: false,
        needsInputReason: "",
        fronts: [
          {
            kind: "door",
            label: "Door",
            bbox: [0.2, 0.64, 0.1, 0.26],
            confidence: 0.9,
            needsInput: false,
            needsInputReason: "",
          },
        ],
        notes: "Clear cabinet.",
      },
      {
        kind: "dishwasher",
        label: "Dishwasher",
        bbox: [0.42, 0.64, 0.16, 0.26],
        confidence: 0.9,
        needsInput: false,
        needsInputReason: "",
        fronts: [],
        notes: "Clear dishwasher.",
      },
    ],
  };
}

function preparedBase(overrides: Partial<FlipPreparedItem> = {}): FlipPreparedItem {
  return {
    kind: "base_cabinet",
    label: "ADA-B30",
    leftIn: 0,
    widthIn: 30,
    heightIn: 34.5,
    bottomIn: 0,
    aiLeftIn: 0,
    aiWidthIn: 30,
    aiHeightIn: 34.5,
    aiBottomIn: 0,
    confidence: 0.9,
    needsInput: false,
    needsInputReason: null,
    tapeConfirmed: false,
    source: "ai",
    fronts: [],
    notes: null,
    bbox: null,
    ...overrides,
  };
}

describe("Flip My Kitchen Phase 3 ADA detection", () => {
  it("locks ADA bases and dishwashers to 32.5 in and includes the required notice", () => {
    const layout = buildFlipWallDetection(sampleAi(), {
      wallLengthIn: 120,
      suppliedCeilingHeightIn: 96,
      isAda: true,
    });
    const base = layout.items.find((item) => item.kind === "base_cabinet");
    const dishwasher = layout.items.find((item) => item.kind === "dishwasher");
    expect(base?.heightIn).toBe(32.5);
    expect(dishwasher?.heightIn).toBe(32.5);
    expect(layout.notes).toContain(FLIP_ADA_NOTICE);
    expect(layout.notes.join(" ")).toContain("ADA 32.5 in");
  });

  it("keeps the standard 34.5 in base height when isAda is omitted", () => {
    const layout = buildFlipWallDetection(sampleAi(), {
      wallLengthIn: 120,
      suppliedCeilingHeightIn: 96,
    });
    const base = layout.items.find((item) => item.kind === "base_cabinet");
    expect(base?.heightIn).toBe(34.5);
    expect(layout.notes).not.toContain(FLIP_ADA_NOTICE);
  });

  it("passes isAda through calibration so the finished ADA counter stays at 34 in", () => {
    const result = calibrateFlipKitchenDetection({
      items: [
        preparedBase(),
        preparedBase({
          kind: "dishwasher",
          label: "ADA-DW",
          leftIn: 30,
          widthIn: 24,
        }),
      ],
      wallLengthIn: 96,
      wallHeightIn: 96,
      isAda: true,
    });
    expect(result.items[0]?.heightIn).toBe(32.5);
    expect(result.items[1]?.heightIn).toBe(32.5);
    expect(32.5 + 1.5).toBe(34);
  });
});

describe("Flip My Kitchen Phase 3 server wiring", () => {
  it("accepts isAda and intake preferences on create, update and detectWall", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    expect(source).toContain("create: protectedProcedure");
    expect(source).toContain("update: protectedProcedure");
    expect(source).toContain("detectWall: protectedProcedure");
    expect(source).toContain("isAda: z.boolean().optional()");
    expect(source).toContain('goal: flipGoalInput.optional()');
    expect(source).toContain("roomType: flipRoomTypeInput.optional()");
    expect(source).toContain("refaceMaterialId: z.string().trim().min(1).max(80).nullable().optional()");
    expect(source).toContain("isAda: intake.isAda");
    expect(source).toContain("flipIntakeView");
    expect(read("shared/flipIntake.ts")).toContain("Designed to ADA guidelines. Verify with local code.");
  });

  it("exposes getQuote and a designer handoff without a schema migration", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    const schema = read("drizzle/schema.ts");
    expect(source).toContain("getQuote: protectedProcedure");
    expect(source).toContain("getDesignerHandoff: protectedProcedure");
    expect(source).toContain("buildFlipSideBySideQuote");
    expect(source).toContain("buildFlipDesignerHandoff");
    expect(schema).toContain('mysqlTable("flip_projects"');
    expect(schema).not.toContain("isAda:");
    expect(read("shared/flipQuote.ts")).toContain("FLIP_NEW_KITCHEN_LTL_FREIGHT_USD = 800");
    expect(read("shared/flipQuote.ts")).toContain("FLIP_QUOTE_MARKUP_FLOOR = 0.2");
  });

  it("resolves storefront pricing tiers on quote and designer handoff endpoints", () => {
    const source = read("server/routers/flipMyKitchen.ts");
    expect(source).toContain("resolveStorefrontTier(user)");
    expect(source).toContain("getPricingSettings");
    expect(source).toContain("resolveFlipQuotePricingForViewer");
    expect(source).toContain('user?.role === "admin" && override');
    expect(source).toContain("pricingTier: pricing.pricingTier");
    expect(source).toContain("tierMarkupBps: pricing.tierMarkupBps");
    expect(source).toContain("getPricingConfig: protectedProcedure");
    expect(source).toContain("updatePricingConfig: adminProcedure");
    expect(source).toContain("loadFlipPricingConfig");
    expect(source).toContain("refaceMaterials: z.array(flipRefaceMaterialInput)");
    expect(source).toContain("defaultRefaceMaterialId: z.string().trim().min(1).max(80).optional()");
    expect(source).toContain("refaceMaterialId: z.string().trim().min(1).max(80).nullable().optional()");
    expect(source).toContain("refaceMaterialId: view.project.refaceMaterialId");
    expect(read("drizzle/schema.ts")).not.toContain("refaceMarginPercent");
    expect(read("drizzle/schema.ts")).not.toContain("refaceMaterialId");
    expect(read("server/lib/flipPricingConfigStore.ts")).toContain("flip-my-kitchen/pricing-config.json");
    expect(read("server/lib/flipIntakeStore.ts")).toContain("intake.json");
    expect(read("shared/flipPricingConfig.ts")).toContain("FLIP_DEFAULT_REFACE_MATERIALS");
    expect(resolveStorefrontTier(null)).toBe("homeowner");
    expect(resolveStorefrontTier({ role: "user", pricingTier: "homeowner" })).toBe("homeowner");
    expect(resolveStorefrontTier({ role: "contractor", pricingTier: "homeowner" })).toBe("contractor");
    expect(resolveStorefrontTier({ role: "admin", pricingTier: "homeowner" })).toBe("homeowner");
    expect(resolveStorefrontTier({ role: "admin", pricingTier: "wholesale" })).toBe("wholesale");
  });
});

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function sampleQuoteWalls(): FlipQuoteWall[] {
  return [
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
              kind: "door",
              label: "Door",
              widthIn: 30,
              heightIn: 24,
              needsInput: false,
              needsInputReason: null,
            },
          ],
        },
      ],
    },
  ];
}

describe("Flip My Kitchen Phase 3 tiered quotes", () => {
  it("keeps homeowner Reface on the 20% floor and applies +55% only to New Kitchen RTA", () => {
    const quote = buildFlipSideBySideQuote({
      walls: sampleQuoteWalls(),
      pricingTier: "homeowner",
    });
    expect(quote.pricingTier).toBe("homeowner");
    expect(quote.tierLabel).toBe("Homeowner");
    expect(quote.markupPercent).toBe(55);
    expect(quote.optionA.markupPercent).toBe(25);
    expect(quote.optionA.grossMarginPercent).toBe(20);
    expect(quote.optionA.totalUsd).toBe(roundMoney(quote.optionA.materialSubtotalUsd * 1.25));
    expect(quote.optionA.materialCostUsd).toBe(quote.optionA.materialSubtotalUsd);
    expect(quote.optionA.freightCostUsd).toBe(0);
    expect(quote.optionA.totalCostUsd).toBe(quote.optionA.materialCostUsd);
    expect(quote.optionB.freightAllowanceUsd).toBe(800);
    expect(quote.optionB.markupPercent).toBe(55);
    expect(quote.optionB.totalUsd).toBe(roundMoney(quote.optionB.materialSubtotalUsd * 1.55 + 800));
    expect(quote.optionB.freightCostUsd).toBe(800);
    expect(quote.optionB.totalCostUsd).toBe(roundMoney(quote.optionB.materialCostUsd + 800));
    expect(quote.optionA.customerPriceUsd).toBe(quote.optionA.totalUsd);
    expect(quote.optionB.customerPriceUsd).toBe(quote.optionB.totalUsd);
    expect(quote.optionA.supplierName).toBe("Innovation (Eagle)");
    expect(quote.optionA.wholesalePriceUsd).toBe(quote.optionA.totalCostUsd);
    expect(quote.optionB.wholesalePriceUsd).toBe(roundMoney(quote.optionB.materialCostUsd + 800));
    expect(quote.optionB.supplierName).toBe("RTA Catalog");
    expect(quote.optionA.marginPercent).toBe(20);
    expect(quote.optionB.markupPercent).toBe(55);
  });

  it("prices contractor New Kitchen from contractorMarkupBps and keeps Reface on the 20% margin floor", () => {
    const quote = buildFlipSideBySideQuote({
      walls: sampleQuoteWalls(),
      pricingTier: "contractor",
      tierMarkupBps: { contractorMarkupBps: 12900 },
    });
    expect(quote.pricingTier).toBe("contractor");
    expect(quote.tierLabel).toBe("Contractor");
    expect(quote.markupPercent).toBe(29);
    expect(quote.optionB.totalUsd).toBe(roundMoney(quote.optionB.materialSubtotalUsd * 1.29 + 800));
    expect(quote.optionA.markupPercent).toBe(25);
    expect(quote.optionA.totalUsd).toBe(roundMoney(quote.optionA.materialSubtotalUsd * 1.25));

    const floored = buildFlipRefaceQuote(sampleQuoteWalls(), false, {
      pricingTier: "contractor",
      tierMarkupBps: { contractorMarkupBps: 10000 },
    });
    expect(floored.markupPercent).toBe(25);
    expect(floored.totalUsd).toBe(roundMoney(floored.materialSubtotalUsd * 1.25));
    expect(floored.totalCostUsd).toBe(floored.materialCostUsd);
  });

  it("prices wholesale New Kitchen from wholesaleMarkupBps or base cost and keeps Reface at cost", () => {
    const atCost = buildFlipNewKitchenQuote(sampleQuoteWalls(), false, { pricingTier: "wholesale" });
    expect(atCost.pricingTier).toBe("wholesale");
    expect(atCost.tierLabel).toBe("Wholesale");
    expect(atCost.markupPercent).toBe(0);
    expect(atCost.totalUsd).toBeCloseTo(atCost.materialSubtotalUsd + 800, 2);
    expect(atCost.totalCostUsd).toBe(atCost.totalUsd);

    const live = buildFlipSideBySideQuote({
      walls: sampleQuoteWalls(),
      pricingTier: "wholesale",
      tierMarkupBps: { wholesaleMarkupBps: 11000 },
    });
    expect(live.markupPercent).toBe(10);
    expect(live.optionB.totalUsd).toBe(roundMoney(live.optionB.materialSubtotalUsd * 1.1 + 800));
    expect(live.optionA.markupPercent).toBe(0);
    expect(live.optionA.totalUsd).toBe(live.optionA.materialSubtotalUsd);
  });

  it("puts reface and new kitchen totals, costs, and pricingTier on the designer handoff", () => {
    const walls = sampleQuoteWalls();
    const quote = buildFlipSideBySideQuote({
      walls,
      pricingTier: "wholesale",
      tierMarkupBps: { wholesaleMarkupBps: 10000 },
    });
    const handoff = buildFlipDesignerHandoff({
      walls,
      pricingTier: "wholesale",
      tierMarkupBps: { wholesaleMarkupBps: 10000 },
    });
    expect(handoff.pricingTier).toBe("wholesale");
    expect(handoff.refaceTotalUsd).toBe(quote.optionA.totalUsd);
    expect(handoff.newKitchenTotalUsd).toBe(quote.optionB.totalUsd);
    expect(handoff.refaceCostUsd).toBe(quote.optionA.totalCostUsd);
    expect(handoff.newKitchenCostUsd).toBe(quote.optionB.totalCostUsd);
  });
});
