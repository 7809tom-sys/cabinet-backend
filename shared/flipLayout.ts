/**
 * Flip My Kitchen: shared Phase 2 layout vocabulary.
 *
 * The AI returns wall corners and photo-space boxes. The server converts those
 * into wall-space inches. These helpers keep the item kinds, confidence bands
 * and base-run gap calculation consistent between the check screen and the API.
 */

export const FLIP_ITEM_KINDS = [
  "base_cabinet",
  "wall_cabinet",
  "tall_cabinet",
  "base_filler",
  "wall_filler",
  "end_panel",
  "door_opening",
  "window",
  "sink",
  "range",
  "refrigerator",
  "dishwasher",
  "hood",
  "microwave",
  "unknown",
] as const;
export type FlipItemKind = (typeof FLIP_ITEM_KINDS)[number];

export const FLIP_FRONT_KINDS = ["door", "drawer_front"] as const;
export type FlipFrontKind = (typeof FLIP_FRONT_KINDS)[number];

export const FLIP_ITEM_KIND_LABELS: Record<FlipItemKind, string> = {
  base_cabinet: "Base cabinet",
  wall_cabinet: "Wall cabinet",
  tall_cabinet: "Tall cabinet",
  base_filler: "Base filler",
  wall_filler: "Wall filler",
  end_panel: "Exposed end panel",
  door_opening: "Door opening",
  window: "Window",
  sink: "Sink",
  range: "Range",
  refrigerator: "Refrigerator",
  dishwasher: "Dishwasher",
  hood: "Range hood",
  microwave: "Microwave",
  unknown: "Needs your input",
};

export const FLIP_ITEM_KIND_SHORT_LABELS: Record<FlipItemKind, string> = {
  base_cabinet: "Base",
  wall_cabinet: "Wall",
  tall_cabinet: "Tall",
  base_filler: "Filler",
  wall_filler: "Wall filler",
  end_panel: "End panel",
  door_opening: "Door",
  window: "Window",
  sink: "Sink",
  range: "Range",
  refrigerator: "Fridge",
  dishwasher: "DW",
  hood: "Hood",
  microwave: "MW",
  unknown: "Needs input",
};

export const FLIP_FRONT_KIND_LABELS: Record<FlipFrontKind, string> = {
  door: "Door",
  drawer_front: "Drawer front",
};

export type FlipItemKindGroup = "cabinet" | "filler" | "opening" | "appliance" | "unknown";

export const FLIP_ITEM_KIND_GROUPS: Record<FlipItemKindGroup, readonly FlipItemKind[]> = {
  cabinet: ["base_cabinet", "wall_cabinet", "tall_cabinet"],
  filler: ["base_filler", "wall_filler", "end_panel"],
  opening: ["door_opening", "window"],
  appliance: ["sink", "range", "refrigerator", "dishwasher", "hood", "microwave"],
  unknown: ["unknown"],
};

export const FLIP_CABINET_KINDS: readonly FlipItemKind[] = FLIP_ITEM_KIND_GROUPS.cabinet;
export const FLIP_BASE_RUN_KINDS: readonly FlipItemKind[] = [
  "base_cabinet",
  "tall_cabinet",
  "base_filler",
  "range",
  "refrigerator",
  "dishwasher",
];
export const FLIP_WALL_RUN_KINDS: readonly FlipItemKind[] = [
  "wall_cabinet",
  "wall_filler",
  "hood",
  "microwave",
];
export const FLIP_OPENING_KINDS: readonly FlipItemKind[] = FLIP_ITEM_KIND_GROUPS.opening;
export const FLIP_APPLIANCE_KINDS: readonly FlipItemKind[] = FLIP_ITEM_KIND_GROUPS.appliance;

/** Standard framed/frameless cabinet box widths, in 3-inch steps. */
export const FLIP_STANDARD_CABINET_WIDTHS_IN = [9, 12, 15, 18, 21, 24, 27, 30, 33, 36, 42] as const;
/** Combined width of a typical two-door wall cabinet. */
export const FLIP_STANDARD_DOUBLE_DOOR_UPPER_WIDTHS_IN = [24, 30, 33, 36, 42] as const;
export const FLIP_CABINET_SNAP_TOLERANCE_IN = 2;
export const FLIP_DOUBLE_DOOR_MATCH_TOLERANCE_IN = 4;
export const FLIP_MAX_REAL_FILLER_WIDTH_IN = 8;
export const FLIP_THIN_PANEL_MAX_WIDTH_IN = 6;
export const FLIP_FRIDGE_END_PANEL_WIDTH_IN = 0.75;
export const FLIP_STANDARD_RANGE_WIDTH_IN = 30;
export const FLIP_PRO_RANGE_WIDTH_IN = 36;
export const FLIP_STANDARD_DISHWASHER_WIDTH_IN = 24;
export const FLIP_STANDARD_FRIDGE_WIDTH_IN = 36;
export const FLIP_STANDARD_FRIDGE_OPENING_WIDTH_IN = 37;
export const FLIP_STANDARD_SINK_BASE_WIDTH_IN = 36;
/** NEMA single-gang switch / outlet wall plate, flush on the backsplash plane. */
export const FLIP_NEMA_SINGLE_GANG_WIDTH_IN = 2.75;
export const FLIP_NEMA_SINGLE_GANG_HEIGHT_IN = 4.5;

/**
 * Corner-base classification lives on the item label. Detected-item `kind`
 * stays on the existing DB enum (`base_cabinet`) so this rule needs no DDL.
 */
export const FLIP_CORNER_BASE_CLASSES = [
  "easy_reach",
  "lazy_susan",
  "blind_corner",
  "base",
] as const;
export type FlipCornerBaseClass = (typeof FLIP_CORNER_BASE_CLASSES)[number];

/** Easy Reach / Lazy Susan need this much run on BOTH legs of a 90° inside corner. */
export const FLIP_EASY_REACH_CORNER_MIN_IN = 33;
/** Blind Corner return: 24 in perpendicular base depth + 3 in corner filler. */
export const FLIP_BLIND_CORNER_RETURN_LEG_IN = 27;
export const FLIP_BLIND_CORNER_FILLER_IN = 3;
export const FLIP_CORNER_BASE_MIN_WIDTH_IN = 24;

export const FLIP_BASE_PLANE_KINDS: readonly FlipItemKind[] = [
  "base_cabinet",
  "tall_cabinet",
  "base_filler",
  "end_panel",
  "range",
  "refrigerator",
  "dishwasher",
  "sink",
  "door_opening",
];
export const FLIP_UPPER_PLANE_KINDS: readonly FlipItemKind[] = [
  "wall_cabinet",
  "wall_filler",
  "hood",
  "microwave",
  "window",
];

export function flipItemDepthPlane(kind: FlipItemKind): "base" | "upper" | "other" {
  if (FLIP_BASE_PLANE_KINDS.includes(kind)) return "base";
  if (FLIP_UPPER_PLANE_KINDS.includes(kind)) return "upper";
  return "other";
}

export function nearestFlipStandardWidth(
  widthIn: number,
  standards: readonly number[],
  toleranceIn: number,
): number | null {
  if (!Number.isFinite(widthIn) || widthIn <= 0) return null;
  let best: number | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const standard of standards) {
    const delta = Math.abs(widthIn - standard);
    if (delta < bestDelta) {
      best = standard;
      bestDelta = delta;
    }
  }
  return best != null && bestDelta <= toleranceIn ? best : null;
}

export function snapFlipCabinetWidth(
  widthIn: number,
  toleranceIn = FLIP_CABINET_SNAP_TOLERANCE_IN,
): number {
  return nearestFlipStandardWidth(widthIn, FLIP_STANDARD_CABINET_WIDTHS_IN, toleranceIn) ?? widthIn;
}

export function flipItemKindGroup(kind: FlipItemKind): FlipItemKindGroup {
  if (FLIP_CABINET_KINDS.includes(kind)) return "cabinet";
  if (FLIP_ITEM_KIND_GROUPS.filler.includes(kind)) return "filler";
  if (FLIP_OPENING_KINDS.includes(kind)) return "opening";
  if (FLIP_APPLIANCE_KINDS.includes(kind)) return "appliance";
  return "unknown";
}

export type FlipBoundingBox = [number, number, number, number];
export type FlipWallQuad = Array<[number, number]>;

export type FlipFront = {
  uid: string;
  kind: FlipFrontKind;
  label: string;
  widthIn: number | null;
  heightIn: number | null;
  /** Original photo-derived width/height, kept for measurement accuracy review. */
  aiWidthIn?: number | null;
  aiHeightIn?: number | null;
  confidence: number;
  source: "ai" | "customer";
  needsInput: boolean;
  needsInputReason: string | null;
  tapeConfirmed: boolean;
  /** Where the photo shows this front, 0 to 1. */
  bbox?: readonly number[] | null;
};

export type FlipDetectedItem = {
  id: number;
  kind: FlipItemKind;
  label: string;
  leftIn: number | null;
  widthIn: number | null;
  heightIn: number | null;
  bottomIn: number | null;
  /** Original photo-derived figures, preserved when the customer corrects an item. */
  aiLeftIn: number | null;
  aiWidthIn: number | null;
  aiHeightIn: number | null;
  aiBottomIn: number | null;
  confidence: number;
  needsInput: boolean;
  needsInputReason: string | null;
  tapeConfirmed: boolean;
  source: "ai" | "customer";
  fronts: FlipFront[];
  notes: string | null;
  bbox: FlipBoundingBox | null;
};

export type FlipCeilingSource = "customer" | "ai" | "default";

export type FlipCameraAngle = "straight_on" | "slight_angle" | "angled";

export type FlipDesignSuggestionKind = "replace_upper_eliminate_filler";

export interface FlipDesignSuggestion {
  id: string;
  kind: FlipDesignSuggestionKind;
  title: string;
  summary: string;
  currentItemLabel: string;
  currentWidthIn: number;
  suggestedWidthIn: number;
  fillerLabel?: string | null;
  fillerWidthIn: number;
  remainingFillerIn: number;
  matchingBaseLabel?: string | null;
  matchingBaseWidthIn?: number | null;
  leftIn: number;
}

export type FlipDetectionSummary = {
  cameraAngle: FlipCameraAngle;
  isAngleShot: boolean;
  angleShotReason: string | null;
  angleWarning: string | null;
  warnings: string[];
  designSuggestions: FlipDesignSuggestion[];
};

export type FlipWallDetection = {
  id: number;
  status: "complete" | "failed";
  photoId: number | null;
  wallQuad: FlipWallQuad | null;
  tapeLengthIn: number | null;
  ceilingHeightIn: number | null;
  ceilingConfidence: number | null;
  ceilingSource: FlipCeilingSource;
  wallConfidence: number | null;
  notes: string[];
  warnings: string[];
  cameraAngle: FlipCameraAngle;
  isAngleShot: boolean;
  angleShotReason: string | null;
  angleWarning: string | null;
  detectionSummary: FlipDetectionSummary;
  designSuggestions: FlipDesignSuggestion[];
  adjacentWalls?: Array<{ side: "left" | "right"; cornerAngleDeg: number; label: string }>;
  cornerAngles?: number[];
  error: string | null;
  stale: boolean;
  staleReasons: string[];
  items: FlipDetectedItem[];
};

export type FlipRunItem = {
  kind: FlipItemKind;
  widthIn: number | null;
  needsInput?: boolean;
  label?: string | null;
  leftIn?: number | null;
  heightIn?: number | null;
  bottomIn?: number | null;
};

const COOKTOP_MAX_HEIGHT_IN = 15;
const COUNTER_COOKTOP_MIN_BOTTOM_IN = 30;
const WALL_OVEN_MIN_BOTTOM_IN = 12;
const TALL_OVEN_TOWER_MIN_HEIGHT_IN = 60;

function runItemText(item: FlipRunItem): string {
  return `${item.label ?? ""}`.toLowerCase();
}

function runItemWidth(item: FlipRunItem): number {
  const width = item.widthIn;
  return typeof width === "number" && Number.isFinite(width) && width > 0 ? width : 0;
}

function runItemRight(item: FlipRunItem): number {
  return (typeof item.leftIn === "number" && Number.isFinite(item.leftIn) ? item.leftIn : 0) + runItemWidth(item);
}

function runHorizontalOverlap(a: FlipRunItem, b: FlipRunItem): number {
  if (typeof a.leftIn !== "number" || typeof b.leftIn !== "number") return 0;
  return Math.max(0, Math.min(runItemRight(a), runItemRight(b)) - Math.max(a.leftIn, b.leftIn));
}

/** Counter-mounted cooktops sit over bases and must not count in the floor run. */
export function isFlipRunCooktop(item: FlipRunItem): boolean {
  if (item.kind !== "range") return false;
  const text = runItemText(item);
  if (/\bcooktop\b|\bcook top\b|\brange top\b/.test(text)) return true;
  const height = item.heightIn;
  const bottom = item.bottomIn;
  if (typeof height === "number" && Number.isFinite(height) && height > 0 && height < COOKTOP_MAX_HEIGHT_IN) {
    return true;
  }
  if (typeof bottom === "number" && Number.isFinite(bottom) && bottom >= COUNTER_COOKTOP_MIN_BOTTOM_IN) {
    return true;
  }
  return false;
}

function cooktopSitsOverBases(item: FlipRunItem, items: readonly FlipRunItem[]): boolean {
  if (item.kind !== "range" || typeof item.leftIn !== "number") return false;
  const width = runItemWidth(item);
  if (width <= 0) return false;
  const covered = items.reduce((sum, other) => {
    if (other === item || (other.kind !== "base_cabinet" && other.kind !== "base_filler")) return sum;
    return sum + runHorizontalOverlap(item, other);
  }, 0);
  return covered / width >= 0.45;
}

function isFlipRunOvenTower(item: FlipRunItem): boolean {
  if (item.kind !== "tall_cabinet") return false;
  const height = item.heightIn;
  return typeof height === "number" && Number.isFinite(height) && height >= TALL_OVEN_TOWER_MIN_HEIGHT_IN;
}

/** Wall ovens inside a tall oven tower share that footprint and must not double-count. */
export function isFlipRunEmbeddedWallOven(item: FlipRunItem, items: readonly FlipRunItem[]): boolean {
  if (item.kind !== "range" && item.kind !== "microwave" && item.kind !== "unknown") return false;
  if (isFlipRunCooktop(item)) return false;
  const text = runItemText(item);
  const labeledOven = /\b(wall oven|built-?in oven|oven)\b/.test(text) && !/\bmicrowave\b/.test(text);
  const bottom = item.bottomIn;
  const elevated = typeof bottom === "number" && Number.isFinite(bottom) && bottom >= WALL_OVEN_MIN_BOTTOM_IN;
  const towers = items.filter((other) => other !== item && isFlipRunOvenTower(other));
  const embedded = towers.some((tower) => {
    const overlap = runHorizontalOverlap(item, tower);
    const span = Math.min(runItemWidth(item), runItemWidth(tower));
    return span > 0 && overlap / span >= 0.6;
  });
  return embedded && (labeledOven || elevated || item.kind === "range");
}

export type FlipWallRunSummary = {
  hasBaseRun: boolean;
  doorWidthIn: number;
  targetIn: number;
  baseCoveredIn: number;
  gapIn: number;
  overIn: number;
};

function roundedInches(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Base-level widths plus base-height appliances and fillers must account for
 * the wall once actual door openings are removed. Windows do not break the base
 * run. Needs-input bases still count when they have a measured width, so a
 * cropped cabinet does not report a false 0 in covered / full-wall shortfall.
 */
export function summarizeFlipWallRun(
  items: readonly FlipRunItem[],
  wallLengthIn: number,
): FlipWallRunSummary {
  const wall = Number.isFinite(wallLengthIn) && wallLengthIn > 0 ? wallLengthIn : 0;
  const baseItems = items.filter(
    (item) =>
      FLIP_BASE_RUN_KINDS.includes(item.kind) &&
      !isFlipRunCooktop(item) &&
      !cooktopSitsOverBases(item, items) &&
      !isFlipRunEmbeddedWallOven(item, items),
  );
  const doorItems = items.filter((item) => item.kind === "door_opening");
  // NEEDS INPUT / confidence "needs_input" still counts when a width exists.
  const measure = (item: FlipRunItem): number => runItemWidth(item);
  const doorWidthIn = roundedInches(doorItems.reduce((sum, item) => sum + measure(item), 0));
  const targetIn = roundedInches(Math.max(0, wall - doorWidthIn));
  const baseCoveredIn = roundedInches(baseItems.reduce((sum, item) => sum + measure(item), 0));
  const hasBaseRun = baseItems.length > 0;
  return {
    hasBaseRun,
    doorWidthIn,
    targetIn,
    baseCoveredIn,
    gapIn: hasBaseRun ? roundedInches(Math.max(0, targetIn - baseCoveredIn)) : 0,
    overIn: hasBaseRun ? roundedInches(Math.max(0, baseCoveredIn - targetIn)) : 0,
  };
}

export type FlipConfidenceBand = "low" | "medium" | "high";

export function flipConfidenceBand(confidence: number): FlipConfidenceBand {
  if (!Number.isFinite(confidence)) return "low";
  if (confidence >= 0.85) return "high";
  if (confidence >= 0.65) return "medium";
  return "low";
}

type FlipConfidenceItem = {
  confidence: number;
  needsInput?: boolean;
  fronts?: readonly { confidence: number; needsInput?: boolean }[];
};

export function flipItemMinConfidence(item: FlipConfidenceItem): number {
  const values = [item.confidence, ...(item.fronts ?? []).map((front) => front.confidence)];
  return Math.min(...values.filter((value) => Number.isFinite(value)));
}

/**
 * Low-confidence and needs-input items first, then the most uncertain, then
 * left-to-right. This is the order the check screen presents corrections in.
 */
export function sortFlipLayoutItems<
  T extends FlipConfidenceItem & { leftIn?: number | null },
>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const aNeeds = Number(Boolean(a.needsInput));
    const bNeeds = Number(Boolean(b.needsInput));
    if (aNeeds !== bNeeds) return bNeeds - aNeeds;
    const aConfidence = flipItemMinConfidence(a);
    const bConfidence = flipItemMinConfidence(b);
    if (Math.abs(aConfidence - bConfidence) > 0.0005) return aConfidence - bConfidence;
    const aLeft = typeof a.leftIn === "number" ? a.leftIn : Number.POSITIVE_INFINITY;
    const bLeft = typeof b.leftIn === "number" ? b.leftIn : Number.POSITIVE_INFINITY;
    return aLeft - bLeft;
  });
}
