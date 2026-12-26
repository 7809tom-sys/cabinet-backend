/**
 * Size a run of cabinets from where they sit in the photo.
 *
 * With no wall measurement the AI's inches are a guess by eye, but its boxes follow
 * the real seams. A range or dishwasher in the run has a known width, so it is the
 * ruler for everything standing beside it on the same front plane.
 */
import { FLIP_STANDARD_CABINET_WIDTHS_IN } from "../../shared/flipLayout";

export type FlipRunBox = {
  key: number;
  kind: string;
  label: string;
  /** Left edge and width on the wall plane, in any consistent unit. */
  left: number;
  width: number;
  /** The upright box in the photo: x, y, width, height, each 0 to 1. */
  photo?: readonly number[];
  /** Hangs over a refrigerator or microwave, above the other uppers. */
  bridge?: boolean;
  /** What the AI said in inches. */
  saidLeftIn: number | null;
  saidWidthIn: number | null;
};
export type FlipRunSize = { key: number; leftIn: number; widthIn: number; corner?: boolean };
export type FlipRunHints = {
  /** Outlet and switch plate widths on the same plane as the boxes. A plate is 2.75 in wide. */
  plateWidths?: readonly number[];
  /** Where the run on the next wall ends in the photo, as a fraction of the photo width. */
  cornerX?: { left?: number; right?: number };
};
/** Key of the corner cabinet that was read as part of the base beside it. */
export const FLIP_ADDED_CORNER_KEY = { left: -1, right: -2 } as const;

const FLOOR = new Set(["base_cabinet", "tall_cabinet", "range", "refrigerator", "dishwasher"]);
const RULERS: Record<string, readonly number[]> = { range: [30, 36, 48], dishwasher: [24, 18] };
/** A front plane 24 in off the wall never measures more than this far from the ruler. */
const MAX_SCALE_DRIFT = 0.06;
const FRIDGES = [30, 33, 36, 42, 48] as const;
const MAX_MISS_IN = 1.5;
const PLATE_WIDTH_IN = 2.75;
const PLATE_TO_FRONT = 0.88;
const MAX_GAP_IN = 48;
const MAX_MISS_NO_RULER_IN = 1;
const CORNER_DEPTH_IN = 24;
const MAX_CORNER_STRIP_IN = 16;

const nearest = (value: number, sizes: readonly number[]) =>
  sizes.reduce((best, size) => (Math.abs(size - value) < Math.abs(best - value) ? size : best), sizes[0]!);

function sizesFor(kind: string): readonly number[] {
  if (kind === "range") return RULERS.range!;
  if (kind === "dishwasher") return RULERS.dishwasher!;
  if (kind === "tall_cabinet") return [18, 24, 30, 33, 36];
  return FLIP_STANDARD_CABINET_WIDTHS_IN;
}

function rulerWidth(box: FlipRunBox): number | null {
  const sizes = RULERS[box.kind];
  if (!sizes) return null;
  return box.saidWidthIn != null ? nearest(box.saidWidthIn, sizes) : sizes[0]!;
}

/** Shared seams are read twice, once from each side; use the middle of the two. */
function runEdges(run: readonly FlipRunBox[]): Array<{ from: number; to: number }> {
  const spans = run.map((box) => ({ from: box.left, to: box.left + box.width }));
  for (let index = 1; index < spans.length; index += 1) {
    const a = spans[index - 1]!;
    const b = spans[index]!;
    if (Math.abs(b.from - a.to) <= 0.12 * Math.min(run[index - 1]!.width, run[index]!.width)) a.to = b.from = (a.to + b.from) / 2;
  }
  return spans;
}

type Fit = { scale: number; widths: number[]; worst: number; cost: number };

/** Try scales close to the ruler and keep the one where the run adds up in stock sizes. */
function fitRun(run: readonly FlipRunBox[], widths: readonly number[], ruler: number, maxDrift = MAX_SCALE_DRIFT): Fit {
  const steps = Math.round(maxDrift / 0.005);
  let best: Fit | null = null;
  for (let step = -steps; step <= steps; step += 1) {
    const drift = step * 0.005;
    const scale = ruler * (1 + drift);
    const sizes = run.map((box, index) => rulerWidth(box) ?? (box.kind === "refrigerator" ? nearest(box.saidWidthIn ?? 36, FRIDGES) : nearest(widths[index]! * scale, sizesFor(box.kind))));
    // The side of a refrigerator shows in the photo, so its box always reads wide.
    const misses = run.map((box, index) => (box.kind === "refrigerator" || box.kind === "tall_cabinet" ? 0 : Math.abs(widths[index]! * scale - sizes[index]!)));
    // A 42 in base is rare; take it only when nothing else fits.
    const rare = sizes.filter((size, index) => size === 42 && run[index]!.kind === "base_cabinet").length * 4;
    const cost = rare + misses.reduce((sum, miss) => sum + miss * miss, 0) + (drift / (maxDrift / 2)) ** 2;
    if (!best || cost < best.cost) best = { scale, widths: sizes, worst: Math.max(...misses), cost };
  }
  return best!;
}

/**
 * Widths and positions for the floor run and the uppers over it, or null when the photo
 * has no ruler or the boxes do not agree with it.
 */
export function sizeFlipRunFromBoxes(boxes: readonly FlipRunBox[], corners: readonly ("left" | "right")[], hints: FlipRunHints = {}): FlipRunSize[] | null {
  const outline = sizeRun(boxes, corners, hints);
  const heights = byBaseHeights(boxes);
  const other = heights && sizeRun(heights, corners, { cornerX: hints.cornerX });
  if (!outline || !other) return (outline ?? other)?.sizes ?? null;
  return other.cost < outline.cost * 0.6 ? other.sizes : outline.sizes;
}

/**
 * The wall outline can be badly placed, and then every width is stretched. Base cabinets are
 * all one height, so how fast they shrink across the photo gives the angle a second way.
 */
function byBaseHeights(boxes: readonly FlipRunBox[]): FlipRunBox[] | null {
  const bases = boxes.filter((box) => box.kind === "base_cabinet" && box.photo && box.photo[3]! > 0.02).map((box) => ({ x: box.photo![0]! + box.photo![2]! / 2, h: box.photo![3]! }));
  if (bases.length < 3) return null;
  const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  const slopes = bases.flatMap((a, index) => bases.slice(index + 1).flatMap((b) => (Math.abs(b.x - a.x) > 0.02 ? [(b.h - a.h) / (b.x - a.x)] : [])));
  if (slopes.length === 0) return null;
  const slope = middle(slopes);
  const level = middle(bases.map((base) => base.h - slope * base.x));
  const height = (x: number) => level + slope * x;
  if (boxes.some((box) => !box.photo || height(box.photo[0]!) < 0.02 || height(box.photo[0]! + box.photo[2]!) < 0.02)) return null;
  const at = (x: number) => x / (level * height(x));
  if (Math.abs(level) < 0.02) return null;
  return boxes.map((box) => {
    const left = at(box.photo![0]!);
    return { ...box, left, width: at(box.photo![0]! + box.photo![2]!) - left };
  });
}

function sizeRun(boxes: readonly FlipRunBox[], corners: readonly ("left" | "right")[], hints: FlipRunHints): { sizes: FlipRunSize[]; cost: number } | null {
  const run = boxes.filter((box) => FLOOR.has(box.kind) && box.width > 0).sort((a, b) => a.left - b.left);
  if (run.length < 3) return null;
  // Boxes stacked on each other show no seams to measure.
  for (let index = 1; index < run.length; index += 1) {
    const overlap = run[index - 1]!.left + run[index - 1]!.width - run[index]!.left;
    if (overlap > 0.4 * Math.min(run[index - 1]!.width, run[index]!.width)) return null;
  }
  const spans = runEdges(run);
  const widths = spans.map((span) => span.to - span.from);
  const scales = run.flatMap((box, index) => { const known = rulerWidth(box); return known ? [known / widths[index]!] : []; }).sort((a, b) => a - b);
  if (scales.length > 0 && scales[scales.length - 1]! / scales[0]! > 1.15) return null;
  let fit: Fit;
  if (scales.length > 0) fit = fitRun(run, widths, scales[Math.floor(scales.length / 2)]!);
  else {
    // No appliance: the AI's inches are only a rough start. The cabinets' proportions must
    // then add up in stock sizes much more closely before they are believed.
    const said = run.reduce((sum, box) => sum + (box.saidWidthIn ?? NaN), 0);
    const seen = widths.reduce((sum, width) => sum + width, 0);
    if (!(said > 0) || !(seen > 0)) return null;
    // Outlet plates are the same size in every kitchen. They sit on the wall, a little behind
    // the cabinet fronts, and are small in the photo, so they steady the start, not the answer.
    const plates = [...(hints.plateWidths ?? [])].filter((width) => width > 0).sort((a, b) => a - b);
    const plate = plates.length > 0 ? (PLATE_WIDTH_IN / plates[Math.floor(plates.length / 2)]!) * PLATE_TO_FRONT : null;
    const start = plate != null && Math.abs(Math.log((plate * seen) / said)) < 0.4 ? Math.sqrt((said / seen) * plate) : said / seen;
    fit = fitRun(run, widths, start, 0.2);
    if (fit.worst > MAX_MISS_NO_RULER_IN) return null;
  }
  if (fit.worst > MAX_MISS_IN) return null;

  // A long hole wider than a doorway means cabinets there were not read.
  if (spans.some((span, index) => index > 0 && (span.from - spans[index - 1]!.to) * fit.scale > MAX_GAP_IN)) return null;

  // Lay the run out piece by piece; only a real opening leaves a space.
  const saidStart = run[0]!.saidLeftIn ?? 0;
  // Straight on, the whole corner cabinet can show; from inside the room only its strip does.
  const wholeCorner = saidStart < 9 && widths[0]! * fit.scale > 30;
  let at = corners.includes("left") && !wholeCorner ? CORNER_DEPTH_IN : saidStart < 9 ? 0 : saidStart;
  const placed: FlipRunSize[] = [];
  run.forEach((box, index) => {
    if (index > 0) {
      const gap = (spans[index]!.from - spans[index - 1]!.to) * fit.scale;
      if (gap > 3) at += Math.round(gap);
    }
    placed.push({ key: box.key, leftIn: at, widthIn: fit.widths[index]! });
    at += fit.widths[index]!;
  });

  // A narrow strip where the wall turns is the face of the corner cabinet; the
  // other 24 in is hidden behind the run on the next wall.
  const first = placed[0]!;
  const last = placed[placed.length - 1]!;
  const strips = (index: number) => run[index]!.kind === "base_cabinet" && widths[index]! * fit.scale <= MAX_CORNER_STRIP_IN;
  const baseSpans = placed.map((item) => ({ ...item }));
  // Both stock corner sizes, 33 and 36, show a strip of 9 or 12 in.
  const strip = (index: number) => (widths[index]! * fit.scale < 10.5 ? 9 : 12);
  if (corners.includes("left") && strips(0)) {
    const moved = CORNER_DEPTH_IN + strip(0) - (first.leftIn + first.widthIn);
    placed.forEach((item) => { item.leftIn += moved; });
    baseSpans.forEach((item) => { item.leftIn += moved; });
    Object.assign(first, { leftIn: 0, widthIn: CORNER_DEPTH_IN + strip(0), corner: true });
  }
  if (corners.includes("right") && strips(run.length - 1)) Object.assign(last, { widthIn: CORNER_DEPTH_IN + strip(run.length - 1), corner: true });

  // Every inside corner holds a corner cabinet. When the run starts right at the corner with a
  // full-width base, its 12 in strip was read together with the cabinet beside it.
  for (const side of ["left", "right"] as const) {
    const index = side === "left" ? 0 : run.length - 1;
    const piece = placed[index]!;
    const photo = run[index]!.photo;
    const cornerX = hints.cornerX?.[side];
    if (!corners.includes(side) || piece.corner || run[index]!.kind !== "base_cabinet" || !photo || cornerX == null) continue;
    if (side === "left" && wholeCorner) continue;
    const inchesPerPhoto = piece.widthIn / photo[2]!;
    const offset = (side === "left" ? photo[0]! - cornerX : cornerX - photo[0]! - photo[2]!) * inchesPerPhoto;
    const rest = piece.widthIn - 12;
    if (Math.abs(offset) > 5 || !(FLIP_STANDARD_CABINET_WIDTHS_IN as readonly number[]).includes(rest)) continue;
    piece.widthIn = baseSpans[index]!.widthIn = rest;
    if (side === "left") {
      piece.leftIn += 12;
      placed.push({ key: FLIP_ADDED_CORNER_KEY.left, leftIn: 0, widthIn: 36, corner: true });
    } else placed.push({ key: FLIP_ADDED_CORNER_KEY.right, leftIn: piece.leftIn + rest, widthIn: 36, corner: true });
    spans[index]![side === "left" ? "from" : "to"] += (side === "left" ? 1 : -1) * (12 / (rest + 12)) * widths[index]!;
    widths[index] = spans[index]!.to - spans[index]!.from;
    if (side === "left") baseSpans[index]!.leftIn += 12;
  }

  const toRun = (value: number) => {
    let index = spans.findIndex((span) => value <= span.to);
    if (index < 0) index = spans.length - 1;
    return baseSpans[index]!.leftIn + ((value - spans[index]!.from) / widths[index]!) * baseSpans[index]!.widthIn;
  };
  const uppers = boxes.filter((box) => (box.kind === "wall_cabinet" || box.kind === "hood" || box.kind === "microwave") && box.width > 0).sort((a, b) => a.left - b.left);
  const seams = Array.from(new Set(baseSpans.flatMap((item) => [item.leftIn, item.leftIn + item.widthIn])));
  placed.push(...placeUppers(uppers.map((box) => ({ box, from: toRun(box.left), to: toRun(box.left + box.width) })), seams, baseSpans, baseSpans.filter((_, index) => run[index]!.kind === "refrigerator" || run[index]!.kind === "tall_cabinet")));
  return { sizes: placed, cost: fit.cost };
}

type UpperSpan = { box: FlipRunBox; from: number; to: number };

/**
 * Uppers hang behind the front of the base run, so seen against it they shrink toward
 * the point straight ahead of the camera. Find that point and that shrink from all the
 * uppers together, then read each one as a stock size, preferring seams of the run below.
 */
function placeUppers(uppers: readonly UpperSpan[], seams: readonly number[], run: readonly FlipRunSize[], tall: readonly FlipRunSize[]): FlipRunSize[] {
  if (uppers.length === 0) return [];
  const start = Math.min(...run.map((item) => item.leftIn));
  const end = Math.max(...run.map((item) => item.leftIn + item.widthIn));
  let best: { cost: number; sizes: FlipRunSize[] } | null = null;
  for (let grow = 1; grow <= 1.2001; grow += 0.02) for (let part = -2; part <= 12; part += 1) {
    const ahead = start + ((end - start) * part) / 10;
    let cost = ((grow - 1.09) / 0.06) ** 2 + ((part - 5) / 5) ** 2;
    const sizes: FlipRunSize[] = [];
    for (const upper of uppers) {
      const from = ahead + (upper.from - ahead) * grow;
      const to = ahead + (upper.to - ahead) * grow;
      // The side facing the camera shows too, so the edge nearer the camera reads long.
      const fromError = (value: number) => (from > ahead + 6 ? Math.max(Math.abs(value - from) - (value > from ? 2.5 : 0), 0) : Math.abs(value - from));
      const toError = (value: number) => (to < ahead - 6 ? Math.max(Math.abs(value - to) - (value < to ? 2.5 : 0), 0) : Math.abs(value - to));
      let pick: { cost: number; leftIn: number; widthIn: number } | null = null;
      const stock: readonly number[] = upper.box.kind === "microwave" ? [30, 24] : upper.box.kind === "hood" ? [30, 36, 42, 48] : FLIP_STANDARD_CABINET_WIDTHS_IN;
      const starts = [...seams, ...stock.flatMap((size) => seams.map((seam) => seam - size))];
      for (const leftIn of starts) for (const widthIn of stock) {
        if (leftIn < 0) continue;
        const onSeams = Number(seams.includes(leftIn)) + Number(seams.includes(leftIn + widthIn));
        if (onSeams === 0) continue;
        // A standard-height upper cannot hang in front of a refrigerator or pantry.
        if (!upper.box.bridge && tall.some((item) => leftIn < item.leftIn + item.widthIn - 1 && leftIn + widthIn > item.leftIn + 1 && (from + to) / 2 < item.leftIn)) continue;
        const miss = fromError(leftIn) ** 2 + toError(leftIn + widthIn) ** 2 + (onSeams === 2 ? 0 : 12);
        if (!pick || miss < pick.cost) pick = { cost: miss, leftIn, widthIn };
      }
      if (!pick) return [];
      cost += pick.cost / 4;
      sizes.push({ key: upper.box.key, leftIn: pick.leftIn, widthIn: pick.widthIn });
    }
    // Two cabinets cannot hang in the same place.
    const row = sizes.filter((_, index) => !uppers[index]!.box.bridge);
    for (let index = 1; index < row.length; index += 1) cost += 4 * Math.max(0, row[index - 1]!.leftIn + row[index - 1]!.widthIn - row[index]!.leftIn);
    if (!best || cost < best.cost) best = { cost, sizes };
  }
  return best!.sizes;
}
