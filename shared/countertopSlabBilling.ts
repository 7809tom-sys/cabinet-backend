/**
 * Countertop quote slab billing (Tom, Nov 25 2026).
 *
 * Countertop quotes are never paid through the cart. When a quote is saved
 * (Save Quote) or won (Mark Won), the admin can bill it on the CRM deal
 * invoice as ONE line built from the quote:
 *   "Corian countertop, 2 slabs, 32.5 sq ft needed, at $450.00 per slab = $900.00"
 * slabs = the per-piece fit on the product's slab (with the customer's seam
 * choice) when the quote carries pieces and a slab size (Tom, Nov 30 2026);
 * otherwise ceil(squareFeet / slab sq ft). Slabs are sold whole, no partials.
 * Nothing here is stored: it is computed from countertop_quotes.squareFeet,
 * material and quotedPrice, so no migration is needed.
 *
 * The same file lives in cabinet-frontend and cabinet-backend under shared/;
 * keep the two copies identical.
 */

/**
 * Corian standard sheet: 30" x 144" = 30 sq ft (12 mm and 19 mm sheets).
 * Source: Corian Solid Surface Sheet Products K-24016-NA and Product Overview
 * K-27478-NA, corian.com:
 * https://www.corian.com/bin/corianweb/pdf-inline?path=%2Fcontent%2Fdam%2Fcorian%2Fassets%2Fpdf%2Fdocuments%2Fen-us%2Fk-24016_corian_solid_surface_sheet_products.pdf
 * No waste factor: the repo's countertop slab math uses none.
 */
export const CORIAN_SHEET_WIDTH_IN = 30;
export const CORIAN_SHEET_LENGTH_IN = 144;
export const CORIAN_SHEET_SQ_FT = (CORIAN_SHEET_WIDTH_IN * CORIAN_SHEET_LENGTH_IN) / 144;

/**
 * Confirmed slab size (sq ft) per material. Only Corian is confirmed. Quartz
 * and granite are deliberately unset: they fall back to the Corian size and
 * the card and invoice line say "slab size not confirmed for <material>".
 * Add a real, sourced size here to confirm another material.
 */
export const COUNTERTOP_SLAB_SQ_FT_BY_MATERIAL: Record<string, number | undefined> = {
  corian: CORIAN_SHEET_SQ_FT,
  quartz: undefined,
  granite: undefined,
};

/** Size used when a material has no confirmed slab size. */
export const FALLBACK_SLAB_SQ_FT = CORIAN_SHEET_SQ_FT;

/**
 * ASSUMPTION (Tom did not say): the price typed on the quote card
 * (countertop_quotes.quotedPrice) is the price PER SLAB, so
 * total = slabs x quotedPrice. Flip to false if quotedPrice is the whole-job
 * total; the line then shows total / slabs as the per-slab price.
 */
export const QUOTED_PRICE_IS_PER_SLAB = true;

export interface CountertopSlabSize {
  /** Name shown on the line, e.g. "Corian" or "Quartz". */
  materialLabel: string;
  slabSqFt: number;
  /** False when the size is the Corian fallback for an unconfirmed material. */
  confirmed: boolean;
  /** "slab size not confirmed for Quartz", or null when confirmed. */
  warning: string | null;
}

function cleanText(material: unknown): string | null {
  return typeof material === "string" && material.trim() ? material.trim() : null;
}

/** Slab size for a quote's material. A blank material is billed as Corian. */
export function countertopSlabSize(material: unknown): CountertopSlabSize {
  const label = cleanText(material);
  if (!label) {
    return { materialLabel: "Corian", slabSqFt: CORIAN_SHEET_SQ_FT, confirmed: true, warning: null };
  }
  const lower = label.toLowerCase();
  const key = Object.keys(COUNTERTOP_SLAB_SQ_FT_BY_MATERIAL).find((k) => lower.includes(k));
  const size = key ? COUNTERTOP_SLAB_SQ_FT_BY_MATERIAL[key] : undefined;
  if (size && size > 0) return { materialLabel: label, slabSqFt: size, confirmed: true, warning: null };
  return {
    materialLabel: label,
    slabSqFt: FALLBACK_SLAB_SQ_FT,
    confirmed: false,
    warning: `slab size not confirmed for ${label}`,
  };
}

function positiveNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Whole slabs. With a slab layout (pieces + slab size + seam choice) it is the
 * per-piece fit; otherwise the fallback ceil(squareFeet / slabSqFt). Null for a
 * missing or zero area and no usable layout.
 */
export function slabsNeeded(squareFeet: unknown, slabSqFt: number = CORIAN_SHEET_SQ_FT, layout?: CountertopSlabLayout | null): number | null {
  const fromLayout = slabsFromLayout(layout);
  if (fromLayout) return fromLayout.slabs;
  const area = positiveNumber(squareFeet);
  if (area == null || !Number.isFinite(slabSqFt) || slabSqFt <= 0) return null;
  // Tiny tolerance so float noise (e.g. 2.0000000000000004) never adds a slab.
  return Math.ceil(area / slabSqFt - 1e-9);
}

// ── Per-piece slab fitting (Tom, Nov 30 2026) ─────────────────────────────────
//
// Slabs are counted by fitting each break-to-break countertop piece onto the
// product's real slab, not by dividing square feet (scraps from two pieces
// can't be joined). The customer chooses before ordering:
//  - "no-seams": a piece that fits a slab whole stays whole. A piece too big
//                for one slab is cut only where the slab size forces it, and
//                those cuts are shown and listed as seams.
//  - "seams":    cuts are allowed wherever they save slabs (fewest slabs, then
//                fewest cuts); no cut at all when it saves nothing.
// Cuts (Tom, 5:28 PM and 5:51 PM ET):
//  - An L or U piece is cut at its corners the way a fabricator would: at the
//    joints between its runs, into L-shaped or straight parts. A 45 degree
//    corner top always stays with one of its legs (never cut out alone).
//  - A straight cut ACROSS a run's length; every part keeps its true depth and
//    is at least MIN_SEAM_PART_IN long. Nothing is ever cut along the depth.
//  - Sinks (Tom, 6:31-6:37 PM ET): a cut stays SINK_SEAM_CLEARANCE_IN or more
//    from a sink cutout (over a cabinet wall). A cut exactly on the sink's
//    center line is allowed only when it saves a slab compared with every
//    legal cut clear of the sink. Never partly through the cutout off-center.
//  - Dishwashers: no cut over a dishwasher, or within
//    DISHWASHER_SEAM_CLEARANCE_IN of its width.
// Parts are fitted by their real outlines (an L part can take a straight part
// in its empty corner), on a SLAB_GRID_IN grid rounded outward, so placements
// never overlap and never leave the slab, whatever 90 degree turn is used. A
// part that can't fit even after every allowed cut is listed in `unplaced`
// and is never put on a slab.
// Pure and shared-safe: no client or server imports. The frontend sends each
// piece's run outlines and sink cutouts (plan inches); a piece without
// outlines is treated as a plain length x depth rectangle.

export type CountertopSeamMode = "no-seams" | "seams";
export const MIN_SEAM_PART_IN = 12;
export const SINK_SEAM_CLEARANCE_IN = 4;
/** How close a cut must be to the sink's center line to count as "on the center line". */
export const SINK_CENTER_TOLERANCE_IN = 0.25;
export const DISHWASHER_SEAM_CLEARANCE_IN = 1;
export const COOKTOP_SEAM_CLEARANCE_IN = 4;
export const SLAB_GRID_IN = 0.5;

export interface SlabPoint { x: number; y: number }
/** One countertop run of a piece: a convex outline in plan inches. */
export interface SlabRunInput { id?: string; outline: SlabPoint[] }
/** A sink cutout (or the sink cabinet's footprint when the cutout is unknown), plan inches. */
export interface SlabSinkZone { label?: string; outline: SlabPoint[] }
/** One break-to-break piece: its overall box (length >= depth), and its run outlines when known. */
export interface SlabPieceInput {
  id?: string;
  label?: string;
  lengthIn: number;
  depthIn: number;
  runs?: SlabRunInput[];
  sinks?: SlabSinkZone[];
  /** Dishwasher footprints (plan inches): no cut over one. */
  dishwashers?: SlabSinkZone[];
  /** Cooktop cutouts (plan inches): cuts stay 4 in clear, no center-line exception. */
  cooktops?: SlabSinkZone[];
  /** An island top: whole when it fits one slab, else one seam centered on its length. */
  island?: boolean;
}
/** A slab, long side first. */
export interface SlabDimensions { lengthIn: number; widthIn: number }
export interface SlabPart {
  id: string;
  pieceId: string;
  label: string;
  /** The part's box, long side first. */
  lengthIn: number;
  depthIn: number;
  startIn: number;
  /** "straight", "L" or "U" style shape, from its runs. */
  shape: "straight" | "L" | "U" | "other";
  /** The part's real outline: convex polygons in plan inches. */
  outline: SlabPoint[][];
}
export interface SlabPlacement {
  partId: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotated: boolean;
  /** The part's outline on the slab (slab inches, x along the slab length). */
  outline: SlabPoint[][];
}
export interface SlabCutLine { pieceId: string; kind: "corner" | "seam"; from: SlabPoint; to: SlabPoint }
export interface PieceSlabFit {
  mode: CountertopSeamMode;
  slabCount: number;
  slabs: SlabPlacement[][];
  parts: SlabPart[];
  /** Straight seam offsets along each rectangle-only piece, from its start (legacy pieces). */
  seamsByPiece: Record<string, number[]>;
  /** Every cut, corner or straight, in plan inches (pieces with outlines) or piece inches (rectangles). */
  cutLines: SlabCutLine[];
  /** Pieces that could not stay whole: cut because they are bigger than one slab. */
  oversize: string[];
  /** Parts that don't fit a slab even after every allowed cut: flagged, never placed. */
  unplaced: string[];
  /** True when at least one piece is really cut. */
  seamsCut: boolean;
  /** How many sink cutouts the cuts were kept clear of. 0 means no sink was given. */
  sinksChecked: number;
  /** How many dishwashers the cuts were kept off. */
  dishwashersChecked: number;
  /** Cuts placed on a sink's center line (only when that saves a slab). */
  sinkCenterCuts: number;
  /** Cuts that break a rule and need the fabricator to look (shown in orange). */
  flagged: SlabFlag[];
}
export interface SlabFlag { pieceId: string; label: string; note: string }
export interface CountertopSlabLayout { pieces: SlabPieceInput[]; slabSize: string | SlabDimensions; seamMode?: CountertopSeamMode | null }

export function isCountertopSeamMode(value: unknown): value is CountertopSeamMode {
  return value === "no-seams" || value === "seams";
}

/** Parse a slab size text such as `126" x 63"`, long side first. */
export function parseSlabDimensions(size: unknown): SlabDimensions | null {
  if (size && typeof size === "object") {
    const s = size as { lengthIn?: unknown; widthIn?: unknown };
    const a = Number(s.lengthIn);
    const b = Number(s.widthIn);
    return a > 0 && b > 0 ? { lengthIn: Math.max(a, b), widthIn: Math.min(a, b) } : null;
  }
  if (typeof size !== "string") return null;
  const match = size.match(/(\d+(?:\.\d+)?)\s*["”]?\s*[x×]\s*(\d+(?:\.\d+)?)\s*["”]?/i);
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  return a > 0 && b > 0 ? { lengthIn: Math.max(a, b), widthIn: Math.min(a, b) } : null;
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const EPS = 1e-6;

type Pt = SlabPoint;
type CleanPiece = { id: string; label: string; lengthIn: number; depthIn: number; runs: { id: string; outline: Pt[] }[]; sinks: SlabSinkZone[]; dishwashers: SlabSinkZone[]; cooktops: SlabSinkZone[]; island: boolean; geometry: boolean };

function cleanPoints(points: unknown): Pt[] | null {
  if (!Array.isArray(points) || points.length < 3) return null;
  const out = points.map((p) => ({ x: Number((p as Pt)?.x), y: Number((p as Pt)?.y) }));
  return out.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) ? out : null;
}

function cleanPieces(pieces: readonly SlabPieceInput[]): CleanPiece[] {
  return pieces
    .map((p, i) => {
      const a = Number(p.lengthIn);
      const b = Number(p.depthIn);
      const runs = (Array.isArray(p.runs) ? p.runs : [])
        .map((run, j) => ({ id: typeof run?.id === "string" ? run.id : `run-${j + 1}`, outline: cleanPoints(run?.outline) }))
        .filter((run): run is { id: string; outline: Pt[] } => run.outline != null && Math.abs(polyArea(run.outline)) > 1);
      const sinks = (Array.isArray(p.sinks) ? p.sinks : [])
        .map((s) => ({ label: typeof s?.label === "string" ? s.label : "Sink", outline: cleanPoints(s?.outline) }))
        .filter((s): s is { label: string; outline: Pt[] } => s.outline != null);
      const dishwashers = (Array.isArray(p.dishwashers) ? p.dishwashers : [])
        .map((s) => ({ label: typeof s?.label === "string" ? s.label : "Dishwasher", outline: cleanPoints(s?.outline) }))
        .filter((s): s is { label: string; outline: Pt[] } => s.outline != null);
      const cooktops = (Array.isArray(p.cooktops) ? p.cooktops : [])
        .map((s) => ({ label: typeof s?.label === "string" ? s.label : "Cooktop", outline: cleanPoints(s?.outline) }))
        .filter((s): s is { label: string; outline: Pt[] } => s.outline != null);
      const geometry = runs.length > 0;
      const length = Math.max(a, b);
      const depth = Math.min(a, b);
      return {
        id: p.id ?? `piece-${i + 1}`,
        label: p.label ?? `Piece ${i + 1}`,
        lengthIn: length,
        depthIn: depth,
        // A piece without outlines is its plain rectangle (older quotes).
        runs: geometry ? runs : [{ id: "rect", outline: [{ x: 0, y: 0 }, { x: length, y: 0 }, { x: length, y: depth }, { x: 0, y: depth }] }],
        sinks: geometry ? sinks : [],
        dishwashers: geometry ? dishwashers : [],
        cooktops: geometry ? cooktops : [],
        island: p.island === true,
        geometry,
      };
    })
    .filter((p) => p.lengthIn > 0 && p.depthIn > 0);
}

function pieceInputOf(p: CleanPiece): SlabPieceInput {
  const base: SlabPieceInput = { id: p.id, label: p.label, lengthIn: p.lengthIn, depthIn: p.depthIn };
  return p.geometry ? { ...base, runs: p.runs, ...(p.sinks.length ? { sinks: p.sinks } : {}), ...(p.dishwashers.length ? { dishwashers: p.dishwashers } : {}), ...(p.cooktops.length ? { cooktops: p.cooktops } : {}), ...(p.island ? { island: true } : {}) } : { ...base, ...(p.island ? { island: true } : {}) };
}

// ── Geometry helpers ──
function polyArea(poly: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

/** Keep the part of a convex polygon where nx*x + ny*y <= c. */
function clipHalf(poly: readonly Pt[], nx: number, ny: number, c: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const dp = nx * p.x + ny * p.y - c;
    const dq = nx * q.x + ny * q.y - c;
    if (dp <= EPS) out.push(p);
    if ((dp < -EPS && dq > EPS) || (dp > EPS && dq < -EPS)) {
      const t = dp / (dp - dq);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  return out;
}

function rotatePts(poly: readonly Pt[], angle: number): Pt[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return poly.map((p) => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c }));
}

function bbox(polys: readonly (readonly Pt[])[]) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const poly of polys) for (const p of poly) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY };
}

/** Edge directions (mod 90 degrees) of the longer edges: the ways a part can sit square on a slab. */
function squareAngles(polys: readonly (readonly Pt[])[]): number[] {
  const angles: { a: number; len: number }[] = [];
  for (const poly of polys) for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 1) continue;
    let a = Math.atan2(q.y - p.y, q.x - p.x) % (Math.PI / 2);
    if (a < 0) a += Math.PI / 2;
    if (Math.PI / 2 - a < 1e-3) a = 0;
    const hit = angles.find((x) => Math.abs(x.a - a) < 1e-3);
    if (hit) hit.len += len; else angles.push({ a, len });
  }
  angles.sort((x, y) => y.len - x.len);
  return (angles.length ? angles : [{ a: 0, len: 0 }]).slice(0, 3).map((x) => x.a);
}

/** The smallest box lined up with one of the polygons' edges, long side first, and its frame. */
function minBox(polys: readonly (readonly Pt[])[]) {
  let best: { angle: number; lengthIn: number; depthIn: number; minU: number; maxU: number; minV: number; maxV: number } | null = null;
  for (const base of squareAngles(polys)) {
    for (const angle of [base, base + Math.PI / 2]) {
      const b = bbox(polys.map((poly) => rotatePts(poly, -angle)));
      const cand = { angle, lengthIn: b.w, depthIn: b.h, minU: b.minX, maxU: b.maxX, minV: b.minY, maxV: b.maxY };
      if (b.w + EPS < b.h) continue;
      if (!best || cand.lengthIn * cand.depthIn < best.lengthIn * best.depthIn - 1e-6) best = cand;
    }
  }
  if (!best) {
    const b = bbox(polys);
    best = { angle: 0, lengthIn: Math.max(b.w, b.h), depthIn: Math.min(b.w, b.h), minU: b.minX, maxU: b.maxX, minV: b.minY, maxV: b.maxY };
  }
  return best;
}

function distPointSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function segsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

function pointInPoly(p: Pt, poly: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const a = poly[i]!;
    const b = poly[j]!;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Distance from a cut line to a sink outline (0 when the line crosses it). */
function segToPolyDistance(a: Pt, b: Pt, poly: readonly Pt[]): number {
  if (pointInPoly(a, poly) || pointInPoly(b, poly)) return 0;
  let d = Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    if (segsCross(a, b, p, q)) return 0;
    d = Math.min(d, distPointSeg(p, a, b), distPointSeg(q, a, b), distPointSeg(a, p, q), distPointSeg(b, p, q));
  }
  return d;
}

function centroidOf(poly: readonly Pt[]): Pt {
  return { x: poly.reduce((t, p) => t + p.x, 0) / poly.length, y: poly.reduce((t, p) => t + p.y, 0) / poly.length };
}

/** Distance from a point to the infinite line through a cut. */
function distToLine(p: Pt, a: Pt, b: Pt): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / len;
}

type Keep = { sinks: readonly SlabSinkZone[]; dishwashers: readonly SlabSinkZone[]; cooktops: readonly SlabSinkZone[] };
/**
 * Whether a cut may go here: "clear" (4 in or more off every sink, 1 in off every
 * dishwasher), "center" (exactly on a sink's center line, allowed only when it
 * saves a slab), or null (never: over a dishwasher, or partly through a sink).
 */
function cutCheck(line: { from: Pt; to: Pt }, keep: Keep): "clear" | "center" | null {
  if (keep.dishwashers.some((d) => segToPolyDistance(line.from, line.to, d.outline) < DISHWASHER_SEAM_CLEARANCE_IN - 1e-6)) return null;
  if (keep.cooktops.some((d) => segToPolyDistance(line.from, line.to, d.outline) < COOKTOP_SEAM_CLEARANCE_IN - 1e-6)) return null;
  let center = false;
  for (const s of keep.sinks) {
    if (segToPolyDistance(line.from, line.to, s.outline) >= SINK_SEAM_CLEARANCE_IN - 1e-6) continue;
    if (distToLine(centroidOf(s.outline), line.from, line.to) <= SINK_CENTER_TOLERANCE_IN) { center = true; continue; }
    return null;
  }
  return center ? "center" : "clear";
}

/** Where two convex outlines share an edge (their joint), or null. */
function sharedEdge(a: readonly Pt[], b: readonly Pt[]): { from: Pt; to: Pt } | null {
  let best: { from: Pt; to: Pt; len: number } | null = null;
  for (let i = 0; i < a.length; i += 1) {
    const p = a[i]!;
    const q = a[(i + 1) % a.length]!;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 1) continue;
    const ux = (q.x - p.x) / len;
    const uy = (q.y - p.y) / len;
    for (let j = 0; j < b.length; j += 1) {
      const r = b[j]!;
      const s = b[(j + 1) % b.length]!;
      const off = (pt: Pt) => Math.abs((pt.x - p.x) * uy - (pt.y - p.y) * ux);
      if (off(r) > 0.5 || off(s) > 0.5) continue;
      const tr = (r.x - p.x) * ux + (r.y - p.y) * uy;
      const ts = (s.x - p.x) * ux + (s.y - p.y) * uy;
      const lo = Math.max(0, Math.min(tr, ts));
      const hi = Math.min(len, Math.max(tr, ts));
      if (hi - lo >= 1 && (!best || hi - lo > best.len)) {
        best = { from: { x: p.x + ux * lo, y: p.y + uy * lo }, to: { x: p.x + ux * hi, y: p.y + uy * hi }, len: hi - lo };
      }
    }
  }
  return best ? { from: best.from, to: best.to } : null;
}

// ── Raster masks: a part's real outline on the slab grid, rounded outward ──
type Mask = { w: number; h: number; rows: number[][]; cells: number; angle: number; minX: number; minY: number; realW: number; realH: number };

function rasterize(polys: readonly (readonly Pt[])[], angle: number): Mask {
  const rotated = polys.map((poly) => rotatePts(poly, -angle));
  const b = bbox(rotated);
  const shifted = rotated.map((poly) => poly.map((p) => ({ x: p.x - b.minX, y: p.y - b.minY })));
  const g = SLAB_GRID_IN;
  const e = 1e-4;
  const h = Math.max(1, Math.ceil(b.h / g - e));
  const w = Math.max(1, Math.ceil(b.w / g - e));
  const rows: number[][] = [];
  let cells = 0;
  for (let r = 0; r < h; r += 1) {
    const y0 = r * g + e;
    const y1 = (r + 1) * g - e;
    const spans: [number, number][] = [];
    for (const poly of shifted) {
      const strip = clipHalf(clipHalf(poly, 0, -1, -y0), 0, 1, y1);
      if (strip.length < 2) continue;
      let minX = Infinity; let maxX = -Infinity;
      for (const p of strip) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); }
      const a = Math.max(0, Math.floor((minX + e) / g));
      const z = Math.min(w - 1, Math.ceil((maxX - e) / g) - 1);
      if (z >= a) spans.push([a, z]);
    }
    spans.sort((x, y) => x[0] - y[0]);
    const merged: number[] = [];
    for (const [a, z] of spans) {
      const n = merged.length;
      if (n && a <= merged[n - 1]! + 1) merged[n - 1] = Math.max(merged[n - 1]!, z);
      else merged.push(a, z);
    }
    for (let i = 0; i < merged.length; i += 2) cells += merged[i + 1]! - merged[i]! + 1;
    rows.push(merged);
  }
  return { w, h, rows, cells, angle, minX: b.minX, minY: b.minY, realW: b.w, realH: b.h };
}

const maskCache = new Map<string, Mask[]>();

/** Every square way the part can lie on a slab (each a different mask). */
function partMasks(_key: string, polys: readonly (readonly Pt[])[]): Mask[] {
  // Keyed by the exact outline, so different designs never share a mask.
  const key = polys.map((poly) => poly.map((p) => `${r3(p.x)},${r3(p.y)}`).join(";")).join("|");
  const hit = maskCache.get(key);
  if (hit) return hit;
  const masks: Mask[] = [];
  const seen = new Set<string>();
  for (const base of squareAngles(polys)) {
    for (let k = 0; k < 4; k += 1) {
      const m = rasterize(polys, base + (k * Math.PI) / 2);
      const sig = `${m.w}x${m.h}:${m.rows.map((r) => r.join(",")).join("|")}`;
      if (seen.has(sig)) continue;
      seen.add(sig);
      masks.push(m);
    }
  }
  if (maskCache.size > 4000) maskCache.clear();
  maskCache.set(key, masks);
  return masks;
}

class SlabGrid {
  readonly W: number;
  readonly H: number;
  /** free[y][x] = free cells in a row starting at x. */
  readonly free: Int32Array[];
  freeCells: number;
  constructor(slab: SlabDimensions) {
    this.W = Math.floor(slab.lengthIn / SLAB_GRID_IN + 1e-6);
    this.H = Math.floor(slab.widthIn / SLAB_GRID_IN + 1e-6);
    this.free = Array.from({ length: this.H }, () => {
      const row = new Int32Array(this.W + 1);
      for (let x = this.W - 1; x >= 0; x -= 1) row[x] = row[x + 1]! + 1;
      return row;
    });
    this.freeCells = this.W * this.H;
  }
  fits(m: Mask, ox: number, oy: number): boolean {
    for (let r = 0; r < m.h; r += 1) {
      const spans = m.rows[r]!;
      const row = this.free[oy + r]!;
      for (let i = 0; i < spans.length; i += 2) {
        if (row[ox + spans[i]!]! < spans[i + 1]! - spans[i]! + 1) return false;
      }
    }
    return true;
  }
  /** Lowest, then leftmost, spot for a mask, or null. */
  spot(m: Mask): { x: number; y: number } | null {
    if (m.w > this.W || m.h > this.H || m.cells > this.freeCells) return null;
    for (let oy = 0; oy + m.h <= this.H; oy += 1) {
      for (let ox = 0; ox + m.w <= this.W; ox += 1) if (this.fits(m, ox, oy)) return { x: ox, y: oy };
    }
    return null;
  }
  place(m: Mask, ox: number, oy: number): void {
    for (let r = 0; r < m.h; r += 1) {
      const spans = m.rows[r]!;
      const row = this.free[oy + r]!;
      for (let i = 0; i < spans.length; i += 2) for (let x = ox + spans[i]!; x <= ox + spans[i + 1]!; x += 1) row[x] = 0;
      for (let x = this.W - 1; x >= 0; x -= 1) row[x] = row[x]! === 0 ? 0 : row[x + 1]! + 1;
    }
    this.freeCells -= m.cells;
  }
}

type PackPart = { id: string; label: string; key: string; polys: Pt[][] };

function placementFor(part: PackPart, m: Mask, at: { x: number; y: number }): SlabPlacement {
  const x = at.x * SLAB_GRID_IN;
  const y = at.y * SLAB_GRID_IN;
  const outline = part.polys.map((poly) => rotatePts(poly, -m.angle).map((p) => ({ x: r3(p.x - m.minX + x), y: r3(p.y - m.minY + y) })));
  const quarter = Math.round(m.angle / (Math.PI / 2));
  return { partId: part.id, label: part.label, x, y, w: r1(m.realW), h: r1(m.realH), rotated: quarter % 2 !== 0, outline };
}

function packOnce(parts: readonly PackPart[], slab: SlabDimensions): SlabPlacement[][] | null {
  const grids: { grid: SlabGrid; placements: SlabPlacement[] }[] = [];
  for (const part of parts) {
    const masks = partMasks(part.key, part.polys);
    let done = false;
    for (const g of grids) {
      let best: { m: Mask; at: { x: number; y: number } } | null = null;
      for (const m of masks) {
        const at = g.grid.spot(m);
        if (at && (!best || at.y < best.at.y || (at.y === best.at.y && (at.x < best.at.x || (at.x === best.at.x && m.h < best.m.h))))) best = { m, at };
      }
      if (best) { g.grid.place(best.m, best.at.x, best.at.y); g.placements.push(placementFor(part, best.m, best.at)); done = true; break; }
    }
    if (done) continue;
    const grid = new SlabGrid(slab);
    const flat = masks.filter((m) => m.w <= grid.W && m.h <= grid.H).sort((a, b) => a.h - b.h)[0];
    if (!flat) return null; // bigger than the slab in every orientation: never placed
    grid.place(flat, 0, 0);
    grids.push({ grid, placements: [placementFor(part, flat, { x: 0, y: 0 })] });
  }
  return grids.map((g) => g.placements);
}

/** Pack parts on as few slabs as possible (a few orders tried). Null when a part can't fit at all. */
function packParts(parts: readonly PackPart[], slab: SlabDimensions): SlabPlacement[][] | null {
  const area = (p: PackPart) => p.polys.reduce((s, poly) => s + Math.abs(polyArea(poly)), 0);
  const long = (p: PackPart) => { const b = minBox(p.polys); return b.lengthIn; };
  const orders = [
    (a: PackPart, b: PackPart) => area(b) - area(a) || long(b) - long(a),
    (a: PackPart, b: PackPart) => long(b) - long(a) || area(b) - area(a),
  ];
  let best: SlabPlacement[][] | null = null;
  for (const order of orders) {
    const packed = packOnce([...parts].sort(order), slab);
    if (packed && (!best || packed.length < best.length)) best = packed;
    if (best && best.length === 1) break;
  }
  return best;
}

/** Rectangles on slabs (kept for callers that only have sizes). */
export function packRects(rects: readonly { id: string; label: string; l: number; d: number }[], slab: SlabDimensions): SlabPlacement[][] | null {
  return packParts(rects.map((r) => ({ id: r.id, label: r.label, key: `rect:${r.l}x${r.d}`, polys: [[{ x: 0, y: 0 }, { x: r.l, y: 0 }, { x: r.l, y: r.d }, { x: 0, y: r.d }]] })), slab);
}

function maskFitsSlab(key: string, polys: readonly (readonly Pt[])[], slab: SlabDimensions): boolean {
  const W = Math.floor(slab.lengthIn / SLAB_GRID_IN + 1e-6);
  const H = Math.floor(slab.widthIn / SLAB_GRID_IN + 1e-6);
  return partMasks(key, polys).some((m) => m.w <= W && m.h <= H);
}

// ── Cutting a piece ──
type Node = { id: string; poly: Pt[]; corner: boolean; base: string };
type Joint = { a: number; b: number; from: Pt; to: Pt; forced: boolean };
type Plan = { groups: Node[][]; lines: SlabCutLine[]; cornerCuts: number; seamCuts: number; key: string; center: number; flags?: string[] };

function nodeFrame(poly: readonly Pt[]) {
  return minBox([poly]);
}

/** Split a run straight across its length at `at` inches from its start. */
function splitNode(node: Node, at: number, tag: string): { a: Node; b: Node; line: { from: Pt; to: Pt } } | null {
  const f = nodeFrame(node.poly);
  const ux = Math.cos(f.angle);
  const uy = Math.sin(f.angle);
  const cut = f.minU + at;
  const a = clipHalf(node.poly, ux, uy, cut);
  const b = clipHalf(node.poly, -ux, -uy, -cut);
  if (a.length < 3 || b.length < 3 || Math.abs(polyArea(a)) < 1 || Math.abs(polyArea(b)) < 1) return null;
  const onCut = node.poly.length ? [...a, ...b].filter((p) => Math.abs(p.x * ux + p.y * uy - cut) < 1e-3) : [];
  if (onCut.length < 2) return null;
  const vs = onCut.map((p) => -p.x * uy + p.y * ux);
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  const toWorld = (v: number): Pt => ({ x: cut * ux - v * uy, y: cut * uy + v * ux });
  return {
    a: { id: `${node.id}<${tag}`, poly: a, corner: false, base: node.base },
    b: { id: `${node.id}>${tag}`, poly: b, corner: false, base: node.base },
    line: { from: toWorld(lo), to: toWorld(hi) },
  };
}

function jointsOf(nodes: readonly Node[], forcedPairs: ReadonlySet<string>): Joint[] {
  const joints: Joint[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const edge = sharedEdge(nodes[i]!.poly, nodes[j]!.poly);
      if (edge) joints.push({ a: i, b: j, ...edge, forced: forcedPairs.has(`${nodes[i]!.id}|${nodes[j]!.id}`) || forcedPairs.has(`${nodes[j]!.id}|${nodes[i]!.id}`) });
    }
  }
  return joints;
}

/** A run is a corner top when it meets two runs along joints that are not parallel. */
function markCorners(nodes: Node[]): void {
  const joints = jointsOf(nodes, new Set());
  nodes.forEach((node, i) => {
    const dirs = joints.filter((j) => j.a === i || j.b === i).map((j) => {
      const len = Math.hypot(j.to.x - j.from.x, j.to.y - j.from.y) || 1;
      return { x: (j.to.x - j.from.x) / len, y: (j.to.y - j.from.y) / len };
    });
    node.corner = dirs.some((d, k) => dirs.slice(k + 1).some((e) => Math.abs(d.x * e.y - d.y * e.x) > 0.2));
  });
}

function shapeOf(group: readonly Node[]): SlabPart["shape"] {
  const corners = group.filter((n) => n.corner).length;
  if (group.length === 1) return "straight";
  const joints = jointsOf(group, new Set());
  const turns = joints.filter((j) => {
    // A joint is a turn when the two runs' long directions differ.
    const fa = nodeFrame(group[j.a]!.poly);
    const fb = nodeFrame(group[j.b]!.poly);
    return Math.abs(Math.sin(fa.angle - fb.angle)) > 0.2;
  }).length;
  const t = Math.max(turns, corners);
  return t === 0 ? "straight" : t === 1 ? "L" : t === 2 ? "U" : "other";
}

type Split = { parts: Node[]; lines: { from: Pt; to: Pt }[]; center: number };

/**
 * Straight cuts that make a run fit a slab: the fewest cuts clear of sinks and
 * dishwashers, and (as a separate option) the fewest cuts using a sink's
 * center line. The caller keeps a center-line option only when it saves a slab.
 * Empty when the run can't be cut to fit.
 */
function forcedSplits(node: Node, slab: SlabDimensions, keep: Keep): Split[] {
  const f = nodeFrame(node.poly);
  const maxLen = f.depthIn <= slab.widthIn + EPS ? slab.lengthIn : f.depthIn <= slab.lengthIn + EPS ? slab.widthIn : 0;
  if (maxLen <= 0) return [];
  const L = f.lengthIn;
  const ux = Math.cos(f.angle);
  const uy = Math.sin(f.angle);
  const fitsWith = (cuts: number[]): Split | null => {
    let rest = node;
    const parts: Node[] = [];
    const lines: { from: Pt; to: Pt }[] = [];
    let start = 0;
    let center = 0;
    for (let k = 0; k < cuts.length; k += 1) {
      const at = cuts[k]!;
      const s = splitNode(rest, at - start, `f${r1(at)}`);
      if (!s) return null;
      const check = cutCheck(s.line, keep);
      if (!check) return null;
      if (check === "center") center += 1;
      parts.push(s.a); lines.push(s.line); rest = s.b; start = at;
    }
    parts.push(rest);
    const ok = parts.every((p) => maskFitsSlab(`poly:${p.poly.map((q) => `${r3(q.x)},${r3(q.y)}`).join(";")}`, [p.poly], slab));
    return ok ? { parts, lines, center } : null;
  };
  const tryCuts = (cuts: number[]) => {
    const sorted = [...cuts].sort((x, y) => x - y);
    const lens = [0, ...sorted, L].slice(1).map((v, i, arr) => v - (i === 0 ? 0 : arr[i - 1]!));
    if (lens.some((x) => x < MIN_SEAM_PART_IN - EPS || x > maxLen + EPS)) return null;
    return fitsWith(sorted);
  };
  const minCount = Math.max(1, Math.ceil(L / maxLen - 1e-9));
  const maxCount = Math.ceil(L / MIN_SEAM_PART_IN);
  if (minCount === 1) { const whole = fitsWith([]); if (whole) return [whole]; }
  const out: Split[] = [];
  // Edges of each keep-clear zone along the run (where a cut 4 in off a sink, or 1 in off a dishwasher, can go).
  const edges: number[] = [];
  for (const z of keep.sinks) { const us = z.outline.map((q) => q.x * ux + q.y * uy - f.minU); edges.push(r1(Math.min(...us) - SINK_SEAM_CLEARANCE_IN), r1(Math.max(...us) + SINK_SEAM_CLEARANCE_IN)); }
  for (const z of keep.cooktops) { const us = z.outline.map((q) => q.x * ux + q.y * uy - f.minU); edges.push(r1(Math.min(...us) - COOKTOP_SEAM_CLEARANCE_IN), r1(Math.max(...us) + COOKTOP_SEAM_CLEARANCE_IN)); }
  for (const z of keep.dishwashers) { const us = z.outline.map((q) => q.x * ux + q.y * uy - f.minU); edges.push(r1(Math.min(...us) - DISHWASHER_SEAM_CLEARANCE_IN), r1(Math.max(...us) + DISHWASHER_SEAM_CLEARANCE_IN)); }
  // 1) Fewest cuts clear of every sink and dishwasher: equal parts, then nudged in
  //    1 in steps and pushed to the zone edges. Several positions are kept, spread
  //    along the run, so the slab search can pick the one that packs best.
  for (let count = Math.max(2, minCount); count <= maxCount; count += 1) {
    const equal = Array.from({ length: count - 1 }, (_, i) => r1((L / count) * (i + 1)));
    const candidates: number[][] = [equal];
    for (let shift = 1; shift <= maxLen; shift += 1) {
      for (const sign of [1, -1]) for (let k = 0; k < equal.length; k += 1) candidates.push(equal.map((c, i) => (i === k ? r1(c + sign * shift) : c)));
    }
    for (const e of edges) for (let k = 0; k < equal.length; k += 1) candidates.push(equal.map((c, i) => (i === k ? e : c)));
    if (count <= 3) {
      // Positions that tend to pack well: zone edges, a full slab length from an
      // end or an edge, the shortest part. One or two cuts try every pair of them.
      const spots = [...equal, ...edges, maxLen, L - maxLen, MIN_SEAM_PART_IN, L - MIN_SEAM_PART_IN, ...edges.flatMap((e) => [e - maxLen, e + maxLen])]
        .map(r1).filter((v, i, arr) => v >= MIN_SEAM_PART_IN - EPS && v <= L - MIN_SEAM_PART_IN + EPS && arr.indexOf(v) === i);
      if (count === 2) spots.forEach((x) => candidates.push([x]));
      else spots.forEach((x, i) => spots.slice(i + 1).forEach((y) => candidates.push([x, y])));
    }
    // The zone-edge and full-slab-length spots are always kept; the 1 in nudges
    // fill in, spread along the run.
    const nudgeEnd = 1 + 2 * Math.floor(maxLen) * equal.length;
    const special = candidates.slice(nudgeEnd);
    const found: Split[] = [];
    const extra: Split[] = [];
    const seen = new Set<string>();
    [candidates[0]!, ...special, ...candidates.slice(1, nudgeEnd)].forEach((cuts, idx) => {
      const key = [...cuts].sort((x, y) => x - y).join(",");
      if (seen.has(key)) return;
      seen.add(key);
      const got = tryCuts(cuts);
      if (!got || got.center !== 0) return;
      if (idx < 1 + special.length) found.push(got); else extra.push(got);
    });
    if (found.length || extra.length) {
      const fill = Math.max(0, 16 - found.length);
      const spread = extra.length <= fill ? extra : Array.from({ length: fill }, (_, i) => extra[Math.round((i * (extra.length - 1)) / Math.max(1, fill - 1))]!);
      out.push(...found.slice(0, 40), ...spread);
      break;
    }
  }
  // 2) Fewest cuts with one on a sink's center line (the rest split the two sides evenly).
  const centers = keep.sinks.map((z) => {
    const c = centroidOf(z.outline);
    return r3(c.x * ux + c.y * uy - f.minU);
  }).filter((u, i, arr) => u > MIN_SEAM_PART_IN - EPS && u < L - MIN_SEAM_PART_IN + EPS && arr.findIndex((v) => Math.abs(v - u) < 0.5) === i);
  centerLoop: for (let count = Math.max(2, minCount); count <= maxCount && centers.length; count += 1) {
    for (const c of centers) {
      for (let left = 0; left <= count - 2; left += 1) {
        const right = count - 2 - left;
        const cuts = [
          ...Array.from({ length: left }, (_, i) => r1((c / (left + 1)) * (i + 1))),
          c,
          ...Array.from({ length: right }, (_, i) => r1(c + ((L - c) / (right + 1)) * (i + 1))),
        ];
        const got = tryCuts(cuts);
        if (got && got.center > 0) { out.push(got); break centerLoop; }
      }
    }
  }
  return out;
}

function groupKey(group: readonly Node[]): string {
  return group.map((n) => n.id).sort().join("+");
}

/** Every way to cut one piece for a mode: corner cuts at run joints, plus (seams) one straight cut. */
/**
 * Islands (Tom, 6:44 PM ET): no seam when the island fits one slab; otherwise
 * one seam centered on its length. The centered seam still keeps the sink,
 * cooktop and dishwasher rules; when it can't, it is kept and flagged so the
 * fabricator looks at it. Null when even two halves don't fit (falls back to
 * the usual forced cuts, also flagged).
 */
function islandPlan(piece: CleanPiece, node: Node, slab: SlabDimensions, keep: Keep): Plan | null {
  const key = (g: Node[][]) => g.map(groupKey).sort().join("/");
  if (maskFitsSlab(`g:${piece.id}:${groupKey([node])}`, [node.poly], slab)) {
    return { groups: [[node]], lines: [], cornerCuts: 0, seamCuts: 0, key: key([[node]]), center: 0 };
  }
  const len = nodeFrame(node.poly).lengthIn;
  const half = r3(len / 2);
  const s = splitNode(node, half, `i${half}`);
  if (!s) return null;
  const fits = [s.a, s.b].every((p) => maskFitsSlab(`poly:${p.poly.map((q) => `${r3(q.x)},${r3(q.y)}`).join(";")}`, [p.poly], slab));
  if (!fits) return null;
  const check = cutCheck(s.line, keep);
  const flags: string[] = [];
  if (check == null) {
    const near = [
      ...keep.sinks.filter((z) => segToPolyDistance(s.line.from, s.line.to, z.outline) < SINK_SEAM_CLEARANCE_IN - 1e-6).map(() => `within ${SINK_SEAM_CLEARANCE_IN} in of the sink (and off its center line)`),
      ...keep.cooktops.filter((z) => segToPolyDistance(s.line.from, s.line.to, z.outline) < COOKTOP_SEAM_CLEARANCE_IN - 1e-6).map(() => `within ${COOKTOP_SEAM_CLEARANCE_IN} in of the cooktop`),
      ...keep.dishwashers.filter((z) => segToPolyDistance(s.line.from, s.line.to, z.outline) < DISHWASHER_SEAM_CLEARANCE_IN - 1e-6).map(() => "over the dishwasher"),
    ];
    flags.push(`Island seam centered at ${inch(r1(half))} in falls ${near.join(" and ") || "on a keep-clear zone"}; fabricator to check`);
  }
  const groups = [[s.a], [s.b]];
  return { groups, lines: [{ pieceId: piece.id, kind: "seam", ...s.line }], cornerCuts: 0, seamCuts: 1, key: key(groups), center: check === "center" ? 1 : 0, ...(flags.length ? { flags } : {}) };
}

function piecePlans(piece: CleanPiece, slab: SlabDimensions, mode: CountertopSeamMode, step: number): Plan[] {
  const runs: Node[] = piece.runs.map((run) => ({ id: run.id, poly: polyArea(run.outline) < 0 ? [...run.outline].reverse() : [...run.outline], corner: false, base: run.id }));
  markCorners(runs);
  const keep: Keep = { sinks: piece.sinks, dishwashers: piece.dishwashers, cooktops: piece.cooktops };
  if (piece.island && runs.length === 1) {
    const island = islandPlan(piece, runs[0]!, slab, keep);
    if (island) return [island];
  }
  const variants: { nodes: Node[]; forced: Set<string>; lines: SlabCutLine[]; center: number }[] = [{ nodes: runs, forced: new Set(), lines: [], center: 0 }];
  if (mode === "seams") {
    runs.forEach((node, i) => {
      if (node.corner) return;
      const fr = nodeFrame(node.poly);
      const len = fr.lengthIn;
      const offsets: number[] = [];
      for (let at = MIN_SEAM_PART_IN; at <= len - MIN_SEAM_PART_IN + EPS; at += step) offsets.push(r1(at));
      // Each sink's center line, and the nearest spots 4 in clear of each sink and dishwasher.
      for (const z of [...piece.sinks, ...piece.dishwashers, ...piece.cooktops]) {
        const us = z.outline.map((q) => q.x * Math.cos(fr.angle) + q.y * Math.sin(fr.angle) - fr.minU);
        const lo = Math.min(...us);
        const hi = Math.max(...us);
        const clearance = piece.sinks.includes(z) ? SINK_SEAM_CLEARANCE_IN : piece.cooktops.includes(z) ? COOKTOP_SEAM_CLEARANCE_IN : DISHWASHER_SEAM_CLEARANCE_IN;
        offsets.push(r1(lo - clearance), r1(hi + clearance));
        if (piece.sinks.includes(z)) offsets.push(r3((lo + hi) / 2));
      }
      for (const at of offsets) {
        if (at < MIN_SEAM_PART_IN - EPS || at > len - MIN_SEAM_PART_IN + EPS) continue;
        const s = splitNode(node, at, `s${at}`);
        if (!s) continue;
        const check = cutCheck(s.line, keep);
        if (!check) continue;
        const nodes = [...runs.slice(0, i), s.a, s.b, ...runs.slice(i + 1)];
        if (variants.some((v) => v.lines.length && Math.abs(v.lines[0]!.from.x - s.line.from.x) < 1e-6 && Math.abs(v.lines[0]!.from.y - s.line.from.y) < 1e-6 && Math.abs(v.lines[0]!.to.x - s.line.to.x) < 1e-6 && Math.abs(v.lines[0]!.to.y - s.line.to.y) < 1e-6)) continue;
        variants.push({ nodes, forced: new Set([`${s.a.id}|${s.b.id}`]), lines: [{ pieceId: piece.id, kind: "seam", ...s.line }], center: check === "center" ? 1 : 0 });
      }
    });
  }
  const plans: Plan[] = [];
  const islandNote = piece.island ? "Island is too big for one centered seam; cut as shown, fabricator to check" : null;
  const seenKeys = new Set<string>();
  for (const v of variants) {
    const joints = jointsOf(v.nodes, v.forced);
    const free = joints.filter((j) => !j.forced);
    const subsets: number[][] = [];
    const n = free.length;
    if (n <= 10) for (let mask = 0; mask < 1 << n; mask += 1) subsets.push(free.map((_, k) => k).filter((k) => mask & (1 << k)));
    else { subsets.push([]); free.forEach((_, a) => { subsets.push([a]); free.forEach((__, b) => { if (b > a) subsets.push([a, b]); }); }); }
    for (const subset of subsets) {
      const cutList = subset.map((k) => free[k]!);
      const cut = new Set(cutList);
      const checks = cutList.map((j) => cutCheck(j, keep));
      if (checks.some((c) => c == null)) continue;
      const jointCenter = checks.filter((c) => c === "center").length;
      const parent = v.nodes.map((_, i) => i);
      const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
      for (const j of joints) if (!j.forced && !cut.has(j)) parent[find(j.a)] = find(j.b);
      const groupsMap = new Map<number, Node[]>();
      v.nodes.forEach((node, i) => groupsMap.set(find(i), [...(groupsMap.get(find(i)) ?? []), node]));
      const groups = Array.from(groupsMap.values());
      // A corner top always stays with one of its legs.
      if (groups.some((g) => g.length === 1 && g[0]!.corner && v.nodes.length > 1)) continue;
      const baseLines: SlabCutLine[] = [...v.lines, ...cutList.map((j) => ({ pieceId: piece.id, kind: "corner" as const, from: j.from, to: j.to }))];
      // A group too big for one slab: a single run gets straight cuts (clear of sinks,
      // or on a sink's center line as a separate option); otherwise this plan can't work.
      let combos: { groups: Node[][]; lines: SlabCutLine[]; seams: number; center: number }[] = [{ groups: [], lines: baseLines, seams: 0, center: v.center + jointCenter }];
      for (const g of groups) {
        if (maskFitsSlab(`g:${piece.id}:${groupKey(g)}`, g.map((x) => x.poly), slab)) {
          combos = combos.map((c) => ({ ...c, groups: [...c.groups, g] }));
          continue;
        }
        const splits = g.length === 1 ? forcedSplits(g[0]!, slab, keep) : [];
        if (!splits.length) { combos = []; break; }
        combos = combos.flatMap((c) => splits.map((sp) => ({
          groups: [...c.groups, ...sp.parts.map((p) => [p])],
          lines: [...c.lines, ...sp.lines.map((line) => ({ pieceId: piece.id, kind: "seam" as const, ...line }))],
          seams: c.seams + sp.lines.length,
          center: c.center + sp.center,
        }))).slice(0, 24);
      }
      for (const c of combos) {
        const key = c.groups.map(groupKey).sort().join("/");
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        const needsLook = islandNote && c.groups.length > 1;
        plans.push({ groups: c.groups, lines: c.lines, cornerCuts: cut.size, seamCuts: v.lines.length + c.seams, key, center: c.center, ...(needsLook ? { flags: [islandNote] } : {}) });
      }
    }
  }
  return plans;
}

function partsOf(piece: CleanPiece, plan: Plan): SlabPart[] {
  const many = plan.groups.length > 1;
  return plan.groups.map((g, i) => {
    const box = minBox(g.map((n) => n.poly));
    return {
      id: many ? `${piece.id}.${i + 1}` : piece.id,
      pieceId: piece.id,
      label: many ? `${piece.label}${String.fromCharCode(97 + i)}` : piece.label,
      lengthIn: r1(box.lengthIn),
      depthIn: r1(box.depthIn),
      startIn: 0,
      shape: shapeOf(g),
      outline: g.map((n) => n.poly.map((p) => ({ x: r3(p.x), y: r3(p.y) }))),
    };
  });
}

/** Order a piece's parts along its length, so a/b/c read left to right. */
function orderGroups(plan: Plan): Plan {
  const angle = minBox(plan.groups.flatMap((g) => g.map((n) => n.poly))).angle;
  const u = (g: Node[]) => Math.min(...g.flatMap((n) => rotatePts(n.poly, -angle).map((p) => p.x)));
  return { ...plan, groups: [...plan.groups].sort((a, b) => u(a) - u(b)) };
}

function packKey(piece: CleanPiece, part: SlabPart, group: readonly Node[]): PackPart {
  return { id: part.id, label: part.label, key: `g:${piece.id}:${groupKey(group)}`, polys: group.map((n) => n.poly) };
}

function evaluatePlans(pieces: readonly CleanPiece[], plans: readonly Plan[], slab: SlabDimensions) {
  const parts: SlabPart[] = [];
  const pack: PackPart[] = [];
  pieces.forEach((piece, i) => {
    const plan = orderGroups(plans[i]!);
    const ps = partsOf(piece, plan);
    ps.forEach((p, k) => { parts.push(p); pack.push(packKey(piece, p, plan.groups[k]!)); });
  });
  return { parts, slabs: packParts(pack, slab) };
}

const cutCount = (plans: readonly Plan[]) => plans.reduce((n, p) => n + p.cornerCuts + p.seamCuts, 0);

/**
 * Fit pieces on slabs. "no-seams": a piece that fits whole stays whole; one too
 * big for a slab gets the cuts that use the fewest slabs (listed in `oversize`,
 * drawn as cut lines). "seams": corner and straight cuts chosen to use the
 * fewest slabs; never more slabs than "no-seams", and no cut when it saves nothing.
 */
export function fitPiecesOnSlabs(input: readonly SlabPieceInput[], slab: SlabDimensions, mode: CountertopSeamMode): PieceSlabFit {
  const all = cleanPieces(input);
  const sinksChecked = all.reduce((n, p) => n + p.sinks.length, 0);
  const dishwashersChecked = all.reduce((n, p) => n + p.dishwashers.length, 0);
  // Plans for "no-seams": whole when it fits, else the forced cut options.
  const forcedPlans = all.map((piece) => {
    const plans = piecePlans(piece, slab, "no-seams", 6);
    const whole = plans.find((p) => p.groups.length === 1 && p.cornerCuts === 0 && p.seamCuts === 0);
    return whole ? [whole] : plans.filter((p) => p.groups.length > 1);
  });
  const unplaced = all.filter((_, i) => forcedPlans[i]!.length === 0).map((p) => p.label);
  const usableIdx = all.map((_, i) => i).filter((i) => forcedPlans[i]!.length > 0);
  const pieces = usableIdx.map((i) => all[i]!);
  const oversize = usableIdx.filter((i) => forcedPlans[i]![0]!.groups.length > 1).map((i) => all[i]!.label);

  const result = (plans: Plan[], m: CountertopSeamMode): PieceSlabFit => {
    const { parts, slabs } = evaluatePlans(pieces, plans, slab);
    const seamsByPiece: Record<string, number[]> = {};
    const cutLines = plans.flatMap((p) => p.lines).map((l) => ({ ...l, from: { x: r3(l.from.x), y: r3(l.from.y) }, to: { x: r3(l.to.x), y: r3(l.to.y) } }));
    pieces.forEach((piece, i) => {
      if (piece.geometry) return;
      const offsets = plans[i]!.lines.map((l) => r1(Math.min(l.from.x, l.to.x))).sort((a, b) => a - b);
      if (offsets.length) seamsByPiece[piece.id] = offsets;
    });
    return {
      mode: m,
      slabCount: slabs?.length ?? 0,
      slabs: slabs ?? [],
      parts,
      seamsByPiece,
      cutLines,
      oversize: [...unplaced, ...oversize],
      unplaced,
      seamsCut: cutLines.length > 0,
      sinksChecked,
      dishwashersChecked,
      sinkCenterCuts: plans.reduce((n, p) => n + p.center, 0),
      flagged: plans.flatMap((p, i) => (p.flags ?? []).map((note) => ({ pieceId: pieces[i]!.id, label: pieces[i]!.label, note }))),
    };
  };

  // Choose one plan per piece with the fewest slabs; then no cut on a sink's
  // center line (so a sink-center cut only wins when it saves a slab); then the fewest cuts.
  const choose = (options: Plan[][]): Plan[] => {
    let best: { plans: Plan[]; count: number; center: number; cuts: number } | null = null;
    const area = pieces.reduce((s, p) => s + p.runs.reduce((a, r) => a + Math.abs(polyArea(r.outline)), 0), 0);
    const lowerBound = Math.max(1, Math.ceil(area / (slab.lengthIn * slab.widthIn) - 1e-9));
    const consider = (plans: Plan[]) => {
      const cuts = cutCount(plans);
      const center = plans.reduce((n, p) => n + p.center, 0);
      const notBetter = (b: { center: number; cuts: number }) => center > b.center || (center === b.center && cuts >= b.cuts);
      if (best && best.count <= lowerBound && notBetter(best)) return;
      const { slabs } = evaluatePlans(pieces, plans, slab);
      if (!slabs) return;
      if (!best || slabs.length < best.count || (slabs.length === best.count && !notBetter(best))) best = { plans: [...plans], count: slabs.length, center, cuts };
    };
    // Each piece's options, fewest cuts first, capped so the search stays quick.
    // (Sink-center options keep their own share, so the search still sees them.)
    const byCuts = (a: Plan, b: Plan) => (a.cornerCuts + a.seamCuts) - (b.cornerCuts + b.seamCuts);
    const capped = options.map((o) => [...o.filter((p) => p.center === 0).sort(byCuts).slice(0, 100), ...o.filter((p) => p.center > 0).sort(byCuts).slice(0, 20)]);
    const combos = capped.reduce((n, o) => n * Math.max(1, o.length), 1);
    if (combos <= 1500) {
      const walk = (i: number, acc: Plan[]) => {
        if (i === capped.length) { consider(acc); return; }
        for (const option of capped[i]!) walk(i + 1, [...acc, option]);
      };
      walk(0, []);
    } else {
      let current = capped.map((o) => o[0]!);
      consider(current);
      for (let round = 0; round < 2; round += 1) {
        for (let i = 0; i < capped.length; i += 1) {
          for (const option of capped[i]!) consider(current.map((p, j) => (j === i ? option : p)));
          if (best) current = [...(best as { plans: Plan[] }).plans];
        }
      }
    }
    return best ? (best as { plans: Plan[] }).plans : options.map((o) => o[0]!);
  };

  if (pieces.length === 0) return result([], mode);
  const noSeamsPlans = choose(forcedPlans.filter((o) => o.length > 0));
  const noSeams = result(noSeamsPlans, "no-seams");
  if (mode === "no-seams") return noSeams;

  const area = pieces.reduce((s, p) => s + p.runs.reduce((a, r) => a + Math.abs(polyArea(r.outline)), 0), 0);
  const lowerBound = Math.max(1, Math.ceil(area / (slab.lengthIn * slab.widthIn) - 1e-9));
  if (noSeams.slabCount <= lowerBound) return { ...noSeams, mode: "seams" };
  const totalLen = pieces.reduce((s, p) => s + p.runs.reduce((a, r) => a + nodeFrame(r.outline).lengthIn, 0), 0);
  const step = [1, 2, 3, 6, 12].find((s) => totalLen / s <= 90) ?? 12;
  const seamPlans = pieces.map((piece, i) => {
    const plans = piecePlans(piece, slab, "seams", step);
    return plans.length ? plans : [noSeamsPlans[i]!];
  });
  const best = choose(seamPlans);
  const seams = result(best, "seams");
  return seams.slabCount > 0 && seams.slabCount < noSeams.slabCount ? seams : { ...noSeams, mode: "seams" };
}

const inch = (n: number) => (Number.isInteger(n) ? String(n) : String(r1(n)));

/** "No seams: 2 pieces (115×50, 118×35.5) on 126×63 slabs = 2 slabs" */
export function pieceSlabFitNote(fit: PieceSlabFit, slab: SlabDimensions): string {
  const label = fit.mode === "no-seams" ? "No seams" : fit.seamsCut ? "Seams approved" : "Seams approved, none needed";
  const list = fit.parts.map((p) => `${p.shape === "L" || p.shape === "U" ? `${p.shape} ` : ""}${inch(p.lengthIn)}×${inch(p.depthIn)}`).join(", ");
  const n = fit.parts.length;
  let text = `${label}: ${n} ${n === 1 ? "piece" : "pieces"} (${list}) on ${inch(slab.lengthIn)}×${inch(slab.widthIn)} slabs = ${fit.slabCount} ${fit.slabCount === 1 ? "slab" : "slabs"}`;
  const cutToFit = fit.oversize.filter((p) => !fit.unplaced.includes(p));
  if (cutToFit.length) text += `. Bigger than one slab, so it is cut to fit: ${cutToFit.join(", ")}`;
  if (fit.flagged?.length) text += `. Check: ${fit.flagged.map((f) => `${f.label}: ${f.note}`).join("; ")}`;
  if (fit.unplaced.length) text += `. Too big for this slab even when cut, not counted: ${fit.unplaced.join(", ")}`;
  return text;
}

/**
 * The slab layout a countertop quote carries in its saved design snapshot
 * (roomData.quoteFabrication.slabLayout, written by the Designer when the quote
 * is requested). Null when the quote predates it or it is unusable.
 */
export function countertopSlabLayoutFromRoomData(roomData: unknown): CountertopSlabLayout | null {
  let room: unknown = roomData;
  if (typeof room === "string") {
    try { room = JSON.parse(room); } catch { return null; }
  }
  const fab = room && typeof room === "object" ? (room as { quoteFabrication?: unknown }).quoteFabrication : null;
  const layout = fab && typeof fab === "object" ? (fab as { slabLayout?: unknown }).slabLayout : null;
  if (!layout || typeof layout !== "object") return null;
  const l = layout as { pieces?: unknown; slabSize?: unknown; seamMode?: unknown };
  if (!Array.isArray(l.pieces) || !parseSlabDimensions(l.slabSize)) return null;
  const pieces = cleanPieces(l.pieces as SlabPieceInput[]).map(pieceInputOf);
  if (pieces.length === 0) return null;
  return { pieces, slabSize: parseSlabDimensions(l.slabSize)!, seamMode: isCountertopSeamMode(l.seamMode) ? l.seamMode : null };
}

/** Slab count and note from a layout, or null when the layout can't be used. */
export function slabsFromLayout(layout: CountertopSlabLayout | null | undefined): { slabs: number; note: string; slab: SlabDimensions; fit: PieceSlabFit } | null {
  if (!layout) return null;
  const slab = parseSlabDimensions(layout.slabSize);
  if (!slab) return null;
  const pieces = cleanPieces(layout.pieces ?? []);
  if (pieces.length === 0) return null;
  const fit = fitPiecesOnSlabs(pieces.map(pieceInputOf), slab, layout.seamMode === "seams" ? "seams" : "no-seams");
  if (fit.slabCount <= 0) return null;
  return { slabs: fit.slabCount, note: pieceSlabFitNote(fit, slab), slab, fit };
}

function money(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function sqFt(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

export interface CountertopQuoteForBilling {
  squareFeet?: unknown;
  material?: unknown;
  quotedPrice?: unknown;
  /** The quote's saved design snapshot; its quoteFabrication.slabLayout is used when present. */
  roomData?: unknown;
  /** An explicit slab layout (pieces, slab size, seam choice); wins over roomData. */
  slabLayout?: CountertopSlabLayout | null;
}

export type CountertopSlabLineResult =
  | {
    ok: true;
    line: { description: string; amount: number; kind: "charge" };
    slabs: number;
    squareFeet: number;
    pricePerSlab: number;
    total: number;
    size: CountertopSlabSize;
  }
  | { ok: false; reason: "missing_area" | "missing_price"; message: string };

const cents = (n: number) => Math.round(n * 100) / 100;

/** Build the customer-facing invoice line for one countertop quote. */
export function buildCountertopSlabInvoiceLine(
  quote: CountertopQuoteForBilling,
  pricePerSlabMode: boolean = QUOTED_PRICE_IS_PER_SLAB,
): CountertopSlabLineResult {
  const area = positiveNumber(quote.squareFeet);
  const layout = slabsFromLayout(quote.slabLayout ?? countertopSlabLayoutFromRoomData(quote.roomData));
  const size: CountertopSlabSize = layout
    ? {
      materialLabel: cleanText(quote.material) ?? "Countertop",
      slabSqFt: (layout.slab.lengthIn * layout.slab.widthIn) / 144,
      confirmed: true,
      warning: null,
    }
    : countertopSlabSize(quote.material);
  const slabs = layout ? layout.slabs : slabsNeeded(area, size.slabSqFt);
  if (area == null || slabs == null) {
    return { ok: false, reason: "missing_area", message: "No square feet on this quote, so no slab line can be billed. Add the measurements first." };
  }
  const price = positiveNumber(quote.quotedPrice);
  if (price == null) {
    return { ok: false, reason: "missing_price", message: "Enter the quoted price per slab and press Save Quote before billing this quote." };
  }
  const pricePerSlab = pricePerSlabMode ? cents(price) : cents(price / slabs);
  const total = pricePerSlabMode ? cents(slabs * price) : cents(price);
  const description = layout
    ? `${size.materialLabel} countertop, ${slabs} ${slabs === 1 ? "slab" : "slabs"} (${layout.note}), ${sqFt(area)} sq ft, at ${money(pricePerSlab)} per slab = ${money(total)}`
    : [
      `${size.materialLabel} countertop, ${slabs} ${slabs === 1 ? "slab" : "slabs"}, ${sqFt(area)} sq ft needed, at ${money(pricePerSlab)} per slab = ${money(total)}`,
      size.warning ? ` (${size.warning})` : "",
    ].join("");
  return { ok: true, line: { description, amount: total, kind: "charge" }, slabs, squareFeet: area, pricePerSlab, total, size };
}

export interface ShippingOnFileInput {
  /** crm_deals.shippingAddress */
  dealShippingAddress?: string | null;
  /** The deal's linked order_requests row, when there is one. */
  order?: {
    shippingAddressLine1?: string | null;
    shippingCity?: string | null;
    shippingState?: string | null;
    zip?: string | null;
  } | null;
}

/**
 * Payment is only requested after shipping info is collected. Shipping is on
 * file when the deal has a saved shipping address, or its linked order has a
 * street, city, state and ZIP. A ZIP alone (all a quote stores) is not enough.
 */
export function countertopShippingOnFile(input: ShippingOnFileInput): boolean {
  if (cleanText(input.dealShippingAddress)) return true;
  const o = input.order;
  return Boolean(o && cleanText(o.shippingAddressLine1) && cleanText(o.shippingCity) && cleanText(o.shippingState) && cleanText(o.zip));
}

export const COUNTERTOP_MISSING_SHIPPING_MESSAGE =
  "Shipping info is required before a countertop invoice or payment request goes out. Add the customer's shipping address to this deal first.";
