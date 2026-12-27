/**
 * Move the AI's cabinet edges onto the real seams in the photo.
 *
 * The AI knows what each cabinet is, but its edges wander by up to half a percent of the
 * photo, which is enough to turn a 15 into an 18. A seam is a line that runs the full height
 * of the cabinet front; the lines of a door panel stop short, so full-height lines win.
 */
import type { FlipDetectionAiResult } from "./flipWallDetection";

export type FlipGrayPhoto = { data: Uint8Array | Buffer; width: number; height: number };

const SNAPPED_KINDS = new Set(["base_cabinet", "wall_cabinet", "tall_cabinet", "dishwasher", "range"]);
/** How far a seam may be from where the AI put it, as a fraction of the photo width. */
const REACH = 0.011;
/** Gray levels a line must differ from what is beside it. */
const MIN_CONTRAST = 2.5;

type Edge = { x: number; top: number; bottom: number; size: number };
export type FlipSeam = { xTop: number; xBottom: number; coverage: number };

/** How strongly each pixel looks like part of an upright line or an upright step. */
function uprightLines(photo: FlipGrayPhoto): Float32Array {
  const { data, width, height } = photo;
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 3; x < width - 3; x += 1) {
      const at = row + x;
      const left = (data[at - 2]! + data[at - 3]!) / 2;
      const right = (data[at + 2]! + data[at + 3]!) / 2;
      const line = Math.max((left + right) / 2 - data[at]!, data[at]! - (left + right) / 2);
      out[at] = Math.max(line, Math.abs(right - left) * 0.7);
    }
  }
  return out;
}

type Tilt = { at: number; perWidth: number };
type Candidate = FlipSeam & { score: number; lean: number; middle: number };

/**
 * Search the lines near an edge. The gap between two cabinets always runs unbroken past the
 * drawer front, while the lines of a drawer or door panel stop short of its ends.
 */
function searchSeam(lines: Float32Array, photo: { width: number; height: number }, edge: Edge, hasDrawer: boolean, tilt: Tilt | null, contrast: number): Candidate | null {
  const { width, height } = photo;
  const rows = Math.round(edge.size * height);
  const top = Math.round(edge.top * height);
  if (rows < 40) return null;
  const reach = Math.max(4, Math.round(REACH * width));
  const start = edge.x * width;
  const expected = tilt ? (tilt.at + tilt.perWidth * edge.x) * rows : 0;
  const maxLean = tilt ? 3 : Math.min(30, rows * 0.12);
  const zoneRows = Math.round(rows * (hasDrawer ? 0.16 : 0.13));
  const last = Math.round(rows * 0.9);
  let best: Candidate | null = null;
  const hit = new Uint8Array(rows);
  for (let middle = Math.round(start) - reach; middle <= Math.round(start) + reach; middle += 1) {
    if (middle < 4 || middle > width - 5) continue;
    for (let lean = expected - maxLean; lean <= expected + maxLean + 0.01; lean += tilt ? 0.75 : 1.5) {
      let hits = 0;
      let strength = 0;
      for (let row = 0; row < last; row += 1) {
        const x = Math.round(middle + lean * (row / rows - 0.5));
        const y = top + row;
        const value = x > 0 && x < width - 1 && y >= 0 && y < height ? Math.max(lines[y * width + x]!, 0) : 0;
        hit[row] = value >= contrast ? 1 : 0;
        hits += hit[row]!;
        strength += Math.min(value, 60);
      }
      const whole = hits / last;
      let zone = 0;
      for (let from = 0; from <= rows * 0.15; from += 3) {
        let inside = 0;
        for (let row = from; row < from + zoneRows; row += 1) inside += hit[row]!;
        zone = Math.max(zone, inside / zoneRows);
      }
      if (zone < 0.85 && whole < 0.88) continue;
      const away = Math.abs(middle - start) / reach;
      const score = whole + 1.5 * zone + Math.min(strength / last, 60) * 0.01 - away * away * 0.35 - Math.abs(lean - expected) * 0.004;
      if (!best || score > best.score) {
        best = { score, lean: lean / rows, middle: middle / width, coverage: whole, xTop: (middle - lean / 2) / width, xBottom: (middle + lean / 2) / width };
      }
    }
  }
  return best;
}

/** Upright lines all lean toward one point, so the lean changes evenly across the photo. */
function photoTilt(found: readonly Candidate[]): Tilt | null {
  const clear = found.filter((seam) => seam.coverage >= 0.85);
  if (clear.length < 4) return null;
  const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  const slopes = clear.flatMap((a, index) => clear.slice(index + 1).flatMap((b) => (Math.abs(a.middle - b.middle) > 0.08 ? [(b.lean - a.lean) / (b.middle - a.middle)] : [])));
  if (slopes.length < 3) return null;
  const perWidth = middle(slopes);
  return { at: middle(clear.map((seam) => seam.lean - perWidth * seam.middle)), perWidth };
}

/** Same reply, with every cabinet edge that sits by a real seam moved onto it. */
export function snapFlipBoxesToSeams(ai: FlipDetectionAiResult, photo: FlipGrayPhoto): FlipDetectionAiResult {
  const lines = uprightLines(photo);
  type Boxed = { kind: string; bbox: number[] };
  const usable = (item: Boxed) => SNAPPED_KINDS.has(item.kind) && item.bbox.length >= 4 && item.bbox[2]! > 0 && item.bbox[3]! > 0;
  // Wood grain and camera noise make small lines everywhere; a seam must stand out from them.
  const contrastFor = (item: Boxed) => {
    const [x, y, w, h] = item.bbox as [number, number, number, number];
    const seen: number[] = [];
    for (let a = 1; a < 40; a += 1) for (let b = 1; b < 40; b += 1) {
      const px = Math.round((x + (w * a) / 40) * photo.width);
      const py = Math.round((y + (h * b) / 40) * photo.height);
      if (px >= 0 && px < photo.width && py >= 0 && py < photo.height) seen.push(lines[py * photo.width + px]!);
    }
    seen.sort((a, b) => a - b);
    return Math.max(MIN_CONTRAST, (seen[Math.floor(seen.length * 0.6)] ?? 0) * 2.2);
  };
  const seam = (item: Boxed, side: "left" | "right", tilt: Tilt | null) => {
    const [x, y, w, h] = item.bbox as [number, number, number, number];
    return searchSeam(lines, photo, { x: side === "left" ? x : x + w, top: y, bottom: y + h, size: h }, item.kind === "base_cabinet", tilt, contrastFor(item));
  };
  const everything = [...ai.items, ...(ai.adjacentWalls ?? []).flatMap((wall) => wall.items)].filter(usable);
  const tilt = photoTilt(everything.flatMap((item) => [seam(item, "left", null), seam(item, "right", null)]).filter((found): found is Candidate => found != null));
  const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0.5;
  const isUpper = (item: Boxed) => item.kind === "wall_cabinet" || item.kind === "hood";
  /**
   * Cabinet sides lean in a photo taken from above or below, so an upright box overstates the
   * width away from the center. Read both sides of every piece on one level row instead.
   */
  const onRow = (item: Boxed, left: Candidate | null, right: Candidate | null, row: number): [number, number, number] => {
    const [x, y, w, h] = item.bbox as [number, number, number, number];
    const center = y + h / 2;
    const read = (seam: Candidate | null, edge: number, side: 1 | -1) => {
      const lean = seam?.lean ?? (tilt ? tilt.at + tilt.perWidth * edge : 0);
      const slope = (lean * photo.height) / photo.width;
      const at = seam?.middle ?? edge + side * Math.abs(slope * h) / 2;
      return at + slope * (row - center);
    };
    return [read(left, x, 1), read(right, x + w, -1), row];
  };
  const snap = <T extends Boxed>(items: readonly T[]): T[] => {
    const rowOf = (upper: boolean) => middle(items.filter((item) => item.bbox.length >= 4 && item.bbox[2]! > 0 && isUpper(item) === upper && (upper || SNAPPED_KINDS.has(item.kind))).map((item) => item.bbox[1]! + item.bbox[3]! / 2));
    const floorRow = rowOf(false);
    const upperRow = rowOf(true);
    return items.map((item) => {
      if (item.bbox.length >= 4 && item.bbox[2]! > 0 && (item.kind === "hood" || item.kind === "refrigerator")) return { ...item, aiBbox: item.bbox, seam: onRow(item, null, null, isUpper(item) ? upperRow : floorRow) };
      if (!usable(item)) return item;
      const [x, y, w, h] = item.bbox as [number, number, number, number];
      const left = seam(item, "left", tilt);
      const right = seam(item, "right", tilt);
      const from = left ? Math.min(left.xTop, left.xBottom) : x;
      const to = right ? Math.max(right.xTop, right.xBottom) : x + w;
      const row = isUpper(item) ? upperRow : floorRow;
      if (to - from < 0.6 * w || to - from > 1.5 * w) return { ...item, aiBbox: item.bbox, seam: onRow(item, null, null, row) };
      return { ...item, aiBbox: item.bbox, bbox: [from, y, to - from, h], seam: onRow(item, left, right, row) };
    });
  };
  return {
    ...ai,
    items: snap(ai.items),
    adjacentWalls: ai.adjacentWalls?.map((wall) => ({ ...wall, items: snap(wall.items) })),
  };
}

/** Decode the photo the AI saw. Null when it cannot be read; the AI's boxes are then kept. */
export async function loadFlipGrayPhoto(source: Buffer | string): Promise<FlipGrayPhoto | null> {
  try {
    const sharp = (await import("sharp")).default;
    const buffer = typeof source === "string" ? Buffer.from(source.slice(source.indexOf(",") + 1), "base64") : source;
    const { data, info } = await sharp(buffer).rotate().resize({ width: 1600, withoutEnlargement: true }).grayscale().raw().toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch {
    return null;
  }
}
