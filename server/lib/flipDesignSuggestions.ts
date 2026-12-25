/**
 * Design-improvement suggestions for Flip My Kitchen wall detection.
 *
 * Detection keeps the photo measurement. When a standard upper sits beside a
 * wide wall filler (or an unboxed gap) and the next catalog width would cover
 * that span with fewer pieces, this pass emits a structured suggestion instead
 * of rewriting the detected cabinet.
 */

import type { FlipDesignSuggestion, FlipItemKind } from "../../shared/flipLayout";

export type { FlipDesignSuggestion };

export const FLIP_DESIGN_WALL_CABINET_WIDTHS_IN = [9, 12, 15, 18, 21, 24, 27, 30, 33, 36] as const;
export const FLIP_DESIGN_MIN_UPPER_WIDTH_IN = 9;
export const FLIP_DESIGN_MAX_UPPER_WIDTH_IN = 33;
export const FLIP_DESIGN_MAX_SUGGESTED_WIDTH_IN = 36;
export const FLIP_DESIGN_MIN_FILLER_WIDTH_IN = 2.25;
export const FLIP_DESIGN_COMBINED_TOLERANCE_IN = 0.75;
export const FLIP_DESIGN_ADJACENT_GAP_IN = 1.25;
export const FLIP_DESIGN_BASE_MATCH_TOLERANCE_IN = 0.75;
export const FLIP_DESIGN_BASE_OVERLAP_MIN_IN = 0.5;

export type FlipDesignSuggestionItem = {
  kind: FlipItemKind | string;
  label?: string | null;
  leftIn?: number | null;
  widthIn?: number | null;
  heightIn?: number | null;
  bottomIn?: number | null;
  notes?: string | null;
};

type SizedItem = FlipDesignSuggestionItem & {
  leftIn: number;
  widthIn: number;
};

type AdjacentSpan = {
  fillerLabel: string | null;
  fillerWidthIn: number;
  side: "left" | "right";
};

function roundInches(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function hasSize(item: FlipDesignSuggestionItem): item is SizedItem {
  return (
    typeof item.leftIn === "number" &&
    Number.isFinite(item.leftIn) &&
    typeof item.widthIn === "number" &&
    Number.isFinite(item.widthIn) &&
    item.widthIn > 0
  );
}

function itemRight(item: SizedItem): number {
  return item.leftIn + item.widthIn;
}

function itemText(item: FlipDesignSuggestionItem): string {
  return `${item.label ?? ""} ${item.notes ?? ""}`.toLowerCase();
}

function formatInches(value: number): string {
  const rounded = roundInches(value);
  const whole = Math.trunc(rounded);
  const fraction = Math.abs(rounded - whole);
  if (fraction < 0.01) return `${whole}"`;
  if (Math.abs(fraction - 0.5) < 0.01) return `${whole}½"`;
  if (Math.abs(fraction - 0.25) < 0.01) return `${whole}¼"`;
  if (Math.abs(fraction - 0.75) < 0.01) return `${whole}¾"`;
  return `${rounded}"`;
}

function nearestCatalogWidth(widthIn: number): number | null {
  let best: number | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const standard of FLIP_DESIGN_WALL_CABINET_WIDTHS_IN) {
    const delta = Math.abs(widthIn - standard);
    if (delta < bestDelta) {
      best = standard;
      bestDelta = delta;
    }
  }
  return best != null && bestDelta <= 1.5 ? best : null;
}

function horizontalOverlap(
  leftA: number,
  widthA: number,
  leftB: number,
  widthB: number,
): number {
  return Math.max(0, Math.min(leftA + widthA, leftB + widthB) - Math.max(leftA, leftB));
}

function isBridgeUpper(item: SizedItem, items: readonly FlipDesignSuggestionItem[]): boolean {
  const text = itemText(item);
  if (/bridge|over[- ]fridge|over[- ]range|over[- ]microwave|over[- ]the[- ]range/.test(text)) {
    return true;
  }
  const height = item.heightIn ?? 0;
  const bottom = item.bottomIn ?? 0;
  if (height > 0 && height <= 24 && bottom >= 54) {
    return items.some((other) => {
      if (!hasSize(other) || other === item) return false;
      if (other.kind !== "refrigerator" && other.kind !== "range" && other.kind !== "microwave") {
        return false;
      }
      const overlap = horizontalOverlap(item.leftIn, item.widthIn, other.leftIn, other.widthIn);
      const span = Math.min(item.widthIn, other.widthIn);
      return span > 0 && overlap / span >= 0.35;
    });
  }
  return false;
}

function isCornerUpper(item: FlipDesignSuggestionItem): boolean {
  return /corner|lazy[- ]?susan|blind[- ]corner|\bwdc\b|diagonal/.test(itemText(item));
}

function isInspectableUpper(item: FlipDesignSuggestionItem, items: readonly FlipDesignSuggestionItem[]): item is SizedItem {
  if (item.kind !== "wall_cabinet" || !hasSize(item)) return false;
  if (item.widthIn + 0.001 < FLIP_DESIGN_MIN_UPPER_WIDTH_IN) return false;
  if (item.widthIn - 0.001 > FLIP_DESIGN_MAX_UPPER_WIDTH_IN) return false;
  if (isCornerUpper(item) || isBridgeUpper(item, items)) return false;
  return true;
}

function isUpperNeighborKind(kind: string): boolean {
  return (
    kind === "wall_cabinet" ||
    kind === "wall_filler" ||
    kind === "hood" ||
    kind === "microwave" ||
    kind === "refrigerator" ||
    kind === "tall_cabinet" ||
    kind === "window"
  );
}

function adjacentFillers(upper: SizedItem, items: readonly FlipDesignSuggestionItem[]): AdjacentSpan[] {
  const spans: AdjacentSpan[] = [];
  for (const item of items) {
    if (item === upper || item.kind !== "wall_filler" || !hasSize(item)) continue;
    if (item.widthIn + 0.001 < FLIP_DESIGN_MIN_FILLER_WIDTH_IN) continue;
    const rightGap = item.leftIn - itemRight(upper);
    const leftGap = upper.leftIn - itemRight(item);
    if (rightGap >= -0.5 && rightGap <= FLIP_DESIGN_ADJACENT_GAP_IN) {
      spans.push({
        fillerLabel: item.label?.trim() || null,
        fillerWidthIn: roundInches(item.widthIn),
        side: "right",
      });
    } else if (leftGap >= -0.5 && leftGap <= FLIP_DESIGN_ADJACENT_GAP_IN) {
      spans.push({
        fillerLabel: item.label?.trim() || null,
        fillerWidthIn: roundInches(item.widthIn),
        side: "left",
      });
    }
  }
  return spans;
}

function unboxedGapBesideUpper(
  upper: SizedItem,
  items: readonly FlipDesignSuggestionItem[],
  side: "left" | "right",
): AdjacentSpan | null {
  const neighbors = items.filter((item) => item !== upper && hasSize(item) && isUpperNeighborKind(String(item.kind)));
  let nearest: SizedItem | null = null;
  let nearestGap = Number.POSITIVE_INFINITY;
  for (const neighbor of neighbors) {
    if (!hasSize(neighbor)) continue;
    const gap =
      side === "right" ? neighbor.leftIn - itemRight(upper) : upper.leftIn - itemRight(neighbor);
    if (gap < -0.25) continue;
    if (gap < nearestGap) {
      nearest = neighbor;
      nearestGap = gap;
    }
  }
  if (!nearest || nearestGap + 0.001 < FLIP_DESIGN_MIN_FILLER_WIDTH_IN) return null;
  const occupied = items.some((item) => {
    if (item === upper || item === nearest || !hasSize(item)) return false;
    if (item.kind !== "wall_filler" && item.kind !== "wall_cabinet") return false;
    const gapLeft = side === "right" ? itemRight(upper) : itemRight(nearest!);
    const gapRight = side === "right" ? nearest!.leftIn : upper.leftIn;
    return horizontalOverlap(item.leftIn, item.widthIn, gapLeft, Math.max(0, gapRight - gapLeft)) > 0.25;
  });
  if (occupied) return null;
  return {
    fillerLabel: null,
    fillerWidthIn: roundInches(nearestGap),
    side,
  };
}

function chooseSuggestedWidth(currentWidthIn: number, fillerWidthIn: number): number | null {
  const currentCatalog = nearestCatalogWidth(currentWidthIn) ?? roundInches(currentWidthIn);
  const combined = currentWidthIn + fillerWidthIn;
  const maxAllowed = combined + FLIP_DESIGN_COMBINED_TOLERANCE_IN;
  const candidates = FLIP_DESIGN_WALL_CABINET_WIDTHS_IN.filter((width) => {
    if (width <= currentCatalog + 0.001) return false;
    if (width > FLIP_DESIGN_MAX_SUGGESTED_WIDTH_IN) return false;
    const step = width - currentCatalog;
    if (Math.abs(step - 3) > 0.05 && Math.abs(step - 6) > 0.05) return false;
    return width <= maxAllowed + 0.001;
  });
  if (candidates.length === 0) return null;
  const suggested = candidates[candidates.length - 1]!;
  const remaining = Math.max(0, combined - suggested);
  if (remaining + 0.05 >= fillerWidthIn) return null;
  return suggested;
}

function matchingBaseUnderUpper(
  upper: SizedItem,
  suggestedWidthIn: number,
  items: readonly FlipDesignSuggestionItem[],
): { label: string | null; widthIn: number } | null {
  let best: { label: string | null; widthIn: number; overlap: number } | null = null;
  for (const item of items) {
    if (item.kind !== "base_cabinet" || !hasSize(item)) continue;
    const overlap = horizontalOverlap(upper.leftIn, upper.widthIn, item.leftIn, item.widthIn);
    if (overlap < FLIP_DESIGN_BASE_OVERLAP_MIN_IN) continue;
    if (Math.abs(item.widthIn - suggestedWidthIn) > FLIP_DESIGN_BASE_MATCH_TOLERANCE_IN) continue;
    if (!best || overlap > best.overlap) {
      best = {
        label: item.label?.trim() || null,
        widthIn: roundInches(item.widthIn),
        overlap,
      };
    }
  }
  return best ? { label: best.label, widthIn: best.widthIn } : null;
}

function suggestionCopy(input: {
  currentWidthIn: number;
  suggestedWidthIn: number;
  remainingFillerIn: number;
  matchingBaseWidthIn: number | null;
}): { title: string; summary: string } {
  const current = formatInches(input.currentWidthIn);
  const suggested = formatInches(input.suggestedWidthIn);
  const title = `Replace ${current} wall cabinet with ${suggested} wall cabinet`;
  const fillerOutcome =
    input.remainingFillerIn <= 0.05
      ? "eliminates the filler"
      : `reduces the filler to ${formatInches(input.remainingFillerIn)}`;
  const swap = `Swapping the ${current} upper + filler for a ${suggested} wall cabinet gives the same coverage with fewer pieces and ${fillerOutcome}.`;
  const summary =
    input.matchingBaseWidthIn != null
      ? `A ${formatInches(input.matchingBaseWidthIn)} base cabinet sits directly below. ${swap}`
      : swap;
  return { title, summary };
}

function suggestionId(label: string, leftIn: number, suggestedWidthIn: number): string {
  const slug = label.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "") || "upper";
  return `replace_upper_eliminate_filler:${slug}:${roundInches(leftIn)}:${suggestedWidthIn}`;
}

/**
 * Inspect calibrated wall items and return design-improvement suggestions.
 * Detected cabinet widths are not modified.
 */
export function buildFlipDesignSuggestions(
  items: readonly FlipDesignSuggestionItem[],
): FlipDesignSuggestion[] {
  const suggestions: FlipDesignSuggestion[] = [];
  const usedUppers = new Set<SizedItem>();

  for (const item of items) {
    if (!isInspectableUpper(item, items) || usedUppers.has(item)) continue;
    const spans = [
      ...adjacentFillers(item, items),
      unboxedGapBesideUpper(item, items, "right"),
      unboxedGapBesideUpper(item, items, "left"),
    ].filter((span): span is AdjacentSpan => span != null);
    if (spans.length === 0) continue;

    let best: {
      span: AdjacentSpan;
      suggestedWidthIn: number;
      remainingFillerIn: number;
    } | null = null;
    for (const span of spans) {
      const suggestedWidthIn = chooseSuggestedWidth(item.widthIn, span.fillerWidthIn);
      if (suggestedWidthIn == null) continue;
      const remainingFillerIn = roundInches(Math.max(0, item.widthIn + span.fillerWidthIn - suggestedWidthIn));
      if (
        !best ||
        remainingFillerIn < best.remainingFillerIn - 0.001 ||
        (Math.abs(remainingFillerIn - best.remainingFillerIn) <= 0.001 &&
          span.fillerWidthIn > best.span.fillerWidthIn)
      ) {
        best = { span, suggestedWidthIn, remainingFillerIn };
      }
    }
    if (!best) continue;

    const currentWidthIn = roundInches(nearestCatalogWidth(item.widthIn) ?? item.widthIn);
    const matchingBase = matchingBaseUnderUpper(item, best.suggestedWidthIn, items);
    const copy = suggestionCopy({
      currentWidthIn,
      suggestedWidthIn: best.suggestedWidthIn,
      remainingFillerIn: best.remainingFillerIn,
      matchingBaseWidthIn: matchingBase?.widthIn ?? null,
    });
    const currentItemLabel = item.label?.trim() || "Wall cabinet";
    suggestions.push({
      id: suggestionId(currentItemLabel, item.leftIn, best.suggestedWidthIn),
      kind: "replace_upper_eliminate_filler",
      title: copy.title,
      summary: copy.summary,
      currentItemLabel,
      currentWidthIn,
      suggestedWidthIn: best.suggestedWidthIn,
      fillerLabel: best.span.fillerLabel,
      fillerWidthIn: best.span.fillerWidthIn,
      remainingFillerIn: best.remainingFillerIn,
      matchingBaseLabel: matchingBase?.label ?? null,
      matchingBaseWidthIn: matchingBase?.widthIn ?? null,
      leftIn: roundInches(item.leftIn),
    });
    usedUppers.add(item);
  }

  return suggestions.sort((a, b) => a.leftIn - b.leftIn);
}
