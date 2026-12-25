/**
 * Tom's geometric Blind-Corner deduction rule (Dec 25, 2026).
 *
 * Easy Reach / Lazy Susan corner bases need >= 33 in along BOTH legs of a 90°
 * inside corner. A Blind Corner only needs 24 in return depth + 3 in filler
 * (27 in) on the return leg. If an appliance sits closer than 33 in to that
 * corner, the corner base cannot be Easy Reach or Lazy Susan.
 *
 * Classification is stored on the item label (`BBC` / `blind_corner`) while
 * `kind` remains `base_cabinet`, matching the existing detected-item enum.
 */

import {
  FLIP_BLIND_CORNER_RETURN_LEG_IN,
  FLIP_CORNER_BASE_MIN_WIDTH_IN,
  FLIP_EASY_REACH_CORNER_MIN_IN,
  type FlipCornerBaseClass,
} from "./flipLayout";

export const FLIP_BLIND_CORNER_RULE_NOTE =
  "Geometric rule: an appliance is closer than 33 in to the 90° inside corner, so this corner base is a Blind Corner (blind_corner / BBC).";

const CORNER_ENDPOINT_TOLERANCE_IN = 3;
const NINETY_DEGREE_TOLERANCE = 15;

const FLOOR_APPLIANCE_KINDS = new Set(["dishwasher", "range", "refrigerator", "sink"]);

export type FlipCornerRuleItem = {
  kind: string;
  label: string;
  leftIn: number | null;
  widthIn: number | null;
  notes?: string | null;
};

export type FlipCornerRuleEnd = "left" | "right";

export type FlipCornerRuleWall<TItem extends FlipCornerRuleItem = FlipCornerRuleItem> = {
  items: TItem[];
  lengthIn: number | null;
  cornerEnd: FlipCornerRuleEnd;
};

function finite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function positive(value: number | null | undefined): number | null {
  const next = finite(value);
  return next != null && next > 0 ? next : null;
}

function itemText(item: Pick<FlipCornerRuleItem, "kind" | "label">): string {
  return `${item.kind} ${item.label}`.toLowerCase();
}

export function isFlipNinetyDegreeCorner(angleDeg: number | null | undefined): boolean {
  if (angleDeg == null || !Number.isFinite(angleDeg)) return true;
  return Math.abs(angleDeg - 90) <= NINETY_DEGREE_TOLERANCE;
}

export function isFlipBlindCornerItem(item: Pick<FlipCornerRuleItem, "kind" | "label">): boolean {
  const text = itemText(item);
  return (
    item.kind === "blind_corner" ||
    /\bblind[_ -]?corner\b/.test(text) ||
    /\bbbc[a-z0-9/-]*\b/.test(text)
  );
}

export function isFlipEasyReachItem(item: Pick<FlipCornerRuleItem, "kind" | "label">): boolean {
  const text = itemText(item);
  return (
    item.kind === "easy_reach" ||
    /\beasy[_ -]?reach\b/.test(text) ||
    /\b(erb?\d*|ber\d*)\b/.test(text)
  );
}

export function isFlipLazySusanItem(item: Pick<FlipCornerRuleItem, "kind" | "label">): boolean {
  const text = itemText(item);
  return (
    item.kind === "lazy_susan" ||
    /\blazy[_ -]?susan\b/.test(text) ||
    /\b(lsb?\d*|ls\d+)\b/.test(text)
  );
}

export function isFlipEasyReachOrLazySusanItem(
  item: Pick<FlipCornerRuleItem, "kind" | "label">,
): boolean {
  return isFlipEasyReachItem(item) || isFlipLazySusanItem(item);
}

export function classifyFlipCornerBase(
  item: Pick<FlipCornerRuleItem, "kind" | "label">,
): FlipCornerBaseClass {
  if (isFlipBlindCornerItem(item)) return "blind_corner";
  if (isFlipLazySusanItem(item)) return "lazy_susan";
  if (isFlipEasyReachItem(item)) return "easy_reach";
  return "base";
}

export function isFlipCornerBaseCabinetItem(
  item: Pick<FlipCornerRuleItem, "kind" | "label" | "widthIn">,
): boolean {
  if (item.kind === "wall_cabinet" || item.kind === "wall_filler") return false;
  if (isFlipBlindCornerItem(item) || isFlipEasyReachOrLazySusanItem(item)) return true;
  if (/\bcorner\b/.test(itemText(item)) && item.kind !== "wall_cabinet") return true;
  if (item.kind !== "base_cabinet" && item.kind !== "blind_corner") return false;
  const width = positive(item.widthIn);
  return width != null && width + 0.05 >= FLIP_CORNER_BASE_MIN_WIDTH_IN;
}

export function flipBlindCornerLabel(item: Pick<FlipCornerRuleItem, "widthIn">): string {
  const width = positive(item.widthIn);
  return width != null ? `BBC${Math.round(width)}` : "BBC";
}

function resolvedWallLengthIn(
  lengthIn: number | null | undefined,
  items: readonly FlipCornerRuleItem[],
): number | null {
  const supplied = positive(lengthIn);
  if (supplied != null) return supplied;
  let maxRight = 0;
  for (const item of items) {
    const left = finite(item.leftIn);
    const width = positive(item.widthIn);
    if (left == null || width == null) continue;
    maxRight = Math.max(maxRight, left + width);
  }
  return maxRight > 0 ? maxRight : null;
}

function sitsAtCornerEnd(
  item: FlipCornerRuleItem,
  wallLengthIn: number | null,
  end: FlipCornerRuleEnd,
): boolean {
  const left = finite(item.leftIn);
  const width = positive(item.widthIn);
  if (left == null || width == null) return false;
  if (end === "left") return left <= CORNER_ENDPOINT_TOLERANCE_IN;
  if (wallLengthIn == null) return false;
  return left + width >= wallLengthIn - CORNER_ENDPOINT_TOLERANCE_IN;
}

export function findFlipCornerBaseCabinet<TItem extends FlipCornerRuleItem>(
  items: readonly TItem[],
  wallLengthIn: number | null,
  cornerEnd: FlipCornerRuleEnd,
): TItem | null {
  const lengthIn = resolvedWallLengthIn(wallLengthIn, items);
  let best: TItem | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    if (!isFlipCornerBaseCabinetItem(item) || !sitsAtCornerEnd(item, lengthIn, cornerEnd)) continue;
    const classified = classifyFlipCornerBase(item);
    const classScore =
      classified === "blind_corner" || classified === "easy_reach" || classified === "lazy_susan"
        ? 100
        : 0;
    const left = finite(item.leftIn) ?? 0;
    const width = positive(item.widthIn) ?? 0;
    const edgeDistance =
      cornerEnd === "left" ? left : Math.max(0, (lengthIn ?? left + width) - (left + width));
    const score = classScore - edgeDistance;
    if (score > bestScore) {
      best = item;
      bestScore = score;
    }
  }
  return best;
}

export function applianceDistanceFromCornerIn(
  item: FlipCornerRuleItem,
  wallLengthIn: number | null,
  cornerEnd: FlipCornerRuleEnd,
): number | null {
  if (!FLOOR_APPLIANCE_KINDS.has(item.kind)) return null;
  const left = finite(item.leftIn);
  const width = positive(item.widthIn);
  if (left == null || width == null) return null;
  if (cornerEnd === "left") return Math.max(0, left);
  const lengthIn = resolvedWallLengthIn(wallLengthIn, [item]);
  if (lengthIn == null) return null;
  return Math.max(0, lengthIn - (left + width));
}

export function nearestFlipApplianceDistanceFromCornerIn(
  wall: Pick<FlipCornerRuleWall, "items" | "lengthIn" | "cornerEnd">,
): number | null {
  let nearest: number | null = null;
  for (const item of wall.items) {
    const distance = applianceDistanceFromCornerIn(item, wall.lengthIn, wall.cornerEnd);
    if (distance == null) continue;
    nearest = nearest == null ? distance : Math.min(nearest, distance);
  }
  return nearest;
}

/**
 * True when the nearest appliance is closer than 33 in to the 90° inside
 * corner, so Easy Reach / Lazy Susan cannot physically fit.
 */
export function deduceBlindCornerFromApplianceDistance(
  nearestApplianceDistanceIn: number | null | undefined,
): boolean {
  return (
    typeof nearestApplianceDistanceIn === "number" &&
    Number.isFinite(nearestApplianceDistanceIn) &&
    nearestApplianceDistanceIn < FLIP_EASY_REACH_CORNER_MIN_IN
  );
}

function nearestDistanceAcrossLegs(
  legs: ReadonlyArray<Pick<FlipCornerRuleWall, "items" | "lengthIn" | "cornerEnd">>,
): number | null {
  let nearest: number | null = null;
  for (const leg of legs) {
    const distance = nearestFlipApplianceDistanceFromCornerIn(leg);
    if (distance == null) continue;
    nearest = nearest == null ? distance : Math.min(nearest, distance);
  }
  return nearest;
}

function appendNote(item: FlipCornerRuleItem, note: string): void {
  const current = typeof item.notes === "string" ? item.notes.trim() : "";
  if (current.includes(note)) return;
  item.notes = current ? `${current} ${note}` : note;
}

function reclassifyCornerCabinetAsBlindCorner(item: FlipCornerRuleItem): boolean {
  if (isFlipBlindCornerItem(item) && /^BBC/i.test(item.label.trim())) {
    appendNote(item, FLIP_BLIND_CORNER_RULE_NOTE);
    return false;
  }
  item.label = flipBlindCornerLabel(item);
  if (item.kind === "blind_corner" || item.kind === "easy_reach" || item.kind === "lazy_susan") {
    item.kind = "base_cabinet";
  }
  appendNote(item, FLIP_BLIND_CORNER_RULE_NOTE);
  return true;
}

/**
 * Apply the hard geometric rule at one 90° inside corner. Mutates corner-base
 * labels in place. Returns true when any cabinet was reclassified.
 */
export function enforceGeometricBlindCornerRule<TItem extends FlipCornerRuleItem>(input: {
  wall: FlipCornerRuleWall<TItem>;
  otherWall?: FlipCornerRuleWall<TItem> | null;
}): boolean {
  const legs = input.otherWall ? [input.wall, input.otherWall] : [input.wall];
  const nearest = nearestDistanceAcrossLegs(legs);
  if (!deduceBlindCornerFromApplianceDistance(nearest)) return false;

  let changed = false;
  for (const leg of legs) {
    const corner = findFlipCornerBaseCabinet(leg.items, leg.lengthIn, leg.cornerEnd);
    if (!corner) continue;
    const classified = classifyFlipCornerBase(corner);
    if (
      classified === "easy_reach" ||
      classified === "lazy_susan" ||
      classified === "base" ||
      classified === "blind_corner"
    ) {
      if (reclassifyCornerCabinetAsBlindCorner(corner)) changed = true;
    }
  }
  return changed;
}

export {
  FLIP_BLIND_CORNER_RETURN_LEG_IN,
  FLIP_EASY_REACH_CORNER_MIN_IN,
};
