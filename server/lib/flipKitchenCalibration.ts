/**
 * Deterministic kitchen-logic calibration for Phase 2 wall detection.
 *
 * The vision model still returns raw photo-space boxes. After homography maps
 * those boxes into tape-scaled inches, this pass uses known appliance stacks,
 * separate base/upper depth planes, 3-inch cabinet snapping, paired-door
 * grouping and an optional switch-plate cross-check. Customer-edited or
 * tape-confirmed items are left unchanged.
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
  items: FlipPreparedItem[];
  wallLengthIn: number;
  wallHeightIn: number;
  fiducials?: readonly FlipMappedFiducial[];
};

export type FlipKitchenCalibrationResult = {
  items: FlipPreparedItem[];
  notes: string[];
};

const RANGE_NEAR_MIN_IN = 26;
const RANGE_NEAR_MAX_IN = 36;
const PRO_RANGE_CLEAR_MIN_IN = 37;
const DISHWASHER_PLAUSIBLE_MIN_IN = 20;
const DISHWASHER_PLAUSIBLE_MAX_IN = 29;
const FRIDGE_PLAUSIBLE_MIN_IN = 26;
const FRIDGE_PLAUSIBLE_MAX_IN = 44;
const UPPER_STACK_30_MAX_IN = 33.25;
const UPPER_STACK_36_MAX_IN = 40;
const PAIRED_GAP_MAX_IN = 1.25;
const PAIRED_EDGE_TOLERANCE_IN = 2.5;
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

function setWidth(item: FlipPreparedItem, widthIn: number): void {
  if (!hasSize(item) || isLocked(item)) return;
  const next = roundInches(Math.max(0.125, widthIn));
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

function stackWidthFromUpper(widthIn: number | null | undefined): 30 | 36 | null {
  if (typeof widthIn !== "number" || !Number.isFinite(widthIn)) return null;
  if (widthIn >= 24 && widthIn < UPPER_STACK_30_MAX_IN) return FLIP_STANDARD_RANGE_WIDTH_IN;
  if (widthIn >= UPPER_STACK_30_MAX_IN && widthIn <= UPPER_STACK_36_MAX_IN) return FLIP_PRO_RANGE_WIDTH_IN;
  return null;
}

export function chooseFlipRangeStackWidth(
  rangeWidthIn: number | null | undefined,
  microwaveWidthIn: number | null | undefined,
  bridgeWidthIn: number | null | undefined,
): 30 | 36 | null {
  const fromUpper = stackWidthFromUpper(microwaveWidthIn) ?? stackWidthFromUpper(bridgeWidthIn);
  if (fromUpper) return fromUpper;
  if (typeof rangeWidthIn !== "number" || !Number.isFinite(rangeWidthIn)) return null;
  if (rangeWidthIn >= PRO_RANGE_CLEAR_MIN_IN && rangeWidthIn <= 44) return FLIP_PRO_RANGE_WIDTH_IN;
  if (rangeWidthIn >= RANGE_NEAR_MIN_IN && rangeWidthIn <= RANGE_NEAR_MAX_IN) {
    return FLIP_STANDARD_RANGE_WIDTH_IN;
  }
  return null;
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
  rangeStackWidth: 30 | 36 | null;
  dishwasher: FlipPreparedItem | null;
  fridge: FlipPreparedItem | null;
  fridgeBridge: FlipPreparedItem | null;
  fridgeWidth: number | null;
};

function identifyApplianceLocks(items: FlipPreparedItem[]): ApplianceLocks {
  const range = items.find((item) => item.kind === "range" && hasSize(item) && !isLocked(item)) ?? null;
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
      return item.widthIn >= DISHWASHER_PLAUSIBLE_MIN_IN && item.widthIn <= DISHWASHER_PLAUSIBLE_MAX_IN;
    }) ?? null;

  const fridge =
    items.find((item) => {
      if (item.kind !== "refrigerator" || !hasSize(item) || isLocked(item) || item.widthIn == null) {
        return false;
      }
      return item.widthIn >= FRIDGE_PLAUSIBLE_MIN_IN && item.widthIn <= FRIDGE_PLAUSIBLE_MAX_IN;
    }) ?? null;
  const fridgeBridge = fridge ? findOverlapping(items, fridge, ["wall_cabinet"], true) : null;
  const fridgeWidth = fridge ? FLIP_STANDARD_FRIDGE_WIDTH_IN : null;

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
    baseRatios.push(FLIP_STANDARD_DISHWASHER_WIDTH_IN / locks.dishwasher.widthIn);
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
    setWidth(locks.dishwasher, FLIP_STANDARD_DISHWASHER_WIDTH_IN);
    notes.push("Dishwasher locked to the standard 24 in width.");
  }
  if (locks.fridge && locks.fridgeWidth) {
    setWidth(locks.fridge, locks.fridgeWidth);
    if (locks.fridgeBridge) setWidth(locks.fridgeBridge, locks.fridgeWidth);
    notes.push("Refrigerator opening and over-fridge bridge locked to 36 in.");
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
    const combined = roundInches(left.widthIn + right.widthIn + Math.max(0, gap));
    const matched = nearestFlipStandardWidth(
      combined,
      FLIP_STANDARD_DOUBLE_DOOR_UPPER_WIDTHS_IN,
      FLIP_DOUBLE_DOOR_MATCH_TOLERANCE_IN,
    );
    if (matched == null) continue;
    const heightIn =
      typeof left.heightIn === "number" && typeof right.heightIn === "number"
        ? roundInches((left.heightIn + right.heightIn) / 2)
        : left.heightIn ?? right.heightIn;
    const bottomIn =
      typeof left.bottomIn === "number" && typeof right.bottomIn === "number"
        ? roundInches(Math.min(left.bottomIn, right.bottomIn))
        : left.bottomIn ?? right.bottomIn;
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
  for (const item of items) {
    if (isLocked(item) || !hasSize(item)) continue;
    if (item.kind === "base_cabinet" || item.kind === "wall_cabinet" || item.kind === "tall_cabinet") {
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
  alignStack(locks.fridge, [locks.fridgeBridge]);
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
      if (originalLeft >= block.leftIn - 1 && cursor < itemRight(block)) {
        cursor = itemRight(block);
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
    .filter((item) => kinds.includes(item.kind) && hasSize(item) && !skip.has(item))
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
    .filter((item) => kinds.includes(item.kind) && hasSize(item))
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

/**
 * Calibrate AI-detected kitchen items after perspective correction.
 * Original `ai*` measurements stay on each item; live widths and left edges
 * are the calibrated values the check screen shows.
 */
export function calibrateFlipKitchenDetection(
  input: FlipKitchenCalibrationInput,
): FlipKitchenCalibrationResult {
  const notes: string[] = [];
  let items = input.items.map(cloneItem);
  const wallLengthIn = input.wallLengthIn;
  if (!Number.isFinite(wallLengthIn) || wallLengthIn <= 0) {
    return { items, notes };
  }

  convertFalseWideFillers(items, notes);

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
  items = mergePairedUpperDoors(items, notes);
  snapCabinetsAndPanels(items, notes);

  const refreshed = identifyApplianceLocks(items);
  alignApplianceStacks(refreshed);
  const stackedUppers = new Set<FlipPreparedItem>(
    [refreshed.microwave, refreshed.rangeBridge, refreshed.fridgeBridge].filter(
      (item): item is FlipPreparedItem => item != null,
    ),
  );
  for (const item of items) {
    if (item.kind === "hood" || item.kind === "microwave") stackedUppers.add(item);
  }

  packRun(
    items,
    ["base_cabinet", "tall_cabinet", "base_filler", "end_panel", "range", "refrigerator", "dishwasher"],
    wallLengthIn,
  );
  packUpperRun(items, wallLengthIn, Array.from(stackedUppers));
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
    [refreshed.rangeBridge, refreshed.fridgeBridge].filter((item): item is FlipPreparedItem => item != null),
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

  if (notes.length > 0) {
    notes.unshift("Kitchen-logic calibration adjusted the AI estimates; original photo measurements are kept.");
  }
  return { items, notes };
}

export const FLIP_CALIBRATION_STANDARD_WIDTHS = FLIP_STANDARD_CABINET_WIDTHS_IN;
