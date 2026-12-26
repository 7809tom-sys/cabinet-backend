import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FLIP_BENCHMARK_CASES,
  FLIP_BENCHMARK_CATEGORIES,
  applyFlipDetectionRules,
  calibrateWallDetection,
  evaluateFlipBenchmarkRuleChecks,
  getFlipBenchmarkSummary,
  planItemToPrepared,
  renderAutoDesignWallToPng,
  renderAutoDesignWallToSvg,
  runFlipBenchmark,
  scoreFlipBenchmarkItems,
  summarizeFlipProjectPriceCompare,
  svgToDataUrl,
  type FlipBenchmarkPlanItem,
} from "../flipBenchmarkHarness";
import { FLIP_WALL_DETECTION_PROMPT_VERSION } from "../flipWallDetection";
import { buildFlipRefaceQuote, buildFlipNewKitchenQuote } from "../../../shared/flipQuote";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

function plan(
  kind: FlipBenchmarkPlanItem["kind"],
  label: string,
  leftIn: number,
  widthIn: number,
  category: FlipBenchmarkPlanItem["category"],
): FlipBenchmarkPlanItem {
  return {
    kind,
    label,
    leftIn,
    widthIn,
    heightIn: kind === "wall_cabinet" ? 30 : kind === "tall_cabinet" ? 90 : 34.5,
    bottomIn: kind === "wall_cabinet" ? 54 : 0,
    category,
  };
}

describe("Flip benchmark scoring math", () => {
  it("computes TP/FN/FP, precision, recall, and strict accuracy per category", () => {
    const expected = [
      plan("base_cabinet", "B24", 0, 24, "base"),
      plan("base_cabinet", "B18", 24, 18, "base"),
      plan("wall_cabinet", "W24", 0, 24, "upper"),
      plan("tall_cabinet", "Pantry", 42, 18, "pantry"),
      plan("range", "Range", 60, 30, "appliance"),
      plan("dishwasher", "DW", 90, 24, "appliance"),
      plan("base_filler", "Filler", 114, 3, "filler"),
    ];
    const detected = [
      { kind: "base_cabinet", label: "B24", leftIn: 0, widthIn: 24 },
      { kind: "wall_cabinet", label: "W24", leftIn: 0, widthIn: 24 },
      { kind: "tall_cabinet", label: "Pantry", leftIn: 42, widthIn: 18, fronts: [{ kind: "door" }] },
      { kind: "range", label: "Range", leftIn: 60, widthIn: 30 },
      { kind: "dishwasher", label: "DW", leftIn: 90, widthIn: 24 },
      { kind: "base_filler", label: "Extra filler", leftIn: 120, widthIn: 3 },
    ];
    const scored = scoreFlipBenchmarkItems(expected, detected);
    expect(scored.byCategory.base).toMatchObject({ expected: 2, detected: 1, tp: 1, fn: 1, fp: 0 });
    expect(scored.byCategory.upper).toMatchObject({ expected: 1, detected: 1, tp: 1, fn: 0, fp: 0 });
    expect(scored.byCategory.pantry).toMatchObject({ expected: 1, detected: 1, tp: 1, fn: 0, fp: 0 });
    expect(scored.byCategory.appliance).toMatchObject({ expected: 2, detected: 2, tp: 2, fn: 0, fp: 0 });
    expect(scored.byCategory.filler).toMatchObject({ expected: 1, detected: 1, tp: 0, fn: 1, fp: 1 });
    expect(scored.overall).toMatchObject({ expected: 7, detected: 6, tp: 5, fn: 2, fp: 1 });
    expect(scored.overall.precision).toBeCloseTo(5 / 6, 3);
    expect(scored.overall.recall).toBeCloseTo(5 / 7, 3);
    expect(scored.overall.strictAccuracy).toBeCloseTo(5 / 8, 3);
    expect(scored.byCategory.base.precision).toBe(1);
    expect(scored.byCategory.base.recall).toBe(0.5);
  });

  it("does not count a 9 in pantry or a squeezed range as a strict true positive", () => {
    const expected = [
      plan("tall_cabinet", "Pantry", 0, 18, "pantry"),
      plan("range", "Range", 18, 30, "appliance"),
    ];
    const detected = [
      { kind: "tall_cabinet", label: "Pantry", leftIn: 0, widthIn: 9, fronts: [{ kind: "door" }] },
      { kind: "range", label: "Range", leftIn: 18, widthIn: 26 },
    ];
    const scored = scoreFlipBenchmarkItems(expected, detected);
    expect(scored.byCategory.pantry.tp).toBe(0);
    expect(scored.byCategory.appliance.tp).toBe(0);
    expect(scored.overall.fn).toBe(2);
    expect(scored.overall.fp).toBe(2);
  });
});

describe("Flip benchmark harness tracks and rule checks", () => {
  it("defines both refacing and new construction tracks, including the 144 L-kitchen case", () => {
    const tracks = new Set(FLIP_BENCHMARK_CASES.map((entry) => entry.track));
    expect(tracks.has("refacing")).toBe(true);
    expect(tracks.has("new_construction")).toBe(true);
    expect(FLIP_BENCHMARK_CASES.some((entry) => entry.caseId === "reface-straight-run")).toBe(true);
    expect(FLIP_BENCHMARK_CASES.some((entry) => entry.caseId === "reface-l-window-pantry")).toBe(true);
    expect(FLIP_BENCHMARK_CASES.some((entry) => entry.caseId === "reface-48-range-doorway")).toBe(true);
    expect(FLIP_BENCHMARK_CASES.some((entry) => entry.caseId === "reface-double-pantry")).toBe(true);
    expect(FLIP_BENCHMARK_CASES.some((entry) => entry.adjacentGroundTruth?.wallLengthIn === 144)).toBe(true);
    expect(FLIP_BENCHMARK_CASES.filter((entry) => entry.caseId.endsWith("l-kitchen-144"))).toHaveLength(2);
    expect(FLIP_BENCHMARK_CASES.some((entry) => entry.caseId === "reface-project-60003-l-kitchen")).toBe(true);
  });

  it("renders a crisp SVG elevation and a PNG buffer", async () => {
    const sample = FLIP_BENCHMARK_CASES[0]!;
    const svg = renderAutoDesignWallToSvg(sample.groundTruth, { title: sample.title });
    expect(svg).toContain("<svg");
    expect(svg).toContain("B24");
    expect(svgToDataUrl(svg).startsWith("data:image/svg+xml;base64,")).toBe(true);
    const png = await renderAutoDesignWallToPng(sample.groundTruth, { title: sample.title });
    expect(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
  });

  it("runs the real calibration aliases on a raw 10 in pantry", () => {
    const raw = [
      planItemToPrepared({
        kind: "tall_cabinet",
        label: "Pantry",
        leftIn: 0,
        widthIn: 10,
        heightIn: 90,
        bottomIn: 0,
        category: "pantry",
        doorCount: 1,
      }),
    ];
    const calibrated = calibrateWallDetection({
      items: raw,
      wallLengthIn: 96,
      wallHeightIn: 96,
    });
    expect(applyFlipDetectionRules(raw, 96, 96).items[0]?.widthIn).toBe(18);
    expect(calibrated.items[0]?.widthIn).toBe(18);
  });

  it("runs calibration_regression for both tracks and evaluates every rule check", async () => {
    const report = await runFlipBenchmark("calibration_regression");
    expect(report.mode).toBe("calibration_regression");
    expect(report.promptVersion).toBe(FLIP_WALL_DETECTION_PROMPT_VERSION);
    expect(report.promptVersion).toBe("flip-wall-detection-v10");
    expect(report.tracks.refacing.casesCount).toBeGreaterThanOrEqual(4);
    expect(report.tracks.newConstruction.casesCount).toBeGreaterThanOrEqual(6);
    expect(report.tracks.refacing.cases.every((entry) => entry.photoSvgDataUrl?.startsWith("data:image/svg+xml"))).toBe(
      true,
    );

    for (const track of [report.tracks.refacing, report.tracks.newConstruction]) {
      const ids = track.ruleChecks.map((check) => check.id);
      expect(ids).toEqual(
        expect.arrayContaining([
          "pantry_door_width",
          "pantry_width",
          "window_trim_offset",
          "mid_run_upper_continuity",
          "doorway_hard_exclusion",
          "anchor_scale_dw_range",
          "dw_range_anchor_scale",
          "multi_wall_corner_detection",
          "catalog_size_validation",
        ]),
      );
      for (const check of track.ruleChecks) {
        expect(check.passed, `${track.track} ${check.id}: ${check.details}`).toBe(true);
      }
      for (const category of FLIP_BENCHMARK_CATEGORIES) {
        const score = track.byCategory[category];
        expect(score.tp + score.fn).toBe(score.expected);
        expect(score.tp + score.fp).toBe(score.detected);
        expect(score.precision).toBeGreaterThanOrEqual(0);
        expect(score.recall).toBeGreaterThanOrEqual(0);
      }
      expect(track.overall.expected).toBeGreaterThan(0);
      expect(track.overall.recall).toBeGreaterThan(0.5);
    }

    const summary = getFlipBenchmarkSummary();
    expect(summary.mode).toBe("calibration_regression");
    expect(summary.tracks.refacing.overall.expected).toBe(report.tracks.refacing.overall.expected);

    const cases = [...report.tracks.refacing.cases, ...report.tracks.newConstruction.cases];
    expect(cases).toHaveLength(13);
    for (const entry of cases) {
      expect(entry.strictAccuracy, entry.caseId).toBe(1);
      expect(entry.strictAccuracyPercent, entry.caseId).toBe(100);
    }
    expect(report.overall.strictAccuracy).toBe(1);
    expect(report.overall.strictAccuracyPercent).toBe(100);
    expect(report.tracks.refacing.ruleChecks.some((check) => check.id === "pantry_width")).toBe(true);
    expect(report.tracks.refacing.ruleChecks.some((check) => check.id === "dw_range_anchor_scale")).toBe(true);
    expect(report.tracks.newConstruction.ruleChecks.find((check) => check.id === "pantry_width")?.passed).toBe(true);
    expect(report.tracks.newConstruction.ruleChecks.find((check) => check.id === "dw_range_anchor_scale")?.passed).toBe(
      true,
    );
  });

  it("returns live vision case errors promptly instead of hanging the admin request", async () => {
    const started = Date.now();
    const report = await runFlipBenchmark("live_vision", {
      liveDetect: async () => {
        await new Promise((resolve) => setTimeout(resolve, 250));
        return { items: [], adjacentItems: [] };
      },
      caseTimeoutMs: 40,
      concurrency: 3,
      totalBudgetMs: 400,
    });
    expect(Date.now() - started).toBeLessThan(2500);
    const cases = [...report.tracks.refacing.cases, ...report.tracks.newConstruction.cases];
    expect(cases).toHaveLength(13);
    expect(cases.every((entry) => Boolean(entry.error))).toBe(true);
    expect(report.mode).toBe("live_vision");
  });

  it("fails pantry, window, doorway, and multi-wall checks on unrepaired detector output", () => {
    const checks = evaluateFlipBenchmarkRuleChecks(
      [
        { kind: "tall_cabinet", label: "Pantry", leftIn: 0, widthIn: 9, fronts: [{ kind: "door" }] },
        { kind: "window", label: "Window", leftIn: 36, widthIn: 36 },
        { kind: "wall_cabinet", label: "Flush upper", leftIn: 12, widthIn: 24 },
        { kind: "door_opening", label: "Door", leftIn: 80, widthIn: 32 },
        { kind: "base_cabinet", label: "Over door", leftIn: 84, widthIn: 24 },
        { kind: "range", label: "Range", leftIn: 120, widthIn: 26 },
        { kind: "dishwasher", label: "DW", leftIn: 150, widthIn: 20 },
        { kind: "wall_cabinet", label: "Fridge bridge", leftIn: 170, widthIn: 36, heightIn: 20 },
        { kind: "wall_cabinet", label: "wall-cabinet-filler", leftIn: 206, widthIn: 6, heightIn: 30 },
        { kind: "tall_cabinet", label: "Return pantry", leftIn: 0, widthIn: 18, fronts: [{ kind: "door" }] },
      ],
      {
        wallLengthIn: 180,
        wallHeightIn: 96,
        items: [
          plan("tall_cabinet", "Pantry", 0, 18, "pantry"),
          plan("wall_cabinet", "Narrow upper", 60, 12, "upper"),
          plan("range", "Range", 120, 30, "appliance"),
          plan("dishwasher", "DW", 150, 24, "appliance"),
        ],
      },
      {
        adjacentGroundTruth: {
          wallLengthIn: 144,
          wallHeightIn: 96,
          items: [plan("tall_cabinet", "Return pantry", 0, 24, "pantry")],
        },
        adjacentDetected: [],
      },
    );
    expect(checks.find((check) => check.id === "pantry_door_width")?.passed).toBe(false);
    expect(checks.find((check) => check.id === "window_trim_offset")?.passed).toBe(false);
    expect(checks.find((check) => check.id === "mid_run_upper_continuity")?.passed).toBe(false);
    expect(checks.find((check) => check.id === "doorway_hard_exclusion")?.passed).toBe(false);
    expect(checks.find((check) => check.id === "anchor_scale_dw_range")?.passed).toBe(false);
    expect(checks.find((check) => check.id === "multi_wall_corner_detection")?.passed).toBe(false);
    expect(checks.find((check) => check.id === "catalog_size_validation")?.passed).toBe(false);
  });

  it("repairs the project 60003 catalog phantoms during calibration_regression", async () => {
    const report = await runFlipBenchmark("calibration_regression");
    const projectCase = report.tracks.refacing.cases.find(
      (entry) => entry.caseId === "reface-project-60003-l-kitchen",
    );
    expect(projectCase).toBeTruthy();
    expect(report.tracks.refacing.ruleChecks.find((check) => check.id === "catalog_size_validation")?.passed).toBe(
      true,
    );
  });
});

describe("Flip admin price compare and router wiring", () => {
  it("returns null price bands when a project has no items and uses existing quote helpers otherwise", () => {
    const empty = summarizeFlipProjectPriceCompare({
      projectId: 1,
      name: "Empty",
      status: "draft",
      isTest: true,
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      ceilingHeightIn: 96,
      promptVersion: null,
      walls: [{ id: 1, label: "Back wall", kind: "back", lengthIn: 120, sortOrder: 0, items: [] }],
    });
    expect(empty.refaceLowUsd).toBeNull();
    expect(empty.newKitchenHighUsd).toBeNull();
    expect(empty.savingsLowUsd).toBeNull();

    const walls = [
      {
        id: 1,
        label: "Back wall",
        kind: "back",
        lengthIn: 120,
        sortOrder: 0,
        items: [
          {
            id: 11,
            kind: "base_cabinet" as const,
            label: "B30",
            leftIn: 0,
            widthIn: 30,
            heightIn: 34.5,
            bottomIn: 0,
            needsInput: false,
            needsInputReason: null,
            fronts: [
              {
                kind: "door" as const,
                label: "Door",
                widthIn: 30,
                heightIn: 34.5,
                needsInput: false,
                needsInputReason: null,
              },
            ],
          },
        ],
      },
    ];
    const priced = summarizeFlipProjectPriceCompare({
      projectId: 2,
      name: "Priced",
      status: "ready",
      isTest: false,
      updatedAt: new Date("2026-01-02T00:00:00.000Z"),
      ceilingHeightIn: 96,
      promptVersion: "flip-wall-detection-v10",
      walls,
    });
    const quoteWalls = walls.map((wall) => ({
      ...wall,
      ceilingHeightIn: 96,
    }));
    expect(priced.refaceLowUsd).toBe(buildFlipRefaceQuote(quoteWalls).materialSubtotalUsd);
    expect(priced.refaceHighUsd).toBe(buildFlipRefaceQuote(quoteWalls).totalUsd);
    expect(priced.newKitchenLowUsd).toBe(buildFlipNewKitchenQuote(quoteWalls).materialSubtotalUsd);
    expect(priced.newKitchenHighUsd).toBe(buildFlipNewKitchenQuote(quoteWalls).totalUsd);
    expect(priced.itemCount).toBe(1);
  });

  it("exposes admin benchmark endpoints on the Flip router without a schema migration", () => {
    const router = read("server/routers/flipMyKitchen.ts");
    const app = read("server/routers.ts");
    expect(router).toContain("adminBenchmarkSummary: adminProcedure");
    expect(router).toContain("runAdminBenchmark: adminProcedure");
    expect(router).toContain("adminProjectPriceCompare: adminProcedure");
    expect(router).toContain("populateAdjacentFlipWallsFromWidePhoto");
    expect(router).toContain("adjacentWalls: prepared.adjacentWalls");
    expect(app).toContain("flip: flipMyKitchenRouter");
    expect(read("server/lib/flipWallDetection.ts")).toContain('FLIP_WALL_DETECTION_PROMPT_VERSION = "flip-wall-detection-v10"');
    expect(read("server/lib/flipWallDetection.ts")).toContain("FLIP_WALL_DETECTION_TIMEOUT_MS = 90_000");
    expect(read("server/lib/flipBenchmarkHarness.ts")).toContain("FLIP_LIVE_VISION_CASE_TIMEOUT_MS = 180_000");
    expect(read("server/lib/flipBenchmarkHarness.ts")).toContain("FLIP_LIVE_VISION_TOTAL_BUDGET_MS = 780_000");
    expect(read("drizzle/schema.ts")).not.toContain("adjacentWalls");
  });
});
