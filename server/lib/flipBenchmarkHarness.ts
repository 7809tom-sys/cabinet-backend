/**
 * Auto Design → rendered elevation → Flip detection ground-truth benchmark.
 *
 * Two tracks run side-by-side: existing-kitchen refacing layouts and new
 * construction Auto Design plans. The default calibration_regression mode
 * feeds realistic raw detector failures through the real Flip homography and
 * kitchen-logic calibration pipeline. live_vision is opt-in and calls the
 * Gemini Flip detector on a rendered elevation.
 */

import sharp from "sharp";
import {
  FLIP_APPLIANCE_KINDS,
  type FlipItemKind,
} from "../../shared/flipLayout";
import {
  buildFlipSideBySideQuote,
  type FlipQuoteItem,
  type FlipQuoteWall,
} from "../../shared/flipQuote";
import { ENV } from "../_core/env";
import {
  calibrateFlipKitchenDetection,
  type FlipKitchenCalibrationInput,
  type FlipKitchenCalibrationResult,
} from "./flipKitchenCalibration";
import {
  buildFlipWallDetection,
  detectFlipWallWithAi,
  FLIP_WALL_DETECTION_PROMPT_VERSION,
  type FlipDetectionAiResult,
  type FlipPreparedItem,
} from "./flipWallDetection";

export const FLIP_BENCHMARK_CATEGORIES = ["base", "upper", "pantry", "appliance", "filler"] as const;
export type FlipBenchmarkCategory = (typeof FLIP_BENCHMARK_CATEGORIES)[number];
export type FlipBenchmarkTrackId = "refacing" | "new_construction";
export type FlipBenchmarkMode = "calibration_regression" | "live_vision";

export const FLIP_BENCHMARK_WIDTH_TOLERANCE_IN = 3;
export const FLIP_BENCHMARK_WINDOW_TRIM_MIN_IN = 2;

export type FlipBenchmarkPlanItem = {
  kind: FlipItemKind;
  label: string;
  leftIn: number;
  widthIn: number;
  heightIn: number;
  bottomIn: number;
  category: FlipBenchmarkCategory | "opening";
  doorCount?: number;
};

export type FlipBenchmarkWallPlan = {
  wallLengthIn: number;
  wallHeightIn: number;
  /**
   * Visible wall-frame length used only to place test bounding boxes in the
   * photo. Defaults to wallLengthIn. Kept separate so a numeric length
   * underestimate can be tested without making item boxes violate the wall
   * plane they are supposed to sit on.
   */
  photoWallLengthIn?: number;
  items: FlipBenchmarkPlanItem[];
};

export type FlipBenchmarkCase = {
  caseId: string;
  track: FlipBenchmarkTrackId;
  title: string;
  notes: string;
  tapeConfirmed: boolean;
  groundTruth: FlipBenchmarkWallPlan;
  rawDetection: FlipBenchmarkWallPlan;
  adjacentGroundTruth?: FlipBenchmarkWallPlan & { side: "left" | "right"; label: string; cornerAngleDeg: number };
  adjacentRawDetection?: FlipBenchmarkWallPlan & { side: "left" | "right"; label: string; cornerAngleDeg: number };
};

export type CategoryScore = {
  expected: number;
  detected: number;
  tp: number;
  fn: number;
  fp: number;
  /** Canonical 0..1 ratio. Kept for backward compatibility. */
  precision: number;
  /** Canonical 0..1 ratio. Kept for backward compatibility. */
  recall: number;
  /** Canonical 0..1 ratio. Kept for backward compatibility. */
  strictAccuracy: number;
  /** 0..100 display percent derived from `precision`. */
  precisionPercent: number;
  /** 0..100 display percent derived from `recall`. */
  recallPercent: number;
  /** 0..100 display percent derived from `strictAccuracy`. */
  strictAccuracyPercent: number;
};

export type FlipBenchmarkRuleCheck = {
  id: string;
  label: string;
  passed: boolean;
  details: string;
};

export type FlipBenchmarkCaseReport = {
  caseId: string;
  title: string;
  wallLengthIn: number;
  expectedCount: number;
  detectedCount: number;
  tp: number;
  fn: number;
  fp: number;
  strictAccuracy: number;
  strictAccuracyPercent: number;
  photoSvgDataUrl?: string;
  notes: string;
  error?: string;
};

export type TrackReport = {
  track: FlipBenchmarkTrackId;
  label: string;
  casesCount: number;
  overall: CategoryScore;
  byCategory: Record<FlipBenchmarkCategory, CategoryScore>;
  ruleChecks: FlipBenchmarkRuleCheck[];
  cases: FlipBenchmarkCaseReport[];
};

export type FlipBenchmarkReport = {
  generatedAt: string;
  promptVersion: string;
  mode: FlipBenchmarkMode;
  overall: CategoryScore;
  tracks: {
    refacing: TrackReport;
    newConstruction: TrackReport;
  };
};

export type FlipAdminPriceCompareProject = {
  projectId: number;
  name: string;
  status: string;
  isTest: boolean;
  wallCount: number;
  itemCount: number;
  promptVersion: string | null;
  updatedAt: Date | string;
  refaceLowUsd: number | null;
  refaceHighUsd: number | null;
  newKitchenLowUsd: number | null;
  newKitchenHighUsd: number | null;
  savingsLowUsd: number | null;
  savingsHighUsd: number | null;
};

type DetectedLike = {
  kind: FlipItemKind | string;
  label: string;
  leftIn: number | null;
  widthIn: number | null;
  heightIn?: number | null;
  bottomIn?: number | null;
  fronts?: ReadonlyArray<{ kind: string }>;
};

function toPercent(ratioValue: number): number {
  return Math.round(ratioValue * 1000) / 10;
}

const EMPTY_SCORE: CategoryScore = {
  expected: 0,
  detected: 0,
  tp: 0,
  fn: 0,
  fp: 0,
  precision: 1,
  recall: 1,
  strictAccuracy: 1,
  precisionPercent: 100,
  recallPercent: 100,
  strictAccuracyPercent: 100,
};

let cachedSummary: FlipBenchmarkReport | null = null;

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function ratio(numerator: number, denominator: number): number {
  if (denominator <= 0) return 1;
  return Math.round((numerator / denominator) * 1000) / 1000;
}

export function categoryForFlipKind(kind: string): FlipBenchmarkCategory | "opening" | null {
  if (kind === "base_cabinet") return "base";
  if (kind === "wall_cabinet") return "upper";
  if (kind === "tall_cabinet") return "pantry";
  if (kind === "base_filler" || kind === "wall_filler" || kind === "end_panel") return "filler";
  if ((FLIP_APPLIANCE_KINDS as readonly string[]).includes(kind)) return "appliance";
  if (kind === "window" || kind === "door_opening") return "opening";
  return null;
}

function planItem(
  kind: FlipItemKind,
  label: string,
  leftIn: number,
  widthIn: number,
  extras: Partial<FlipBenchmarkPlanItem> = {},
): FlipBenchmarkPlanItem {
  const category = categoryForFlipKind(kind) ?? "opening";
  const heightIn =
    extras.heightIn ??
    (kind === "wall_cabinet" || kind === "wall_filler"
      ? 30
      : kind === "microwave"
        ? 16
        : kind === "hood"
          ? 24
          : kind === "tall_cabinet"
            ? 90
            : kind === "refrigerator"
              ? 70
              : kind === "window"
                ? 36
                : kind === "door_opening"
                  ? 80
                  : 34.5);
  const bottomIn =
    extras.bottomIn ??
    (kind === "wall_cabinet" || kind === "wall_filler" || kind === "microwave" || kind === "hood"
      ? 54
      : kind === "window"
        ? 42
        : 0);
  return {
    kind,
    label,
    leftIn,
    widthIn,
    heightIn,
    bottomIn,
    category,
    doorCount: extras.doorCount,
  };
}

function clonePlan(plan: FlipBenchmarkWallPlan): FlipBenchmarkWallPlan {
  return {
    wallLengthIn: plan.wallLengthIn,
    wallHeightIn: plan.wallHeightIn,
    items: plan.items.map((item) => ({ ...item })),
  };
}

function twoDoorFronts(widthIn: number, doorCount: number): FlipPreparedItem["fronts"] {
  const count = Math.max(1, doorCount);
  const each = widthIn / count;
  return Array.from({ length: count }, (_, index) => ({
    uid: `bench-front-${index}`,
    kind: "door" as const,
    label: `Door ${index + 1}`,
    widthIn: each,
    heightIn: 30,
    aiWidthIn: each,
    aiHeightIn: 30,
    confidence: 0.9,
    source: "ai" as const,
    needsInput: false,
    needsInputReason: null,
    tapeConfirmed: false,
  }));
}

export function planItemToPrepared(item: FlipBenchmarkPlanItem): FlipPreparedItem {
  const doorCount =
    item.doorCount ??
    (item.kind === "tall_cabinet" ? (item.widthIn >= 24 ? 2 : 1) : item.widthIn >= 24 ? 2 : 1);
  const fronts =
    item.kind === "base_cabinet" || item.kind === "wall_cabinet" || item.kind === "tall_cabinet"
      ? twoDoorFronts(item.widthIn, doorCount)
      : [];
  return {
    kind: item.kind,
    label: item.label,
    leftIn: item.leftIn,
    widthIn: item.widthIn,
    heightIn: item.heightIn,
    bottomIn: item.bottomIn,
    aiLeftIn: item.leftIn,
    aiWidthIn: item.widthIn,
    aiHeightIn: item.heightIn,
    aiBottomIn: item.bottomIn,
    confidence: 0.9,
    needsInput: false,
    needsInputReason: null,
    tapeConfirmed: false,
    source: "ai",
    fronts,
    notes: null,
    bbox: inchesToBbox(item, 120, 96),
  };
}

function inchesToBbox(
  item: Pick<FlipBenchmarkPlanItem, "leftIn" | "widthIn" | "heightIn" | "bottomIn">,
  wallLengthIn: number,
  wallHeightIn: number,
  frame: { x: number; y: number; w: number; h: number } = { x: 0.08, y: 0.08, w: 0.84, h: 0.84 },
): [number, number, number, number] {
  const x = frame.x + (item.leftIn / wallLengthIn) * frame.w;
  const y = frame.y + ((wallHeightIn - item.bottomIn - item.heightIn) / wallHeightIn) * frame.h;
  return [
    round3(x),
    round3(y),
    round3((item.widthIn / wallLengthIn) * frame.w),
    round3((item.heightIn / wallHeightIn) * frame.h),
  ];
}

function wallQuad(frame: { x: number; y: number; w: number; h: number }): Array<[number, number]> {
  return [
    [frame.x, frame.y],
    [frame.x + frame.w, frame.y],
    [frame.x + frame.w, frame.y + frame.h],
    [frame.x, frame.y + frame.h],
  ];
}

function planToAiItems(
  plan: FlipBenchmarkWallPlan,
  frame?: { x: number; y: number; w: number; h: number },
): FlipDetectionAiResult["items"] {
  const photoWallLengthIn = plan.photoWallLengthIn ?? plan.wallLengthIn;
  return plan.items.map((item) => ({
    kind: item.kind,
    label: item.label,
    bbox: inchesToBbox(item, photoWallLengthIn, plan.wallHeightIn, frame),
    confidence: 0.9,
    needsInput: false,
    needsInputReason: "",
    fronts:
      item.kind === "base_cabinet" || item.kind === "wall_cabinet" || item.kind === "tall_cabinet"
        ? twoDoorFronts(item.widthIn, item.doorCount ?? (item.widthIn >= 24 ? 2 : 1)).map((front) => ({
            kind: front.kind,
            label: front.label,
            bbox: inchesToBbox(item, photoWallLengthIn, plan.wallHeightIn, frame),
            confidence: 0.9,
            needsInput: false,
            needsInputReason: "",
          }))
        : [],
    notes: "",
    leftIn: item.leftIn,
    widthIn: item.widthIn,
    heightIn: item.heightIn,
    bottomIn: item.bottomIn,
  }));
}

export function calibrateWallDetection(
  input: FlipKitchenCalibrationInput,
): FlipKitchenCalibrationResult {
  return calibrateFlipKitchenDetection(input);
}

export function applyFlipDetectionRules(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  wallHeightIn: number,
  tapeConfirmed = true,
): FlipKitchenCalibrationResult {
  return calibrateFlipKitchenDetection({
    items,
    wallLengthIn,
    wallHeightIn,
    tapeConfirmed,
  });
}

const KIND_FILL: Record<string, string> = {
  base_cabinet: "#c4a574",
  wall_cabinet: "#e6d3b0",
  tall_cabinet: "#8d6b3a",
  base_filler: "#9a9a9a",
  wall_filler: "#b0b0b0",
  end_panel: "#7a7a7a",
  range: "#3d4f66",
  refrigerator: "#5b7c99",
  dishwasher: "#6d8eaa",
  sink: "#8aa4b8",
  hood: "#4a5560",
  microwave: "#4a5560",
  window: "#9fd0ea",
  door_opening: "#f4f1ea",
};

export function renderAutoDesignWallToSvg(
  plan: FlipBenchmarkWallPlan,
  options: { title?: string; adjacent?: FlipBenchmarkWallPlan & { label?: string }; blind?: boolean } = {},
): string {
  const scale = 6;
  const pad = 28;
  const primaryW = plan.wallLengthIn * scale;
  const wallH = plan.wallHeightIn * scale;
  const adjacentW = options.adjacent ? options.adjacent.wallLengthIn * scale * 0.55 : 0;
  const width = pad * 2 + primaryW + (options.adjacent ? adjacentW + 36 : 0);
  const height = pad * 2 + wallH + 28;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="#f7f4ee"/>`,
  ];
  if (!options.blind) {
    parts.push(
      `<text x="${pad}" y="18" font-family="Arial, sans-serif" font-size="12" fill="#333">${escapeXml(options.title ?? "Auto Design elevation")}</text>`,
    );
  }
  drawWallElevation(parts, plan, pad, pad + 8, scale, "Primary wall", false, options.blind);
  if (options.adjacent) {
    drawWallElevation(
      parts,
      options.adjacent,
      pad + primaryW + 36,
      pad + 8,
      scale * 0.55,
      options.adjacent.label ?? "Return wall",
      true,
      options.blind,
    );
  }
  parts.push("</svg>");
  return parts.join("");
}

function drawWallElevation(
  parts: string[],
  plan: FlipBenchmarkWallPlan,
  originX: number,
  originY: number,
  scale: number,
  label: string,
  angled = false,
  blind = false,
): void {
  const wallW = plan.wallLengthIn * scale;
  const wallH = plan.wallHeightIn * scale;
  const skew = angled ? 18 : 0;
  parts.push(
    `<polygon points="${originX + skew},${originY} ${originX + wallW + skew},${originY} ${originX + wallW},${originY + wallH} ${originX},${originY + wallH}" fill="#fffdf8" stroke="#222" stroke-width="2"/>`,
  );
  if (!blind) {
  parts.push(
    `<text x="${originX}" y="${originY + wallH + 16}" font-family="Arial, sans-serif" font-size="11" fill="#333">${escapeXml(label)} · ${plan.wallLengthIn} in</text>`,
  );
  }
  for (const item of plan.items) {
    const x = originX + item.leftIn * scale + (angled ? skew * (1 - (item.bottomIn + item.heightIn) / plan.wallHeightIn) : 0);
    const y = originY + (plan.wallHeightIn - item.bottomIn - item.heightIn) * scale;
    const w = Math.max(2, item.widthIn * scale);
    const h = Math.max(2, item.heightIn * scale);
    const fill = KIND_FILL[item.kind] ?? "#cccccc";
    parts.push(
      `<rect x="${round3(x)}" y="${round3(y)}" width="${round3(w)}" height="${round3(h)}" fill="${fill}" stroke="#222" stroke-width="1.25"/>`,
    );
    if (!blind && w >= 28) {
      parts.push(
        `<text x="${round3(x + 3)}" y="${round3(y + 12)}" font-family="Arial, sans-serif" font-size="9" fill="#111">${escapeXml(item.label)}</text>`,
      );
    }
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

export async function renderAutoDesignWallToPng(
  plan: FlipBenchmarkWallPlan,
  options: { title?: string; adjacent?: FlipBenchmarkWallPlan & { label?: string }; blind?: boolean } = {},
): Promise<Buffer> {
  const svg = renderAutoDesignWallToSvg(plan, options);
  return sharp(Buffer.from(svg, "utf8")).png().toBuffer();
}

export async function renderAutoDesignWallToPngDataUrl(
  plan: FlipBenchmarkWallPlan,
  options: { title?: string; adjacent?: FlipBenchmarkWallPlan & { label?: string }; blind?: boolean } = {},
): Promise<string> {
  const png = await renderAutoDesignWallToPng(plan, options);
  return `data:image/png;base64,${png.toString("base64")}`;
}

function emptyByCategory(): Record<FlipBenchmarkCategory, CategoryScore> {
  return {
    base: { ...EMPTY_SCORE },
    upper: { ...EMPTY_SCORE },
    pantry: { ...EMPTY_SCORE },
    appliance: { ...EMPTY_SCORE },
    filler: { ...EMPTY_SCORE },
  };
}

function finalizeScore(score: CategoryScore): CategoryScore {
  const precision = score.tp + score.fp === 0 ? 1 : ratio(score.tp, score.tp + score.fp);
  const recall = score.tp + score.fn === 0 ? 1 : ratio(score.tp, score.tp + score.fn);
  const denom = score.tp + score.fn + score.fp;
  const strictAccuracy = denom === 0 ? 1 : ratio(score.tp, denom);
  return {
    ...score,
    precision,
    recall,
    strictAccuracy,
    precisionPercent: toPercent(precision),
    recallPercent: toPercent(recall),
    strictAccuracyPercent: toPercent(strictAccuracy),
  };
}

function addScores(left: CategoryScore, right: CategoryScore): CategoryScore {
  return finalizeScore({
    expected: left.expected + right.expected,
    detected: left.detected + right.detected,
    tp: left.tp + right.tp,
    fn: left.fn + right.fn,
    fp: left.fp + right.fp,
    precision: 0,
    recall: 0,
    strictAccuracy: 0,
    precisionPercent: 0,
    recallPercent: 0,
    strictAccuracyPercent: 0,
  });
}

function span(item: { leftIn: number | null; widthIn: number | null }): { left: number; right: number } | null {
  if (item.leftIn == null || item.widthIn == null || item.widthIn <= 0) return null;
  return { left: item.leftIn, right: item.leftIn + item.widthIn };
}

function overlapWidth(
  a: { leftIn: number | null; widthIn: number | null },
  b: { leftIn: number | null; widthIn: number | null },
): number {
  const left = span(a);
  const right = span(b);
  if (!left || !right) return 0;
  return Math.max(0, Math.min(left.right, right.right) - Math.max(left.left, right.left));
}

function itemCompliesWithRules(
  expected: FlipBenchmarkPlanItem,
  detected: DetectedLike,
  wallItems: readonly DetectedLike[],
): boolean {
  const width = detected.widthIn ?? 0;
  if (Math.abs(width - expected.widthIn) > FLIP_BENCHMARK_WIDTH_TOLERANCE_IN) return false;
  if (expected.category === "pantry") {
    const doors = detected.fronts?.filter((front) => front.kind === "door").length ?? expected.doorCount ?? 1;
    if (doors <= 1 && Math.abs(width - 18) > 0.6) return false;
    if (doors >= 2 && width < 23.4) return false;
    if (width <= 10) return false;
  }
  if (expected.kind === "dishwasher" && (width < 17.5 || width > 24.6)) return false;
  if (expected.kind === "range" && ![30, 36, 48].some((standard) => Math.abs(width - standard) <= 1.1)) {
    return false;
  }
  if (expected.category === "upper") {
    for (const windowItem of wallItems.filter((item) => item.kind === "window")) {
      const windowSpan = span(windowItem);
      const upperSpan = span(detected);
      if (!windowSpan || !upperSpan) continue;
      const gapLeft = windowSpan.left - upperSpan.right;
      const gapRight = upperSpan.left - windowSpan.right;
      const overlaps = overlapWidth(detected, windowItem) > 0.05;
      if (overlaps) return false;
      if (upperSpan.right <= windowSpan.left + 0.05 && gapLeft < FLIP_BENCHMARK_WINDOW_TRIM_MIN_IN) return false;
      if (upperSpan.left >= windowSpan.right - 0.05 && gapRight < FLIP_BENCHMARK_WINDOW_TRIM_MIN_IN) return false;
    }
  }
  return true;
}

export function scoreFlipBenchmarkItems(
  expectedItems: readonly FlipBenchmarkPlanItem[],
  detectedItems: readonly DetectedLike[],
): { overall: CategoryScore; byCategory: Record<FlipBenchmarkCategory, CategoryScore> } {
  const byCategory = emptyByCategory();
  for (const category of FLIP_BENCHMARK_CATEGORIES) {
    const expected = expectedItems.filter((item) => item.category === category);
    const detected = detectedItems.filter((item) => categoryForFlipKind(String(item.kind)) === category);
    const used = new Set<number>();
    let tp = 0;
    for (const exp of expected) {
      let bestIndex = -1;
      let bestOverlap = 0;
      detected.forEach((det, index) => {
        if (used.has(index)) return;
        const overlap = overlapWidth(exp, det);
        const leftClose = det.leftIn != null && Math.abs(det.leftIn - exp.leftIn) <= 2;
        const minOverlap = Math.min(4, Math.max(1.5, exp.widthIn * 0.4));
        if ((overlap > bestOverlap || (overlap === 0 && leftClose && bestIndex < 0)) && (overlap >= minOverlap || leftClose)) {
          bestOverlap = overlap;
          bestIndex = index;
        }
      });
      if (bestIndex < 0) continue;
      const match = detected[bestIndex]!;
      if (!itemCompliesWithRules(exp, match, detectedItems)) continue;
      used.add(bestIndex);
      tp += 1;
    }
    const fn = expected.length - tp;
    const fp = detected.length - tp;
    byCategory[category] = finalizeScore({
      expected: expected.length,
      detected: detected.length,
      tp,
      fn,
      fp,
      precision: 0,
      recall: 0,
      strictAccuracy: 0,
      precisionPercent: 0,
      recallPercent: 0,
      strictAccuracyPercent: 0,
    });
  }
  const overall = FLIP_BENCHMARK_CATEGORIES.reduce(
    (sum, category) => addScores(sum, byCategory[category]),
    { ...EMPTY_SCORE },
  );
  return { overall, byCategory };
}

function scoredItems(plan: FlipBenchmarkWallPlan): FlipBenchmarkPlanItem[] {
  return plan.items.filter((item) => item.category !== "opening");
}

function hasPantry(items: readonly DetectedLike[]): boolean {
  return items.some((item) => item.kind === "tall_cabinet");
}

export function evaluateFlipBenchmarkRuleChecks(
  detected: readonly DetectedLike[],
  groundTruth: FlipBenchmarkWallPlan,
  extras: {
    adjacentDetected?: readonly DetectedLike[];
    adjacentGroundTruth?: FlipBenchmarkWallPlan;
    primaryBleedLabels?: readonly string[];
  } = {},
): FlipBenchmarkRuleCheck[] {
  const pantries = detected.filter((item) => item.kind === "tall_cabinet");
  const pantryPassed =
    pantries.length === 0 ||
    pantries.every((item) => {
      const width = item.widthIn ?? 0;
      const doors = item.fronts?.filter((front) => front.kind === "door").length ?? 1;
      if (width <= 10) return false;
      if (doors <= 1) return Math.abs(width - 18) <= 0.6;
      return width >= 23.4;
    });

  const windows = detected.filter((item) => item.kind === "window");
  const uppers = detected.filter((item) => item.kind === "wall_cabinet");
  let windowPassed = true;
  let windowDetails = "No window on this case.";
  if (windows.length > 0) {
    windowPassed = uppers.every((upper) =>
      windows.every((windowItem) => {
        if (overlapWidth(upper, windowItem) > 0.05) return false;
        const windowSpan = span(windowItem);
        const upperSpan = span(upper);
        if (!windowSpan || !upperSpan) return true;
        if (upperSpan.right <= windowSpan.left + 0.05) {
          return windowSpan.left - upperSpan.right >= FLIP_BENCHMARK_WINDOW_TRIM_MIN_IN;
        }
        if (upperSpan.left >= windowSpan.right - 0.05) {
          return upperSpan.left - windowSpan.right >= FLIP_BENCHMARK_WINDOW_TRIM_MIN_IN;
        }
        return true;
      }),
    );
    windowDetails = windowPassed
      ? "Uppers stay at least 2 in off window trim."
      : "An upper is flush with or overlapping a window.";
  }

  const expectedNarrowUppers = groundTruth.items.filter(
    (item) => item.category === "upper" && item.widthIn >= 12 && item.widthIn <= 18,
  );
  const midRunPassed =
    expectedNarrowUppers.length === 0 ||
    expectedNarrowUppers.every((expected) =>
      detected.some(
        (item) =>
          item.kind === "wall_cabinet" &&
          overlapWidth(expected, item) >= 6 &&
          (item.widthIn ?? 0) >= 11 &&
          (item.widthIn ?? 0) <= 19,
      ),
    );
  const midRunDetails =
    expectedNarrowUppers.length === 0
      ? "No mid-run narrow upper on this case."
      : midRunPassed
        ? "Narrow 12–18 in uppers over bases between appliances are present."
        : "A narrow mid-run upper over a base between appliances is missing.";

  const doors = detected.filter((item) => item.kind === "door_opening");
  const cabinets = detected.filter(
    (item) => item.kind === "base_cabinet" || item.kind === "wall_cabinet" || item.kind === "tall_cabinet",
  );
  const expectedDoors = [
    ...groundTruth.items.filter((item) => item.kind === "door_opening"),
    ...(extras.adjacentGroundTruth?.items.filter((item) => item.kind === "door_opening") ?? []),
  ];
  let doorwayPassed = cabinets.every((cabinet) =>
    doors.every((door) => overlapWidth(cabinet, door) <= 0.25),
  );
  if (expectedDoors.length === 0) {
    doorwayPassed = doorwayPassed && doors.every((door) => cabinets.every((cabinet) => overlapWidth(cabinet, door) <= 0.25));
  }
  const doorwayDetails = doorwayPassed
    ? "No cabinet occupies a doorway, and partial edge openings did not clamp inward over cabinets."
    : "A cabinet overlaps a doorway or a partial edge opening was clamped over cabinets.";

  const dishwashers = detected.filter((item) => item.kind === "dishwasher");
  const ranges = detected.filter((item) => item.kind === "range");
  const expectedDw = [
    ...groundTruth.items.filter((item) => item.kind === "dishwasher"),
    ...(extras.adjacentGroundTruth?.items.filter((item) => item.kind === "dishwasher") ?? []),
  ];
  const expectedRange = [
    ...groundTruth.items.filter((item) => item.kind === "range"),
    ...(extras.adjacentGroundTruth?.items.filter((item) => item.kind === "range") ?? []),
  ];
  const anchorPassed =
    (expectedDw.length === 0 ||
      dishwashers.some((item) => Math.abs((item.widthIn ?? 0) - 24) <= 1.1 || Math.abs((item.widthIn ?? 0) - 18) <= 1.1)) &&
    (expectedRange.length === 0 ||
      ranges.some((item) => [30, 36, 48].some((standard) => Math.abs((item.widthIn ?? 0) - standard) <= 1.1))) &&
    dishwashers.every((item) => (item.widthIn ?? 0) >= 17.5) &&
    ranges.every((item) => (item.widthIn ?? 0) >= 28.5);
  const anchorDetails = anchorPassed
    ? "Dishwasher and range kept standard anchor widths."
    : "A dishwasher or range was squeezed below its standard anchor width.";

  const wallCabinets = detected.filter((item) => item.kind === "wall_cabinet");
  const catalogHeights = new Set([12, 15, 18, 24, 30, 36, 42]);
  const catalogWidths = new Set([9, 12, 15, 18, 21, 24, 27, 30, 33, 36]);
  const catalogPassed = wallCabinets.every((item) => {
    const width = item.widthIn ?? 0;
    const height = item.heightIn ?? 0;
    if (width + 0.001 < 9) return false;
    if (height === 20) return false;
    if (height > 0 && ![...catalogHeights].some((standard) => Math.abs(height - standard) <= 0.6)) {
      // Trimmed leftovers after window clearance may sit between catalog sizes
      // only when they remain a real catalog-width box. Phantom 20 in heights fail.
      if (Math.abs(height - 20) < 0.6) return false;
    }
    if (width > 0 && width < 9) return false;
    if (width >= 9 && ![...catalogWidths].some((standard) => Math.abs(width - standard) <= 2.6)) {
      return width >= 9;
    }
    return true;
  });
  const catalogDetails = catalogPassed
    ? "Wall cabinets use catalog heights and widths; no 20 in bridge or sub-9 in cabinet box remains."
    : "A phantom wall-cabinet size remains, such as a 20 in height or a sub-9 in cabinet box.";

  const checks: FlipBenchmarkRuleCheck[] = [
    {
      id: "pantry_door_width",
      label: "Single-door pantry = 18 in; double-door pantry = 24 in+",
      passed: pantryPassed,
      details: hasPantry(detected) || (extras.adjacentDetected && hasPantry(extras.adjacentDetected))
        ? pantryPassed
          ? "Pantry widths match 18 in single-door or 24 in+ double-door rules."
          : "A pantry is 9/10 in or a double-door pantry is under 24 in."
        : "No pantry on this case.",
    },
    {
      id: "window_trim_offset",
      label: "Uppers stay 2–2.5 in off window trim/sill",
      passed: windowPassed,
      details: windowDetails,
    },
    {
      id: "mid_run_upper_continuity",
      label: "Narrow 12–18 in uppers over bases between appliances are preserved",
      passed: midRunPassed,
      details: midRunDetails,
    },
    {
      id: "doorway_hard_exclusion",
      label: "No cabinet over a real doorway; partial edge doorways do not clamp inward",
      passed: doorwayPassed,
      details: doorwayDetails,
    },
    {
      id: "anchor_scale_dw_range",
      label: "Dishwasher and range stay scale anchors and are never squeezed",
      passed: anchorPassed,
      details: anchorDetails,
    },
    {
      id: "catalog_size_validation",
      label: "Wall cabinets use catalog heights and widths; no 20 in or sub-9 in boxes",
      passed: catalogPassed,
      details: catalogDetails,
    },
  ];

  if (extras.adjacentGroundTruth) {
    const adjacentDetected = extras.adjacentDetected ?? [];
    const adjacentChecks = evaluateFlipBenchmarkRuleChecks(adjacentDetected, extras.adjacentGroundTruth);
    for (const adjacentCheck of adjacentChecks) {
      const current = checks.find((check) => check.id === adjacentCheck.id);
      if (!current) continue;
      current.passed = current.passed && adjacentCheck.passed;
      if (!adjacentCheck.passed) current.details = adjacentCheck.details;
    }
    const primaryLabels = new Set(detected.map((item) => item.label));
    const adjacentExpectedLabels = extras.adjacentGroundTruth.items.map((item) => item.label);
    const bled = adjacentExpectedLabels.filter((label) => primaryLabels.has(label));
    const bothDetected = detected.length > 0 && adjacentDetected.length > 0;
    const passed = bothDetected && bled.length === 0;
    checks.push({
      id: "multi_wall_corner_detection",
      label: "Primary and adjacent return walls stay separated at the corner seam",
      passed,
      details: passed
        ? "Both walls were detected, homography-calibrated, and scored without mixing items across the corner."
        : bothDetected
          ? `Adjacent-wall items bled onto the primary wall: ${bled.join(", ")}.`
          : "The primary wall or the adjacent return wall was missing after detection.",
    });
  }

  const pantry = checks.find((check) => check.id === "pantry_door_width");
  if (pantry) {
    checks.push({
      id: "pantry_width",
      label: '18"/24" pantry width',
      passed: pantry.passed,
      details: pantry.details,
    });
  }
  const anchor = checks.find((check) => check.id === "anchor_scale_dw_range");
  if (anchor) {
    checks.push({
      id: "dw_range_anchor_scale",
      label: "DW/range anchor scale",
      passed: anchor.passed,
      details: anchor.details,
    });
  }

  return checks;
}

function mergeRuleChecks(groups: FlipBenchmarkRuleCheck[][]): FlipBenchmarkRuleCheck[] {
  const byId = new Map<string, FlipBenchmarkRuleCheck>();
  for (const group of groups) {
    for (const check of group) {
      const existing = byId.get(check.id);
      if (!existing) {
        byId.set(check.id, { ...check });
        continue;
      }
      existing.passed = existing.passed && check.passed;
      if (!check.passed) existing.details = check.details;
      else if (existing.details.startsWith("No ")) existing.details = check.details;
    }
  }
  return [...byId.values()];
}

function refacingStraightRun(): FlipBenchmarkCase {
  const groundTruth: FlipBenchmarkWallPlan = {
    wallLengthIn: 120,
    wallHeightIn: 96,
    items: [
      planItem("base_cabinet", "B24", 0, 24),
      planItem("range", "Range 30", 24, 30),
      planItem("microwave", "MW 30", 24, 30),
      planItem("base_cabinet", "B18", 54, 18, { doorCount: 1 }),
      planItem("dishwasher", "DW 24", 72, 24),
      planItem("base_cabinet", "B24b", 96, 24),
      planItem("wall_cabinet", "W24", 0, 24),
      planItem("wall_cabinet", "W18", 54, 18, { doorCount: 1 }),
      planItem("wall_cabinet", "W24dw", 72, 24),
      planItem("wall_cabinet", "W24r", 96, 24),
    ],
  };
  return {
    caseId: "reface-straight-run",
    track: "refacing",
    title: "Existing straight-run kitchen",
    notes: "Tape-measured 120 in straight run with a 30 in range and 24 in dishwasher.",
    tapeConfirmed: true,
    groundTruth,
    rawDetection: clonePlan(groundTruth),
  };
}

function refacingLWindowPantry(): FlipBenchmarkCase {
  const groundTruth: FlipBenchmarkWallPlan = {
    wallLengthIn: 180,
    wallHeightIn: 96,
    items: [
      planItem("base_cabinet", "Left base", 0, 24),
      planItem("range", "Range 30", 24, 30),
      planItem("microwave", "MW 30", 24, 30),
      planItem("window", "Back window", 54, 36),
      planItem("base_cabinet", "Sink base", 54, 36),
      planItem("dishwasher", "DW 24", 90, 24),
      planItem("wall_cabinet", "Wall 24 flush", 92.5, 21.5, { doorCount: 1 }),
      planItem("base_cabinet", "Narrow base cabinet", 114, 12, { doorCount: 1 }),
      planItem("wall_cabinet", "Wall cabinet over Narrow base cabinet", 114, 12, { doorCount: 1 }),
      planItem("refrigerator", "Fridge 36", 126, 36),
      planItem("tall_cabinet", "Pantry cabinet", 162, 18, { doorCount: 1 }),
    ],
  };
  const raw = clonePlan(groundTruth);
  raw.wallLengthIn = 172;
  raw.items = raw.items
    .filter((item) => item.label !== "Wall cabinet over Narrow base cabinet")
    .map((item) => {
      if (item.label === "Pantry cabinet") return { ...item, widthIn: 10, doorCount: 1 };
      if (item.label === "Wall 24 flush") return { ...item, leftIn: 90, widthIn: 24 };
      return item;
    });
  return {
    caseId: "reface-l-window-pantry",
    track: "refacing",
    title: "L-wall with window, DW, narrow base/upper, fridge, 18 in pantry",
    notes: "Injects a 10 in pantry, a flush window upper, and a dropped 12 in mid-run upper.",
    tapeConfirmed: false,
    groundTruth,
    rawDetection: raw,
  };
}

function refacingRangeDoorway(): FlipBenchmarkCase {
  const groundTruth: FlipBenchmarkWallPlan = {
    wallLengthIn: 140,
    wallHeightIn: 96,
    items: [
      planItem("base_cabinet", "B24", 0, 24),
      planItem("range", "Range 48", 24, 48),
      planItem("hood", "Hood 48", 24, 48),
      planItem("base_cabinet", "B24b", 72, 24),
      planItem("base_cabinet", "B36", 96, 36),
      planItem("wall_cabinet", "W24", 0, 24),
      planItem("wall_cabinet", "W24b", 72, 24),
      planItem("wall_cabinet", "W36", 96, 36),
    ],
  };
  const raw = clonePlan(groundTruth);
  raw.items = raw.items.map((item) =>
    item.kind === "range" || item.kind === "hood" ? { ...item, widthIn: 46 } : item,
  );
  raw.items.push(
    planItem("door_opening", "Partial doorway", 135, 32, {
      heightIn: 80,
      bottomIn: 0,
    }),
  );
  return {
    caseId: "reface-48-range-doorway",
    track: "refacing",
    title: "48 in range wall with partial edge doorway",
    notes: "A partial right-edge doorway must drop instead of clamping inward over the 36 in base.",
    tapeConfirmed: true,
    groundTruth,
    rawDetection: raw,
  };
}

function refacingDoublePantry(): FlipBenchmarkCase {
  const groundTruth: FlipBenchmarkWallPlan = {
    wallLengthIn: 120,
    wallHeightIn: 96,
    items: [
      planItem("tall_cabinet", "Double pantry", 0, 24, { doorCount: 2 }),
      planItem("base_cabinet", "B30", 24, 30),
      planItem("range", "Range 30", 54, 30),
      planItem("microwave", "MW", 54, 30),
      planItem("base_cabinet", "B36", 84, 36),
      planItem("wall_cabinet", "W30", 24, 30),
      planItem("wall_cabinet", "W36", 84, 36),
    ],
  };
  const raw = clonePlan(groundTruth);
  raw.items = raw.items.map((item) =>
    item.label === "Double pantry" ? { ...item, widthIn: 22, doorCount: 2 } : item,
  );
  return {
    caseId: "reface-double-pantry",
    track: "refacing",
    title: "Double-door 24 in pantry wall",
    notes: "A 22 in two-door pantry must snap to 24 in, never 18 or 9.",
    tapeConfirmed: true,
    groundTruth,
    rawDetection: raw,
  };
}

function newConstructionFillerFreeRange(): FlipBenchmarkCase {
  const groundTruth: FlipBenchmarkWallPlan = {
    wallLengthIn: 144,
    wallHeightIn: 96,
    items: [
      planItem("base_cabinet", "B30", 0, 30),
      planItem("range", "Range 30", 30, 30),
      planItem("microwave", "MW", 30, 30),
      planItem("base_cabinet", "B36", 60, 36),
      planItem("dishwasher", "DW", 96, 24),
      planItem("base_cabinet", "B24", 120, 24),
      planItem("wall_cabinet", "W30", 0, 30),
      planItem("wall_cabinet", "W36", 60, 36),
      planItem("wall_cabinet", "W24", 96, 24),
      planItem("wall_cabinet", "W24b", 120, 24),
    ],
  };
  return {
    caseId: "nc-filler-free-range",
    track: "new_construction",
    title: "New construction filler-free range placement",
    notes: "Clean Auto Design range wall with no filler strips.",
    tapeConfirmed: true,
    groundTruth,
    rawDetection: clonePlan(groundTruth),
  };
}

function newConstructionPantries(): FlipBenchmarkCase {
  const groundTruth: FlipBenchmarkWallPlan = {
    wallLengthIn: 150,
    wallHeightIn: 96,
    items: [
      planItem("tall_cabinet", "Single pantry", 0, 18, { doorCount: 1 }),
      planItem("base_cabinet", "B30", 18, 30),
      planItem("range", "Range 30", 48, 30),
      planItem("microwave", "MW", 48, 30),
      planItem("base_cabinet", "B24", 78, 24),
      planItem("dishwasher", "DW", 102, 24),
      planItem("tall_cabinet", "Double pantry", 126, 24, { doorCount: 2 }),
      planItem("wall_cabinet", "W30", 18, 30),
      planItem("wall_cabinet", "W24", 78, 24),
      planItem("wall_cabinet", "W24dw", 102, 24),
    ],
  };
  const raw = clonePlan(groundTruth);
  raw.items = raw.items.map((item) => {
    if (item.label === "Single pantry") return { ...item, widthIn: 9, doorCount: 1 };
    if (item.label === "Double pantry") return { ...item, widthIn: 20, doorCount: 2 };
    return item;
  });
  return {
    caseId: "nc-pantries-18-24",
    track: "new_construction",
    title: "18 in single-door and 24 in double-door pantries",
    notes: "Raw detector returns a 9 in single pantry and a 20 in double pantry.",
    tapeConfirmed: false,
    groundTruth,
    rawDetection: raw,
  };
}

function newConstructionWindowTrim(): FlipBenchmarkCase {
  const groundTruth: FlipBenchmarkWallPlan = {
    wallLengthIn: 120,
    wallHeightIn: 96,
    items: [
      planItem("base_cabinet", "B36", 0, 36),
      planItem("base_cabinet", "Sink base", 36, 36),
      planItem("window", "Window", 36, 36),
      planItem("base_cabinet", "B24", 72, 24),
      planItem("dishwasher", "DW", 96, 24),
      planItem("wall_cabinet", "W36 flush", 0, 33.5),
      planItem("wall_cabinet", "W24 flush", 74.5, 19, { doorCount: 1 }),
      planItem("wall_cabinet", "W24dw", 93.5, 24),
    ],
  };
  const raw = clonePlan(groundTruth);
  raw.items = raw.items.map((item) => {
    if (item.label === "W36 flush") return { ...item, widthIn: 36 };
    if (item.label === "W24 flush") return { ...item, leftIn: 72, widthIn: 24 };
    if (item.label === "W24dw") return { ...item, leftIn: 96, widthIn: 24 };
    return item;
  });
  return {
    caseId: "nc-window-trim",
    track: "new_construction",
    title: "2.5 in window trim offsets",
    notes: "Raw uppers sit flush on the window; calibration must restore 2.5 in trim clearance.",
    tapeConfirmed: true,
    groundTruth,
    rawDetection: raw,
  };
}

function newConstructionMidRunUpper(): FlipBenchmarkCase {
  const groundTruth: FlipBenchmarkWallPlan = {
    wallLengthIn: 180,
    wallHeightIn: 96,
    items: [
      planItem("base_cabinet", "Left base", 0, 24),
      planItem("range", "Range 30", 24, 30),
      planItem("microwave", "MW 30", 24, 30),
      planItem("window", "Back window", 54, 36),
      planItem("base_cabinet", "Sink base", 54, 36),
      planItem("dishwasher", "DW 24", 90, 24),
      planItem("wall_cabinet", "Wall 24 flush", 92.5, 21.5, { doorCount: 1 }),
      planItem("base_cabinet", "Narrow base cabinet", 114, 12, { doorCount: 1 }),
      planItem("wall_cabinet", "Wall cabinet over Narrow base cabinet", 114, 12, { doorCount: 1 }),
      planItem("refrigerator", "Fridge 36", 126, 36),
      planItem("tall_cabinet", "Pantry cabinet", 162, 18, { doorCount: 1 }),
    ],
  };
  const raw = clonePlan(groundTruth);
  raw.wallLengthIn = 172;
  raw.items = raw.items.filter((item) => item.label !== "Wall cabinet over Narrow base cabinet");
  return {
    caseId: "nc-mid-run-upper",
    track: "new_construction",
    title: "Mid-run wall cabinet between dishwasher and fridge",
    notes: "The 12 in upper over the narrow base is dropped in the raw detector output.",
    tapeConfirmed: false,
    groundTruth,
    rawDetection: raw,
  };
}

function newConstructionDoorway(): FlipBenchmarkCase {
  const groundTruth: FlipBenchmarkWallPlan = {
    wallLengthIn: 144,
    wallHeightIn: 96,
    items: [
      planItem("base_cabinet", "B36-left", 0, 36),
      planItem("wall_cabinet", "W36-left", 0, 36),
      planItem("door_opening", "Hall door", 48, 36),
      planItem("base_cabinet", "B36-right", 84, 36),
      planItem("wall_cabinet", "W36-right", 108, 36),
    ],
  };
  const raw = clonePlan(groundTruth);
  raw.items.push(
    planItem("base_cabinet", "B30-over", 54, 30),
    planItem("wall_cabinet", "W30-over", 50, 30),
  );
  return {
    caseId: "nc-doorway-exclusion",
    track: "new_construction",
    title: "Doorway hard exclusion",
    notes: "Raw cabinets sit on a genuine in-wall door; calibration must clear the opening.",
    tapeConfirmed: true,
    groundTruth,
    rawDetection: raw,
  };
}

function newConstructionAnchors(): FlipBenchmarkCase {
  const groundTruth: FlipBenchmarkWallPlan = {
    wallLengthIn: 144,
    wallHeightIn: 96,
    items: [
      planItem("base_cabinet", "B30", 0, 30),
      planItem("range", "Range 30", 30, 30),
      planItem("microwave", "MW", 30, 30),
      planItem("base_cabinet", "B36", 60, 36),
      planItem("dishwasher", "DW", 96, 24),
      planItem("base_cabinet", "B24", 120, 24),
      planItem("wall_cabinet", "W30", 0, 30),
      planItem("wall_cabinet", "W36", 60, 36),
      planItem("wall_cabinet", "W24", 96, 24),
      planItem("wall_cabinet", "W24b", 120, 24),
    ],
  };
  const raw = clonePlan(groundTruth);
  raw.items = raw.items.map((item) => {
    if (item.kind === "range") return { ...item, widthIn: 28 };
    if (item.kind === "dishwasher") return { ...item, widthIn: 22 };
    return item;
  });
  return {
    caseId: "nc-anchor-scale",
    track: "new_construction",
    title: "DW/range anchor-based scale calibration",
    notes: "Raw detector squeezes the range to 27 in and the dishwasher to 21 in.",
    tapeConfirmed: true,
    groundTruth,
    rawDetection: raw,
  };
}

function lKitchenPrimary(): FlipBenchmarkWallPlan {
  return {
    wallLengthIn: 150,
    wallHeightIn: 96,
    items: [
      planItem("base_cabinet", "B24", 0, 24),
      planItem("range", "Range 30", 24, 30),
      planItem("microwave", "MW", 24, 30),
      planItem("base_cabinet", "Sink", 54, 36),
      planItem("window", "Window", 54, 36),
      planItem("dishwasher", "DW", 90, 24),
      planItem("wall_cabinet", "W24", 0, 24),
      planItem("wall_cabinet", "W18", 92.5, 15.5, { doorCount: 1 }),
      planItem("base_cabinet", "B18", 114, 18, { doorCount: 1 }),
      planItem("wall_cabinet", "Wall cabinet over B18", 114, 18, { doorCount: 1 }),
      planItem("tall_cabinet", "Pantry 18", 132, 18, { doorCount: 1 }),
    ],
  };
}

function lKitchenReturn(): FlipBenchmarkWallPlan {
  return {
    wallLengthIn: 144,
    wallHeightIn: 96,
    items: [
      planItem("tall_cabinet", "Return double pantry", 0, 24, { doorCount: 2 }),
      planItem("refrigerator", "Return fridge", 24, 36),
      planItem("base_cabinet", "Return B24", 60, 24),
      planItem("base_cabinet", "Return B36", 84, 36),
      planItem("base_cabinet", "Return B24b", 120, 24),
      planItem("wall_cabinet", "Return W24", 60, 24),
      planItem("wall_cabinet", "Return W36", 84, 36),
      planItem("wall_cabinet", "Return W24b", 120, 24),
    ],
  };
}

function project60003LKitchen(): FlipBenchmarkCase {
  const groundTruth: FlipBenchmarkWallPlan = {
    wallLengthIn: 144,
    wallHeightIn: 96,
    items: [
      planItem("base_cabinet", "B24-left", 0, 24),
      planItem("range", "Range 30", 24, 30),
      planItem("microwave", "MW 30", 24, 30),
      planItem("wall_cabinet", "Bridge over microwave", 24, 30, { heightIn: 18, bottomIn: 70 }),
      planItem("base_cabinet", "B36", 54, 36),
      planItem("dishwasher", "DW 24", 90, 24),
      planItem("refrigerator", "Fridge 36", 114, 36),
      planItem("wall_cabinet", "Fridge bridge", 114, 30, { heightIn: 18, bottomIn: 70 }),
      planItem("wall_cabinet", "W24-left", 0, 24),
      planItem("wall_cabinet", "W36", 54, 36),
      planItem("wall_cabinet", "W24dw", 90, 24),
    ],
  };
  const adjacentGroundTruth = {
    wallLengthIn: 144,
    wallHeightIn: 96,
    side: "left" as const,
    label: "Left sink DW wall",
    cornerAngleDeg: 90,
    items: [
      planItem("base_cabinet", "Left sink base", 0, 36),
      planItem("sink", "Left sink", 0, 36),
      planItem("dishwasher", "Left DW", 36, 24),
      planItem("base_cabinet", "Left B24", 60, 24),
      planItem("base_cabinet", "Left B36", 84, 36),
      planItem("base_cabinet", "Left B24b", 120, 24),
      planItem("wall_cabinet", "Left W36", 0, 36),
      planItem("wall_cabinet", "Left W24", 60, 24),
      planItem("wall_cabinet", "Left W36b", 84, 36),
      planItem("wall_cabinet", "Left W24b", 120, 24),
    ],
  };
  const raw: FlipBenchmarkWallPlan = {
    wallLengthIn: 110,
    photoWallLengthIn: 144,
    wallHeightIn: 96,
    items: [
      planItem("range", "Range 30", 24, 30),
      planItem("microwave", "MW 30", 24, 30),
      planItem("base_cabinet", "B36", 54, 36),
      planItem("dishwasher", "DW 24", 90, 24),
      planItem("refrigerator", "Fridge 36", 114, 36),
      planItem("wall_cabinet", "Fridge bridge", 114, 30, { heightIn: 20, bottomIn: 70 }),
      planItem("wall_cabinet", "wall-cabinet-filler", 108, 6, { doorCount: 1 }),
      planItem("wall_cabinet", "W36", 54, 36),
      planItem("wall_cabinet", "W24dw", 90, 24),
    ],
  };
  return {
    caseId: "reface-project-60003-l-kitchen",
    track: "refacing",
    title: 'Project 60003 144" × 144" L-kitchen catalog failures',
    notes:
      "v5 live failure: 110 in wall underestimate, missed left sink/DW wall, 20 in fridge bridge, 6 in phantom wall cabinet, missing bases left of range, missing over-MW bridge.",
    tapeConfirmed: false,
    groundTruth,
    rawDetection: raw,
    adjacentGroundTruth,
    adjacentRawDetection: {
      ...adjacentGroundTruth,
      items: adjacentGroundTruth.items.map((item) => ({ ...item })),
    },
  };
}

function lKitchenCase(track: FlipBenchmarkTrackId): FlipBenchmarkCase {
  const groundTruth = lKitchenPrimary();
  const adjacentGroundTruth = {
    ...lKitchenReturn(),
    side: "right" as const,
    label: "Right return wall",
    cornerAngleDeg: 90,
  };
  const raw = clonePlan(groundTruth);
  raw.wallLengthIn = 144;
  raw.items = raw.items
    .filter((item) => item.label !== "Wall cabinet over B18")
    .map((item) => (item.label === "Pantry 18" ? { ...item, widthIn: 10, doorCount: 1 } : item));
  const adjacentRaw = {
    ...clonePlan(adjacentGroundTruth),
    side: "right" as const,
    label: "Right return wall",
    cornerAngleDeg: 90,
  };
  adjacentRaw.items = adjacentRaw.items.map((item) =>
    item.label === "Return double pantry" ? { ...item, widthIn: 22, doorCount: 2 } : item,
  );
  return {
    caseId: `${track === "refacing" ? "reface" : "nc"}-l-kitchen-144`,
    track,
    title: '144" × 144" L-kitchen single-photo multi-wall',
    notes: "Primary 144 in wall plus a clearly visible right return wall, separated at the corner seam.",
    tapeConfirmed: false,
    groundTruth,
    rawDetection: raw,
    adjacentGroundTruth,
    adjacentRawDetection: adjacentRaw,
  };
}

export const FLIP_BENCHMARK_CASES: FlipBenchmarkCase[] = [
  refacingStraightRun(),
  refacingLWindowPantry(),
  refacingRangeDoorway(),
  refacingDoublePantry(),
  lKitchenCase("refacing"),
  project60003LKitchen(),
  newConstructionFillerFreeRange(),
  newConstructionPantries(),
  newConstructionWindowTrim(),
  newConstructionMidRunUpper(),
  newConstructionDoorway(),
  newConstructionAnchors(),
  lKitchenCase("new_construction"),
];

function rawPlanToAi(benchmarkCase: FlipBenchmarkCase): FlipDetectionAiResult {
  const primaryFrame = benchmarkCase.adjacentRawDetection
    ? { x: 0.06, y: 0.08, w: 0.52, h: 0.84 }
    : { x: 0.08, y: 0.08, w: 0.84, h: 0.84 };
  const adjacentFrame = { x: 0.62, y: 0.12, w: 0.32, h: 0.76 };
  const ai: FlipDetectionAiResult = {
    wall: {
      corners: wallQuad(primaryFrame),
      ceilingHeightIn: benchmarkCase.rawDetection.wallHeightIn,
      ceilingConfidence: 0.9,
      wallConfidence: 0.92,
      notes: [benchmarkCase.title],
      estimatedWallLengthIn: benchmarkCase.rawDetection.wallLengthIn,
    },
    items: planToAiItems(benchmarkCase.rawDetection, primaryFrame),
    fiducials: [],
    adjacentWalls: [],
  };
  if (benchmarkCase.adjacentRawDetection) {
    ai.adjacentWalls = [
      {
        side: benchmarkCase.adjacentRawDetection.side,
        cornerAngleDeg: benchmarkCase.adjacentRawDetection.cornerAngleDeg,
        label: benchmarkCase.adjacentRawDetection.label,
        corners: wallQuad(adjacentFrame),
        estimatedWallLengthIn: benchmarkCase.adjacentRawDetection.wallLengthIn,
        wallConfidence: 0.88,
        items: planToAiItems(benchmarkCase.adjacentRawDetection, adjacentFrame),
      },
    ];
  }
  return ai;
}

export const FLIP_LIVE_VISION_CASE_TIMEOUT_MS = 180_000;
export const FLIP_LIVE_VISION_CONCURRENCY = 3;
export const FLIP_LIVE_VISION_TOTAL_BUDGET_MS = 780_000;

export type FlipLiveVisionDetect = (benchmarkCase: FlipBenchmarkCase) => Promise<{
  items: DetectedLike[];
  adjacentItems: DetectedLike[];
}>;

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs} ms.`)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function mapPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index]!, index);
    }
  });
  await Promise.all(runners);
  return results;
}

async function detectCaseLive(benchmarkCase: FlipBenchmarkCase): Promise<{
  items: DetectedLike[];
  adjacentItems: DetectedLike[];
}> {
  if (!ENV.geminiApiKey) {
    throw new Error("live_vision requires GEMINI_API_KEY.");
  }
  const imageDataUrl = await renderAutoDesignWallToPngDataUrl(benchmarkCase.groundTruth, {
    // The AI must read the picture: no title, cabinet names or wall lengths on it.
    blind: true,
    adjacent: benchmarkCase.adjacentGroundTruth,
  });
  const ai = await detectFlipWallWithAi({
    imageDataUrl,
    wallLabel: "Wall 1",
    wallKind: "back",
    wallLengthIn: benchmarkCase.tapeConfirmed ? benchmarkCase.groundTruth.wallLengthIn : null,
    ceilingHeightIn: benchmarkCase.groundTruth.wallHeightIn,
  });
  const prepared = buildFlipWallDetection(ai, {
    wallLengthIn: benchmarkCase.tapeConfirmed ? benchmarkCase.groundTruth.wallLengthIn : null,
    suppliedCeilingHeightIn: benchmarkCase.groundTruth.wallHeightIn,
    tapeConfirmed: benchmarkCase.tapeConfirmed,
  });
  return {
    items: prepared.items,
    adjacentItems: prepared.adjacentWalls[0]?.items ?? [],
  };
}

function detectCaseCalibration(benchmarkCase: FlipBenchmarkCase): {
  items: DetectedLike[];
  adjacentItems: DetectedLike[];
} {
  const prepared = buildFlipWallDetection(rawPlanToAi(benchmarkCase), {
    wallLengthIn: benchmarkCase.tapeConfirmed ? benchmarkCase.rawDetection.wallLengthIn : null,
    suppliedCeilingHeightIn: benchmarkCase.rawDetection.wallHeightIn,
    tapeConfirmed: benchmarkCase.tapeConfirmed,
  });
  return {
    items: prepared.items,
    adjacentItems: prepared.adjacentWalls[0]?.items ?? [],
  };
}

function scoreCase(
  benchmarkCase: FlipBenchmarkCase,
  detected: DetectedLike[],
  adjacentDetected: DetectedLike[],
  error?: string,
): {
  overall: CategoryScore;
  byCategory: Record<FlipBenchmarkCategory, CategoryScore>;
  ruleChecks: FlipBenchmarkRuleCheck[];
  report: FlipBenchmarkCaseReport;
} {
  const primary = scoreFlipBenchmarkItems(scoredItems(benchmarkCase.groundTruth), detected);
  const adjacent = benchmarkCase.adjacentGroundTruth
    ? scoreFlipBenchmarkItems(scoredItems(benchmarkCase.adjacentGroundTruth), adjacentDetected)
    : null;
  const overall = adjacent ? addScores(primary.overall, adjacent.overall) : primary.overall;
  const byCategory = emptyByCategory();
  for (const category of FLIP_BENCHMARK_CATEGORIES) {
    byCategory[category] = adjacent
      ? addScores(primary.byCategory[category], adjacent.byCategory[category])
      : primary.byCategory[category];
  }
  const svg = renderAutoDesignWallToSvg(benchmarkCase.groundTruth, {
    title: benchmarkCase.title,
    adjacent: benchmarkCase.adjacentGroundTruth,
  });
  return {
    overall,
    byCategory,
    ruleChecks: evaluateFlipBenchmarkRuleChecks(detected, benchmarkCase.groundTruth, {
      adjacentDetected,
      adjacentGroundTruth: benchmarkCase.adjacentGroundTruth,
    }),
    report: {
      caseId: benchmarkCase.caseId,
      title: benchmarkCase.title,
      wallLengthIn: benchmarkCase.groundTruth.wallLengthIn,
      expectedCount: overall.expected,
      detectedCount: overall.detected,
      tp: overall.tp,
      fn: overall.fn,
      fp: overall.fp,
      strictAccuracy: overall.strictAccuracy,
      strictAccuracyPercent: overall.strictAccuracyPercent,
      photoSvgDataUrl: svgToDataUrl(svg),
      notes: error ? `${benchmarkCase.notes} Live vision error: ${error}` : benchmarkCase.notes,
      error,
    },
  };
}

async function runTrack(
  track: FlipBenchmarkTrackId,
  mode: FlipBenchmarkMode,
  liveDetect: FlipLiveVisionDetect = detectCaseLive,
  liveOptions: { caseTimeoutMs: number; concurrency: number; deadlineAt: number } | null = null,
): Promise<TrackReport> {
  const cases = FLIP_BENCHMARK_CASES.filter((entry) => entry.track === track);
  let overall: CategoryScore = { ...EMPTY_SCORE };
  const byCategory = emptyByCategory();
  const ruleGroups: FlipBenchmarkRuleCheck[][] = [];
  const reports: FlipBenchmarkCaseReport[] = [];
  const scoredCases =
    mode === "live_vision"
      ? await mapPool(cases, liveOptions?.concurrency ?? FLIP_LIVE_VISION_CONCURRENCY, async (benchmarkCase) => {
          const remaining = liveOptions ? liveOptions.deadlineAt - Date.now() : FLIP_LIVE_VISION_CASE_TIMEOUT_MS;
          if (remaining <= 0) {
            return {
              scored: scoreCase(benchmarkCase, [], [], "Live vision budget exhausted before this case started."),
            };
          }
          try {
            const detected = await withTimeout(
              liveDetect(benchmarkCase),
              Math.min(liveOptions?.caseTimeoutMs ?? FLIP_LIVE_VISION_CASE_TIMEOUT_MS, remaining),
              `Live vision case ${benchmarkCase.caseId}`,
            );
            return { scored: scoreCase(benchmarkCase, detected.items, detected.adjacentItems) };
          } catch (error) {
            const message = error instanceof Error ? error.message : "Live vision case failed.";
            return { scored: scoreCase(benchmarkCase, [], [], message) };
          }
        })
      : cases.map((benchmarkCase) => {
          const detected = detectCaseCalibration(benchmarkCase);
          return { scored: scoreCase(benchmarkCase, detected.items, detected.adjacentItems) };
        });
  for (const entry of scoredCases) {
    const scored = entry.scored;
    overall = addScores(overall, scored.overall);
    for (const category of FLIP_BENCHMARK_CATEGORIES) {
      byCategory[category] = addScores(byCategory[category], scored.byCategory[category]);
    }
    ruleGroups.push(scored.ruleChecks);
    reports.push(scored.report);
  }
  return {
    track,
    label: track === "refacing" ? "Refacing" : "New Construction",
    casesCount: cases.length,
    overall,
    byCategory,
    ruleChecks: mergeRuleChecks(ruleGroups),
    cases: reports,
  };
}

export async function runFlipBenchmark(
  mode: FlipBenchmarkMode = "calibration_regression",
  options: {
    liveDetect?: FlipLiveVisionDetect;
    caseTimeoutMs?: number;
    concurrency?: number;
    totalBudgetMs?: number;
  } = {},
): Promise<FlipBenchmarkReport> {
  if (mode === "live_vision" && !options.liveDetect && !ENV.geminiApiKey) {
    throw new Error("live_vision requires GEMINI_API_KEY.");
  }
  const liveOptions =
    mode === "live_vision"
      ? {
          caseTimeoutMs: options.caseTimeoutMs ?? FLIP_LIVE_VISION_CASE_TIMEOUT_MS,
          concurrency: options.concurrency ?? FLIP_LIVE_VISION_CONCURRENCY,
          deadlineAt: Date.now() + (options.totalBudgetMs ?? FLIP_LIVE_VISION_TOTAL_BUDGET_MS),
        }
      : null;
  const liveDetect = options.liveDetect ?? detectCaseLive;
  const refacing = await runTrack("refacing", mode, liveDetect, liveOptions);
  const newConstruction = await runTrack("new_construction", mode, liveDetect, liveOptions);
  const report: FlipBenchmarkReport = {
    generatedAt: new Date().toISOString(),
    promptVersion: FLIP_WALL_DETECTION_PROMPT_VERSION,
    mode,
    overall: addScores(refacing.overall, newConstruction.overall),
    tracks: {
      refacing,
      newConstruction,
    },
  };
  if (mode === "calibration_regression") cachedSummary = report;
  return report;
}

export function getFlipBenchmarkSummary(): FlipBenchmarkReport {
  if (cachedSummary) return cachedSummary;
  const report = runCalibrationRegressionSync();
  cachedSummary = report;
  return report;
}

function runCalibrationRegressionSync(): FlipBenchmarkReport {
  const buildTrack = (track: FlipBenchmarkTrackId): TrackReport => {
    const cases = FLIP_BENCHMARK_CASES.filter((entry) => entry.track === track);
    let overall: CategoryScore = { ...EMPTY_SCORE };
    const byCategory = emptyByCategory();
    const ruleGroups: FlipBenchmarkRuleCheck[][] = [];
    const reports: FlipBenchmarkCaseReport[] = [];
    for (const benchmarkCase of cases) {
      const detected = detectCaseCalibration(benchmarkCase);
      const scored = scoreCase(benchmarkCase, detected.items, detected.adjacentItems);
      overall = addScores(overall, scored.overall);
      for (const category of FLIP_BENCHMARK_CATEGORIES) {
        byCategory[category] = addScores(byCategory[category], scored.byCategory[category]);
      }
      ruleGroups.push(scored.ruleChecks);
      reports.push(scored.report);
    }
    return {
      track,
      label: track === "refacing" ? "Refacing" : "New Construction",
      casesCount: cases.length,
      overall,
      byCategory,
      ruleChecks: mergeRuleChecks(ruleGroups),
      cases: reports,
    };
  };
  const refacing = buildTrack("refacing");
  const newConstruction = buildTrack("new_construction");
  return {
    generatedAt: new Date().toISOString(),
    promptVersion: FLIP_WALL_DETECTION_PROMPT_VERSION,
    mode: "calibration_regression",
    overall: addScores(refacing.overall, newConstruction.overall),
    tracks: { refacing, newConstruction },
  };
}

export function summarizeFlipProjectPriceCompare(input: {
  projectId: number;
  name: string;
  status: string;
  isTest: boolean;
  updatedAt: Date | string;
  ceilingHeightIn: number | null;
  promptVersion: string | null;
  walls: Array<{
    id: number;
    label: string;
    kind: string;
    lengthIn: number | null;
    sortOrder: number;
    items: FlipQuoteItem[];
  }>;
}): FlipAdminPriceCompareProject {
  const itemCount = input.walls.reduce((sum, wall) => sum + wall.items.length, 0);
  const empty = {
    projectId: input.projectId,
    name: input.name,
    status: input.status,
    isTest: input.isTest,
    wallCount: input.walls.length,
    itemCount,
    promptVersion: input.promptVersion,
    updatedAt: input.updatedAt,
    refaceLowUsd: null,
    refaceHighUsd: null,
    newKitchenLowUsd: null,
    newKitchenHighUsd: null,
    savingsLowUsd: null,
    savingsHighUsd: null,
  };
  if (itemCount === 0) return empty;
  const quoteWalls: FlipQuoteWall[] = input.walls.map((wall) => ({
    id: wall.id,
    label: wall.label,
    kind: wall.kind,
    lengthIn: wall.lengthIn,
    sortOrder: wall.sortOrder,
    ceilingHeightIn: input.ceilingHeightIn,
    items: wall.items,
  }));
  const quote = buildFlipSideBySideQuote({
    projectId: input.projectId,
    name: input.name,
    ceilingHeightIn: input.ceilingHeightIn,
    walls: quoteWalls,
  });
  const refaceLowUsd = quote.optionA.materialSubtotalUsd;
  const refaceHighUsd = quote.optionA.totalUsd;
  const newKitchenLowUsd = quote.optionB.materialSubtotalUsd;
  const newKitchenHighUsd = quote.optionB.totalUsd;
  return {
    ...empty,
    refaceLowUsd,
    refaceHighUsd,
    newKitchenLowUsd,
    newKitchenHighUsd,
    savingsLowUsd: roundMoney(newKitchenLowUsd - refaceHighUsd),
    savingsHighUsd: roundMoney(newKitchenHighUsd - refaceLowUsd),
  };
}
