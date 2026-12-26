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

export const FLIP_DEFAULT_CORNER_BASE_NOTE =
  "Default corner rule: when a 90° inside-corner base is uncertain and the Blind Corner rule does not apply, use a 36 in Easy Reach / Lazy Susan (LS36 / ER36).";

export const FLIP_CORNER_UPPER_DEDUCTION_NOTE =
  "Upper-to-lower corner deduction: a 24 in diagonal corner upper beside a 12 in or 9 in wall cabinet implies a 36 in or 33 in corner base underneath.";

export const FLIP_DEFAULT_CORNER_BASE_WIDTH_IN = 36;
export const FLIP_THIRTY_THREE_CORNER_BASE_WIDTH_IN = 33;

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
  items: readonly TItem[];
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

function itemRight(item: FlipCornerRuleItem): number {
  return (finite(item.leftIn) ?? 0) + (positive(item.widthIn) ?? 0);
}

function isDiagonalCornerUpper(item: FlipCornerRuleItem): boolean {
  if (item.kind !== "wall_cabinet") return false;
  const text = itemText(item);
  const width = positive(item.widthIn);
  return (
    /\b(dcw\d*|wdc\d*|diagonal|corner[- ]?(upper|wall)|wall[- ]?corner)\b/.test(text) ||
    (width != null && Math.abs(width - 24) <= 2)
  );
}

function isNarrowCornerNeighborUpper(item: FlipCornerRuleItem, widthIn: 9 | 12): boolean {
  if (item.kind !== "wall_cabinet") return false;
  const width = positive(item.widthIn);
  if (width == null) return false;
  const text = itemText(item);
  if (widthIn === 12) {
    return Math.abs(width - 12) <= 1.6 || /\bw12[a-z0-9]*\b/.test(text);
  }
  return Math.abs(width - 9) <= 1.6 || /\bw9[a-z0-9]*\b/.test(text);
}

function uppersAreAdjacent(left: FlipCornerRuleItem, right: FlipCornerRuleItem): boolean {
  return Math.abs(itemRight(left) - (finite(right.leftIn) ?? 0)) <= 2.5;
}

export function deduceCornerBaseWidthFromUppers(
  items: readonly FlipCornerRuleItem[],
  wallLengthIn: number | null,
  cornerEnd: FlipCornerRuleEnd,
): 33 | 36 | null {
  const uppers = items
    .filter((item) => item.kind === "wall_cabinet" && positive(item.widthIn) != null)
    .sort((a, b) => (finite(a.leftIn) ?? 0) - (finite(b.leftIn) ?? 0));
  for (let index = 0; index < uppers.length; index += 1) {
    const current = uppers[index]!;
    const next = uppers[index + 1];
    if (!next || !isDiagonalCornerUpper(current) && !isDiagonalCornerUpper(next)) continue;
    const pair =
      isDiagonalCornerUpper(current) && (isNarrowCornerNeighborUpper(next, 12) || isNarrowCornerNeighborUpper(next, 9))
        ? { corner: current, neighbor: next }
        : isDiagonalCornerUpper(next) && (isNarrowCornerNeighborUpper(current, 12) || isNarrowCornerNeighborUpper(current, 9))
          ? { corner: next, neighbor: current }
          : null;
    if (!pair) continue;
    const left = (finite(pair.corner.leftIn) ?? 0) <= (finite(pair.neighbor.leftIn) ?? 0) ? pair.corner : pair.neighbor;
    const right = left === pair.corner ? pair.neighbor : pair.corner;
    if (!uppersAreAdjacent(left, right) && Math.abs(itemRight(right) - (finite(left.leftIn) ?? 0)) > 2.5) {
      continue;
    }
    const atCorner =
      cornerEnd === "left"
        ? Math.min(finite(pair.corner.leftIn) ?? 0, finite(pair.neighbor.leftIn) ?? 0) <= 3
        : wallLengthIn != null &&
          Math.max(itemRight(pair.corner), itemRight(pair.neighbor)) >= wallLengthIn - 3;
    if (!atCorner && wallLengthIn != null) continue;
    return isNarrowCornerNeighborUpper(pair.neighbor, 9) || isNarrowCornerNeighborUpper(pair.corner, 9) ? 33 : 36;
  }
  return null;
}

function cornerBaseLabel(widthIn: 33 | 36): string {
  return widthIn === 33 ? "LS33" : "LS36";
}

function ensureCornerBaseWidth<TItem extends FlipCornerRuleItem>(
  items: readonly TItem[],
  wallLengthIn: number | null,
  cornerEnd: FlipCornerRuleEnd,
  widthIn: 33 | 36,
  note: string,
): boolean {
  const existing = findFlipCornerBaseCabinet(items, wallLengthIn, cornerEnd);
  if (existing) {
    if (isFlipBlindCornerItem(existing)) return false;
    const currentWidth = positive(existing.widthIn);
    let changed = false;
    if (currentWidth == null || Math.abs(currentWidth - widthIn) > 0.6) {
      existing.widthIn = widthIn;
      if (cornerEnd === "right" && wallLengthIn != null) {
        existing.leftIn = Math.max(0, wallLengthIn - widthIn);
      } else if (cornerEnd === "left") {
        existing.leftIn = finite(existing.leftIn) ?? 0;
      }
      changed = true;
    }
    if (!isFlipEasyReachOrLazySusanItem(existing)) {
      existing.label = cornerBaseLabel(widthIn);
      changed = true;
    } else if (
      (widthIn === 36 && !/\b(ls36|er36|erb36|lsb36|ber36)\b/i.test(existing.label)) ||
      (widthIn === 33 && !/\b(ls33|er33|erb33|lsb33|ber33)\b/i.test(existing.label))
    ) {
      existing.label = cornerBaseLabel(widthIn);
      changed = true;
    }
    appendNote(existing, note);
    return changed;
  }
  return false;
}

/**
 * After the Blind Corner rule, deduce or default the corner base from the
 * uppers above it. BBC always wins when an appliance is closer than 33 in.
 */
export function applyFlipCornerBaseDeductionRules<TItem extends FlipCornerRuleItem>(input: {
  wall: FlipCornerRuleWall<TItem>;
  otherWall?: FlipCornerRuleWall<TItem> | null;
}): boolean {
  const legs = input.otherWall ? [input.wall, input.otherWall] : [input.wall];
  const nearest = nearestDistanceAcrossLegs(legs);
  const forceBlind = deduceBlindCornerFromApplianceDistance(nearest);
  let changed = false;
  for (const leg of legs) {
    if (forceBlind) continue;
    const deduced = deduceCornerBaseWidthFromUppers(leg.items, leg.lengthIn, leg.cornerEnd);
    if (deduced) {
      if (ensureCornerBaseWidth(leg.items, leg.lengthIn, leg.cornerEnd, deduced, FLIP_CORNER_UPPER_DEDUCTION_NOTE)) {
        changed = true;
      }
      continue;
    }
    const corner = findFlipCornerBaseCabinet(leg.items, leg.lengthIn, leg.cornerEnd);
    if (!corner || isFlipBlindCornerItem(corner)) continue;
    const width = positive(corner.widthIn);
    if (width != null && Math.abs(width - 24) <= 1.1) continue;
    if (isFlipEasyReachOrLazySusanItem(corner)) continue;
    if (width != null && Math.abs(width - 33) <= 1.1) {
      corner.label = "LS33";
      appendNote(corner, FLIP_DEFAULT_CORNER_BASE_NOTE);
      changed = true;
      continue;
    }
    if (width != null && Math.abs(width - 36) <= 1.1) {
      corner.label = "LS36";
      appendNote(corner, FLIP_DEFAULT_CORNER_BASE_NOTE);
      changed = true;
      continue;
    }
    if (ensureCornerBaseWidth(leg.items, leg.lengthIn, leg.cornerEnd, 36, FLIP_DEFAULT_CORNER_BASE_NOTE)) {
      changed = true;
    }
  }
  return changed;
}

export {
  FLIP_BLIND_CORNER_RETURN_LEG_IN,
  FLIP_EASY_REACH_CORNER_MIN_IN,
};
