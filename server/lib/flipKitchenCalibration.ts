/**
 * Deterministic kitchen-logic calibration for Phase 2 wall detection.
 *
 * The vision model still returns raw photo-space boxes. After homography maps
 * those boxes into tape-scaled inches, this pass uses known appliance stacks,
 * separate base/upper depth planes, 3-inch cabinet snapping, paired-door
 * grouping and an optional switch-plate cross-check. Customer-edited or
 * tape-confirmed items are left unchanged.
 *
 * A later deterministic pass anchors every standard base cabinet and
 * dishwasher to the 34.5 in box height (32.5 in when the kitchen is ADA),
 * keeps every cabinet and appliance inside the tape-measured wall, flags
 * edge-cropped appliances for homeowner confirmation, keeps upper cabinets
 * clear of windows, de-overlaps the upper row, and lifts an upper that sits
 * on an over-range microwave.
 */

import { randomUUID } from "crypto";
import {
  FLIP_CABINET_SNAP_TOLERANCE_IN,
  FLIP_DOUBLE_DOOR_MATCH_TOLERANCE_IN,
  FLIP_FRIDGE_END_PANEL_WIDTH_IN,
  FLIP_MAX_REAL_FILLER_WIDTH_IN,
  FLIP_NEMA_SINGLE_GANG_HEIGHT_IN,
  FLIP_NEMA_SINGLE_GANG_WIDTH_IN,
  FLIP_PRO_RANGE_WIDTH_IN,
  FLIP_STANDARD_CABINET_WIDTHS_IN,
  FLIP_STANDARD_DISHWASHER_WIDTH_IN,
  FLIP_STANDARD_DOUBLE_DOOR_UPPER_WIDTHS_IN,
  FLIP_STANDARD_FRIDGE_WIDTH_IN,
  FLIP_STANDARD_RANGE_WIDTH_IN,
  FLIP_STANDARD_SINK_BASE_WIDTH_IN,
  FLIP_THIN_PANEL_MAX_WIDTH_IN,
  flipItemDepthPlane,
  nearestFlipStandardWidth,
  snapFlipCabinetWidth,
  type FlipItemKind,
} from "../../shared/flipLayout";
import type { FlipPreparedFront, FlipPreparedItem } from "./flipWallDetection";

export type FlipMappedFiducial = {
  kind: "switch_plate" | "outlet_plate";
  widthIn: number;
  heightIn: number;
  confidence: number;
};

export type FlipKitchenCalibrationInput = {
  /** Floor run and uppers were already measured from the photo boxes; keep them. */
  measuredFromBoxes?: boolean;
  items: FlipPreparedItem[];
  wallLengthIn: number;
  wallHeightIn: number;
  fiducials?: readonly FlipMappedFiducial[];
  /** When true, base cabinets and dishwashers anchor to the ADA 32.5 in box. */
  isAda?: boolean;
  /**
   * When false, wallLengthIn is a photo estimate and may be expanded so an
   * 18 in pantry and standard appliance widths fit. Omitted values keep the
   * supplied wall length, matching tape-measured calibration.
   */
  tapeConfirmed?: boolean;
  /**
   * When true, this wall meets another wall at an inside 90° L-corner.
   * Photo-estimated lengths may then include the 24 in perpendicular
   * base-cabinet return depth.
   */
  insideCorner90?: boolean;
};

/** Standard base-cabinet depth that occupies an inside 90° L-corner. */
export const FLIP_L_CORNER_RETURN_DEPTH_IN = 24;

export type FlipKitchenCalibrationResult = {
  items: FlipPreparedItem[];
  notes: string[];
  wallLengthIn: number;
};

const RANGE_NEAR_MIN_IN = 26;
const RANGE_NEAR_MAX_IN = 36;
const PRO_RANGE_CLEAR_MIN_IN = 37;
const PRO_RANGE_48_MIN_IN = 45;
const PRO_RANGE_48_MAX_IN = 52;
const DISHWASHER_PLAUSIBLE_MIN_IN = 20;
const DISHWASHER_PLAUSIBLE_MAX_IN = 29;
const FRIDGE_PLAUSIBLE_MIN_IN = 26;
const FRIDGE_PLAUSIBLE_MAX_IN = 44;
const UPPER_STACK_30_MAX_IN = 33.25;
const UPPER_STACK_36_MAX_IN = 40;
const UPPER_STACK_48_MAX_IN = 52;
const FLIP_SINGLE_DOOR_PANTRY_WIDTH_IN = 18;
const FLIP_DOUBLE_DOOR_PANTRY_WIDTHS_IN = [24, 30, 36] as const;
const FLIP_STANDARD_FRIDGE_WIDTHS_IN = [30, 33, 36, 42, 48] as const;
const FLIP_STANDARD_DISHWASHER_WIDTHS_IN = [18, 24] as const;
export const FLIP_CATALOG_WALL_CABINET_HEIGHTS_IN = [12, 15, 18, 24, 30, 36, 42] as const;
export const FLIP_CATALOG_BRIDGE_HEIGHTS_IN = [12, 15, 18] as const;
export const FLIP_CATALOG_WALL_CABINET_WIDTHS_IN = [9, 12, 15, 18, 21, 24, 27, 30, 33, 36] as const;
const MIN_CATALOG_WALL_CABINET_WIDTH_IN = 9;
const MAX_STANDARD_BASE_WIDTH_IN = 42;
const OVERSIZE_BASE_SNAP_IN = 3;
const APPLIANCE_STANDARD_MATCH_TOLERANCE_IN = 2;
const WINDOW_TRIM_CLEARANCE_IN = 2.5;
const NARROW_UPPER_MIN_WIDTH_IN = 12;
const NARROW_UPPER_MAX_WIDTH_IN = 18;
const MAX_FLIP_CALIBRATED_WALL_LENGTH_IN = 360;
const PAIRED_GAP_MAX_IN = 1.25;
const PAIRED_EDGE_TOLERANCE_IN = 2.5;
const PAIRED_UPPER_WIDTH_MATCH_TOLERANCE_IN = 4;
const CORNER_UPPER_WIDTH_IN = 24;
const CORNER_UPPER_WIDTH_TOLERANCE_IN = 2;
const CORNER_BASE_WIDTH_IN = 36;
const CORNER_GAP_MIN_IN = 9;
const CORNER_GAP_MAX_IN = 18;
const CORNER_WALL_EDGE_TOLERANCE_IN = 3;
const STACK_OVERLAP_MIN = 0.35;
const PLATE_WIDTH_MIN_IN = 1.9;
const PLATE_WIDTH_MAX_IN = 3.7;
const PLATE_HEIGHT_MIN_IN = 3.3;
const PLATE_HEIGHT_MAX_IN = 6.1;
const PLATE_ASPECT_MIN = 0.45;
const PLATE_ASPECT_MAX = 0.85;
const PLATE_SCALE_AGREE = 0.12;
const PLATE_NUDGE_MIN = 0.88;
const PLATE_NUDGE_MAX = 1.12;
const PLATE_PRIMARY_MIN = 0.75;
const PLATE_PRIMARY_MAX = 1.25;
const WALL_RESIDUAL_ABSORB_IN = 8;
const STANDARD_BASE_HEIGHT_IN = 34.5;
const ADA_BASE_HEIGHT_IN = 32.5;
const IMPLAUSIBLE_BASE_HEIGHT_IN = 30;
const PHOTO_BOTTOM_CROP_RATIO = 0.97;
const WALL_EDGE_TOLERANCE_IN = 0.5;
const RANGE_HOOD_MICROWAVE_MIN_WIDTH_IN = 27;
const DISHWASHER_MIN_WIDTH_IN = 22;
const DISHWASHER_VALID_MIN_IN = 18;
const DISHWASHER_VALID_MAX_IN = 24;
const FRIDGE_MIN_WIDTH_IN = 28;
const WINDOW_OVERLAP_MIN_IN = 0.001;
const UPPER_OVERLAP_MIN_IN = 0.001;
const UPPER_FINAL_OVERLAP_IN = 0.1;
const UPPER_TRIM_MIN_WIDTH_IN = 9;
const UPPER_SLIVER_MIN_WIDTH_IN = 6;
const TALL_BARRIER_MIN_HEIGHT_IN = 60;
const COOKTOP_MAX_HEIGHT_IN = 15;
const COUNTER_COOKTOP_MIN_BOTTOM_IN = 30;
const WALL_OVEN_MIN_BOTTOM_IN = 12;
const FRIDGE_SANE_MIN_IN = 24;
const FRIDGE_SANE_MAX_IN = 42;
const MICROWAVE_SANE_MIN_IN = 18;
const MICROWAVE_SANE_MAX_IN = 36;
const MICROWAVE_WIDTH_TOLERANCE_IN = 0.25;
const HOOD_BRIDGE_TOLERANCE_IN = 1;
const BASE_SLIVER_MIN_WIDTH_IN = 6;
const BASE_EDGE_SLIVER_MAX_IN = 1;
const UPPER_FLOOR_LIFT_BOTTOM_IN = 40;
const DEFAULT_UPPER_BOTTOM_IN = 54;
const DEFAULT_FRIDGE_BRIDGE_BOTTOM_IN = 70;
const BASE_ROW_OVERLAP_MIN_IN = 0.1;
const BASE_HEIGHT_ANCHOR_NOTE =
  "Base height anchored to standard 34.5 in";
const ADA_BASE_HEIGHT_ANCHOR_NOTE =
  "Base height anchored to ADA 32.5 in";
const WALL_BOUNDS_SHIFT_NOTE = "Cabinet was shifted to stay inside the wall bounds.";
const EDGE_CROPPED_APPLIANCE_REASON =
  "Appliance appears cropped at the photo edge — confirm full width.";
const DISHWASHER_WIDTH_REASON =
  "Dishwasher width is outside the standard 18–24 in range — confirm the opening.";
const UPPER_DEOVERLAP_NOTE = "Upper cabinet was trimmed or shifted so the upper row no longer overlaps.";
const MICROWAVE_CLEARANCE_NOTE =
  "Upper cabinet was raised so it clears the over-range microwave.";
const BASE_DEOVERLAP_NOTE =
  "Base-row items were separated so they no longer pile on top of each other.";
const TALL_BARRIER_NOTE =
  "Upper cabinet was stopped at a tall refrigerator, pantry, or oven tower.";
const HOOD_BARRIER_NOTE =
  "Upper cabinet was trimmed or shifted so it no longer overlaps a range hood or microwave.";
const BASE_SLIVER_NOTE =
  "A base-row remnant narrower than 6 in was dropped after wall clamping.";
const PARTIAL_EDGE_OPENING_NOTE =
  "A partial doorway or window at the wall edge was dropped instead of being shifted over cabinets.";
const DOOR_CABINET_CLEAR_NOTE =
  "A cabinet was moved or removed so it no longer covers a door opening.";
const PARTIAL_EDGE_OPENING_IN = 12;
const PARTIAL_EDGE_BBOX_WIDTH = 0.12;
const DOOR_OVERLAP_MIN_IN = 0.25;
const DOOR_SHIFT_MIN_REMAIN_IN = 6;
const UPPER_RECLASS_NOTE =
  "An upper or over-appliance cabinet was lifted off the floor.";
const PANTRY_SNAP_NOTE =
  "Tall pantry width was snapped to a standard single-door 18 in or double-door 24/30/36 in width.";
const WINDOW_TRIM_CLEARANCE_NOTE =
  "Upper cabinet was kept 2 to 3 in clear of the window trim.";
const MISSING_UPPER_NOTE =
  "A narrow wall cabinet was restored over a narrow base between appliances.";
const PHOTO_WALL_EXPAND_NOTE =
  "Photo-estimated wall length was expanded so an 18 in pantry and standard appliances fit without squeezing.";
const CATALOG_HEIGHT_NOTE =
  "Wall cabinet height was snapped to a standard catalog height.";
const CATALOG_WIDTH_NOTE =
  "Wall cabinet width was snapped to a standard catalog width.";
const PHANTOM_WALL_CABINET_NOTE =
  "A wall cabinet narrower than 9 in is not a catalog box and was treated as a filler or merged into the adjacent cabinet.";
const CORNER_GAP_UPPER_NOTE =
  "A 9 to 18 in gap beside a 24 in corner upper was filled with a separate narrow wall cabinet instead of stretching the corner upper.";
const CORNER_UPPER_WIDTH_NOTE =
  "A 24 in diagonal or corner wall cabinet was kept at 24 in and was not stretched to absorb a neighboring upper.";
const FRIDGE_WIDTH_REASON =
  "Refrigerator width is outside the standard 24–42 in range — confirm the opening.";
const MICROWAVE_WIDTH_REASON =
  "Microwave width is outside the standard 18–36 in range — confirm the opening.";

function roundInches(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function cloneItem(item: FlipPreparedItem): FlipPreparedItem {
  return {
    ...item,
    fronts: item.fronts.map((front) => ({ ...front })),
  };
}

function isLocked(item: FlipPreparedItem): boolean {
  return item.source === "customer" || item.tapeConfirmed;
}

function hasSize(item: FlipPreparedItem): item is FlipPreparedItem & {
  leftIn: number;
  widthIn: number;
} {
  return (
    typeof item.leftIn === "number" &&
    Number.isFinite(item.leftIn) &&
    typeof item.widthIn === "number" &&
    Number.isFinite(item.widthIn) &&
    item.widthIn > 0
  );
}

function itemRight(item: FlipPreparedItem): number {
  return (item.leftIn ?? 0) + (item.widthIn ?? 0);
}

function itemTop(item: FlipPreparedItem): number {
  return (item.bottomIn ?? 0) + (item.heightIn ?? 0);
}

function appendItemNote(item: FlipPreparedItem, note: string): void {
  const current = item.notes?.trim() ?? "";
  if (current.includes(note)) return;
  item.notes = current ? `${current} ${note}` : note;
}

function pushNote(notes: string[], note: string): void {
  if (!notes.includes(note)) notes.push(note);
}

function appendNeedsInputReason(item: FlipPreparedItem, reason: string): void {
  const current = item.needsInputReason?.trim() ?? "";
  if (current.includes(reason)) {
    item.needsInput = true;
    return;
  }
  item.needsInput = true;
  item.needsInputReason = current ? `${current} ${reason}` : reason;
}

function itemText(item: FlipPreparedItem): string {
  return `${item.label} ${item.notes ?? ""} ${item.needsInputReason ?? ""}`.toLowerCase();
}

function isSpecialLowOrWallHung(item: FlipPreparedItem): boolean {
  const text = itemText(item);
  if (
    /wall[- ]hung|floating|wall[- ]mount|vanity|knee[- ]wall|low cabinet|desk height/.test(text)
  ) {
    return true;
  }
  const bottom = item.bottomIn ?? 0;
  const height = item.heightIn ?? 0;
  return bottom >= 6 && height > 0 && height < IMPLAUSIBLE_BASE_HEIGHT_IN;
}

function isBottomCropped(item: FlipPreparedItem): boolean {
  if (item.bbox) {
    const photoBottom = item.bbox[1] + item.bbox[3];
    if (Number.isFinite(photoBottom) && photoBottom >= PHOTO_BOTTOM_CROP_RATIO) return true;
  }
  const text = itemText(item);
  return /bottom[- ]crop|floor cropped|toe[- ]kick cropped|partially occluded|blocked by (the )?island/.test(
    text,
  );
}

function isStandardBaseHeightKind(item: FlipPreparedItem): boolean {
  if (item.kind === "base_cabinet" || item.kind === "dishwasher") return true;
  const text = itemText(item);
  return /\b(sink[- ]base|drawer[- ]base|corner[- ]base|base cabinet)\b/.test(text);
}

function isOpenShelving(item: FlipPreparedItem): boolean {
  return /open[- ]shelv/.test(itemText(item));
}

function isUpperRowItem(item: FlipPreparedItem): boolean {
  if (!hasSize(item)) return false;
  if (item.kind === "wall_cabinet" || item.kind === "wall_filler" || item.kind === "hood") return true;
  if (isHoodOrMicrowave(item) && item.kind !== "microwave") return true;
  return isOpenShelving(item);
}

function isHoodOrMicrowave(item: FlipPreparedItem): boolean {
  if (item.kind === "hood" || item.kind === "microwave") return true;
  const text = itemText(item);
  return item.kind === "unknown" && /\b(range[- ]?hood|hood|otr|over[- ]the[- ]range microwave)\b/.test(text);
}

function isTallHorizontalBarrier(item: FlipPreparedItem): boolean {
  if (!hasSize(item)) return false;
  if (item.kind === "refrigerator") return true;
  return item.kind === "tall_cabinet" && (item.heightIn ?? 0) >= TALL_BARRIER_MIN_HEIGHT_IN;
}

function isUpperHorizontalBarrier(item: FlipPreparedItem): boolean {
  return isTallHorizontalBarrier(item) || (hasSize(item) && isHoodOrMicrowave(item));
}

function isStandardWallCabinet(item: FlipPreparedItem): boolean {
  if (!hasSize(item)) return false;
  if (item.kind === "wall_cabinet") return true;
  return isOpenShelving(item);
}

function looksLikeUpperCabinetLabel(item: FlipPreparedItem): boolean {
  return /\b(upper|over|above|bridge)\b/i.test(`${item.label} ${item.notes ?? ""}`);
}

const APPLIANCE_WORDS = "range|stove|cook\\s?top|hood|oven|microwave|fridge|refrigerator|appliance";
const OVER_APPLIANCE_TEXT = new RegExp(
  `\\b(?:over|above)\\b(?:[\\s_-]+[a-z0-9]+){0,3}?[\\s_-]+(?:${APPLIANCE_WORDS})s?\\b`,
);

/**
 * True only when the wording ties the upper to an appliance. "Above the
 * counter" or "over base 1" describes every ordinary upper, and treating those
 * as bridges capped full-height uppers and hutches at 18 in.
 */
function isOverApplianceBridgeLabel(item: FlipPreparedItem): boolean {
  if (/\bbridge\b|\botr\b/.test(itemText(item).replace(/_/g, " "))) return true;
  const label = item.label.toLowerCase().replace(/[_-]+/g, " ");
  if (OVER_APPLIANCE_TEXT.test(label)) return true;
  // A bare "Over" / "Above" label (no object) has always meant an over-appliance box.
  if (/^\s*(?:over|above)\s*(?:cabinet|upper|wall cabinet)?\s*\d*\s*$/.test(label)) return true;
  return OVER_APPLIANCE_TEXT.test((item.notes ?? "").toLowerCase().replace(/[_-]+/g, " "));
}

const COUNTER_STANDING_BOTTOM_MIN_IN = 32;
const COUNTER_STANDING_MIN_TOP_IN = 66;
const COUNTER_STANDING_BOTTOM_IN = 36;
const COUNTER_STANDING_HEIGHTS_IN = [30, 36, 42, 48, 54, 60] as const;
const COUNTER_STANDING_NOTE =
  "An upper that stands on the countertop (hutch) kept its position on the counter.";

/** A hutch: its box starts at the counter, reaches upper height and has a base under it. */
function isCounterStandingUpper(item: FlipPreparedItem, items: readonly FlipPreparedItem[]): boolean {
  if (item.kind !== "wall_cabinet" || !hasSize(item)) return false;
  const bottom = item.aiBottomIn ?? item.bottomIn;
  const height = item.aiHeightIn ?? item.heightIn;
  if (typeof bottom !== "number" || typeof height !== "number") return false;
  if (bottom < COUNTER_STANDING_BOTTOM_MIN_IN || bottom >= UPPER_FLOOR_LIFT_BOTTOM_IN) return false;
  if (bottom + height < COUNTER_STANDING_MIN_TOP_IN) return false;
  return items.some(
    (other) =>
      other.kind === "base_cabinet" &&
      hasSize(other) &&
      overlapWidth(item, other) >= Math.min(item.widthIn, other.widthIn) * 0.5,
  );
}

function isOvenHousingTower(item: FlipPreparedItem): boolean {
  return item.kind === "tall_cabinet" && hasSize(item) && (item.heightIn ?? 0) >= TALL_BARRIER_MIN_HEIGHT_IN;
}

export function isFlipCountertopCooktop(
  item: FlipPreparedItem,
  items: readonly FlipPreparedItem[],
): boolean {
  if (item.kind !== "range" || !hasSize(item)) return false;
  const text = itemText(item);
  const labeled = /\bcooktop\b|\bcook top\b|\brange top\b/.test(text);
  const height = item.heightIn ?? 0;
  const bottom = item.bottomIn ?? 0;
  const low = height > 0 && height < COOKTOP_MAX_HEIGHT_IN;
  const onCounter = bottom >= COUNTER_COOKTOP_MIN_BOTTOM_IN;
  if (bottom <= 1 && height >= 28 && !labeled) return false;
  const coveredByBases = items.reduce((sum, other) => {
    if (other === item || !hasSize(other) || !hasSize(item)) return sum;
    if (other.kind !== "base_cabinet" && other.kind !== "base_filler") return sum;
    return sum + overlapWidth(item, other);
  }, 0);
  const overBases = item.widthIn > 0 && coveredByBases / item.widthIn >= 0.45;
  return labeled || low || onCounter || overBases;
}

export function isFlipEmbeddedWallOven(
  item: FlipPreparedItem,
  items: readonly FlipPreparedItem[],
): boolean {
  if (!hasSize(item) || isFlipCountertopCooktop(item, items)) return false;
  if (item.kind !== "range" && item.kind !== "microwave" && item.kind !== "unknown") return false;
  const text = itemText(item);
  const labeledOven = /\b(wall oven|built-?in oven|oven)\b/.test(text) && !/\bmicrowave\b/.test(text);
  const elevated = (item.bottomIn ?? 0) >= WALL_OVEN_MIN_BOTTOM_IN;
  return items.some((tower) => {
    if (tower === item || !isOvenHousingTower(tower) || !hasSize(tower) || !hasSize(item)) return false;
    const sameFootprint =
      Math.abs(item.leftIn - tower.leftIn) <= 3 && Math.abs(item.widthIn - tower.widthIn) <= 4;
    const nested = overlapRatio(item, tower) >= 0.6 || overlapRatio(tower, item) >= 0.6;
    return (sameFootprint || nested) && (labeledOven || elevated || item.kind === "range");
  });
}

function isBaseRowPackItem(item: FlipPreparedItem, items: readonly FlipPreparedItem[]): boolean {
  if (!hasSize(item)) return false;
  if (isFlipCountertopCooktop(item, items) || isFlipEmbeddedWallOven(item, items)) return false;
  return (
    item.kind === "base_cabinet" ||
    item.kind === "tall_cabinet" ||
    item.kind === "base_filler" ||
    item.kind === "end_panel" ||
    item.kind === "range" ||
    item.kind === "refrigerator" ||
    item.kind === "dishwasher"
  );
}

function isTrueBridgeAboveTall(upper: FlipPreparedItem, barrier: FlipPreparedItem): boolean {
  if (!hasSize(upper) || !hasSize(barrier)) return false;
  const barrierTop = itemTop(barrier);
  const bottom = upper.bottomIn ?? 0;
  const tolerance = isHoodOrMicrowave(barrier) ? HOOD_BRIDGE_TOLERANCE_IN : 0.5;
  if (bottom + tolerance >= barrierTop) return true;
  if (isHoodOrMicrowave(barrier)) return false;
  const text = itemText(upper);
  return (
    /bridge|over[- ]fridge|over[- ]oven|over[- ]range/.test(text) &&
    bottom + 0.5 >= Math.min(barrierTop, 60)
  );
}

function isApplianceBridge(item: FlipPreparedItem, items: readonly FlipPreparedItem[]): boolean {
  if (!isUpperRowItem(item) || !hasSize(item)) return false;
  const text = itemText(item);
  if (/bridge|over[- ]fridge|over[- ]range|over[- ]microwave|over[- ]the[- ]range/.test(text)) {
    return true;
  }
  const height = item.heightIn ?? 0;
  const bottom = item.bottomIn ?? 0;
  if (height <= 0 || height > 24 || bottom < 54) return false;
  return items.some((other) => {
    if (!hasSize(other)) return false;
    if (other.kind !== "refrigerator" && other.kind !== "range" && other.kind !== "microwave") {
      return false;
    }
    return overlapRatio(item, other) >= STACK_OVERLAP_MIN;
  });
}

function standardBaseHeightIn(isAda: boolean): number {
  return isAda ? ADA_BASE_HEIGHT_IN : STANDARD_BASE_HEIGHT_IN;
}

function baseHeightAnchorNote(isAda: boolean): string {
  return isAda ? ADA_BASE_HEIGHT_ANCHOR_NOTE : BASE_HEIGHT_ANCHOR_NOTE;
}

function detectedWidthIn(item: FlipPreparedItem): number | null {
  if (typeof item.aiWidthIn === "number" && Number.isFinite(item.aiWidthIn) && item.aiWidthIn > 0) {
    return item.aiWidthIn;
  }
  if (typeof item.widthIn === "number" && Number.isFinite(item.widthIn) && item.widthIn > 0) {
    return item.widthIn;
  }
  return null;
}

function touchesWallEdge(item: FlipPreparedItem, wallLengthIn: number): boolean {
  if (!hasSize(item)) return false;
  const left = item.leftIn;
  const right = itemRight(item);
  const aiLeft = typeof item.aiLeftIn === "number" && Number.isFinite(item.aiLeftIn) ? item.aiLeftIn : left;
  const aiWidth = detectedWidthIn(item) ?? item.widthIn;
  const aiRight = aiLeft + aiWidth;
  return (
    left <= WALL_EDGE_TOLERANCE_IN ||
    right >= wallLengthIn - WALL_EDGE_TOLERANCE_IN ||
    aiLeft <= WALL_EDGE_TOLERANCE_IN ||
    aiRight >= wallLengthIn - WALL_EDGE_TOLERANCE_IN
  );
}

function applianceMinWidthIn(kind: FlipPreparedItem["kind"]): number | null {
  if (kind === "range" || kind === "hood" || kind === "microwave") {
    return RANGE_HOOD_MICROWAVE_MIN_WIDTH_IN;
  }
  if (kind === "dishwasher") return DISHWASHER_MIN_WIDTH_IN;
  if (kind === "refrigerator") return FRIDGE_MIN_WIDTH_IN;
  return null;
}

function windowItems(items: readonly FlipPreparedItem[]): FlipPreparedItem[] {
  return items.filter((item) => item.kind === "window" && hasSize(item));
}

function horizontalOverlap(
  leftA: number,
  widthA: number,
  leftB: number,
  widthB: number,
): number {
  return Math.max(0, Math.min(leftA + widthA, leftB + widthB) - Math.max(leftA, leftB));
}

function verticalOverlap(a: FlipPreparedItem, b: FlipPreparedItem): number {
  if (
    typeof a.bottomIn !== "number" ||
    typeof a.heightIn !== "number" ||
    typeof b.bottomIn !== "number" ||
    typeof b.heightIn !== "number"
  ) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(0, Math.min(itemTop(a), itemTop(b)) - Math.max(a.bottomIn, b.bottomIn));
}

function spanOverlapsWindow(
  leftIn: number,
  widthIn: number,
  bottomIn: number | null | undefined,
  heightIn: number | null | undefined,
  windows: readonly FlipPreparedItem[],
): boolean {
  for (const windowItem of windows) {
    if (!hasSize(windowItem)) continue;
    if (horizontalOverlap(leftIn, widthIn, windowItem.leftIn, windowItem.widthIn) < WINDOW_OVERLAP_MIN_IN) {
      continue;
    }
    if (
      typeof bottomIn === "number" &&
      typeof heightIn === "number" &&
      typeof windowItem.bottomIn === "number" &&
      typeof windowItem.heightIn === "number"
    ) {
      const overlap =
        Math.min(bottomIn + heightIn, itemTop(windowItem)) - Math.max(bottomIn, windowItem.bottomIn);
      if (overlap < WINDOW_OVERLAP_MIN_IN) continue;
    }
    return true;
  }
  return false;
}

function itemOverlapsWindow(item: FlipPreparedItem, windows: readonly FlipPreparedItem[]): boolean {
  if (!hasSize(item)) return false;
  return spanOverlapsWindow(item.leftIn, item.widthIn, item.bottomIn, item.heightIn, windows);
}

function overlapWidth(a: FlipPreparedItem, b: FlipPreparedItem): number {
  if (!hasSize(a) || !hasSize(b)) return 0;
  return Math.max(0, Math.min(itemRight(a), itemRight(b)) - Math.max(a.leftIn, b.leftIn));
}

function overlapRatio(a: FlipPreparedItem, b: FlipPreparedItem): number {
  const overlap = overlapWidth(a, b);
  const span = Math.min(a.widthIn ?? 0, b.widthIn ?? 0);
  return span > 0 ? overlap / span : 0;
}

function doorFrontCount(item: FlipPreparedItem): number {
  return item.fronts.filter((front) => front.kind === "door").length;
}

function isSingleDoorUpper(item: FlipPreparedItem): boolean {
  if (item.kind !== "wall_cabinet" || isLocked(item) || !hasSize(item)) return false;
  if (item.fronts.length === 0) return true;
  return item.fronts.length === 1 && item.fronts[0]?.kind === "door";
}

function looksLikeDiagonalCornerUpper(item: FlipPreparedItem): boolean {
  return /\b(dcw\d*|wdc\d*|diagonal|corner[- ]?(upper|wall)|wall[- ]?corner)\b/.test(itemText(item));
}

function looksLikeCornerBase(item: FlipPreparedItem): boolean {
  return /\b(erb\d*|lsb\d*|ls36|ber36|corner[- ]?base|blind[- ]?corner)\b/.test(itemText(item));
}

function isThirtySixInchCornerBase(
  item: FlipPreparedItem,
  wallLengthIn: number,
): boolean {
  if (item.kind !== "base_cabinet" || !hasSize(item)) return false;
  if (Math.abs(item.widthIn - CORNER_BASE_WIDTH_IN) > CORNER_UPPER_WIDTH_TOLERANCE_IN) return false;
  if (looksLikeCornerBase(item)) return true;
  return item.leftIn <= CORNER_WALL_EDGE_TOLERANCE_IN || itemRight(item) >= wallLengthIn - CORNER_WALL_EDGE_TOLERANCE_IN;
}

function overlappingCornerBase(
  upper: FlipPreparedItem,
  items: readonly FlipPreparedItem[],
  wallLengthIn: number,
): FlipPreparedItem | null {
  if (!hasSize(upper)) return null;
  let best: FlipPreparedItem | null = null;
  let bestOverlap = 0;
  for (const item of items) {
    if (!isThirtySixInchCornerBase(item, wallLengthIn) || !hasSize(item)) continue;
    const overlap = overlapWidth(upper, item);
    if (overlap > bestOverlap) {
      best = item;
      bestOverlap = overlap;
    }
  }
  return bestOverlap >= 12 ? best : null;
}

function isTwentyFourInchCornerUpper(
  item: FlipPreparedItem,
  items: readonly FlipPreparedItem[],
  wallLengthIn: number,
): boolean {
  if (item.kind !== "wall_cabinet" || !hasSize(item)) return false;
  const liveWidth = item.widthIn;
  const detectedWidth = detectedWidthIn(item) ?? liveWidth;
  const twentyFour =
    Math.abs(liveWidth - CORNER_UPPER_WIDTH_IN) <= CORNER_UPPER_WIDTH_TOLERANCE_IN ||
    Math.abs(detectedWidth - CORNER_UPPER_WIDTH_IN) <= CORNER_UPPER_WIDTH_TOLERANCE_IN;
  if (!twentyFour && !looksLikeDiagonalCornerUpper(item)) return false;
  if (looksLikeDiagonalCornerUpper(item) && (twentyFour || Math.abs(liveWidth - CORNER_UPPER_WIDTH_IN) <= 12)) {
    return overlappingCornerBase(item, items, wallLengthIn) != null || item.leftIn <= CORNER_WALL_EDGE_TOLERANCE_IN;
  }
  if (!twentyFour) return false;
  const atWallEnd =
    item.leftIn <= CORNER_WALL_EDGE_TOLERANCE_IN ||
    itemRight(item) >= wallLengthIn - CORNER_WALL_EDGE_TOLERANCE_IN;
  return atWallEnd && overlappingCornerBase(item, items, wallLengthIn) != null;
}

function adjacentUpperWidthsDiffer(left: FlipPreparedItem, right: FlipPreparedItem): boolean {
  if (!hasSize(left) || !hasSize(right)) return true;
  const narrower = Math.min(left.widthIn, right.widthIn);
  const wider = Math.max(left.widthIn, right.widthIn);
  if (wider - narrower <= PAIRED_UPPER_WIDTH_MATCH_TOLERANCE_IN) {
    const leftSnap = snapFlipCabinetWidth(left.widthIn, FLIP_CABINET_SNAP_TOLERANCE_IN);
    const rightSnap = snapFlipCabinetWidth(right.widthIn, FLIP_CABINET_SNAP_TOLERANCE_IN);
    if (leftSnap === rightSnap) return false;
    // Photo-split halves of one 2-door upper can drift a few inches; a 24 in
    // corner beside a 12–18 in wall cabinet is a real catalog mismatch.
    if (narrower <= 18 && wider >= 24) return true;
    return false;
  }
  return true;
}

function snapCornerGapWidth(gapIn: number): number {
  return nearestFlipStandardWidth(gapIn, [9, 12, 15, 18], 2) ?? roundInches(gapIn);
}

function standardApplianceFloorIn(item: FlipPreparedItem): number | null {
  if (item.kind === "range") {
    return chooseFlipRangeStackWidth(item.widthIn, null, null) ?? (item.widthIn >= 27 ? 30 : null);
  }
  if (item.kind === "refrigerator") return chooseFlipFridgeWidth(item.widthIn);
  if (item.kind === "dishwasher") return chooseFlipDishwasherWidth(item.widthIn);
  return null;
}

function isProtectedAppliance(item: FlipPreparedItem): boolean {
  return item.kind === "range" || item.kind === "refrigerator" || item.kind === "dishwasher";
}

function isProtectedStandardWidth(item: FlipPreparedItem): boolean {
  return isProtectedAppliance(item) || item.kind === "tall_cabinet";
}

function isAlreadyCatalogCabinetWidth(item: FlipPreparedItem): boolean {
  if ((item.kind !== "base_cabinet" && item.kind !== "wall_cabinet") || !hasSize(item)) return false;
  return FLIP_STANDARD_CABINET_WIDTHS_IN.some((standard) => Math.abs(item.widthIn - standard) <= 0.05);
}

function shouldPreserveUpperGap(
  items: readonly FlipPreparedItem[],
  gapLeft: number,
  gapRight: number,
): boolean {
  const gap = gapRight - gapLeft;
  if (gap < 2) return false;
  return items.some((item) => {
    if (!hasSize(item)) return false;
    if (item.kind !== "dishwasher" && item.kind !== "door_opening" && item.kind !== "window" && item.kind !== "range") {
      return false;
    }
    const overlap = Math.max(0, Math.min(gapRight, itemRight(item)) - Math.max(gapLeft, item.leftIn));
    return overlap >= Math.min(6, gap * 0.4);
  });
}

function setWidth(item: FlipPreparedItem, widthIn: number): void {
  if (!hasSize(item) || isLocked(item)) return;
  let next = roundInches(Math.max(0.125, widthIn));
  const floor = standardApplianceFloorIn(item);
  if (floor != null && next + 0.001 < floor && item.widthIn + 0.001 >= floor) {
    next = floor;
  }
  if (item.kind === "tall_cabinet" && next + 0.001 < FLIP_SINGLE_DOOR_PANTRY_WIDTH_IN) {
    next = FLIP_SINGLE_DOOR_PANTRY_WIDTH_IN;
  }
  const previous = item.widthIn;
  item.widthIn = next;
  if (previous > 0 && item.fronts.length > 0) {
    const scale = next / previous;
    for (const front of item.fronts) {
      if (typeof front.widthIn === "number" && Number.isFinite(front.widthIn)) {
        front.widthIn = roundInches(front.widthIn * scale);
      }
    }
  }
}

function convertFalseWideFillers(items: FlipPreparedItem[], notes: string[]): void {
  for (const item of items) {
    if (isLocked(item) || !hasSize(item)) continue;
    if (item.kind !== "wall_filler" && item.kind !== "base_filler") continue;
    if (item.widthIn <= FLIP_MAX_REAL_FILLER_WIDTH_IN) continue;
    item.kind = item.kind === "wall_filler" ? "wall_cabinet" : "base_cabinet";
    notes.push(
      `A ${roundInches(item.widthIn)} in filler is wider than a real filler strip and was treated as a cabinet.`,
    );
  }
}

function findOverlapping(
  items: readonly FlipPreparedItem[],
  host: FlipPreparedItem,
  kinds: readonly FlipItemKind[],
  preferBridge = false,
): FlipPreparedItem | null {
  let best: FlipPreparedItem | null = null;
  let bestScore = 0;
  for (const item of items) {
    if (item === host || !kinds.includes(item.kind) || !hasSize(item)) continue;
    const ratio = overlapRatio(host, item);
    if (ratio < STACK_OVERLAP_MIN) continue;
    const height = item.heightIn ?? 0;
    const bottom = item.bottomIn ?? 0;
    const bridgeBonus =
      preferBridge && height > 0 && height <= 24 && bottom >= 60 ? 0.35 : 0;
    const score = ratio + bridgeBonus;
    if (score > bestScore) {
      best = item;
      bestScore = score;
    }
  }
  return best;
}

function stackWidthFromUpper(widthIn: number | null | undefined): 30 | 36 | 48 | null {
  if (typeof widthIn !== "number" || !Number.isFinite(widthIn)) return null;
  if (widthIn >= 24 && widthIn < UPPER_STACK_30_MAX_IN) return FLIP_STANDARD_RANGE_WIDTH_IN;
  if (widthIn >= UPPER_STACK_30_MAX_IN && widthIn <= UPPER_STACK_36_MAX_IN) return FLIP_PRO_RANGE_WIDTH_IN;
  if (widthIn > UPPER_STACK_36_MAX_IN && widthIn <= UPPER_STACK_48_MAX_IN) return 48;
  return null;
}

export function chooseFlipRangeStackWidth(
  rangeWidthIn: number | null | undefined,
  microwaveWidthIn: number | null | undefined,
  bridgeWidthIn: number | null | undefined,
): 30 | 36 | 48 | null {
  const fromUpper = stackWidthFromUpper(microwaveWidthIn) ?? stackWidthFromUpper(bridgeWidthIn);
  if (fromUpper) return fromUpper;
  if (typeof rangeWidthIn !== "number" || !Number.isFinite(rangeWidthIn)) return null;
  if (rangeWidthIn >= PRO_RANGE_48_MIN_IN && rangeWidthIn <= PRO_RANGE_48_MAX_IN) return 48;
  if (rangeWidthIn >= PRO_RANGE_CLEAR_MIN_IN && rangeWidthIn <= 44) return FLIP_PRO_RANGE_WIDTH_IN;
  if (rangeWidthIn >= RANGE_NEAR_MIN_IN && rangeWidthIn <= RANGE_NEAR_MAX_IN) {
    return FLIP_STANDARD_RANGE_WIDTH_IN;
  }
  return null;
}

export function chooseFlipFridgeWidth(fridgeWidthIn: number | null | undefined): number | null {
  if (typeof fridgeWidthIn !== "number" || !Number.isFinite(fridgeWidthIn)) return null;
  const matched = nearestFlipStandardWidth(
    fridgeWidthIn,
    FLIP_STANDARD_FRIDGE_WIDTHS_IN,
    APPLIANCE_STANDARD_MATCH_TOLERANCE_IN,
  );
  if (matched != null) return matched;
  if (fridgeWidthIn >= FRIDGE_PLAUSIBLE_MIN_IN && fridgeWidthIn <= FRIDGE_PLAUSIBLE_MAX_IN) {
    return FLIP_STANDARD_FRIDGE_WIDTH_IN;
  }
  return null;
}

export function chooseFlipDishwasherWidth(widthIn: number | null | undefined): number | null {
  if (typeof widthIn !== "number" || !Number.isFinite(widthIn)) return null;
  if (widthIn >= 17 && widthIn < 20) return 18;
  if (widthIn >= DISHWASHER_PLAUSIBLE_MIN_IN && widthIn <= DISHWASHER_PLAUSIBLE_MAX_IN) {
    return FLIP_STANDARD_DISHWASHER_WIDTH_IN;
  }
  return nearestFlipStandardWidth(
    widthIn,
    FLIP_STANDARD_DISHWASHER_WIDTHS_IN,
    APPLIANCE_STANDARD_MATCH_TOLERANCE_IN,
  );
}

export function snapFlipTallPantryWidth(item: FlipPreparedItem): number {
  const doors = doorFrontCount(item);
  const detected = detectedWidthIn(item) ?? item.widthIn ?? 0;
  const singleDoor = doors === 1 || (doors <= 1 && detected < 21);
  if (singleDoor) return FLIP_SINGLE_DOOR_PANTRY_WIDTH_IN;
  return (
    nearestFlipStandardWidth(Math.max(detected, 24), FLIP_DOUBLE_DOOR_PANTRY_WIDTHS_IN, 6) ?? 24
  );
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

type ApplianceLocks = {
  range: FlipPreparedItem | null;
  microwave: FlipPreparedItem | null;
  rangeBridge: FlipPreparedItem | null;
  rangeStackWidth: 30 | 36 | 48 | null;
  dishwasher: FlipPreparedItem | null;
  fridge: FlipPreparedItem | null;
  fridgeBridge: FlipPreparedItem | null;
  fridgeWidth: number | null;
};

function identifyApplianceLocks(items: FlipPreparedItem[]): ApplianceLocks {
  const range =
    items.find(
      (item) =>
        item.kind === "range" &&
        hasSize(item) &&
        !isLocked(item) &&
        !isFlipCountertopCooktop(item, items) &&
        !isFlipEmbeddedWallOven(item, items),
    ) ?? null;
  const microwave = range ? findOverlapping(items, range, ["microwave"]) : null;
  const rangeBridge = range
    ? findOverlapping(items, microwave ?? range, ["wall_cabinet", "hood"], true)
    : null;
  const rangeStackWidth = range
    ? chooseFlipRangeStackWidth(range.widthIn, microwave?.widthIn, rangeBridge?.widthIn)
    : null;

  const dishwasher =
    items.find((item) => {
      if (item.kind !== "dishwasher" || !hasSize(item) || isLocked(item) || item.widthIn == null) {
        return false;
      }
      return chooseFlipDishwasherWidth(item.widthIn) != null;
    }) ?? null;

  const fridge =
    items.find((item) => {
      if (item.kind !== "refrigerator" || !hasSize(item) || isLocked(item) || item.widthIn == null) {
        return false;
      }
      return chooseFlipFridgeWidth(item.widthIn) != null;
    }) ?? null;
  const fridgeBridge = fridge ? findOverlapping(items, fridge, ["wall_cabinet"], true) : null;
  const fridgeWidth = fridge ? chooseFlipFridgeWidth(fridge.widthIn) : null;

  return {
    range,
    microwave: microwave && !isLocked(microwave) ? microwave : null,
    rangeBridge: rangeBridge && !isLocked(rangeBridge) ? rangeBridge : null,
    rangeStackWidth,
    dishwasher,
    fridge,
    fridgeBridge: fridgeBridge && !isLocked(fridgeBridge) ? fridgeBridge : null,
    fridgeWidth,
  };
}

function consistentMedianScale(ratios: number[]): number | null {
  if (ratios.length === 0) return null;
  const center = median(ratios);
  if (center == null) return null;
  const kept = ratios.filter((ratio) => Math.abs(ratio - center) / center <= 0.18);
  return median(kept.length > 0 ? kept : ratios);
}

function collectPlaneScales(locks: ApplianceLocks): { baseScale: number | null; upperScale: number | null } {
  const baseRatios: number[] = [];
  const upperRatios: number[] = [];
  if (locks.range && locks.rangeStackWidth && locks.range.widthIn) {
    baseRatios.push(locks.rangeStackWidth / locks.range.widthIn);
  }
  if (locks.dishwasher && locks.dishwasher.widthIn) {
    const dishwasherWidth = chooseFlipDishwasherWidth(locks.dishwasher.widthIn) ?? FLIP_STANDARD_DISHWASHER_WIDTH_IN;
    baseRatios.push(dishwasherWidth / locks.dishwasher.widthIn);
  }
  if (locks.fridge && locks.fridgeWidth && locks.fridge.widthIn) {
    baseRatios.push(locks.fridgeWidth / locks.fridge.widthIn);
  }
  if (locks.microwave && locks.rangeStackWidth && locks.microwave.widthIn) {
    upperRatios.push(locks.rangeStackWidth / locks.microwave.widthIn);
  }
  if (locks.rangeBridge && locks.rangeStackWidth && locks.rangeBridge.widthIn) {
    upperRatios.push(locks.rangeStackWidth / locks.rangeBridge.widthIn);
  }
  if (locks.fridgeBridge && locks.fridgeWidth && locks.fridgeBridge.widthIn) {
    upperRatios.push(locks.fridgeWidth / locks.fridgeBridge.widthIn);
  }
  return { baseScale: consistentMedianScale(baseRatios), upperScale: consistentMedianScale(upperRatios) };
}

export type FlipSwitchPlateScale = {
  usable: boolean;
  scale: number | null;
  reason: string;
};

export function evaluateFlipSwitchPlateFiducial(
  fiducial: FlipMappedFiducial,
): FlipSwitchPlateScale {
  const widthIn = fiducial.widthIn;
  const heightIn = fiducial.heightIn;
  if (![widthIn, heightIn, fiducial.confidence].every((value) => Number.isFinite(value))) {
    return { usable: false, scale: null, reason: "The switch-plate box was unreadable." };
  }
  if (fiducial.confidence < 0.45) {
    return { usable: false, scale: null, reason: "The switch-plate detection was too uncertain." };
  }
  const portrait = heightIn >= widthIn;
  const plateWidth = portrait ? widthIn : heightIn;
  const plateHeight = portrait ? heightIn : widthIn;
  if (
    plateWidth < PLATE_WIDTH_MIN_IN ||
    plateWidth > PLATE_WIDTH_MAX_IN ||
    plateHeight < PLATE_HEIGHT_MIN_IN ||
    plateHeight > PLATE_HEIGHT_MAX_IN
  ) {
    return {
      usable: false,
      scale: null,
      reason: "The plate size is outside a standard single-gang switch or outlet.",
    };
  }
  const aspect = plateWidth / plateHeight;
  if (aspect < PLATE_ASPECT_MIN || aspect > PLATE_ASPECT_MAX) {
    return { usable: false, scale: null, reason: "The plate proportions are not a single-gang plate." };
  }
  const widthScale = FLIP_NEMA_SINGLE_GANG_WIDTH_IN / plateWidth;
  const heightScale = FLIP_NEMA_SINGLE_GANG_HEIGHT_IN / plateHeight;
  if (Math.abs(widthScale - heightScale) / Math.max(widthScale, heightScale) > PLATE_SCALE_AGREE) {
    return { usable: false, scale: null, reason: "The plate width and height disagree on scale." };
  }
  return {
    usable: true,
    scale: roundInches((widthScale + heightScale) / 2),
    reason: "Standard single-gang plate used as a wall-plane cross-check.",
  };
}

function pickSwitchPlateScale(
  fiducials: readonly FlipMappedFiducial[] | undefined,
): FlipSwitchPlateScale | null {
  if (!fiducials || fiducials.length === 0) return null;
  const evaluated = fiducials
    .map((fiducial) => evaluateFlipSwitchPlateFiducial(fiducial))
    .filter((result) => result.usable && result.scale != null);
  if (evaluated.length === 0) {
    const first = evaluateFlipSwitchPlateFiducial(fiducials[0]!);
    return first;
  }
  const scales = evaluated.map((result) => result.scale!) ;
  const scale = median(scales);
  return {
    usable: scale != null,
    scale,
    reason: "Standard single-gang plate used as a wall-plane cross-check.",
  };
}

function applyPlaneScale(
  items: FlipPreparedItem[],
  plane: "base" | "upper",
  scale: number | null,
  skip: ReadonlySet<FlipPreparedItem>,
): void {
  if (scale == null || !Number.isFinite(scale) || Math.abs(scale - 1) < 0.01) return;
  for (const item of items) {
    if (skip.has(item) || isLocked(item) || !hasSize(item)) continue;
    if (item.kind === "sink") continue;
    if (flipItemDepthPlane(item.kind) !== plane) continue;
    if (isAlreadyCatalogCabinetWidth(item)) continue;
    const left = item.leftIn;
    setWidth(item, item.widthIn * scale);
    item.leftIn = roundInches(left * scale);
  }
}

function lockApplianceStacks(locks: ApplianceLocks, notes: string[]): void {
  if (locks.range && locks.rangeStackWidth) {
    setWidth(locks.range, locks.rangeStackWidth);
    if (locks.microwave) setWidth(locks.microwave, locks.rangeStackWidth);
    if (locks.rangeBridge) setWidth(locks.rangeBridge, locks.rangeStackWidth);
    notes.push(
      `Range stack locked to ${locks.rangeStackWidth} in using the over-range microwave and bridge as the ruler.`,
    );
  }
  if (locks.dishwasher) {
    const dishwasherWidth = chooseFlipDishwasherWidth(locks.dishwasher.widthIn) ?? FLIP_STANDARD_DISHWASHER_WIDTH_IN;
    setWidth(locks.dishwasher, dishwasherWidth);
    notes.push(`Dishwasher locked to the standard ${dishwasherWidth} in width.`);
  }
  if (locks.fridge && locks.fridgeWidth) {
    setWidth(locks.fridge, locks.fridgeWidth);
    if (locks.fridgeBridge) setWidth(locks.fridgeBridge, locks.fridgeWidth);
    notes.push(`Refrigerator opening and over-fridge bridge locked to ${locks.fridgeWidth} in.`);
  }
}

function sameUpperRow(a: FlipPreparedItem, b: FlipPreparedItem): boolean {
  if (typeof a.bottomIn !== "number" || typeof b.bottomIn !== "number") return false;
  if (typeof a.heightIn !== "number" || typeof b.heightIn !== "number") return false;
  const aTop = a.bottomIn + a.heightIn;
  const bTop = b.bottomIn + b.heightIn;
  return (
    Math.abs(a.bottomIn - b.bottomIn) <= PAIRED_EDGE_TOLERANCE_IN &&
    Math.abs(aTop - bTop) <= PAIRED_EDGE_TOLERANCE_IN &&
    Math.abs(a.heightIn - b.heightIn) <= PAIRED_EDGE_TOLERANCE_IN
  );
}

function mergeFronts(left: FlipPreparedItem, right: FlipPreparedItem): FlipPreparedFront[] {
  const fronts = [...left.fronts, ...right.fronts];
  if (fronts.length >= 2) return fronts;
  const makeDoor = (label: string, widthIn: number | null, heightIn: number | null): FlipPreparedFront => ({
    uid: randomUUID(),
    kind: "door",
    label,
    widthIn,
    heightIn,
    aiWidthIn: widthIn,
    aiHeightIn: heightIn,
    confidence: Math.min(left.confidence, right.confidence),
    source: "ai",
    needsInput: false,
    needsInputReason: null,
    tapeConfirmed: false,
  });
  return [
    left.fronts[0] ?? makeDoor("Left door", left.widthIn, left.heightIn),
    right.fronts[0] ?? makeDoor("Right door", right.widthIn, right.heightIn),
  ];
}

export function mergePairedUpperDoors(items: FlipPreparedItem[], notes: string[]): FlipPreparedItem[] {
  const uppers = items
    .filter((item) => item.kind === "wall_cabinet" && hasSize(item))
    .sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
  const consumed = new Set<FlipPreparedItem>();
  const merged: FlipPreparedItem[] = [];

  for (let index = 0; index < uppers.length; index += 1) {
    const left = uppers[index]!;
    if (consumed.has(left) || !isSingleDoorUpper(left)) continue;
    const right = uppers[index + 1];
    if (!right || consumed.has(right) || !isSingleDoorUpper(right) || !hasSize(left) || !hasSize(right)) {
      continue;
    }
    const gap = right.leftIn - itemRight(left);
    if (gap > PAIRED_GAP_MAX_IN || gap < -1) continue;
    if (!sameUpperRow(left, right)) continue;
    if (adjacentUpperWidthsDiffer(left, right)) continue;
    if (looksLikeDiagonalCornerUpper(left) || looksLikeDiagonalCornerUpper(right)) continue;
    // A seam between two bases right below means these are two real cabinets.
    if (hasBaseSeamAt(itemRight(left), items)) continue;
    const combined = roundInches(left.widthIn + right.widthIn + Math.max(0, gap));
    const matched = nearestFlipStandardWidth(
      combined,
      FLIP_STANDARD_DOUBLE_DOOR_UPPER_WIDTHS_IN,
      FLIP_DOUBLE_DOOR_MATCH_TOLERANCE_IN,
    );
    if (matched == null) continue;
    const windows = windowItems(items);
    const mergedHeight =
      typeof left.heightIn === "number" && typeof right.heightIn === "number"
        ? roundInches((left.heightIn + right.heightIn) / 2)
        : left.heightIn ?? right.heightIn;
    const mergedBottom =
      typeof left.bottomIn === "number" && typeof right.bottomIn === "number"
        ? roundInches(Math.min(left.bottomIn, right.bottomIn))
        : left.bottomIn ?? right.bottomIn;
    if (
      spanOverlapsWindow(left.leftIn, combined, mergedBottom, mergedHeight, windows) ||
      spanOverlapsWindow(left.leftIn, matched, mergedBottom, mergedHeight, windows)
    ) {
      continue;
    }
    const heightIn = mergedHeight;
    const bottomIn = mergedBottom;
    const cabinet: FlipPreparedItem = {
      ...left,
      label: left.label.includes("2-door") || left.label.includes("two-door")
        ? left.label
        : "2-door wall cabinet",
      leftIn: left.leftIn,
      widthIn: matched,
      heightIn,
      bottomIn,
      aiLeftIn: left.aiLeftIn,
      aiWidthIn:
        typeof left.aiWidthIn === "number" && typeof right.aiWidthIn === "number"
          ? roundInches(left.aiWidthIn + right.aiWidthIn)
          : left.aiWidthIn,
      confidence: Math.min(left.confidence, right.confidence),
      fronts: mergeFronts(left, right),
      notes: [left.notes, right.notes].filter(Boolean).join(" ") || null,
      bbox: left.bbox,
    };
    consumed.add(left);
    consumed.add(right);
    merged.push(cabinet);
    notes.push(
      `Two adjacent single-door uppers were merged into one ${matched} in 2-door wall cabinet.`,
    );
  }

  if (consumed.size === 0) return items;
  return [...items.filter((item) => !consumed.has(item)), ...merged];
}

function sinkOverlaps(items: readonly FlipPreparedItem[], cabinet: FlipPreparedItem): boolean {
  return items.some((item) => item.kind === "sink" && overlapRatio(cabinet, item) >= 0.25);
}

function snapCabinetsAndPanels(items: FlipPreparedItem[], notes: string[]): void {
  const windows = windowItems(items);
  for (const item of items) {
    if (isLocked(item) || !hasSize(item)) continue;
    if (item.kind === "tall_cabinet") {
      const next = snapFlipTallPantryWidth(item);
      if (next !== item.widthIn) {
        notes.push(
          `Tall pantry width ${roundInches(item.widthIn)} in snapped to ${next} in.`,
        );
        pushNote(notes, PANTRY_SNAP_NOTE);
        setWidth(item, next);
      } else if (item.widthIn < FLIP_SINGLE_DOOR_PANTRY_WIDTH_IN) {
        setWidth(item, FLIP_SINGLE_DOOR_PANTRY_WIDTH_IN);
        pushNote(notes, PANTRY_SNAP_NOTE);
      }
      continue;
    }
    if (item.kind === "base_cabinet" || item.kind === "wall_cabinet") {
      let next = snapFlipCabinetWidth(item.widthIn, FLIP_CABINET_SNAP_TOLERANCE_IN);
      if (item.kind === "base_cabinet" && sinkOverlaps(items, item)) {
        if (item.widthIn >= 32 && item.widthIn <= 42) next = FLIP_STANDARD_SINK_BASE_WIDTH_IN;
        else {
          next =
            nearestFlipStandardWidth(item.widthIn, [30, 33, 36], 3) ?? next;
        }
      }
      if (item.kind === "wall_cabinet" && doorFrontCount(item) >= 2) {
        next =
          nearestFlipStandardWidth(
            item.widthIn,
            FLIP_STANDARD_DOUBLE_DOOR_UPPER_WIDTHS_IN,
            FLIP_DOUBLE_DOOR_MATCH_TOLERANCE_IN,
          ) ?? next;
      }
      if (
        item.kind === "wall_cabinet" &&
        next > item.widthIn &&
        spanOverlapsWindow(item.leftIn, next, item.bottomIn, item.heightIn, windows) &&
        !spanOverlapsWindow(item.leftIn, item.widthIn, item.bottomIn, item.heightIn, windows)
      ) {
        notes.push(
          `Upper cabinet width ${roundInches(item.widthIn)} in was not expanded across a detected window.`,
        );
        continue;
      }
      if (
        item.kind === "wall_cabinet" &&
        next > CORNER_UPPER_WIDTH_IN + 0.05 &&
        (looksLikeDiagonalCornerUpper(item) ||
          Math.abs((detectedWidthIn(item) ?? item.widthIn) - CORNER_UPPER_WIDTH_IN) <=
            CORNER_UPPER_WIDTH_TOLERANCE_IN) &&
        item.widthIn <= CORNER_UPPER_WIDTH_IN + CORNER_UPPER_WIDTH_TOLERANCE_IN
      ) {
        next = CORNER_UPPER_WIDTH_IN;
        pushNote(notes, CORNER_UPPER_WIDTH_NOTE);
      }
      if (
        item.kind === "base_cabinet" &&
        next > MAX_STANDARD_BASE_WIDTH_IN &&
        next <= MAX_STANDARD_BASE_WIDTH_IN + OVERSIZE_BASE_SNAP_IN
      ) {
        // The catalog stops at 42 in. A box a hair wider is a 42, not a "B45".
        next = MAX_STANDARD_BASE_WIDTH_IN;
      }
      if (next !== item.widthIn) {
        notes.push(`Cabinet width ${roundInches(item.widthIn)} in snapped to ${next} in.`);
        setWidth(item, next);
      }
      continue;
    }
    if (item.kind === "end_panel" || item.kind === "base_filler" || item.kind === "wall_filler") {
      if (item.widthIn > FLIP_THIN_PANEL_MAX_WIDTH_IN) continue;
      const besideFridge = items.some((other) => {
        if (other.kind !== "refrigerator" || !hasSize(other) || !hasSize(item)) return false;
        return (
          Math.abs(itemRight(item) - other.leftIn) <= 8 ||
          Math.abs(item.leftIn - itemRight(other)) <= 8
        );
      });
      if (item.kind === "end_panel" && (item.widthIn <= 1.25 || besideFridge)) {
        setWidth(item, FLIP_FRIDGE_END_PANEL_WIDTH_IN);
      }
    }
  }
}

function alignStack(
  host: FlipPreparedItem | null,
  stacked: Array<FlipPreparedItem | null>,
): void {
  if (!host || !hasSize(host) || isLocked(host)) return;
  for (const item of stacked) {
    if (!item || isLocked(item) || !hasSize(item)) continue;
    item.leftIn = host.leftIn;
    setWidth(item, host.widthIn);
  }
}

function alignApplianceStacks(locks: ApplianceLocks): void {
  alignStack(locks.range, [locks.microwave, locks.rangeBridge]);
  alignFridgeBridge(locks.fridge, locks.fridgeBridge);
}

function alignFridgeBridge(fridge: FlipPreparedItem | null, bridge: FlipPreparedItem | null): void {
  if (!fridge || !hasSize(fridge) || isLocked(fridge) || !bridge || !hasSize(bridge) || isLocked(bridge)) {
    return;
  }
  const detected = detectedWidthIn(bridge) ?? bridge.widthIn;
  const catalogBridge =
    FLIP_CATALOG_WALL_CABINET_WIDTHS_IN.some((standard) => Math.abs(detected - standard) <= 0.05) &&
    detected + 0.6 < fridge.widthIn &&
    detected >= 24;
  if (catalogBridge) {
    bridge.leftIn = fridge.leftIn;
    if (Math.abs(bridge.widthIn - detected) > 0.05) setWidth(bridge, detected);
    return;
  }
  alignStack(fridge, [bridge]);
}

function packUpperRun(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  reserved: readonly FlipPreparedItem[],
): void {
  const reservedItems = reserved.filter((item) => hasSize(item));
  const run = items
    .filter(
      (item) =>
        (item.kind === "wall_cabinet" || item.kind === "wall_filler") &&
        hasSize(item) &&
        !reservedItems.includes(item),
    )
    .sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
  if (run.length === 0 && reservedItems.length === 0) return;
  const first = run[0];
  let cursor = first && hasSize(first) && first.leftIn < 2 ? 0 : first && hasSize(first) ? first.leftIn : 0;
  const reservedSorted = [...reservedItems].sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
  for (const item of run) {
    if (isLocked(item) || !hasSize(item)) {
      cursor = Math.max(cursor, itemRight(item));
      continue;
    }
    const originalLeft = item.leftIn;
    for (const block of reservedSorted) {
      if (!hasSize(block)) continue;
      const reservedLeft =
        block.kind === "window" ? block.leftIn - WINDOW_TRIM_CLEARANCE_IN : block.leftIn;
      const reservedRight =
        block.kind === "window" ? itemRight(block) + WINDOW_TRIM_CLEARANCE_IN : itemRight(block);
      if (originalLeft >= reservedLeft - 1 && cursor < reservedRight) {
        cursor = reservedRight;
      }
    }
    if (originalLeft - cursor >= 9 && shouldPreserveUpperGap(items, cursor, originalLeft)) {
      cursor = originalLeft;
    }
    const previous = run[run.indexOf(item) - 1];
    if (previous && hasSize(previous) && isTwentyFourInchCornerUpper(previous, items, wallLengthIn)) {
      const gap = originalLeft - itemRight(previous);
      if (gap >= CORNER_GAP_MIN_IN - 0.5 && gap <= CORNER_GAP_MAX_IN + 0.5) {
        cursor = Math.max(cursor, originalLeft);
      }
    }
    item.leftIn = roundInches(cursor);
    cursor += item.widthIn;
  }
  const overflow = cursor - wallLengthIn;
  if (overflow > 0.05) shrinkThinPieces(run, overflow);
}

function packRun(
  items: FlipPreparedItem[],
  kinds: readonly FlipItemKind[],
  wallLengthIn: number,
  skip: ReadonlySet<FlipPreparedItem> = new Set(),
): void {
  const run = items
    .filter(
      (item) =>
        kinds.includes(item.kind) &&
        hasSize(item) &&
        !skip.has(item) &&
        isBaseRowPackItem(item, items),
    )
    .sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
  if (run.length === 0) return;
  const first = run[0];
  if (!first || !hasSize(first)) return;
  let cursor = first.leftIn < 2 ? 0 : first.leftIn;
  for (const item of run) {
    if (isLocked(item) || !hasSize(item)) {
      cursor = Math.max(cursor, itemRight(item));
      continue;
    }
    const originalLeft = item.leftIn;
    for (const door of items) {
      if (door.kind !== "door_opening" || !hasSize(door)) continue;
      if (originalLeft >= door.leftIn - 1 && cursor < itemRight(door)) {
        cursor = itemRight(door);
      }
    }
    if (originalLeft - cursor >= 9 && shouldPreserveUpperGap(items, cursor, originalLeft)) {
      cursor = originalLeft;
    }
    item.leftIn = roundInches(cursor);
    cursor += item.widthIn;
  }
  const overflow = cursor - wallLengthIn;
  if (overflow > 0.05) {
    shrinkThinPieces(run, overflow);
    cursor = first.leftIn < 2 ? 0 : first.leftIn;
    for (const item of run) {
      if (isLocked(item) || !hasSize(item)) {
        cursor = Math.max(cursor, itemRight(item));
        continue;
      }
      const originalLeft = item.leftIn;
      for (const door of items) {
        if (door.kind !== "door_opening" || !hasSize(door)) continue;
        if (originalLeft >= door.leftIn - 1 && cursor < itemRight(door)) {
          cursor = itemRight(door);
        }
      }
      item.leftIn = roundInches(cursor);
      cursor += item.widthIn;
    }
  }
}

function shrinkThinPieces(run: FlipPreparedItem[], overflowIn: number): void {
  let remaining = overflowIn;
  const thin = run.filter(
    (item) =>
      (item.kind === "end_panel" || item.kind === "base_filler" || item.kind === "wall_filler") &&
      hasSize(item) &&
      !isLocked(item),
  );
  for (const item of thin) {
    if (remaining <= 0.05 || !hasSize(item)) break;
    const minWidth = item.kind === "end_panel" ? FLIP_FRIDGE_END_PANEL_WIDTH_IN : 0.75;
    const shrinkable = Math.max(0, item.widthIn - minWidth);
    const delta = Math.min(shrinkable, remaining);
    if (delta <= 0) continue;
    setWidth(item, item.widthIn - delta);
    remaining -= delta;
  }
}

function reconcileRunToWall(
  items: FlipPreparedItem[],
  kinds: readonly FlipItemKind[],
  wallLengthIn: number,
  notes: string[],
): void {
  const run = items
    .filter((item) => kinds.includes(item.kind) && hasSize(item) && isBaseRowPackItem(item, items))
    .sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
  if (run.length === 0) return;
  const covered = run.reduce((sum, item) => sum + (item.widthIn ?? 0), 0);
  const residual = roundInches(wallLengthIn - covered);
  if (Math.abs(residual) < 0.05 || Math.abs(residual) > WALL_RESIDUAL_ABSORB_IN) return;
  if (residual < 0) {
    shrinkThinPieces(run, -residual);
    notes.push("Thin fillers and end panels were reduced so the run matches the tape-measured wall.");
  }
}

function normalizeFridgeEndPanels(items: FlipPreparedItem[]): void {
  const fridges = items.filter((item) => item.kind === "refrigerator" && hasSize(item));
  for (const item of items) {
    if (item.kind !== "end_panel" || isLocked(item) || !hasSize(item)) continue;
    if (item.widthIn > FLIP_THIN_PANEL_MAX_WIDTH_IN) continue;
    const besideFridge = fridges.some((fridge) => {
      if (!hasSize(fridge) || !hasSize(item)) return false;
      return (
        Math.abs(itemRight(item) - fridge.leftIn) <= 1.5 ||
        Math.abs(item.leftIn - itemRight(fridge)) <= 1.5
      );
    });
    if (besideFridge) setWidth(item, FLIP_FRIDGE_END_PANEL_WIDTH_IN);
  }
}

function alignSinks(items: FlipPreparedItem[]): void {
  for (const sink of items) {
    if (sink.kind !== "sink" || isLocked(sink) || !hasSize(sink)) continue;
    const base = findOverlapping(items, sink, ["base_cabinet"]);
    if (!base || !hasSize(base)) continue;
    const sinkWidth = Math.min(sink.aiWidthIn ?? sink.widthIn ?? base.widthIn, base.widthIn);
    sink.leftIn = roundInches(base.leftIn + Math.max(0, (base.widthIn - sinkWidth) / 2));
    sink.widthIn = roundInches(sinkWidth);
  }
}

function applySwitchPlateCrossCheck(
  items: FlipPreparedItem[],
  plate: FlipSwitchPlateScale | null,
  hasStrongApplianceStack: boolean,
  notes: string[],
): { applied: boolean } {
  if (!plate) return { applied: false };
  if (!plate.usable || plate.scale == null) {
    notes.push(plate.reason);
    return { applied: false };
  }
  if (hasStrongApplianceStack) {
    notes.push(
      "A standard switch or outlet plate was visible, but the appliance stack remains the primary scale ruler.",
    );
    return { applied: false };
  }
  const scale = plate.scale;
  const bounded =
    scale >= PLATE_PRIMARY_MIN && scale <= PLATE_PRIMARY_MAX
      ? scale
      : null;
  if (bounded == null) {
    notes.push("The switch-plate scale was outside the safe cross-check range and was ignored.");
    return { applied: false };
  }
  if (bounded < PLATE_NUDGE_MIN || bounded > PLATE_NUDGE_MAX) {
    notes.push("The switch-plate scale nudged wall-plane widths within the allowed bound.");
  } else {
    notes.push("The switch-plate scale cross-checked wall-plane widths.");
  }
  applyPlaneScale(items, "upper", bounded, new Set());
  applyPlaneScale(items, "base", bounded, new Set());
  return { applied: true };
}

function preserveRawHeight(item: FlipPreparedItem, height: number | null | undefined): void {
  if (typeof item.aiHeightIn === "number" && Number.isFinite(item.aiHeightIn)) return;
  if (typeof height === "number" && Number.isFinite(height)) item.aiHeightIn = height;
}

function anchorStandardBaseHeights(
  items: FlipPreparedItem[],
  notes: string[],
  isAda: boolean,
): void {
  const targetHeight = standardBaseHeightIn(isAda);
  const anchorNote = baseHeightAnchorNote(isAda);
  let anchored = 0;
  for (const item of items) {
    if (!isStandardBaseHeightKind(item) || isLocked(item) || isSpecialLowOrWallHung(item)) continue;
    const height = item.heightIn;
    const cropped = isBottomCropped(item);
    const alreadyAnchored =
      typeof height === "number" &&
      Number.isFinite(height) &&
      Math.abs(height - targetHeight) < 0.001 &&
      item.bottomIn === 0;
    if (alreadyAnchored) continue;
    preserveRawHeight(item, height);
    item.heightIn = targetHeight;
    item.bottomIn = 0;
    appendItemNote(
      item,
      cropped
        ? `${anchorNote} (photo bottom cropped/partially occluded).`
        : `${anchorNote}.`,
    );
    if (typeof height === "number" && Number.isFinite(height) && Math.abs(height - targetHeight) >= 0.001) {
      appendItemNote(item, `Original AI height ${roundInches(height)} in kept for review.`);
    }
    anchored += 1;
  }
  if (anchored > 0) {
    notes.push(`${anchorNote}.`);
  }
}

function lockOutOfRangeDishwashers(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  notes: string[],
): void {
  for (const item of items) {
    if (item.kind !== "dishwasher" || isLocked(item) || !hasSize(item)) continue;
    const width = item.widthIn;
    if (width >= DISHWASHER_VALID_MIN_IN && width <= DISHWASHER_VALID_MAX_IN) continue;
    const canLockStandard =
      wallLengthIn >= FLIP_STANDARD_DISHWASHER_WIDTH_IN &&
      FLIP_STANDARD_DISHWASHER_WIDTH_IN >= DISHWASHER_VALID_MIN_IN &&
      FLIP_STANDARD_DISHWASHER_WIDTH_IN <= DISHWASHER_VALID_MAX_IN;
    if (canLockStandard) {
      if (typeof item.aiWidthIn !== "number" || !Number.isFinite(item.aiWidthIn)) {
        item.aiWidthIn = width;
      }
      setWidth(item, FLIP_STANDARD_DISHWASHER_WIDTH_IN);
      appendItemNote(item, "Dishwasher locked to the standard 24 in width.");
      pushNote(notes, "Dishwasher locked to the standard 24 in width.");
      continue;
    }
    appendNeedsInputReason(item, DISHWASHER_WIDTH_REASON);
    pushNote(notes, `${item.label}: ${DISHWASHER_WIDTH_REASON}`);
  }
}

function windowClearanceBounds(windowItem: FlipPreparedItem): { left: number; right: number } | null {
  if (!hasSize(windowItem)) return null;
  return {
    left: windowItem.leftIn - WINDOW_TRIM_CLEARANCE_IN,
    right: itemRight(windowItem) + WINDOW_TRIM_CLEARANCE_IN,
  };
}

function itemTooCloseToWindow(item: FlipPreparedItem, windowItem: FlipPreparedItem): boolean {
  if (!hasSize(item) || !hasSize(windowItem)) return false;
  const bounds = windowClearanceBounds(windowItem);
  if (!bounds) return false;
  const overlap = Math.max(0, Math.min(itemRight(item), bounds.right) - Math.max(item.leftIn, bounds.left));
  if (overlap < WINDOW_OVERLAP_MIN_IN) return false;
  return verticalOverlap(item, windowItem) >= WINDOW_OVERLAP_MIN_IN;
}

function keepUppersClearOfWindows(
  items: FlipPreparedItem[],
  notes: string[],
  wallLengthIn: number,
): void {
  const windows = windowItems(items);
  if (windows.length === 0) return;
  const minRemainIn = 9;
  for (const item of items) {
    if (!isUpperRowItem(item) || item.kind === "hood" || isLocked(item) || !hasSize(item)) continue;
    for (const windowItem of windows) {
      if (!hasSize(windowItem) || !itemTooCloseToWindow(item, windowItem)) continue;
      const cabinetLeft = item.leftIn;
      const cabinetRight = itemRight(item);
      const windowLeft = windowItem.leftIn;
      const windowRight = itemRight(windowItem);
      const clearLeft = windowLeft - WINDOW_TRIM_CLEARANCE_IN;
      const clearRight = windowRight + WINDOW_TRIM_CLEARANCE_IN;
      const leftRemain = Math.max(0, clearLeft - cabinetLeft);
      const rightRemain = Math.max(0, cabinetRight - clearRight);
      if (leftRemain >= minRemainIn && leftRemain >= rightRemain) {
        setWidth(item, leftRemain);
      } else if (rightRemain >= minRemainIn) {
        item.leftIn = roundInches(clearRight);
        setWidth(item, rightRemain);
      } else {
        const width = item.widthIn;
        const leftSlot = clearLeft - width;
        const rightSlot = clearRight;
        const preferLeft =
          leftSlot >= 0 &&
          (cabinetLeft + width / 2 <= (windowLeft + windowRight) / 2 || rightSlot + width > wallLengthIn);
        item.leftIn = roundInches(preferLeft ? Math.max(0, leftSlot) : Math.min(rightSlot, Math.max(0, wallLengthIn - width)));
      }
      appendItemNote(item, "Upper cabinet was kept clear of the detected window span.");
      appendItemNote(item, WINDOW_TRIM_CLEARANCE_NOTE);
      pushNote(notes, "An upper cabinet was kept clear of a detected window opening.");
      pushNote(notes, WINDOW_TRIM_CLEARANCE_NOTE);
      break;
    }
  }
}

function upperVerticalOverlap(a: FlipPreparedItem, b: FlipPreparedItem): boolean {
  if (
    typeof a.bottomIn !== "number" ||
    typeof a.heightIn !== "number" ||
    typeof b.bottomIn !== "number" ||
    typeof b.heightIn !== "number"
  ) {
    return true;
  }
  return verticalOverlap(a, b) > UPPER_OVERLAP_MIN_IN;
}

function spanHitsWindow(
  leftIn: number,
  widthIn: number,
  item: FlipPreparedItem,
  windows: readonly FlipPreparedItem[],
): boolean {
  return spanOverlapsWindow(leftIn, widthIn, item.bottomIn, item.heightIn, windows);
}

function placeUpperClearOfAnchor(
  mover: FlipPreparedItem,
  anchor: FlipPreparedItem,
  wallLengthIn: number,
  windows: readonly FlipPreparedItem[],
): boolean {
  if (!hasSize(mover) || !hasSize(anchor) || isLocked(mover)) return false;
  const overlap = overlapWidth(mover, anchor);
  if (overlap <= UPPER_OVERLAP_MIN_IN) return false;
  const moverCenter = mover.leftIn + mover.widthIn / 2;
  const anchorCenter = anchor.leftIn + anchor.widthIn / 2;
  const preferLeft = moverCenter <= anchorCenter;
  const leftWidth = roundInches(Math.max(0, anchor.leftIn - mover.leftIn));
  const rightLeft = roundInches(itemRight(anchor));
  const rightWidth = roundInches(Math.max(0, itemRight(mover) - rightLeft));

  const tryTrimLeft = (): boolean => {
    if (leftWidth < UPPER_TRIM_MIN_WIDTH_IN) return false;
    if (spanHitsWindow(mover.leftIn, leftWidth, mover, windows)) return false;
    setWidth(mover, leftWidth);
    return true;
  };
  const tryTrimRight = (): boolean => {
    if (rightWidth < UPPER_TRIM_MIN_WIDTH_IN) return false;
    if (rightLeft + rightWidth > wallLengthIn + 0.001) return false;
    if (spanHitsWindow(rightLeft, rightWidth, mover, windows)) return false;
    mover.leftIn = rightLeft;
    setWidth(mover, rightWidth);
    return true;
  };
  const tryShiftLeft = (): boolean => {
    const nextLeft = roundInches(anchor.leftIn - mover.widthIn);
    if (nextLeft < 0) return false;
    if (spanHitsWindow(nextLeft, mover.widthIn, mover, windows)) return false;
    mover.leftIn = nextLeft;
    return true;
  };
  const tryShiftRight = (): boolean => {
    const nextLeft = rightLeft;
    if (nextLeft + mover.widthIn > wallLengthIn + 0.001) return false;
    if (spanHitsWindow(nextLeft, mover.widthIn, mover, windows)) return false;
    mover.leftIn = nextLeft;
    return true;
  };

  if (preferLeft) {
    if (tryTrimLeft() || tryShiftLeft() || tryTrimRight() || tryShiftRight()) return true;
  } else if (tryTrimRight() || tryShiftRight() || tryTrimLeft() || tryShiftLeft()) {
    return true;
  }

  if (mover.widthIn > wallLengthIn) {
    mover.leftIn = 0;
    setWidth(mover, wallLengthIn);
    return true;
  }
  return false;
}

function deoverlapUpperRow(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  notes: string[],
): void {
  const windows = windowItems(items);
  const uppers = items.filter((item) => isUpperRowItem(item) && item.kind !== "hood");
  const bridges = uppers.filter((item) => isApplianceBridge(item, items));
  const movable = uppers
    .filter((item) => !bridges.includes(item) && !isLocked(item))
    .sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));

  let changed = false;
  for (const item of movable) {
    if (!hasSize(item)) continue;
    for (const bridge of bridges) {
      if (!hasSize(bridge) || !upperVerticalOverlap(item, bridge)) continue;
      if (placeUpperClearOfAnchor(item, bridge, wallLengthIn, windows)) {
        appendItemNote(item, UPPER_DEOVERLAP_NOTE);
        changed = true;
      }
    }
  }

  const ordered = movable.filter((item) => hasSize(item)).sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
  for (let index = 1; index < ordered.length; index += 1) {
    const left = ordered[index - 1]!;
    const right = ordered[index]!;
    if (!hasSize(left) || !hasSize(right) || !upperVerticalOverlap(left, right)) continue;
    if (overlapWidth(left, right) <= UPPER_OVERLAP_MIN_IN) continue;
    if (placeUpperClearOfAnchor(right, left, wallLengthIn, windows)) {
      appendItemNote(right, UPPER_DEOVERLAP_NOTE);
      changed = true;
    }
  }

  for (const item of uppers) {
    if (!hasSize(item) || isLocked(item)) continue;
    if (item.leftIn < 0) {
      item.leftIn = 0;
      changed = true;
    }
    if (itemRight(item) > wallLengthIn) {
      if (item.widthIn <= wallLengthIn) item.leftIn = roundInches(Math.max(0, wallLengthIn - item.widthIn));
      else {
        item.leftIn = 0;
        setWidth(item, wallLengthIn);
      }
      changed = true;
    }
  }

  if (changed) pushNote(notes, UPPER_DEOVERLAP_NOTE);
}

function matchingApplianceForUpper(
  upper: FlipPreparedItem,
  items: readonly FlipPreparedItem[],
): FlipPreparedItem | null {
  const text = itemText(upper);
  const preferFridge = /\bfridge|refrigerator\b/.test(text);
  const preferHood = /\bhood\b/.test(text);
  const preferMicrowave = /\bmicrowave|otr\b/.test(text);
  const candidates = items.filter((other) => {
    if (other === upper || !hasSize(other)) return false;
    if (preferFridge) return other.kind === "refrigerator";
    if (preferHood) return isHoodOrMicrowave(other) && other.kind !== "microwave";
    if (preferMicrowave) return other.kind === "microwave" || isHoodOrMicrowave(other);
    return other.kind === "refrigerator" || isHoodOrMicrowave(other);
  });
  let best: FlipPreparedItem | null = null;
  let bestOverlap = 0;
  for (const candidate of candidates) {
    const overlap = hasSize(upper) ? overlapWidth(upper, candidate) : 0;
    if (overlap > bestOverlap) {
      best = candidate;
      bestOverlap = overlap;
    }
  }
  if (best) return best;
  if (preferFridge) return items.find((item) => item.kind === "refrigerator" && hasSize(item)) ?? null;
  if (preferHood || preferMicrowave) {
    return items.find((item) => isHoodOrMicrowave(item) && hasSize(item)) ?? null;
  }
  return null;
}

function defaultUpperBottomIn(item: FlipPreparedItem): number {
  return /\bfridge|refrigerator\b/.test(itemText(item))
    ? DEFAULT_FRIDGE_BRIDGE_BOTTOM_IN
    : DEFAULT_UPPER_BOTTOM_IN;
}

function reclassifyAndLiftUpperCabinets(
  items: FlipPreparedItem[],
  wallHeightIn: number,
  notes: string[],
): void {
  const ceiling = Number.isFinite(wallHeightIn) && wallHeightIn > 0 ? wallHeightIn : 96;
  let changed = false;
  for (const item of items) {
    if (isLocked(item)) continue;
    const height = item.heightIn ?? 0;
    const labeledUpper = looksLikeUpperCabinetLabel(item) && height > 0 && height <= 36;
    const floorStandingBase =
      item.kind === "base_cabinet" && (item.bottomIn ?? 0) < 12 && height >= 30;
    if (
      labeledUpper &&
      !floorStandingBase &&
      (item.kind === "tall_cabinet" || item.kind === "base_cabinet" || item.kind === "unknown")
    ) {
      item.kind = "wall_cabinet";
      changed = true;
    }
    if (item.kind !== "wall_cabinet" && !labeledUpper) continue;
    if (item.kind !== "wall_cabinet") continue;
    const bottom = item.bottomIn ?? 0;
    if (bottom >= UPPER_FLOOR_LIFT_BOTTOM_IN) continue;
    if (isCounterStandingUpper(item, items)) {
      const top = bottom + height;
      item.bottomIn = COUNTER_STANDING_BOTTOM_IN;
      item.heightIn = roundInches(Math.max(12, Math.min(top, ceiling) - COUNTER_STANDING_BOTTOM_IN));
      pushNote(notes, COUNTER_STANDING_NOTE);
      continue;
    }
    const appliance = matchingApplianceForUpper(item, items);
    const target =
      appliance && typeof appliance.bottomIn === "number" && typeof appliance.heightIn === "number"
        ? roundInches(itemTop(appliance))
        : defaultUpperBottomIn(item);
    item.bottomIn = roundInches(target);
    if (item.bottomIn < UPPER_FLOOR_LIFT_BOTTOM_IN) {
      item.bottomIn = defaultUpperBottomIn(item);
    }
    const liveHeight = typeof item.heightIn === "number" ? item.heightIn : 0;
    if (item.bottomIn + liveHeight > ceiling) {
      item.heightIn = roundInches(Math.max(0.125, ceiling - item.bottomIn));
    }
    appendItemNote(item, UPPER_RECLASS_NOTE);
    changed = true;
  }
  if (changed) pushNote(notes, UPPER_RECLASS_NOTE);
}

function clearMicrowaveUpperOverlap(
  items: FlipPreparedItem[],
  wallHeightIn: number,
  notes: string[],
): void {
  const ceiling = Number.isFinite(wallHeightIn) && wallHeightIn > 0 ? wallHeightIn : 96;
  const appliances = items.filter(
    (item) =>
      isHoodOrMicrowave(item) &&
      hasSize(item) &&
      typeof item.bottomIn === "number" &&
      typeof item.heightIn === "number",
  );
  if (appliances.length === 0) return;
  let changed = false;
  for (const appliance of appliances) {
    const applianceTop = roundInches((appliance.bottomIn ?? 0) + (appliance.heightIn ?? 0));
    for (const upper of items) {
      if (!isUpperRowItem(upper) || upper.kind === "hood" || isLocked(upper) || !hasSize(upper)) continue;
      if (!isOverApplianceBridgeLabel(upper) && !isApplianceBridge(upper, items)) continue;
      if (overlapWidth(upper, appliance) <= UPPER_OVERLAP_MIN_IN) continue;
      const bottom = typeof upper.bottomIn === "number" ? upper.bottomIn : 0;
      if (bottom + 0.001 >= applianceTop) continue;
      upper.bottomIn = applianceTop;
      const height = typeof upper.heightIn === "number" ? upper.heightIn : 0;
      if (upper.bottomIn + height > ceiling) {
        upper.heightIn = roundInches(Math.max(0.125, ceiling - upper.bottomIn));
      }
      appendItemNote(upper, MICROWAVE_CLEARANCE_NOTE);
      changed = true;
    }
  }
  if (changed) pushNote(notes, MICROWAVE_CLEARANCE_NOTE);
}

function overlapsNeighbor(
  item: FlipPreparedItem,
  items: readonly FlipPreparedItem[],
  leftIn: number,
): boolean {
  if (!hasSize(item)) return false;
  const right = leftIn + item.widthIn;
  return items.some((other) => {
    if (other === item || !hasSize(other)) return false;
    if (flipItemDepthPlane(other.kind) !== flipItemDepthPlane(item.kind)) return false;
    if (other.kind === "window" || other.kind === "sink" || item.kind === "sink") return false;
    const overlap = Math.max(0, Math.min(right, itemRight(other)) - Math.max(leftIn, other.leftIn));
    return overlap > 0.25;
  });
}

function clampItemsToWallBounds(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  notes: string[],
): void {
  const sized = items
    .filter((item) => hasSize(item) && item.kind !== "window" && item.kind !== "door_opening")
    .sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
  for (const item of sized) {
    if (!hasSize(item) || isLocked(item)) continue;
    const originalLeft = item.leftIn;
    let nextLeft = originalLeft;
    if (nextLeft < 0) nextLeft = 0;
    if (item.widthIn <= wallLengthIn && nextLeft + item.widthIn > wallLengthIn) {
      nextLeft = Math.max(0, wallLengthIn - item.widthIn);
    } else if (item.widthIn > wallLengthIn) {
      nextLeft = 0;
    }
    if (Math.abs(nextLeft - originalLeft) < 0.001) continue;
    if (overlapsNeighbor(item, items, nextLeft) && !overlapsNeighbor(item, items, originalLeft)) {
      const packedFromRight = Math.max(0, wallLengthIn - item.widthIn);
      if (!overlapsNeighbor(item, items, packedFromRight)) {
        nextLeft = packedFromRight;
      }
    }
    item.leftIn = roundInches(nextLeft);
    appendItemNote(item, WALL_BOUNDS_SHIFT_NOTE);
    pushNote(
      notes,
      `${item.label} was shifted to stay inside the ${roundInches(wallLengthIn)} in wall bounds.`,
    );
  }
}

function clampBaseRowItemToWall(item: FlipPreparedItem, wallLengthIn: number): void {
  if (!hasSize(item) || isLocked(item)) return;
  if (item.widthIn > wallLengthIn) {
    item.leftIn = 0;
    if (!isProtectedStandardWidth(item)) setWidth(item, wallLengthIn);
    return;
  }
  if (item.leftIn < 0) item.leftIn = 0;
  if (itemRight(item) > wallLengthIn) {
    const remain = roundInches(Math.max(0.125, wallLengthIn - item.leftIn));
    if (remain < item.widthIn) {
      if (isProtectedStandardWidth(item) && item.widthIn <= wallLengthIn) {
        item.leftIn = roundInches(Math.max(0, wallLengthIn - item.widthIn));
      } else if (!isProtectedStandardWidth(item)) {
        setWidth(item, remain);
      }
    }
  }
}

function deoverlapBaseRow(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  notes: string[],
): void {
  const row = items
    .filter((item) => isBaseRowPackItem(item, items))
    .sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0) || (a.widthIn ?? 0) - (b.widthIn ?? 0));
  if (row.length === 0) return;

  let changed = false;
  for (const item of row) clampBaseRowItemToWall(item, wallLengthIn);

  let cursor = 0;
  for (const item of row) {
    if (!hasSize(item)) continue;
    if (isLocked(item)) {
      cursor = Math.max(cursor, itemRight(item));
      continue;
    }
    if (item.leftIn + 0.001 < cursor) {
      item.leftIn = roundInches(cursor);
      appendItemNote(item, BASE_DEOVERLAP_NOTE);
      changed = true;
    }
    cursor = Math.max(cursor, itemRight(item));
  }

  const last = [...row].reverse().find((item) => hasSize(item));
  if (last && hasSize(last) && itemRight(last) > wallLengthIn + 0.001) {
    const overflow = itemRight(last) - wallLengthIn;
    const first = row.find((item) => hasSize(item));
    const slack = first && hasSize(first) ? Math.max(0, first.leftIn) : 0;
    if (slack + 0.001 >= overflow) {
      for (const item of row) {
        if (!hasSize(item) || isLocked(item)) continue;
        item.leftIn = roundInches(Math.max(0, item.leftIn - overflow));
      }
      changed = true;
    } else {
      shrinkThinPieces(row, overflow - slack);
      let packCursor = 0;
      for (const item of row) {
        if (!hasSize(item)) continue;
        if (isLocked(item)) {
          packCursor = Math.max(packCursor, itemRight(item));
          continue;
        }
        item.leftIn = roundInches(packCursor);
        packCursor += item.widthIn;
        clampBaseRowItemToWall(item, wallLengthIn);
      }
      changed = true;
    }
  }

  for (let index = 1; index < row.length; index += 1) {
    const left = row[index - 1]!;
    const right = row[index]!;
    if (!hasSize(left) || !hasSize(right) || isLocked(right)) continue;
    const overlap = overlapWidth(left, right);
    if (overlap <= BASE_ROW_OVERLAP_MIN_IN) continue;
    right.leftIn = roundInches(itemRight(left));
    if (itemRight(right) > wallLengthIn + 0.001) {
      const remain = roundInches(Math.max(0.125, wallLengthIn - right.leftIn));
      setWidth(right, remain);
    }
    appendItemNote(right, BASE_DEOVERLAP_NOTE);
    changed = true;
  }

  for (const item of row) clampBaseRowItemToWall(item, wallLengthIn);
  if (changed) pushNote(notes, BASE_DEOVERLAP_NOTE);
}

function isFillerLike(item: FlipPreparedItem): boolean {
  return item.kind === "base_filler" || item.kind === "wall_filler" || item.kind === "end_panel";
}

function isDroppableBaseCabinet(item: FlipPreparedItem): boolean {
  if (isFillerLike(item) || item.kind === "wall_cabinet") return false;
  if (item.kind === "base_cabinet" || item.kind === "tall_cabinet") return true;
  return /\b(drawer|drawer[- ]bank|base cabinet)\b/.test(itemText(item));
}

function clampEveryItemToWall(items: FlipPreparedItem[], wallLengthIn: number): void {
  for (const item of items) {
    if (!hasSize(item) || isLocked(item) || item.kind === "window" || item.kind === "door_opening") continue;
    if (item.leftIn < 0) item.leftIn = 0;
    if (item.widthIn > wallLengthIn) {
      item.leftIn = 0;
      if (!isProtectedStandardWidth(item)) setWidth(item, wallLengthIn);
      continue;
    }
    if (itemRight(item) > wallLengthIn) {
      const remain = roundInches(Math.max(0, wallLengthIn - Math.max(0, item.leftIn)));
      if (remain <= BASE_EDGE_SLIVER_MAX_IN && !isProtectedStandardWidth(item)) {
        item.widthIn = remain;
        continue;
      }
      if (item.leftIn + item.widthIn > wallLengthIn) {
        item.leftIn = roundInches(Math.max(0, wallLengthIn - item.widthIn));
      }
      if (itemRight(item) > wallLengthIn && !isProtectedStandardWidth(item)) {
        setWidth(item, Math.max(0.125, wallLengthIn - item.leftIn));
      }
    }
  }
}

function dropBaseRowSlivers(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  notes: string[],
): FlipPreparedItem[] {
  clampEveryItemToWall(items, wallLengthIn);
  const drop = new Set<FlipPreparedItem>();
  for (const item of items) {
    if (isLocked(item) || item.kind === "window" || item.kind === "door_opening") continue;
    if (!hasSize(item)) {
      const width = typeof item.widthIn === "number" && Number.isFinite(item.widthIn) ? item.widthIn : null;
      if (width != null && width <= BASE_EDGE_SLIVER_MAX_IN && !isFillerLike(item) && typeof item.leftIn === "number") {
        drop.add(item);
      }
      continue;
    }
    const width = item.widthIn;
    const left = item.leftIn;
    const overflow = left + width - wallLengthIn;
    const pinnedAtEdge = left <= 0.001 || left + width >= wallLengthIn - 0.001 || left >= wallLengthIn - 0.001;
    if (
      !isFillerLike(item) &&
      width <= BASE_EDGE_SLIVER_MAX_IN &&
      (pinnedAtEdge || overflow > 0.001 || left >= wallLengthIn - 0.001 || width <= 0)
    ) {
      drop.add(item);
      continue;
    }
    if (isDroppableBaseCabinet(item) && width < BASE_SLIVER_MIN_WIDTH_IN) {
      drop.add(item);
    }
  }
  const kept = items.filter((item) => !drop.has(item));
  for (const item of kept) {
    if (!hasSize(item) || isLocked(item) || item.kind === "window" || item.kind === "door_opening") continue;
    if (item.leftIn < 0) item.leftIn = 0;
    if (itemRight(item) > wallLengthIn + 0.001) {
      if (item.widthIn <= wallLengthIn) {
        item.leftIn = roundInches(Math.max(0, wallLengthIn - item.widthIn));
      } else if (!isProtectedStandardWidth(item)) {
        item.leftIn = 0;
        setWidth(item, wallLengthIn);
      } else {
        item.leftIn = 0;
      }
    }
  }
  if (drop.size > 0) pushNote(notes, BASE_SLIVER_NOTE);
  return kept;
}

function tryShiftUpperBesideBarrier(
  upper: FlipPreparedItem,
  barrier: FlipPreparedItem,
  wallLengthIn: number,
): boolean {
  if (!hasSize(upper) || !hasSize(barrier) || isLocked(upper)) return false;
  const width = upper.widthIn;
  const leftSlot = roundInches(barrier.leftIn - width);
  const rightSlot = roundInches(itemRight(barrier));
  const preferLeft = upper.leftIn + width / 2 <= barrier.leftIn + barrier.widthIn / 2;
  const tryLeft = (): boolean => {
    if (leftSlot < -0.001) return false;
    upper.leftIn = roundInches(Math.max(0, leftSlot));
    return overlapWidth(upper, barrier) <= UPPER_FINAL_OVERLAP_IN;
  };
  const tryRight = (): boolean => {
    if (rightSlot + width > wallLengthIn + 0.001) return false;
    upper.leftIn = rightSlot;
    return overlapWidth(upper, barrier) <= UPPER_FINAL_OVERLAP_IN;
  };
  return preferLeft ? tryLeft() || tryRight() : tryRight() || tryLeft();
}

function trimUppersAgainstTallBarriers(
  items: FlipPreparedItem[],
  notes: string[],
  wallLengthIn: number,
): FlipPreparedItem[] {
  const barriers = items.filter((item) => isUpperHorizontalBarrier(item));
  if (barriers.length === 0) return items;
  const drop = new Set<FlipPreparedItem>();
  let changed = false;
  let hoodChanged = false;

  for (const upper of items) {
    if (!isStandardWallCabinet(upper) || isLocked(upper) || !hasSize(upper)) continue;
    if (drop.has(upper)) continue;
    for (const barrier of barriers) {
      if (!hasSize(barrier) || !hasSize(upper) || barrier === upper) continue;
      if (overlapWidth(upper, barrier) <= UPPER_FINAL_OVERLAP_IN) continue;
      if (isTrueBridgeAboveTall(upper, barrier)) continue;
      if ((upper.bottomIn ?? 0) + 0.001 >= itemTop(barrier)) continue;

      const hoodBarrier = isHoodOrMicrowave(barrier);
      const leftRemain = roundInches(Math.max(0, barrier.leftIn - upper.leftIn));
      const rightLeft = roundInches(itemRight(barrier));
      const rightRemain = roundInches(Math.max(0, itemRight(upper) - rightLeft));
      let resolved = false;
      if (leftRemain >= UPPER_SLIVER_MIN_WIDTH_IN && leftRemain >= rightRemain) {
        setWidth(upper, leftRemain);
        resolved = true;
      } else if (rightRemain >= UPPER_SLIVER_MIN_WIDTH_IN) {
        upper.leftIn = rightLeft;
        setWidth(upper, rightRemain);
        resolved = true;
      } else if (leftRemain >= UPPER_SLIVER_MIN_WIDTH_IN) {
        setWidth(upper, leftRemain);
        resolved = true;
      } else if (hoodBarrier && tryShiftUpperBesideBarrier(upper, barrier, wallLengthIn)) {
        resolved = true;
      } else {
        drop.add(upper);
        resolved = true;
      }
      if (!resolved) continue;
      appendItemNote(upper, hoodBarrier ? HOOD_BARRIER_NOTE : TALL_BARRIER_NOTE);
      changed = true;
      if (hoodBarrier) hoodChanged = true;
    }
  }

  if (changed) {
    pushNote(notes, TALL_BARRIER_NOTE);
    if (hoodChanged) pushNote(notes, HOOD_BARRIER_NOTE);
  }
  if (drop.size === 0) return items;
  pushNote(notes, "An upper sliver narrower than 6 in beside a tall appliance was dropped.");
  return items.filter((item) => !drop.has(item));
}

function enforceUpperZeroOverlap(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  notes: string[],
): void {
  const windows = windowItems(items);
  const uppers = items
    .filter((item) => isUpperRowItem(item) && item.kind !== "hood" && hasSize(item))
    .sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
  let changed = false;
  for (let index = 0; index < uppers.length; index += 1) {
    const left = uppers[index]!;
    if (!hasSize(left)) continue;
    for (let next = index + 1; next < uppers.length; next += 1) {
      const right = uppers[next]!;
      if (!hasSize(right) || !upperVerticalOverlap(left, right)) continue;
      if (overlapWidth(left, right) <= UPPER_FINAL_OVERLAP_IN) continue;
      const mover = isLocked(right) ? left : right;
      const anchor = mover === right ? left : right;
      if (placeUpperClearOfAnchor(mover, anchor, wallLengthIn, windows)) {
        appendItemNote(mover, UPPER_DEOVERLAP_NOTE);
        changed = true;
        continue;
      }
      if (isLocked(mover) || !hasSize(mover) || !hasSize(anchor)) continue;
      if (mover.leftIn >= anchor.leftIn) {
        const nextLeft = roundInches(itemRight(anchor));
        const remain = roundInches(Math.max(0, Math.min(wallLengthIn, itemRight(mover)) - nextLeft));
        if (remain >= UPPER_SLIVER_MIN_WIDTH_IN) {
          mover.leftIn = nextLeft;
          setWidth(mover, remain);
          appendItemNote(mover, UPPER_DEOVERLAP_NOTE);
          changed = true;
        } else {
          const leftRemain = roundInches(Math.max(0, anchor.leftIn - mover.leftIn));
          if (leftRemain >= UPPER_SLIVER_MIN_WIDTH_IN) {
            setWidth(mover, leftRemain);
            appendItemNote(mover, UPPER_DEOVERLAP_NOTE);
            changed = true;
          }
        }
      } else {
        const remain = roundInches(Math.max(0, anchor.leftIn - mover.leftIn));
        if (remain >= UPPER_SLIVER_MIN_WIDTH_IN) {
          setWidth(mover, remain);
          appendItemNote(mover, UPPER_DEOVERLAP_NOTE);
          changed = true;
        }
      }
    }
  }
  if (changed) pushNote(notes, UPPER_DEOVERLAP_NOTE);
}

function neighborSlotWidth(
  item: FlipPreparedItem,
  items: readonly FlipPreparedItem[],
  wallLengthIn: number,
): number | null {
  if (!hasSize(item)) return null;
  const blockers = items.filter((other) => {
    if (other === item || !hasSize(other)) return false;
    return isBaseRowPackItem(other, items) || other.kind === "wall_cabinet";
  });
  let leftBound = 0;
  let rightBound = wallLengthIn;
  for (const other of blockers) {
    if (!hasSize(other) || !hasSize(item)) continue;
    if (itemRight(other) <= item.leftIn + 1) leftBound = Math.max(leftBound, itemRight(other));
    if (other.leftIn >= itemRight(item) - 1) rightBound = Math.min(rightBound, other.leftIn);
  }
  const slot = roundInches(Math.max(0, rightBound - leftBound));
  return slot > 0 ? slot : null;
}

function maybeSnapOverexpandedAppliance(
  item: FlipPreparedItem,
  items: readonly FlipPreparedItem[],
  wallLengthIn: number,
  saneMin: number,
  saneMax: number,
  preferred: number,
): void {
  if (!hasSize(item) || isLocked(item)) return;
  if (touchesWallEdge(item, wallLengthIn)) return;
  const live = item.widthIn;
  if (live <= saneMax) return;
  const slot = neighborSlotWidth(item, items, wallLengthIn);
  const target =
    slot != null && slot >= saneMin && slot <= saneMax
      ? slot
      : preferred >= saneMin && preferred <= saneMax
        ? preferred
        : null;
  if (target == null) return;
  if (typeof item.aiWidthIn !== "number" || !Number.isFinite(item.aiWidthIn)) {
    item.aiWidthIn = live;
  }
  const center = item.leftIn + live / 2;
  setWidth(item, target);
  item.leftIn = roundInches(Math.max(0, Math.min(wallLengthIn - target, center - target / 2)));
}

function flagApplianceWidthSanity(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  notes: string[],
): void {
  for (const item of items) {
    if (isLocked(item) || !hasSize(item)) continue;
    if (item.kind === "refrigerator") {
      maybeSnapOverexpandedAppliance(
        item,
        items,
        wallLengthIn,
        FRIDGE_SANE_MIN_IN,
        FRIDGE_SANE_MAX_IN,
        36,
      );
      const detected = detectedWidthIn(item) ?? item.widthIn;
      if (detected < FRIDGE_SANE_MIN_IN || detected > FRIDGE_SANE_MAX_IN || item.widthIn < FRIDGE_SANE_MIN_IN || item.widthIn > FRIDGE_SANE_MAX_IN) {
        appendNeedsInputReason(item, FRIDGE_WIDTH_REASON);
        pushNote(notes, `${item.label}: ${FRIDGE_WIDTH_REASON}`);
      }
      continue;
    }
    if (item.kind === "microwave") {
      maybeSnapOverexpandedAppliance(
        item,
        items,
        wallLengthIn,
        MICROWAVE_SANE_MIN_IN,
        MICROWAVE_SANE_MAX_IN,
        30,
      );
      const detected = detectedWidthIn(item) ?? item.widthIn;
      const tooNarrow = (width: number) => width < MICROWAVE_SANE_MIN_IN - MICROWAVE_WIDTH_TOLERANCE_IN;
      const tooWide = (width: number) => width > MICROWAVE_SANE_MAX_IN + MICROWAVE_WIDTH_TOLERANCE_IN;
      if (tooNarrow(detected) || tooWide(detected) || tooNarrow(item.widthIn) || tooWide(item.widthIn)) {
        appendNeedsInputReason(item, MICROWAVE_WIDTH_REASON);
        pushNote(notes, `${item.label}: ${MICROWAVE_WIDTH_REASON}`);
      }
    }
  }
}

function flagEdgeCroppedAppliances(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  notes: string[],
): void {
  for (const item of items) {
    if (isLocked(item) || !hasSize(item)) continue;
    const minWidth = applianceMinWidthIn(item.kind);
    if (minWidth == null) continue;
    const liveWidth = item.widthIn;
    const detected = detectedWidthIn(item) ?? liveWidth;
    if (liveWidth >= minWidth) continue;
    if (detected >= minWidth && liveWidth >= minWidth) continue;
    if (!touchesWallEdge(item, wallLengthIn)) continue;
    appendNeedsInputReason(item, EDGE_CROPPED_APPLIANCE_REASON);
    pushNote(notes, `${item.label}: ${EDGE_CROPPED_APPLIANCE_REASON}`);
  }
}

function isOpeningKind(kind: FlipPreparedItem["kind"]): boolean {
  return kind === "door_opening" || kind === "window";
}

function isCabinetLikeKind(kind: FlipPreparedItem["kind"], label = ""): boolean {
  if (
    kind === "base_cabinet" ||
    kind === "wall_cabinet" ||
    kind === "tall_cabinet" ||
    kind === "base_filler" ||
    kind === "wall_filler" ||
    kind === "end_panel"
  ) {
    return true;
  }
  return /\b(sink[- ]base|vanity[- ]base)\b/i.test(label);
}

function isCabinetOrAppliance(item: FlipPreparedItem): boolean {
  if (isCabinetLikeKind(item.kind, item.label)) return true;
  return (
    item.kind === "range" ||
    item.kind === "refrigerator" ||
    item.kind === "dishwasher" ||
    item.kind === "hood" ||
    item.kind === "microwave" ||
    item.kind === "sink"
  );
}

function openingAiLeft(item: FlipPreparedItem): number {
  if (typeof item.aiLeftIn === "number" && Number.isFinite(item.aiLeftIn)) return item.aiLeftIn;
  return typeof item.leftIn === "number" && Number.isFinite(item.leftIn) ? item.leftIn : 0;
}

function openingAiWidth(item: FlipPreparedItem): number {
  if (typeof item.aiWidthIn === "number" && Number.isFinite(item.aiWidthIn) && item.aiWidthIn > 0) {
    return item.aiWidthIn;
  }
  return typeof item.widthIn === "number" && Number.isFinite(item.widthIn) ? item.widthIn : 0;
}

function bboxAtPhotoEdge(bbox: FlipPreparedItem["bbox"], edge: "left" | "right"): boolean {
  if (!bbox || bbox.length !== 4) return false;
  const [x, , width] = bbox;
  if (![x, width].every((value) => Number.isFinite(value))) return false;
  if (width >= PARTIAL_EDGE_BBOX_WIDTH) return false;
  if (edge === "right") return x + width >= 0.98 || x >= 0.88;
  return x <= 0.02;
}

function spanOverlapsItem(
  leftIn: number,
  widthIn: number,
  other: FlipPreparedItem,
): boolean {
  if (!hasSize(other)) return false;
  const overlap = Math.max(0, Math.min(leftIn + widthIn, itemRight(other)) - Math.max(leftIn, other.leftIn));
  return overlap > DOOR_OVERLAP_MIN_IN;
}

function clampedOpeningLeft(item: FlipPreparedItem, wallLengthIn: number): number {
  if (!hasSize(item)) return 0;
  if (item.widthIn > wallLengthIn) return 0;
  if (item.leftIn < 0) return 0;
  if (itemRight(item) > wallLengthIn) return Math.max(0, wallLengthIn - item.widthIn);
  return item.leftIn;
}

function openingClampWouldOverlapOccupants(
  item: FlipPreparedItem,
  items: readonly FlipPreparedItem[],
  wallLengthIn: number,
): boolean {
  if (!hasSize(item)) return false;
  const nextLeft = clampedOpeningLeft(item, wallLengthIn);
  const nextWidth = item.widthIn > wallLengthIn ? wallLengthIn : item.widthIn;
  if (Math.abs(nextLeft - item.leftIn) < 0.001 && itemRight(item) <= wallLengthIn + 0.001 && item.leftIn >= -0.001) {
    return false;
  }
  return items.some((other) => {
    if (other === item || !hasSize(other) || !isCabinetOrAppliance(other)) return false;
    return spanOverlapsItem(nextLeft, nextWidth, other);
  });
}

function isPartialRightEdgeOpening(item: FlipPreparedItem, wallLengthIn: number): boolean {
  const aiLeft = openingAiLeft(item);
  const aiWidth = openingAiWidth(item);
  const overflows = aiLeft + aiWidth > wallLengthIn + 0.001 || (hasSize(item) && itemRight(item) > wallLengthIn + 0.001);
  if (aiLeft >= wallLengthIn - PARTIAL_EDGE_OPENING_IN) return true;
  return overflows && bboxAtPhotoEdge(item.bbox, "right");
}

function isPartialLeftEdgeOpening(item: FlipPreparedItem): boolean {
  const aiLeft = openingAiLeft(item);
  if (aiLeft < 0) return true;
  return hasSize(item) && item.leftIn < 0;
}

/**
 * Keep genuine in-wall openings, but drop a partial edge doorway/window when
 * clamping it inward would land on detected cabinets or appliances.
 */
export function resolveFlipOpeningsOnWall(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  notes: string[],
): FlipPreparedItem[] {
  const drop = new Set<FlipPreparedItem>();
  for (const item of items) {
    if (!isOpeningKind(item.kind) || isLocked(item) || !hasSize(item)) continue;
    const partialRight = isPartialRightEdgeOpening(item, wallLengthIn);
    const partialLeft = isPartialLeftEdgeOpening(item);
    if ((partialRight || partialLeft) && openingClampWouldOverlapOccupants(item, items, wallLengthIn)) {
      drop.add(item);
      continue;
    }
    if (item.widthIn > wallLengthIn) {
      item.leftIn = 0;
      setWidth(item, wallLengthIn);
      continue;
    }
    if (item.leftIn < 0) item.leftIn = 0;
    if (itemRight(item) > wallLengthIn + 0.001) {
      item.leftIn = roundInches(Math.max(0, wallLengthIn - item.widthIn));
    }
  }
  if (drop.size === 0) return items;
  pushNote(notes, PARTIAL_EDGE_OPENING_NOTE);
  return items.filter((item) => !drop.has(item));
}

function sameLayerCollision(
  mover: FlipPreparedItem,
  items: readonly FlipPreparedItem[],
  leftIn: number,
): boolean {
  if (!hasSize(mover)) return false;
  const right = leftIn + mover.widthIn;
  return items.some((other) => {
    if (other === mover || !hasSize(other) || isOpeningKind(other.kind) || other.kind === "sink") return false;
    if (flipItemDepthPlane(other.kind) !== flipItemDepthPlane(mover.kind) && other.kind !== "tall_cabinet" && mover.kind !== "tall_cabinet") {
      return false;
    }
    const overlap = Math.max(0, Math.min(right, itemRight(other)) - Math.max(leftIn, other.leftIn));
    return overlap > DOOR_OVERLAP_MIN_IN;
  });
}

function tryShiftCabinetClearOfDoor(
  cabinet: FlipPreparedItem,
  door: FlipPreparedItem,
  items: readonly FlipPreparedItem[],
  wallLengthIn: number,
): boolean {
  if (!hasSize(cabinet) || !hasSize(door) || isLocked(cabinet)) return false;
  const width = cabinet.widthIn;
  const leftSlot = roundInches(door.leftIn - width);
  const rightSlot = roundInches(itemRight(door));
  const preferLeft = cabinet.leftIn + width / 2 <= door.leftIn + door.widthIn / 2;
  const tryLeft = (): boolean => {
    if (leftSlot < -0.001) return false;
    if (sameLayerCollision(cabinet, items, leftSlot)) return false;
    cabinet.leftIn = roundInches(Math.max(0, leftSlot));
    return true;
  };
  const tryRight = (): boolean => {
    if (rightSlot + width > wallLengthIn + 0.001) return false;
    if (sameLayerCollision(cabinet, items, rightSlot)) return false;
    cabinet.leftIn = rightSlot;
    return true;
  };
  return preferLeft ? tryLeft() || tryRight() : tryRight() || tryLeft();
}

/**
 * Hard rule: no cabinet may occupy a genuine in-wall door opening.
 * Shift the cabinet clear when a free slot exists; otherwise drop it.
 */
export function keepCabinetsClearOfDoorOpenings(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  notes: string[],
): FlipPreparedItem[] {
  const doors = items.filter(
    (item) =>
      item.kind === "door_opening" &&
      hasSize(item) &&
      item.leftIn >= -0.001 &&
      itemRight(item) <= wallLengthIn + 0.001,
  );
  if (doors.length === 0) return items;
  const drop = new Set<FlipPreparedItem>();
  let changed = false;
  for (const door of doors) {
    if (!hasSize(door)) continue;
    for (const cabinet of items) {
      if (drop.has(cabinet) || !isCabinetLikeKind(cabinet.kind, cabinet.label) || !hasSize(cabinet)) continue;
      if (!spanOverlapsItem(cabinet.leftIn, cabinet.widthIn, door)) continue;
      const overlap = overlapWidth(cabinet, door);
      const center = cabinet.leftIn + cabinet.widthIn / 2;
      const majorityInDoor =
        overlap >= cabinet.widthIn * 0.5 || (center >= door.leftIn && center <= itemRight(door));
      if (majorityInDoor && !isLocked(cabinet)) {
        drop.add(cabinet);
        changed = true;
        continue;
      }
      if (tryShiftCabinetClearOfDoor(cabinet, door, items, wallLengthIn)) {
        appendItemNote(cabinet, DOOR_CABINET_CLEAR_NOTE);
        changed = true;
        continue;
      }
      if (isLocked(cabinet)) {
        cabinet.needsInput = true;
        appendNeedsInputReason(cabinet, DOOR_CABINET_CLEAR_NOTE);
        changed = true;
        continue;
      }
      const leftRemain = roundInches(Math.max(0, door.leftIn - cabinet.leftIn));
      const rightRemain = roundInches(Math.max(0, itemRight(cabinet) - itemRight(door)));
      if (leftRemain >= DOOR_SHIFT_MIN_REMAIN_IN && leftRemain >= rightRemain) {
        setWidth(cabinet, leftRemain);
        appendItemNote(cabinet, DOOR_CABINET_CLEAR_NOTE);
        changed = true;
        continue;
      }
      if (rightRemain >= DOOR_SHIFT_MIN_REMAIN_IN) {
        cabinet.leftIn = roundInches(itemRight(door));
        setWidth(cabinet, rightRemain);
        appendItemNote(cabinet, DOOR_CABINET_CLEAR_NOTE);
        changed = true;
        continue;
      }
      drop.add(cabinet);
      changed = true;
    }
  }
  if (!changed) return items;
  pushNote(notes, DOOR_CABINET_CLEAR_NOTE);
  return items.filter((item) => !drop.has(item));
}

function baseRunRequiredLengthIn(items: readonly FlipPreparedItem[]): number {
  return items.reduce((sum, item) => {
    if (!hasSize(item) || !isBaseRowPackItem(item, items)) return sum;
    return sum + item.widthIn;
  }, 0);
}

function maxItemRightIn(items: readonly FlipPreparedItem[]): number {
  return items.reduce((max, item) => {
    if (!hasSize(item) || item.kind === "window" || item.kind === "door_opening") return max;
    return Math.max(max, itemRight(item));
  }, 0);
}

function maxAiItemRightIn(items: readonly FlipPreparedItem[]): number {
  return items.reduce((max, item) => {
    if (item.kind === "window" || item.kind === "door_opening") return max;
    const left = typeof item.aiLeftIn === "number" ? item.aiLeftIn : item.leftIn;
    const width = typeof item.aiWidthIn === "number" ? item.aiWidthIn : item.widthIn;
    if (typeof left !== "number" || typeof width !== "number") return max;
    return Math.max(max, left + width);
  }, 0);
}

function expandPhotoEstimatedWallLength(
  items: readonly FlipPreparedItem[],
  wallLengthIn: number,
  tapeConfirmed: boolean,
  notes: string[],
): number {
  if (tapeConfirmed) return wallLengthIn;
  const needed = Math.max(
    wallLengthIn,
    maxItemRightIn(items),
    baseRunRequiredLengthIn(items),
    maxAiItemRightIn(items),
  );
  const expanded = Math.min(MAX_FLIP_CALIBRATED_WALL_LENGTH_IN, roundInches(needed));
  if (expanded > wallLengthIn + 0.05) {
    pushNote(notes, PHOTO_WALL_EXPAND_NOTE);
    return expanded;
  }
  return wallLengthIn;
}

const L_CORNER_START_TOLERANCE_IN = 2;
const L_CORNER_GAP_MIN_IN = 18;
const L_CORNER_GAP_MAX_IN = 30;
const L_CORNER_VISIBLE_RUN_MIN_IN = 96;
const L_CORNER_VISIBLE_RUN_MAX_IN = 128;
const L_CORNER_FULL_WALL_MIN_IN = 132;
const L_CORNER_CABINET_WIDTH_TOLERANCE_IN = 3;
const L_CORNER_RETURN_NOTE =
  "Included the 24 in perpendicular base-cabinet return at the inside 90° corner so the wall is measured inside-corner-to-end.";

function leftmostBaseRowItem(items: readonly FlipPreparedItem[]): FlipPreparedItem | null {
  let best: FlipPreparedItem | null = null;
  for (const item of items) {
    if (!hasSize(item) || !isBaseRowPackItem(item, items)) continue;
    if (!best || !hasSize(best) || item.leftIn < best.leftIn) best = item;
  }
  return best;
}

function occupiesInsideCornerFootprint(items: readonly FlipPreparedItem[]): boolean {
  const first = leftmostBaseRowItem(items);
  if (!first || !hasSize(first) || first.leftIn > L_CORNER_START_TOLERANCE_IN) return false;
  if (first.kind !== "base_cabinet" && first.kind !== "tall_cabinet") return false;
  return (
    Math.abs(first.widthIn - 24) <= L_CORNER_CABINET_WIDTH_TOLERANCE_IN ||
    Math.abs(first.widthIn - 36) <= L_CORNER_CABINET_WIDTH_TOLERANCE_IN
  );
}

function shiftPreparedItems(items: FlipPreparedItem[], deltaIn: number): void {
  for (const item of items) {
    if (typeof item.leftIn === "number" && Number.isFinite(item.leftIn)) {
      item.leftIn = roundInches(item.leftIn + deltaIn);
    }
    if (typeof item.aiLeftIn === "number" && Number.isFinite(item.aiLeftIn)) {
      item.aiLeftIn = roundInches(item.aiLeftIn + deltaIn);
    }
  }
}

/**
 * On an L-corner photo the visible face-to-end run often omits the 24 in
 * perpendicular base depth. Add that return unless a 24/36 in corner cabinet
 * already occupies the inside-corner footprint.
 */
function applyFlipLCornerReturnDepth(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  tapeConfirmed: boolean,
  insideCorner90: boolean,
  notes: string[],
): number {
  if (tapeConfirmed || !insideCorner90) return wallLengthIn;
  if (wallLengthIn >= L_CORNER_FULL_WALL_MIN_IN) return wallLengthIn;
  // The corner can be at either end. A corner base at the right end, or a run that
  // starts past a corner base on the other wall, already includes the return.
  const startIn = leftmostBaseRowItem(items)?.leftIn ?? 0;
  const cornerAtRight = items.some(
    (item) => item.kind === "base_cabinet" && hasSize(item) && !/sink/i.test(item.label) && item.widthIn >= 32 && Math.abs(itemRight(item) - wallLengthIn) <= 2,
  );
  // On a left return wall the empty corner space is at the right end.
  const openAtRight = wallLengthIn - maxItemRightIn(items) >= L_CORNER_GAP_MIN_IN;
  if (cornerAtRight || openAtRight || startIn > L_CORNER_GAP_MAX_IN) return wallLengthIn;
  if (occupiesInsideCornerFootprint(items)) {
    const span = Math.max(wallLengthIn, maxItemRightIn(items), maxAiItemRightIn(items));
    if (span >= wallLengthIn - 3) return wallLengthIn;
  }

  const first = leftmostBaseRowItem(items);
  const span = Math.max(wallLengthIn, maxItemRightIn(items), maxAiItemRightIn(items));
  const startsAfterReturn =
    first != null &&
    hasSize(first) &&
    first.leftIn >= L_CORNER_GAP_MIN_IN &&
    first.leftIn <= L_CORNER_GAP_MAX_IN;
  const visibleRun =
    (wallLengthIn >= L_CORNER_VISIBLE_RUN_MIN_IN && wallLengthIn <= L_CORNER_VISIBLE_RUN_MAX_IN) ||
    (span >= L_CORNER_VISIBLE_RUN_MIN_IN && span <= L_CORNER_VISIBLE_RUN_MAX_IN);
  if (!startsAfterReturn && !visibleRun) return wallLengthIn;

  const measuredFromVisibleFace =
    !startsAfterReturn &&
    first != null &&
    hasSize(first) &&
    first.leftIn <= L_CORNER_START_TOLERANCE_IN;
  if (measuredFromVisibleFace) {
    shiftPreparedItems(items, FLIP_L_CORNER_RETURN_DEPTH_IN);
  }

  // Items that already start after the perpendicular face are in corner-origin
  // coordinates. Only add the 24 in return when the run is still a visible-face
  // underestimate; a 150 in span already includes the corner depth.
  let next = roundInches(Math.max(wallLengthIn, span));
  if (measuredFromVisibleFace || next <= L_CORNER_VISIBLE_RUN_MAX_IN) {
    next = roundInches(next + FLIP_L_CORNER_RETURN_DEPTH_IN);
  }
  if (Math.abs(next - 144) <= 3) next = 144;
  next = Math.min(MAX_FLIP_CALIBRATED_WALL_LENGTH_IN, next);
  if (next > wallLengthIn + 0.05) pushNote(notes, L_CORNER_RETURN_NOTE);
  return next;
}

function nearestCatalogValue(value: number, standards: readonly number[]): number {
  let best = standards[0]!;
  let bestDelta = Math.abs(value - best);
  for (const standard of standards) {
    const delta = Math.abs(value - standard);
    if (delta < bestDelta - 0.001 || (Math.abs(delta - bestDelta) <= 0.001 && standard < best)) {
      best = standard;
      bestDelta = delta;
    }
  }
  return best;
}

function isRangeOrMicrowaveNeighbor(item: FlipPreparedItem, other: FlipPreparedItem): boolean {
  if (!hasSize(item) || !hasSize(other)) return false;
  if (other.kind !== "range" && other.kind !== "microwave" && other.kind !== "hood" && other.kind !== "wall_cabinet") {
    return false;
  }
  return Math.abs(itemRight(item) - other.leftIn) <= 1.5 || Math.abs(itemRight(other) - item.leftIn) <= 1.5;
}

export function enforceFlipCatalogWallCabinetSizes(
  items: FlipPreparedItem[],
  notes: string[],
  wallLengthIn: number,
  wallHeightIn: number,
): FlipPreparedItem[] {
  const drop = new Set<FlipPreparedItem>();
  const ceiling = Number.isFinite(wallHeightIn) && wallHeightIn > 0 ? wallHeightIn : 96;
  for (const item of items) {
    if (item.kind !== "wall_cabinet" || isLocked(item) || !hasSize(item)) continue;
    if (item.widthIn + 0.001 < MIN_CATALOG_WALL_CABINET_WIDTH_IN) {
      const rangeNeighbor = items.find(
        (other) =>
          other !== item &&
          (other.kind === "range" || other.kind === "microwave" || other.kind === "hood") &&
          isRangeOrMicrowaveNeighbor(item, other),
      );
      const cabinetNeighbor = items.find(
        (other) =>
          other !== item &&
          other.kind === "wall_cabinet" &&
          hasSize(other) &&
          !drop.has(other) &&
          isRangeOrMicrowaveNeighbor(item, other),
      );
      if (rangeNeighbor && cabinetNeighbor && hasSize(cabinetNeighbor)) {
        const mergedLeft = Math.min(cabinetNeighbor.leftIn, item.leftIn);
        const mergedRight = Math.max(itemRight(cabinetNeighbor), itemRight(item));
        cabinetNeighbor.leftIn = roundInches(mergedLeft);
        setWidth(cabinetNeighbor, mergedRight - mergedLeft);
        drop.add(item);
        pushNote(notes, PHANTOM_WALL_CABINET_NOTE);
        continue;
      }
      if (rangeNeighbor) {
        drop.add(item);
        pushNote(notes, PHANTOM_WALL_CABINET_NOTE);
        continue;
      }
      item.kind = "wall_filler";
      pushNote(notes, PHANTOM_WALL_CABINET_NOTE);
      continue;
    }
    const snappedWidth = nearestCatalogValue(item.widthIn, FLIP_CATALOG_WALL_CABINET_WIDTHS_IN);
    if (Math.abs(snappedWidth - item.widthIn) > 0.05 && Math.abs(snappedWidth - item.widthIn) <= 2.6) {
      const cornerUpper = isTwentyFourInchCornerUpper(item, items, wallLengthIn);
      if (cornerUpper && snappedWidth > CORNER_UPPER_WIDTH_IN + 0.05) {
        pushNote(notes, CORNER_UPPER_WIDTH_NOTE);
      } else if (item.leftIn + snappedWidth <= wallLengthIn + 0.05) {
        setWidth(item, snappedWidth);
        pushNote(notes, CATALOG_WIDTH_NOTE);
      }
    }
    const height = item.heightIn ?? 0;
    if (height > 0) {
      const counterStanding = isCounterStandingUpper(item, items);
      const bridge =
        !counterStanding && (isApplianceBridge(item, items) || isOverApplianceBridgeLabel(item));
      const standards: readonly number[] = bridge
        ? FLIP_CATALOG_BRIDGE_HEIGHTS_IN
        : counterStanding
          ? COUNTER_STANDING_HEIGHTS_IN
          : FLIP_CATALOG_WALL_CABINET_HEIGHTS_IN;
      const snappedHeight = nearestCatalogValue(height, standards);
      if (Math.abs(snappedHeight - height) > 0.05) {
        item.heightIn = snappedHeight;
        pushNote(notes, CATALOG_HEIGHT_NOTE);
      } else if (!standards.includes(height)) {
        item.heightIn = snappedHeight;
        pushNote(notes, CATALOG_HEIGHT_NOTE);
      }
      const bottom = item.bottomIn ?? 0;
      if (bottom + (item.heightIn ?? 0) > ceiling + 0.05) {
        item.heightIn = nearestCatalogValue(
          Math.max(12, ceiling - bottom),
          standards.filter((standard) => bottom + standard <= ceiling + 0.05).length > 0
            ? standards.filter((standard) => bottom + standard <= ceiling + 0.05)
            : standards,
        );
      }
    }
  }
  if (drop.size === 0) return items;
  return items.filter((item) => !drop.has(item));
}

function makeRestoredNarrowUpper(
  leftIn: number,
  widthIn: number,
  heightIn: number,
  bottomIn: number,
  wallHeightIn: number,
  template: FlipPreparedItem,
): FlipPreparedItem {
  const ceiling = Number.isFinite(wallHeightIn) && wallHeightIn > 0 ? wallHeightIn : 96;
  const safeHeight = Math.min(heightIn, Math.max(12, ceiling - bottomIn));
  return {
    kind: "wall_cabinet",
    label: `Wall cabinet ${roundInches(widthIn)} in`,
    leftIn: roundInches(leftIn),
    widthIn: roundInches(widthIn),
    heightIn: safeHeight,
    bottomIn,
    aiLeftIn: roundInches(leftIn),
    aiWidthIn: roundInches(widthIn),
    aiHeightIn: safeHeight,
    aiBottomIn: bottomIn,
    confidence: Math.min(template.confidence, 0.7),
    needsInput: true,
    needsInputReason:
      "A narrow upper beside a 24 in corner cabinet was missing from the photo detection and was restored for review.",
    tapeConfirmed: false,
    source: "ai",
    fronts: [],
    notes: CORNER_GAP_UPPER_NOTE,
    bbox: template.bbox,
  };
}

function adjacentUpperHeight(item: FlipPreparedItem, neighbor: FlipPreparedItem | null): number {
  const own = typeof item.heightIn === "number" && item.heightIn > 0 ? item.heightIn : 30;
  const other = neighbor && typeof neighbor.heightIn === "number" && neighbor.heightIn > 0 ? neighbor.heightIn : own;
  return own >= 24 || other >= 24 ? Math.max(own, other) : own;
}

function keepCornerUppersAtTwentyFour(
  items: FlipPreparedItem[],
  notes: string[],
  wallLengthIn: number,
): void {
  for (const item of items) {
    if (!isTwentyFourInchCornerUpper(item, items, wallLengthIn) || isLocked(item) || !hasSize(item)) continue;
    const detected = detectedWidthIn(item) ?? item.widthIn;
    if (item.widthIn <= CORNER_UPPER_WIDTH_IN + CORNER_UPPER_WIDTH_TOLERANCE_IN) continue;
    if (Math.abs(detected - CORNER_UPPER_WIDTH_IN) > CORNER_UPPER_WIDTH_TOLERANCE_IN && !looksLikeDiagonalCornerUpper(item)) {
      continue;
    }
    const onLeftHalf = item.leftIn <= wallLengthIn / 2;
    if (onLeftHalf) {
      setWidth(item, CORNER_UPPER_WIDTH_IN);
    } else {
      const nextLeft = roundInches(itemRight(item) - CORNER_UPPER_WIDTH_IN);
      item.leftIn = nextLeft;
      setWidth(item, CORNER_UPPER_WIDTH_IN);
    }
    pushNote(notes, CORNER_UPPER_WIDTH_NOTE);
  }
}

function splitMergedCornerAndNarrowUpper(
  items: FlipPreparedItem[],
  notes: string[],
  wallLengthIn: number,
  wallHeightIn: number,
): FlipPreparedItem[] {
  const additions: FlipPreparedItem[] = [];
  for (const item of items) {
    if (item.kind !== "wall_cabinet" || isLocked(item) || !hasSize(item)) continue;
    if (Math.abs(item.widthIn - 36) > 2) continue;
    const cornerBase = overlappingCornerBase(item, items, wallLengthIn);
    if (!cornerBase) continue;
    const atLeft = item.leftIn <= CORNER_WALL_EDGE_TOLERANCE_IN;
    const atRight = itemRight(item) >= wallLengthIn - CORNER_WALL_EDGE_TOLERANCE_IN;
    if (!atLeft && !atRight) continue;
    const doorWidths = item.fronts
      .filter((front) => front.kind === "door" && typeof front.widthIn === "number")
      .map((front) => front.widthIn as number)
      .sort((a, b) => b - a);
    const unequalCornerPair =
      doorWidths.length >= 2 &&
      Math.abs(doorWidths[0]! - 24) <= 3 &&
      doorWidths[1]! >= 9 &&
      doorWidths[1]! <= 18;
    const detectedWasTwentyFour =
      Math.abs((detectedWidthIn(item) ?? item.widthIn) - CORNER_UPPER_WIDTH_IN) <= CORNER_UPPER_WIDTH_TOLERANCE_IN ||
      looksLikeDiagonalCornerUpper(item);
    if (!unequalCornerPair && !detectedWasTwentyFour) continue;
    const gapWidth = snapCornerGapWidth(item.widthIn - CORNER_UPPER_WIDTH_IN);
    if (gapWidth < CORNER_GAP_MIN_IN || gapWidth > CORNER_GAP_MAX_IN) continue;
    const heightIn = adjacentUpperHeight(item, null);
    const bottomIn = typeof item.bottomIn === "number" ? item.bottomIn : DEFAULT_UPPER_BOTTOM_IN;
    if (atLeft) {
      setWidth(item, CORNER_UPPER_WIDTH_IN);
      additions.push(
        makeRestoredNarrowUpper(item.leftIn + CORNER_UPPER_WIDTH_IN, gapWidth, heightIn, bottomIn, wallHeightIn, item),
      );
    } else {
      const nextLeft = roundInches(itemRight(item) - CORNER_UPPER_WIDTH_IN);
      additions.push(makeRestoredNarrowUpper(item.leftIn, gapWidth, heightIn, bottomIn, wallHeightIn, item));
      item.leftIn = nextLeft;
      setWidth(item, CORNER_UPPER_WIDTH_IN);
    }
    pushNote(notes, CORNER_UPPER_WIDTH_NOTE);
    pushNote(notes, CORNER_GAP_UPPER_NOTE);
  }
  return additions.length === 0 ? items : [...items, ...additions];
}

function restoreNarrowUpperBesideCornerUpper(
  items: FlipPreparedItem[],
  notes: string[],
  wallLengthIn: number,
  wallHeightIn: number,
): FlipPreparedItem[] {
  keepCornerUppersAtTwentyFour(items, notes, wallLengthIn);
  items = splitMergedCornerAndNarrowUpper(items, notes, wallLengthIn, wallHeightIn);
  const windows = windowItems(items);
  const additions: FlipPreparedItem[] = [];
  const uppers = items
    .filter((item) => item.kind === "wall_cabinet" && hasSize(item))
    .sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));

  for (const corner of uppers) {
    if (!isTwentyFourInchCornerUpper(corner, items, wallLengthIn) || !hasSize(corner)) continue;
    if (corner.widthIn > CORNER_UPPER_WIDTH_IN + CORNER_UPPER_WIDTH_TOLERANCE_IN) {
      setWidth(corner, CORNER_UPPER_WIDTH_IN);
      pushNote(notes, CORNER_UPPER_WIDTH_NOTE);
    }
    const cornerBase = overlappingCornerBase(corner, items, wallLengthIn);
    const next = uppers.find(
      (other) => other !== corner && hasSize(other) && other.leftIn >= itemRight(corner) - 0.5 && upperVerticalOverlap(corner, other),
    );
    const previous = [...uppers]
      .reverse()
      .find(
        (other) =>
          other !== corner && hasSize(other) && itemRight(other) <= corner.leftIn + 0.5 && upperVerticalOverlap(corner, other),
      );

    const tryFill = (gapLeft: number, gapRight: number, neighbor: FlipPreparedItem | null) => {
      const gap = roundInches(gapRight - gapLeft);
      if (gap < CORNER_GAP_MIN_IN - 0.5 || gap > CORNER_GAP_MAX_IN + 0.5) return;
      if (spanOverlapsWindow(gapLeft, gap, corner.bottomIn, corner.heightIn, windows)) return;
      const alreadyFilled = items.concat(additions).some((other) => {
        if (other === corner || other.kind !== "wall_cabinet" || !hasSize(other)) return false;
        return horizontalOverlap(gapLeft, gap, other.leftIn, other.widthIn) >= Math.min(6, gap * 0.5);
      });
      if (alreadyFilled) return;
      if (cornerBase && hasSize(cornerBase)) {
        const overlap = horizontalOverlap(gapLeft, gap, cornerBase.leftIn, cornerBase.widthIn);
        if (overlap < Math.min(6, gap * 0.5)) return;
      }
      const widthIn = snapCornerGapWidth(gap);
      const heightIn = adjacentUpperHeight(corner, neighbor);
      const bottomIn = typeof corner.bottomIn === "number" ? corner.bottomIn : DEFAULT_UPPER_BOTTOM_IN;
      additions.push(makeRestoredNarrowUpper(gapLeft, widthIn, heightIn, bottomIn, wallHeightIn, corner));
    };

    if (next && hasSize(next)) tryFill(itemRight(corner), next.leftIn, next);
    else if (corner.leftIn <= CORNER_WALL_EDGE_TOLERANCE_IN && cornerBase && hasSize(cornerBase)) {
      tryFill(itemRight(corner), Math.min(itemRight(cornerBase), wallLengthIn), next ?? null);
    }
    if (previous && hasSize(previous)) tryFill(itemRight(previous), corner.leftIn, previous);
    else if (itemRight(corner) >= wallLengthIn - CORNER_WALL_EDGE_TOLERANCE_IN && cornerBase && hasSize(cornerBase)) {
      tryFill(Math.max(cornerBase.leftIn, 0), corner.leftIn, previous ?? null);
    }
  }

  if (additions.length === 0) return items;
  pushNote(notes, CORNER_GAP_UPPER_NOTE);
  return [...items, ...additions];
}

function recoverMissingUppersOverNarrowBases(
  items: FlipPreparedItem[],
  notes: string[],
  wallHeightIn: number,
  onlyEnclosed = false,
): FlipPreparedItem[] {
  const hasUpperRun = items.some((item) => item.kind === "wall_cabinet" && hasSize(item));
  if (!hasUpperRun) return items;
  const windows = windowItems(items);
  const additions: FlipPreparedItem[] = [];
  for (const base of items) {
    if (base.kind !== "base_cabinet" || !hasSize(base) || isLocked(base)) continue;
    if (base.widthIn < NARROW_UPPER_MIN_WIDTH_IN || base.widthIn > NARROW_UPPER_MAX_WIDTH_IN) continue;
    const covered = items.some((upper) => {
      if (upper.kind !== "wall_cabinet" || !hasSize(upper)) return false;
      return overlapWidth(base, upper) >= Math.min(6, base.widthIn * 0.5);
    });
    if (covered) continue;
    if (itemOverlapsWindow(base, windows)) continue;
    const besideAppliance = items.some((other) => {
      if (!hasSize(other) || other === base) return false;
      if (
        other.kind !== "dishwasher" &&
        other.kind !== "refrigerator" &&
        other.kind !== "range" &&
        other.kind !== "window"
      ) {
        return false;
      }
      return (
        Math.abs(itemRight(other) - base.leftIn) <= 3 ||
        Math.abs(itemRight(base) - other.leftIn) <= 3
      );
    });
    if (!besideAppliance) continue;
    // On a trusted reading only fill a hole in the upper run, never an open end.
    const blockedAt = (positionIn: number, side: "left" | "right") =>
      items.some(
        (other) =>
          other !== base &&
          (other.kind === "wall_cabinet" || other.kind === "refrigerator" || other.kind === "tall_cabinet") &&
          hasSize(other) &&
          Math.abs((side === "left" ? itemRight(other) : other.leftIn) - positionIn) <= 1.5,
      );
    if (onlyEnclosed && !(blockedAt(base.leftIn, "left") && blockedAt(itemRight(base), "right"))) continue;
    const heightIn = 30;
    const bottomIn = DEFAULT_UPPER_BOTTOM_IN;
    const ceiling = Number.isFinite(wallHeightIn) && wallHeightIn > 0 ? wallHeightIn : 96;
    additions.push({
      kind: "wall_cabinet",
      label: `Wall cabinet over ${base.label}`,
      leftIn: base.leftIn,
      widthIn: base.widthIn,
      heightIn: Math.min(heightIn, Math.max(12, ceiling - bottomIn)),
      bottomIn,
      aiLeftIn: base.leftIn,
      aiWidthIn: base.widthIn,
      aiHeightIn: heightIn,
      aiBottomIn: bottomIn,
      confidence: Math.min(base.confidence, 0.7),
      needsInput: true,
      needsInputReason: "A narrow upper over this base was missing from the photo detection and was restored for review.",
      tapeConfirmed: false,
      source: "ai",
      fronts: [],
      notes: MISSING_UPPER_NOTE,
      bbox: base.bbox,
    });
  }
  if (additions.length === 0) return items;
  pushNote(notes, MISSING_UPPER_NOTE);
  return [...items, ...additions];
}

function makeRecoveredCabinet(
  kind: "base_cabinet" | "wall_cabinet",
  label: string,
  leftIn: number,
  widthIn: number,
  heightIn: number,
  bottomIn: number,
  template: FlipPreparedItem | null,
): FlipPreparedItem {
  return {
    kind,
    label,
    leftIn: roundInches(leftIn),
    widthIn: roundInches(widthIn),
    heightIn,
    bottomIn,
    aiLeftIn: roundInches(leftIn),
    aiWidthIn: roundInches(widthIn),
    aiHeightIn: heightIn,
    aiBottomIn: bottomIn,
    confidence: Math.min(template?.confidence ?? 0.7, 0.7),
    needsInput: true,
    needsInputReason: "This cabinet was missing from the photo detection and was restored for review.",
    tapeConfirmed: false,
    source: "ai",
    fronts: [],
    notes: "Restored a missing cabinet from the surrounding run.",
    bbox: template?.bbox ?? [0, 0, 0, 0],
  };
}

function recoverMissingLeftCornerRun(
  items: FlipPreparedItem[],
  notes: string[],
  insideCorner90: boolean,
): FlipPreparedItem[] {
  if (!insideCorner90) return items;
  const firstBase = items
    .filter((item) => hasSize(item) && isBaseRowPackItem(item, items) && item.kind !== "end_panel")
    .sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0))[0];
  if (!firstBase || !hasSize(firstBase)) return items;
  const gap = firstBase.leftIn;
  if (gap < 18 || gap > 30) return items;
  const occupied = items.some(
    (item) => hasSize(item) && item.kind !== "window" && item.leftIn < gap - 1 && itemRight(item) > 1,
  );
  if (occupied) return items;
  const hasMicrowave = items.some((item) => item.kind === "microwave" && hasSize(item));
  const hasFridge = items.some((item) => item.kind === "refrigerator" && hasSize(item));
  if (!hasMicrowave || !hasFridge) return items;
  const widthIn = gap >= 33 ? 36 : gap >= 27 ? 30 : 24;
  const additions: FlipPreparedItem[] = [
    makeRecoveredCabinet("base_cabinet", `B${widthIn}-left`, 0, widthIn, 34.5, 0, firstBase),
  ];
  const hasUpperRun = items.some((item) => item.kind === "wall_cabinet" && hasSize(item));
  const leftUpperOccupied = items.some(
    (item) => item.kind === "wall_cabinet" && hasSize(item) && item.leftIn < gap - 1,
  );
  if (hasUpperRun && !leftUpperOccupied) {
    additions.push(makeRecoveredCabinet("wall_cabinet", `W${widthIn}-left`, 0, widthIn, 30, 54, firstBase));
  }
  pushNote(notes, "Restored the missing left-end base and upper beside the inside corner.");
  return [...additions, ...items];
}

function recoverMissingMicrowaveBridge(
  items: FlipPreparedItem[],
  notes: string[],
  wallHeightIn: number,
): FlipPreparedItem[] {
  const microwave = items.find((item) => item.kind === "microwave" && hasSize(item));
  const fridgeBridge = items.find(
    (item) => item.kind === "wall_cabinet" && hasSize(item) && isApplianceBridge(item, items) &&
      items.some((other) => other.kind === "refrigerator" && overlapWidth(item, other) >= 12),
  );
  if (!microwave || !hasSize(microwave) || !fridgeBridge) return items;
  const microwaveTop = (microwave.bottomIn ?? 54) + (microwave.heightIn ?? 16);
  const hasBridge = items.some((item) => {
    if (item.kind !== "wall_cabinet" || !hasSize(item)) return false;
    if (overlapWidth(item, microwave) < 12) return false;
    return (item.bottomIn ?? 0) + 0.5 >= microwaveTop - 2 || isOverApplianceBridgeLabel(item);
  });
  if (hasBridge) return items;
  const ceiling = Number.isFinite(wallHeightIn) && wallHeightIn > 0 ? wallHeightIn : 96;
  const heightIn = 18;
  const bottomIn = Math.min(microwaveTop, Math.max(54, ceiling - heightIn));
  pushNote(notes, "Restored the missing over-microwave bridge from the stacked appliance run.");
  return [
    ...items,
    makeRecoveredCabinet(
      "wall_cabinet",
      "Bridge over microwave",
      microwave.leftIn,
      microwave.widthIn,
      heightIn,
      bottomIn,
      microwave,
    ),
  ];
}

function alignBaseAndWallCabinetSeams(items: FlipPreparedItem[], notes: string[]): void {
  const bases = items.filter((item) => item.kind === "base_cabinet" && hasSize(item) && !isLocked(item));
  const uppers = items.filter((item) => item.kind === "wall_cabinet" && hasSize(item) && !isLocked(item));
  let changed = false;
  for (const base of bases) {
    if (!hasSize(base)) continue;
    const match = uppers.find((upper) => {
      if (!hasSize(upper) || isApplianceBridge(upper, items) || isOverApplianceBridgeLabel(upper)) return false;
      const overlap = overlapWidth(base, upper);
      return overlap >= Math.min(base.widthIn, upper.widthIn) * 0.7;
    });
    if (!match || !hasSize(match)) continue;
    const widthDelta = Math.abs(base.widthIn - match.widthIn);
    const leftDelta = Math.abs(base.leftIn - match.leftIn);
    if (widthDelta < 0.4 && leftDelta < 0.4) continue;
    if (widthDelta > 3.1 || leftDelta > 3.1) continue;
    const baseCatalog = isAlreadyCatalogCabinetWidth(base);
    const upperCatalog = isAlreadyCatalogCabinetWidth(match);
    const windows = windowItems(items);
    const wouldHitWindow = (leftIn: number, widthIn: number, upper: FlipPreparedItem) =>
      windows.some((windowItem) => {
        if (!hasSize(windowItem)) return false;
        const clearLeft = windowItem.leftIn - WINDOW_TRIM_CLEARANCE_IN;
        const clearRight = itemRight(windowItem) + WINDOW_TRIM_CLEARANCE_IN;
        const overlap = Math.max(0, Math.min(leftIn + widthIn, clearRight) - Math.max(leftIn, clearLeft));
        return overlap > 0.05 && upperVerticalOverlap(upper, windowItem);
      });
    if (baseCatalog && !upperCatalog) {
      if (wouldHitWindow(base.leftIn, base.widthIn, match)) continue;
      match.leftIn = base.leftIn;
      setWidth(match, base.widthIn);
      changed = true;
    } else if (upperCatalog && !baseCatalog) {
      base.leftIn = match.leftIn;
      setWidth(base, match.widthIn);
      changed = true;
    } else if (baseCatalog && upperCatalog && widthDelta <= 3) {
      // A clean reading of its own catalog size is real, so keep it: refacing doors
      // are cut to this size, and a wider upper is only offered as a suggestion.
      // Only a reading that falls between sizes takes the width of the base below.
      const measured = detectedWidthIn(match) ?? match.widthIn;
      const keepsWidth = widthDelta >= 0.4 && Math.abs(measured - match.widthIn) <= 0.5;
      if (keepsWidth || wouldHitWindow(base.leftIn, base.widthIn, match)) continue;
      match.leftIn = base.leftIn;
      setWidth(match, base.widthIn);
      changed = true;
    }
  }
  if (changed) {
    pushNote(notes, "Base and wall cabinet seams were cross-checked so uppers and bases line up.");
  }
}

const MATCHED_PAIR_MIN_RATIO = 0.6;
const MATCHED_BASE_MIN_RATIO = 0.8;
const MATCHED_PAIR_NOTE =
  "Matching hutches at each end were set to the same size. The far one looks smaller in the photo because of the camera angle.";

const MATCHED_RULER_NOTE =
  "Matching middle cabinets were used as a ruler to cancel out the camera angle. Tape one cabinet to confirm the scale.";

function frontSignature(item: FlipPreparedItem): string {
  const doors = item.fronts.filter((front) => front.kind === "door").length;
  return `${doors}/${item.fronts.length - doors}`;
}

type FlipBox = NonNullable<FlipPreparedItem["bbox"]>;

function photoHeight(item: FlipPreparedItem): number {
  return item.bbox?.[3] ?? 0;
}

const EQUAL_END_TOLERANCE = 0.15;

/**
 * Equal cabinets are a ruler. Two or more matching cabinets in the middle of a
 * run show how fast widths shrink with distance, which fixes the camera angle
 * along that run. Returns the end cabinet's true width as a share of a middle
 * cabinet, or null when the two ends do not agree.
 */
export function flipEndToMiddleRatio(boxes: readonly (readonly [number, number])[]): number | null {
  const middles = boxes.length - 2;
  if (middles < 2) return null;
  // Shared edges: the average of one box's right side and the next box's left side.
  const edges = [boxes[0]![0]];
  for (let index = 1; index < boxes.length; index += 1) edges.push((boxes[index - 1]![1] + boxes[index]![0]) / 2);
  edges.push(boxes[boxes.length - 1]![1]);
  if (edges.some((edge, index) => index > 0 && edge <= edges[index - 1]!)) return null;
  // x(t) = (a t + b) / (c t + 1), with t = 0, half and all of the middle cabinets.
  const b = edges[1]!;
  const end = edges[1 + middles]!;
  const inner = edges[2]!;
  const n = middles;
  // From t = 1: a = inner (c + 1) - b.  From t = n: a n + b = end (c n + 1).
  const denominator = n * (inner - end);
  if (Math.abs(denominator) < 1e-9) return null;
  const c = (end - b - n * (inner - b)) / denominator;
  const a = inner * (c + 1) - b;
  const solve = (x: number) => (x - b) / (a - c * x);
  const left = -solve(edges[0]!);
  const right = solve(edges[edges.length - 1]!) - n;
  if (!Number.isFinite(left) || !Number.isFinite(right) || left <= 0.2 || right <= 0.2) return null;
  if (Math.abs(left - right) / Math.max(left, right) > EQUAL_END_TOLERANCE) return null;
  return (left + right) / 2;
}

const SPLIT_HALF_MIN_RATIO = 0.75;
const SPLIT_CABINET_NOTE =
  "Two halves of one two-door cabinet were joined, because the run only lines up when they are one box.";

/**
 * The model sometimes cuts one two-door cabinet at the gap between its doors.
 * In a matched run (equal ends, equal middles) the ruler proves it: joining the
 * two halves is accepted only when that makes both ends of the run agree.
 */
function joinSplitMiddleCabinet(
  items: FlipPreparedItem[],
  row: FlipPreparedItem[],
  notes: string[],
): FlipPreparedItem[] {
  if (row.length !== 5 || row.some((item) => !item.bbox || isLocked(item))) return items;
  const doors = (item: FlipPreparedItem) => item.fronts.filter((front) => front.kind === "door");
  const drawers = (item: FlipPreparedItem) => item.fronts.filter((front) => front.kind === "drawer_front");
  for (const [halfAt, wholeAt] of [[1, 3], [2, 1]] as const) {
    const first = row[halfAt]!;
    const second = row[halfAt + 1]!;
    const whole = row[wholeAt]!;
    if (!hasSize(first) || !hasSize(second)) continue;
    if (doors(whole).length !== 2 || drawers(whole).length !== 2) continue;
    if (drawers(first).length !== 1 || drawers(second).length !== 1) continue;
    if (doors(first).length === 0 || doors(second).length === 0) continue;
    const [a, b] = [first.bbox!, second.bbox!];
    if (Math.min(a[2], b[2]) / Math.max(a[2], b[2]) < SPLIT_HALF_MIN_RATIO) continue;
    const joined: FlipBox = [
      a[0],
      Math.min(a[1], b[1]),
      b[0] + b[2] - a[0],
      Math.max(a[1] + a[3], b[1] + b[3]) - Math.min(a[1], b[1]),
    ];
    const boxes = row.flatMap((item) => (item === second ? [] : [item === first ? joined : item.bbox!]));
    if (flipEndToMiddleRatio(boxes.map((box) => [box[0], box[0] + box[2]] as const)) == null) continue;

    const oneDoor = (half: FlipPreparedItem): FlipPreparedFront => ({
      ...doors(half)[0]!,
      widthIn: half.widthIn,
      aiWidthIn: half.aiWidthIn,
      confidence: Math.min(...doors(half).map((front) => front.confidence)),
    });
    first.fronts = [...drawers(first), ...drawers(second), oneDoor(first), oneDoor(second)];
    const widthIn = roundInches(first.widthIn + second.widthIn);
    first.aiWidthIn = roundInches((first.aiWidthIn ?? first.widthIn) + (second.aiWidthIn ?? second.widthIn));
    first.widthIn = widthIn;
    first.bbox = joined;
    first.confidence = Math.min(first.confidence, second.confidence);
    pushNote(notes, SPLIT_CABINET_NOTE);
    return items.filter((item) => item !== second);
  }
  return items;
}

/**
 * Tom's rule: hutches standing at the far left and far right of one run are a
 * matched pair, so they and the bases under them are the same width. The member
 * nearest the camera (tallest in the photo) is the better measurement, unless
 * the other one was tape-confirmed. Matching bases between them share a width.
 */
function matchHutchPair(
  items: FlipPreparedItem[],
  wallLengthIn: number,
  tapeConfirmed: boolean,
  notes: string[],
): FlipPreparedItem[] {
  const uppers = items
    .filter((item) => item.kind === "wall_cabinet" && hasSize(item))
    .sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
  const left = uppers[0];
  const right = uppers[uppers.length - 1];
  if (!left || !right || left === right || !hasSize(left) || !hasSize(right)) return items;
  if (!isCounterStandingUpper(left, items) || !isCounterStandingUpper(right, items)) return items;
  if (frontSignature(left) !== frontSignature(right)) return items;
  if (Math.min(left.widthIn, right.widthIn) / Math.max(left.widthIn, right.widthIn) < MATCHED_PAIR_MIN_RATIO) return items;

  const baseRow = () =>
    items
      .filter((item) => hasSize(item) && isBaseRowPackItem(item, items))
      .sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
  let row = baseRow();
  // Only a plain furniture-style run: appliances and doorways set their own spacing.
  if (row.some((item) => item.kind !== "base_cabinet")) return items;
  if (items.some((item) => item.kind === "door_opening")) return items;
  items = joinSplitMiddleCabinet(items, row, notes);
  row = baseRow();
  const leftBase = row[0];
  const rightBase = row[row.length - 1];
  if (!leftBase || !rightBase || leftBase === rightBase) return items;
  if (overlapWidth(left, leftBase) <= 0 || overlapWidth(right, rightBase) <= 0) return items;

  const pick = (a: FlipPreparedItem, b: FlipPreparedItem): FlipPreparedItem => {
    if (isLocked(a) !== isLocked(b)) return isLocked(a) ? a : b;
    return photoHeight(b) > photoHeight(a) ? b : a;
  };
  const source = pick(left, right);
  let widthIn = nearestCatalogValue(source.widthIn ?? 0, FLIP_CATALOG_WALL_CABINET_WIDTHS_IN);

  const targets = new Map<FlipPreparedItem, number>();
  const middle = row.slice(1, -1);
  const reference = middle.reduce<FlipPreparedItem | null>((best, item) => (best ? pick(best, item) : item), null);
  const middleMatches =
    middle.length > 1 &&
    middle.every(
      (item) =>
        frontSignature(item) === frontSignature(middle[0]!) &&
        Math.min(item.widthIn ?? 0, reference?.widthIn ?? 0) / Math.max(item.widthIn ?? 1, reference?.widthIn ?? 1) >=
          MATCHED_BASE_MIN_RATIO,
    );
  if (middleMatches && reference?.widthIn) {
    let shared = reference.widthIn;
    const boxes = row.map((item) => item.bbox);
    const ratio =
      boxes.every((box) => box != null) && !row.some(isLocked) && !isLocked(left) && !isLocked(right)
        ? flipEndToMiddleRatio(boxes.map((box) => [box![0], box![0] + box![2]] as const))
        : null;
    if (ratio != null) {
      // Keep the run's overall length and share it out in the true proportions.
      const seen = row.reduce((sum, item) => sum + (detectedWidthIn(item) ?? item.widthIn ?? 0), 0);
      shared = seen / (middle.length + 2 * ratio);
      widthIn = nearestCatalogValue(shared * ratio, FLIP_CATALOG_WALL_CABINET_WIDTHS_IN);
      pushNote(notes, MATCHED_RULER_NOTE);
    }
    // Far from any standard size, keep the measurement and let it be flagged for a tape check.
    const middleWidth = snapFlipCabinetWidth(shared, OVERSIZE_BASE_SNAP_IN);
    for (const item of middle) targets.set(item, roundInches(middleWidth));
  }
  for (const item of [left, right, leftBase, rightBase]) targets.set(item, widthIn);
  const widthOf = (item: FlipPreparedItem) => (isLocked(item) ? item.widthIn ?? 0 : targets.get(item) ?? item.widthIn ?? 0);
  const total = row.reduce((sum, item) => sum + widthOf(item), 0);
  // A taped wall is a fact; never push the run past it to make a pair match.
  if (tapeConfirmed && total > wallLengthIn + 0.05) return items;

  let changed = false;
  targets.forEach((target, item) => {
    if (isLocked(item) || Math.abs((item.widthIn ?? 0) - target) < 0.05) return items;
    setWidth(item, target);
    changed = true;
  });
  for (const [item, other] of [[left, source], [right, source]] as const) {
    if (item === other || isLocked(item) || item.heightIn === other.heightIn) continue;
    item.heightIn = other.heightIn;
    item.bottomIn = other.bottomIn;
    changed = true;
  }
  if (!changed) return items;
  let cursor = leftBase.leftIn ?? 0;
  if (tapeConfirmed) cursor = Math.max(0, Math.min(cursor, wallLengthIn - total));
  for (const item of row) {
    if (!isLocked(item)) item.leftIn = roundInches(cursor);
    cursor = Math.max(cursor, itemRight(item));
  }
  if (!isLocked(left) && leftBase.leftIn != null) left.leftIn = leftBase.leftIn;
  if (!isLocked(right)) right.leftIn = roundInches(itemRight(rightBase) - (right.widthIn ?? 0));
  pushNote(notes, MATCHED_PAIR_NOTE);
  return items;
}

const HAIRLINE_OVERLAP_MAX_IN = 0.5;
const UNSURE_CONFIDENCE = 0.65;
const WIDTH_CORRECTION_REVIEW_IN = 3;
const OVERSIZE_BASE_REASON =
  "This box is wider than any standard base cabinet. Check whether it is two cabinets.";

/**
 * Close hairline overlaps left between neighbours. The 3D designer refuses an
 * item that overlaps the one before it by even 1/16 in, so an unhealed seam
 * silently deleted a whole cabinet at the handoff.
 */
function healHairlineOverlaps(items: FlipPreparedItem[]): void {
  const heal = (row: FlipPreparedItem[]) => {
    row.sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
    for (let index = 1; index < row.length; index += 1) {
      const left = row[index - 1]!;
      const right = row[index]!;
      if (!hasSize(left) || !hasSize(right) || isLocked(right)) continue;
      const overlap = itemRight(left) - right.leftIn;
      if (overlap > 0.0005 && overlap <= HAIRLINE_OVERLAP_MAX_IN) right.leftIn = roundInches(itemRight(left));
    }
  };
  heal(items.filter((item) => hasSize(item) && isBaseRowPackItem(item, items)));
  heal(items.filter((item) => item.kind === "wall_cabinet" && hasSize(item) && (item.bottomIn ?? 0) >= 0));
}

/** Doors and drawer fronts can never be larger than the box they hang on. */
function fitFrontsToCabinets(items: FlipPreparedItem[]): void {
  for (const item of items) {
    if (!hasSize(item) || isLocked(item) || item.fronts.length === 0) continue;
    const editable = item.fronts.filter((front) => !front.tapeConfirmed && front.source !== "customer");
    const boxHeight = typeof item.heightIn === "number" && item.heightIn > 0 ? item.heightIn : null;
    for (const front of editable) {
      if (typeof front.widthIn === "number" && front.widthIn > item.widthIn) {
        front.widthIn = roundInches(item.widthIn);
      }
      if (boxHeight != null && typeof front.heightIn === "number" && front.heightIn > boxHeight) {
        front.heightIn = roundInches(boxHeight);
      }
    }
    // Doors on a base or wall box sit side by side, so together they fit its width.
    if (item.kind === "tall_cabinet") continue;
    const doors = editable.filter((front) => front.kind === "door" && typeof front.widthIn === "number");
    const total = doors.reduce((sum, front) => sum + (front.widthIn ?? 0), 0);
    if (doors.length > 1 && total > item.widthIn) {
      const scale = item.widthIn / total;
      for (const front of doors) front.widthIn = roundInches((front.widthIn ?? 0) * scale);
    }
  }
}

/** Sizes the calibration had to change a lot are not "98% sure"; ask for a check. */
function flagUncertainCabinetSizes(items: FlipPreparedItem[]): void {
  for (const item of items) {
    if (!hasSize(item) || isLocked(item)) continue;
    if (item.kind !== "base_cabinet" && item.kind !== "wall_cabinet") continue;
    if (item.kind === "base_cabinet" && item.widthIn > MAX_STANDARD_BASE_WIDTH_IN + 0.05) {
      appendNeedsInputReason(item, OVERSIZE_BASE_REASON);
      item.confidence = Math.min(item.confidence, UNSURE_CONFIDENCE);
      continue;
    }
    const seen = detectedWidthIn(item);
    if (seen != null && Math.abs(seen - item.widthIn) > WIDTH_CORRECTION_REVIEW_IN) {
      item.confidence = Math.min(item.confidence, UNSURE_CONFIDENCE);
    }
  }
}

/**
 * Calibrate AI-detected kitchen items after perspective correction.
 * Original `ai*` measurements stay on each item; live widths and left edges
 * are the calibrated values the check screen shows.
 */
/** How far a photo edge may sit from the solved edge: about half a percent of the wall. */
const trustedEdgeToleranceIn = (wallLengthIn: number) => Math.min(1.75, Math.max(1, wallLengthIn * 0.008));
const TRUSTED_MIN_ITEMS = 3;
const TRUSTED_FLOOR_KINDS = new Set(["base_cabinet", "tall_cabinet", "base_filler", "end_panel", "range", "refrigerator", "dishwasher", "door_opening"]);
const TRUSTED_TALL_WIDTHS_IN = [18, 24, 30, 33, 36] as const;
const TRUSTED_HUTCH_HEIGHTS_IN = [36, 42, 48, 54] as const;
const TRUSTED_APPLIANCE_WIDTHS_IN: Record<string, readonly number[]> = {
  range: [30, 36, 48],
  refrigerator: [30, 33, 36, 42, 48],
  dishwasher: [18, 24],
  hood: [30, 36, 42, 48],
  microwave: [24, 30],
};
const TRUSTED_READING_NOTE = "Every cabinet read as a standard size and the runs fit together, so the photo sizes were kept.";

function trustedWidthsFor(item: FlipPreparedItem): readonly number[] | null {
  if (isLocked(item) && item.widthIn != null) return [item.widthIn];
  if (item.kind === "base_cabinet" || item.kind === "wall_cabinet") return FLIP_STANDARD_CABINET_WIDTHS_IN;
  if (item.kind === "tall_cabinet") return TRUSTED_TALL_WIDTHS_IN;
  if (item.kind === "door_opening" && item.widthIn != null) return [item.widthIn];
  return TRUSTED_APPLIANCE_WIDTHS_IN[item.kind] ?? null;
}

type SolvedSpan = { item: FlipPreparedItem; leftIn: number; widthIn: number };

/**
 * Solve touching cabinets as one chain. Neighbours share an edge, so each seam is
 * read twice, and the standard widths must add up along the run. That finds the
 * right sizes even when every single box is slightly off. Null when no set fits.
 */
function solveTrustedChain(chain: readonly FlipPreparedItem[], toleranceIn: number, anchorsIn: readonly number[]): SolvedSpan[] | null {
  const edges = [chain[0]!.leftIn ?? 0];
  for (let index = 1; index < chain.length; index += 1) edges.push((itemRight(chain[index - 1]!) + (chain[index]!.leftIn ?? 0)) / 2);
  edges.push(itemRight(chain[chain.length - 1]!));
  type State = { cost: number; widths: number[] };
  let states = new Map<number, State>([[0, { cost: 0, widths: [] }]]);
  for (let index = 0; index < chain.length; index += 1) {
    const sizes = trustedWidthsFor(chain[index]!);
    if (!sizes) return null;
    const read = edges[index + 1]! - edges[index]!;
    const options = sizes.filter((size) => Math.abs(size - read) <= toleranceIn * 1.5);
    const next = new Map<number, State>();
    states.forEach((state, sum) => {
      for (const size of options) {
        const total = roundInches(sum + size);
        const off = edges[0]! + total - edges[index + 1]!;
        if (Math.abs(off) > toleranceIn * 1.5) continue;
        const cost = state.cost + off * off + (size - read) * (size - read) * 0.25;
        const known = next.get(total);
        if (!known || cost < known.cost) next.set(total, { cost, widths: [...state.widths, size] });
      }
    });
    if (next.size === 0) return null;
    states = next;
  }
  let best: State | null = null;
  states.forEach((state) => { if (!best || state.cost < best.cost) best = state; });
  const widths = (best as State | null)?.widths;
  if (!widths) return null;
  // Slide the solved run to where the photo edges agree best, then onto a nearby anchor.
  let sum = 0;
  const cumulative = [0, ...widths.map((width) => (sum += width))];
  let start = edges.reduce((total, edge, index) => total + edge - cumulative[index]!, 0) / edges.length;
  const anchor = anchorsIn.find((value) => Math.abs(value - start) <= toleranceIn);
  const endAnchor = anchorsIn.find((value) => Math.abs(value - (start + sum)) <= toleranceIn);
  if (anchor != null) start = anchor;
  else if (endAnchor != null) start = endAnchor - sum;
  if (edges.some((edge, index) => Math.abs(start + cumulative[index]! - edge) > toleranceIn * 1.25)) return null;
  return chain.map((item, index) => ({ item, leftIn: roundInches(Math.max(0, start + cumulative[index]!)), widthIn: widths[index]! }));
}

function trustedChains(row: readonly FlipPreparedItem[], toleranceIn: number): FlipPreparedItem[][] | null {
  const chains: FlipPreparedItem[][] = [];
  for (const item of row) {
    const chain = chains[chains.length - 1];
    const gap = chain ? (item.leftIn ?? 0) - itemRight(chain[chain.length - 1]!) : Infinity;
    if (gap < -toleranceIn * 1.25) return null;
    if (gap <= toleranceIn * 1.25) chain!.push(item);
    // A small open gap usually means a size or a cabinet was misread.
    else if (gap < 6 - toleranceIn) return null;
    else chains.push([item]);
  }
  return chains;
}

/**
 * The correction rules below rescue a bad reading. On a good one they do harm:
 * they merge two real 18 in uppers or drop one beside a refrigerator. When every
 * piece reads as a standard size and the runs fit together, keep the reading.
 */
function solveTrustedReading(items: readonly FlipPreparedItem[], wallLengthIn: number): SolvedSpan[] | null {
  if (items.length < TRUSTED_MIN_ITEMS) return null;
  const tolerance = trustedEdgeToleranceIn(wallLengthIn);
  const near = (value: number, sizes: readonly number[], limit: number) => sizes.some((size) => Math.abs(size - value) <= limit);
  let cabinets = 0;
  for (const item of items) {
    if (!hasSize(item) || item.kind === "unknown" || item.needsInput) return null;
    if (item.leftIn < -tolerance || itemRight(item) > wallLengthIn + tolerance) return null;
    if (item.kind === "base_cabinet") {
      cabinets += 1;
      if (item.heightIn == null || Math.abs(item.heightIn - 34.5) > 3 || (item.bottomIn ?? 0) > 2) return null;
    } else if (item.kind === "wall_cabinet") {
      cabinets += 1;
      const hutch = isCounterStandingUpper(item, items);
      if (item.heightIn == null || item.bottomIn == null || (!hutch && item.bottomIn < 48)) return null;
      if (!near(item.heightIn, hutch ? TRUSTED_HUTCH_HEIGHTS_IN : FLIP_CATALOG_WALL_CABINET_HEIGHTS_IN, 2)) return null;
      if (isOverApplianceBridgeLabel(item)) return null;
    } else if (item.kind === "tall_cabinet") cabinets += 1;
    else if (!TRUSTED_APPLIANCE_WIDTHS_IN[item.kind] && item.kind !== "window" && item.kind !== "door_opening" && item.kind !== "sink") return null;
  }
  if (cabinets < 2) return null;
  const byLeft = (a: FlipPreparedItem, b: FlipPreparedItem) => (a.leftIn ?? 0) - (b.leftIn ?? 0);
  const floorChains = trustedChains(items.filter((item) => TRUSTED_FLOOR_KINDS.has(item.kind)).sort(byLeft), tolerance);
  const uppers = items.filter((item) => item.kind === "wall_cabinet").sort(byLeft);
  const upperChains = trustedChains(uppers, tolerance);
  if (!floorChains || !upperChains) return null;

  const solved: SolvedSpan[] = [];
  // A run starts at the wall or beside a 33 or 36 in corner cabinet, and may end there too.
  const wallAnchors = [0, 33, 36, roundInches(wallLengthIn), roundInches(wallLengthIn - 33), roundInches(wallLengthIn - 36)];
  for (const chain of floorChains) {
    const spans = solveTrustedChain(chain, tolerance, wallAnchors);
    if (!spans) return null;
    solved.push(...spans);
  }
  const seams = Array.from(new Set(solved.flatMap((span) => [span.leftIn, roundInches(span.leftIn + span.widthIn)])));
  const anchorsBy = (item: FlipPreparedItem) => [...seams].sort((a, b) => Math.abs(a - (item.leftIn ?? 0)) - Math.abs(b - (item.leftIn ?? 0)));
  for (const chain of upperChains) {
    const spans = solveTrustedChain(chain, tolerance, anchorsBy(chain[0]!));
    if (!spans) return null;
    solved.push(...spans);
  }
  const spanOf = new Map(solved.map((span) => [span.item, span]));
  for (const item of items) {
    if (spanOf.has(item) || item.kind === "window") continue;
    // Hoods, microwaves and sinks sit over the piece below.
    const below = solved.find((span) => span.item.kind !== "wall_cabinet" && Math.abs(span.leftIn - (item.leftIn ?? 0)) <= 2 * tolerance);
    const sizes = trustedWidthsFor(item);
    if (sizes && !near(item.widthIn!, sizes, tolerance * 1.5)) return null;
    solved.push({ item, leftIn: below?.leftIn ?? item.leftIn!, widthIn: sizes ? nearestCatalogValue(item.widthIn!, sizes) : item.widthIn! });
  }
  for (const upper of uppers) {
    const span = spanOf.get(upper)!;
    const end = span.leftIn + span.widthIn;
    for (const item of items) {
      if (!hasSize(item)) continue;
      if (item.kind === "window" && verticalOverlap(upper, item) > 0.25) {
        const clearance = Math.max(item.leftIn - end, span.leftIn - itemRight(item));
        if (clearance < WINDOW_TRIM_CLEARANCE_IN - 0.5 - tolerance) return null;
      }
      const other = spanOf.get(item);
      if (other && (item.kind === "refrigerator" || item.kind === "tall_cabinet") && Math.min(end, other.leftIn + other.widthIn) - Math.max(span.leftIn, other.leftIn) > 0.5) return null;
    }
  }
  // Two one-door boxes over one base are usually one two-door cabinet read twice.
  for (let index = 1; index < uppers.length; index += 1) {
    if (isSplitDoubleUpper(uppers[index - 1]!, uppers[index]!, items)) return null;
  }
  return solved;
}

/** True when both single-door uppers sit over one base, so there is no seam between them below. */
function isSplitDoubleUpper(left: FlipPreparedItem, right: FlipPreparedItem, items: readonly FlipPreparedItem[]): boolean {
  if (!isSingleDoorUpper(left) || !isSingleDoorUpper(right) || !hasSize(left) || !hasSize(right)) return false;
  if (Math.abs(right.leftIn - itemRight(left)) > 1.75) return false;
  const bases = items.filter((item) => item.kind === "base_cabinet" && hasSize(item));
  if (hasBaseSeamAt(itemRight(left), items)) return false;
  return bases.length === 0 || bases.some((base) => (base.leftIn ?? 0) <= left.leftIn + 1.5 && itemRight(base) >= itemRight(right) - 1.5);
}

function hasBaseSeamAt(positionIn: number, items: readonly FlipPreparedItem[]): boolean {
  const row = items.filter((item) => item.kind === "base_cabinet" && hasSize(item));
  return row.some((a) => Math.abs(itemRight(a) - positionIn) <= 1.5 && row.some((b) => b !== a && Math.abs((b.leftIn ?? 0) - positionIn) <= 1.5));
}

/** Apply solved sizes. Nothing is added, merged or dropped. */
function settleTrustedReading(items: readonly FlipPreparedItem[], solved: readonly SolvedSpan[]): void {
  const hutches = new Set(items.filter((item) => item.kind === "wall_cabinet" && isCounterStandingUpper(item, items)));
  for (const { item, leftIn, widthIn } of solved) {
    if (isLocked(item)) continue;
    setWidth(item, widthIn);
    item.leftIn = leftIn;
    if (item.kind !== "wall_cabinet" || item.heightIn == null) continue;
    const top = (item.bottomIn ?? 54) + item.heightIn;
    item.heightIn = nearestCatalogValue(item.heightIn, hutches.has(item) ? TRUSTED_HUTCH_HEIGHTS_IN : FLIP_CATALOG_WALL_CABINET_HEIGHTS_IN);
    item.bottomIn = hutches.has(item) ? 36 : roundInches(Math.abs((item.bottomIn ?? 54) - 54) <= 2 ? 54 : top - item.heightIn);
  }
}

/** Two equal one-door boxes that together fill one base or appliance are one two-door cabinet. */
function joinDoorsOverOnePiece(items: FlipPreparedItem[], notes: string[]): FlipPreparedItem[] {
  const uppers = items.filter((item) => item.kind === "wall_cabinet" && hasSize(item)).sort((a, b) => (a.leftIn ?? 0) - (b.leftIn ?? 0));
  const dropped = new Set<FlipPreparedItem>();
  for (let index = 1; index < uppers.length; index += 1) {
    const left = uppers[index - 1]!;
    const right = uppers[index]!;
    if (dropped.has(left) || !hasSize(left) || !hasSize(right) || !isSingleDoorUpper(left) || !isSingleDoorUpper(right)) continue;
    if (left.widthIn !== right.widthIn || left.widthIn > 21 || Math.abs(itemRight(left) - right.leftIn) > 0.5) continue;
    const below = items.some((item) => TRUSTED_FLOOR_KINDS.has(item.kind) && hasSize(item) && Math.abs(item.leftIn - left.leftIn) <= 0.5 && Math.abs(itemRight(item) - itemRight(right)) <= 0.5);
    if (!below) continue;
    left.fronts = mergeFronts(left, right);
    left.widthIn = roundInches(left.widthIn + right.widthIn);
    left.label = "2-door wall cabinet";
    dropped.add(right);
    pushNote(notes, `Two doors over one ${left.widthIn} in space were read as one 2-door wall cabinet.`);
  }
  return items.filter((item) => !dropped.has(item));
}

/** A window cannot sit behind an upper; trim its guessed width to the open space. */
function fitWindowsBetweenUppers(items: FlipPreparedItem[]): void {
  for (const window of items) {
    if (window.kind !== "window" || !hasSize(window) || isLocked(window)) continue;
    const middle = window.leftIn + window.widthIn / 2;
    let from = window.leftIn;
    let to = itemRight(window);
    for (const item of items) {
      if (!hasSize(item) || (item.kind !== "wall_cabinet" && item.kind !== "hood") || verticalOverlap(window, item) <= 0.25) continue;
      if (item.leftIn + item.widthIn / 2 < middle) from = Math.max(from, itemRight(item) + WINDOW_TRIM_CLEARANCE_IN);
      else to = Math.min(to, item.leftIn - WINDOW_TRIM_CLEARANCE_IN);
    }
    if (to - from < 12) continue;
    window.leftIn = roundInches(from);
    window.widthIn = roundInches(to - from);
  }
}

export function calibrateFlipKitchenDetection(
  input: FlipKitchenCalibrationInput,
): FlipKitchenCalibrationResult {
  const notes: string[] = [];
  let items = input.items.map(cloneItem);
  let wallLengthIn = input.wallLengthIn;
  if (!Number.isFinite(wallLengthIn) || wallLengthIn <= 0) {
    return { items, notes, wallLengthIn: input.wallLengthIn };
  }
  if (input.measuredFromBoxes) {
    items = joinDoorsOverOnePiece(items, notes);
    items = recoverMissingLeftCornerRun(items, notes, input.insideCorner90 === true);
    items = recoverMissingMicrowaveBridge(items, notes, input.wallHeightIn);
    items = recoverMissingUppersOverNarrowBases(items, notes, input.wallHeightIn, true);
    items = enforceFlipCatalogWallCabinetSizes(items, notes, wallLengthIn, input.wallHeightIn);
    // A filler goes between cabinets; one lying on top of a cabinet is a misread edge.
    items = items.filter((item) => item.kind !== "wall_filler" || !hasSize(item) || !items.some((other) => other.kind === "wall_cabinet" && hasSize(other) && overlapWidth(item, other) > item.widthIn / 2 && verticalOverlap(item, other) > 0.25));
    anchorStandardBaseHeights(items, [], input.isAda === true);
    fitWindowsBetweenUppers(items);
    healHairlineOverlaps(items);
    fitFrontsToCabinets(items);
    return { items, notes, wallLengthIn };
  }
  const tapeConfirmed = input.tapeConfirmed !== false;
  const insideCorner90 = input.insideCorner90 === true;
  wallLengthIn = applyFlipLCornerReturnDepth(items, wallLengthIn, tapeConfirmed, insideCorner90, notes);
  wallLengthIn = expandPhotoEstimatedWallLength(items, wallLengthIn, tapeConfirmed, notes);

  const isAda = input.isAda === true;
  const trusted = solveTrustedReading(items, wallLengthIn);
  if (trusted) {
    settleTrustedReading(items, trusted);
    items = recoverMissingUppersOverNarrowBases(items, notes, input.wallHeightIn, true);
    anchorStandardBaseHeights(items, [], isAda);
    if (!tapeConfirmed) {
      // Without a tape, a run that reaches the end of the wall measures the wall.
      const runEnd = maxItemRightIn(items);
      wallLengthIn = Math.abs(runEnd - wallLengthIn) <= trustedEdgeToleranceIn(wallLengthIn) * 1.5 ? runEnd : Math.max(wallLengthIn, runEnd);
    }
    matchHutchPair(items, wallLengthIn, tapeConfirmed, notes);
    healHairlineOverlaps(items);
    fitFrontsToCabinets(items);
    flagUncertainCabinetSizes(items);
    notes.push(TRUSTED_READING_NOTE);
    return { items, notes, wallLengthIn };
  }
  convertFalseWideFillers(items, notes);
  reclassifyAndLiftUpperCabinets(items, input.wallHeightIn, notes);
  items = keepCabinetsClearOfDoorOpenings(items, wallLengthIn, notes);
  anchorStandardBaseHeights(items, notes, isAda);

  const locks = identifyApplianceLocks(items);
  const planeScales = collectPlaneScales(locks);
  const hasStrongApplianceStack = Boolean(
    (locks.range && locks.rangeStackWidth && (locks.microwave || locks.rangeBridge)) ||
      (locks.fridge && locks.fridgeBridge),
  );
  const plate = pickSwitchPlateScale(input.fiducials);

  const skipAnchors = new Set<FlipPreparedItem>(
    [locks.range, locks.microwave, locks.rangeBridge, locks.dishwasher, locks.fridge, locks.fridgeBridge].filter(
      (item): item is FlipPreparedItem => item != null,
    ),
  );

  if (planeScales.baseScale != null) {
    applyPlaneScale(items, "base", planeScales.baseScale, skipAnchors);
    notes.push("Base-run widths were scaled on the base front plane.");
  }
  if (planeScales.upperScale != null) {
    applyPlaneScale(items, "upper", planeScales.upperScale, skipAnchors);
    notes.push("Upper-run widths were scaled on the upper front plane.");
  } else if (planeScales.baseScale != null) {
    applyPlaneScale(items, "upper", planeScales.baseScale, skipAnchors);
  }

  if (planeScales.baseScale == null && planeScales.upperScale == null) {
    applySwitchPlateCrossCheck(items, plate, hasStrongApplianceStack, notes);
  } else if (plate) {
    applySwitchPlateCrossCheck(items, plate, true, notes);
  }

  lockApplianceStacks(locks, notes);
  lockOutOfRangeDishwashers(items, wallLengthIn, notes);
  items = mergePairedUpperDoors(items, notes);
  snapCabinetsAndPanels(items, notes);
  items = restoreNarrowUpperBesideCornerUpper(items, notes, wallLengthIn, input.wallHeightIn);
  wallLengthIn = expandPhotoEstimatedWallLength(items, wallLengthIn, tapeConfirmed, notes);
  keepUppersClearOfWindows(items, notes, wallLengthIn);
  deoverlapUpperRow(items, wallLengthIn, notes);

  const refreshed = identifyApplianceLocks(items);
  alignApplianceStacks(refreshed);
  const stackedUppers = new Set<FlipPreparedItem>(
    [refreshed.microwave, refreshed.rangeBridge, refreshed.fridgeBridge].filter(
      (item): item is FlipPreparedItem => item != null,
    ),
  );
  for (const item of items) {
    if (item.kind === "hood" || item.kind === "microwave" || isHoodOrMicrowave(item)) stackedUppers.add(item);
    if (isApplianceBridge(item, items) || isOverApplianceBridgeLabel(item)) stackedUppers.add(item);
    // A hutch stands where the photo shows it; it is not part of a packed upper run.
    if (isCounterStandingUpper(item, items)) stackedUppers.add(item);
  }

  packRun(
    items,
    ["base_cabinet", "tall_cabinet", "base_filler", "end_panel", "range", "refrigerator", "dishwasher"],
    wallLengthIn,
  );
  packUpperRun(items, wallLengthIn, [
    ...stackedUppers,
    ...windowItems(items),
    ...items.filter((item) => item.kind === "door_opening"),
  ]);
  reconcileRunToWall(
    items,
    ["base_cabinet", "tall_cabinet", "base_filler", "end_panel", "range", "refrigerator", "dishwasher"],
    wallLengthIn,
    notes,
  );
  packRun(
    items,
    ["base_cabinet", "tall_cabinet", "base_filler", "end_panel", "range", "refrigerator", "dishwasher"],
    wallLengthIn,
  );
  alignApplianceStacks(refreshed);
  packUpperRun(
    items,
    wallLengthIn,
    [
      refreshed.rangeBridge,
      refreshed.fridgeBridge,
      ...items.filter((item) => item.kind === "hood" || item.kind === "microwave" || isHoodOrMicrowave(item)),
      ...items.filter(
        (item) =>
          isApplianceBridge(item, items) ||
          isOverApplianceBridgeLabel(item) ||
          isCounterStandingUpper(item, items),
      ),
      ...windowItems(items),
      ...items.filter((item) => item.kind === "door_opening"),
    ].filter((item): item is FlipPreparedItem => item != null),
  );
  alignApplianceStacks(refreshed);
  normalizeFridgeEndPanels(items);
  packRun(
    items,
    ["base_cabinet", "tall_cabinet", "base_filler", "end_panel", "range", "refrigerator", "dishwasher"],
    wallLengthIn,
  );
  alignApplianceStacks(refreshed);
  alignSinks(items);
  keepUppersClearOfWindows(items, notes, wallLengthIn);
  deoverlapUpperRow(items, wallLengthIn, notes);
  clearMicrowaveUpperOverlap(items, input.wallHeightIn, notes);
  clampItemsToWallBounds(items, wallLengthIn, notes);
  alignApplianceStacks(identifyApplianceLocks(items));
  clampItemsToWallBounds(items, wallLengthIn, notes);
  deoverlapBaseRow(items, wallLengthIn, notes);
  alignApplianceStacks(identifyApplianceLocks(items));
  keepUppersClearOfWindows(items, notes, wallLengthIn);
  deoverlapUpperRow(items, wallLengthIn, notes);
  items = trimUppersAgainstTallBarriers(items, notes, wallLengthIn);
  deoverlapUpperRow(items, wallLengthIn, notes);
  enforceUpperZeroOverlap(items, wallLengthIn, notes);
  clearMicrowaveUpperOverlap(items, input.wallHeightIn, notes);
  lockOutOfRangeDishwashers(items, wallLengthIn, notes);
  flagEdgeCroppedAppliances(items, wallLengthIn, notes);
  flagApplianceWidthSanity(items, wallLengthIn, notes);
  deoverlapBaseRow(items, wallLengthIn, notes);
  items = dropBaseRowSlivers(items, wallLengthIn, notes);
  items = trimUppersAgainstTallBarriers(items, notes, wallLengthIn);
  enforceUpperZeroOverlap(items, wallLengthIn, notes);
  items = dropBaseRowSlivers(items, wallLengthIn, notes);
  clampEveryItemToWall(items, wallLengthIn);
  items = dropBaseRowSlivers(items, wallLengthIn, notes);
  items = resolveFlipOpeningsOnWall(items, wallLengthIn, notes);
  items = keepCabinetsClearOfDoorOpenings(items, wallLengthIn, notes);
  items = recoverMissingLeftCornerRun(items, notes, insideCorner90);
  items = recoverMissingMicrowaveBridge(items, notes, input.wallHeightIn);
  items = recoverMissingUppersOverNarrowBases(items, notes, input.wallHeightIn);
  items = restoreNarrowUpperBesideCornerUpper(items, notes, wallLengthIn, input.wallHeightIn);
  keepUppersClearOfWindows(items, notes, wallLengthIn);
  items = enforceFlipCatalogWallCabinetSizes(items, notes, wallLengthIn, input.wallHeightIn);
  items = restoreNarrowUpperBesideCornerUpper(items, notes, wallLengthIn, input.wallHeightIn);
  keepUppersClearOfWindows(items, notes, wallLengthIn);
  alignBaseAndWallCabinetSeams(items, notes);
  keepUppersClearOfWindows(items, notes, wallLengthIn);
  items = matchHutchPair(items, wallLengthIn, tapeConfirmed, notes);
  wallLengthIn = expandPhotoEstimatedWallLength(items, wallLengthIn, tapeConfirmed, notes);
  wallLengthIn = applyFlipLCornerReturnDepth(items, wallLengthIn, tapeConfirmed, insideCorner90, notes);

  healHairlineOverlaps(items);
  fitFrontsToCabinets(items);
  flagUncertainCabinetSizes(items);

  if (notes.length > 0) {
    notes.unshift("Kitchen-logic calibration adjusted the AI estimates; original photo measurements are kept.");
  }
  return { items, notes, wallLengthIn };
}

export const FLIP_CALIBRATION_STANDARD_WIDTHS = FLIP_STANDARD_CABINET_WIDTHS_IN;
