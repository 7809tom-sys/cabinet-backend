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
  error: string | null;
  stale: boolean;
  staleReasons: string[];
  items: FlipDetectedItem[];
};

export type FlipRunItem = {
  kind: FlipItemKind;
  widthIn: number | null;
  needsInput?: boolean;
};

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
  const baseItems = items.filter((item) => FLIP_BASE_RUN_KINDS.includes(item.kind));
  const doorItems = items.filter((item) => item.kind === "door_opening");
  const measure = (item: FlipRunItem): number => {
    const width = item.widthIn;
    return typeof width === "number" && Number.isFinite(width) && width > 0 ? width : 0;
  };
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
