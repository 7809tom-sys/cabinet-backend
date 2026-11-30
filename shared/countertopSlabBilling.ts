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
//  - "no-seams": every piece is cut whole from a slab.
//  - "seams":    a piece may be cut straight ACROSS its length (never along its
//                depth). Every part keeps the piece's full depth, and is at
//                least MIN_SEAM_PART_IN long. Seam positions are chosen to use
//                the fewest slabs.
// Pure and shared-safe: no client or server imports. The frontend cuts the
// design into pieces (lib/countertopSlabPieces) and passes length x depth here.

export type CountertopSeamMode = "no-seams" | "seams";
export const MIN_SEAM_PART_IN = 12;

/** One break-to-break piece: its rectangle, length >= depth. */
export interface SlabPieceInput { id?: string; label?: string; lengthIn: number; depthIn: number }
/** A slab, long side first. */
export interface SlabDimensions { lengthIn: number; widthIn: number }
export interface SlabPart { id: string; pieceId: string; label: string; lengthIn: number; depthIn: number; startIn: number }
export interface SlabPlacement { partId: string; label: string; x: number; y: number; w: number; h: number; rotated: boolean }
export interface PieceSlabFit {
  mode: CountertopSeamMode;
  slabCount: number;
  slabs: SlabPlacement[][];
  parts: SlabPart[];
  /** Seam offsets along each piece, measured from its start. */
  seamsByPiece: Record<string, number[]>;
  /** Pieces longer than a slab: they need a seam even with "No seams". */
  oversize: string[];
  /** True when at least one piece is really cut. */
  seamsCut: boolean;
}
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
const EPS = 1e-6;

function cleanPieces(pieces: readonly SlabPieceInput[]): Required<SlabPieceInput>[] {
  return pieces
    .map((p, i) => {
      const a = Number(p.lengthIn);
      const b = Number(p.depthIn);
      return { id: p.id ?? `piece-${i + 1}`, label: p.label ?? `Piece ${i + 1}`, lengthIn: Math.max(a, b), depthIn: Math.min(a, b) };
    })
    .filter((p) => p.lengthIn > 0 && p.depthIn > 0);
}

function fitsSlab(l: number, d: number, slab: SlabDimensions): boolean {
  return (l <= slab.lengthIn + EPS && d <= slab.widthIn + EPS) || (d <= slab.lengthIn + EPS && l <= slab.widthIn + EPS);
}

type Free = { x: number; y: number; w: number; h: number };
type Rect = { id: string; label: string; l: number; d: number };

/** Guillotine packing, best short-side fit, 90 degree turns allowed. */
function packOnce(rects: readonly Rect[], slab: SlabDimensions): SlabPlacement[][] | null {
  const slabs: { placements: SlabPlacement[]; free: Free[] }[] = [];
  const place = (s: { placements: SlabPlacement[]; free: Free[] }, r: Rect): boolean => {
    let best: { fi: number; rotated: boolean; score: number } | null = null;
    s.free.forEach((f, fi) => {
      for (const rotated of [false, true]) {
        const w = rotated ? r.d : r.l;
        const h = rotated ? r.l : r.d;
        if (w <= f.w + EPS && h <= f.h + EPS) {
          const score = Math.min(f.w - w, f.h - h);
          if (!best || score < best.score - EPS) best = { fi, rotated, score };
        }
      }
    });
    if (!best) return false;
    const { fi, rotated } = best as { fi: number; rotated: boolean };
    const f = s.free[fi]!;
    const w = rotated ? r.d : r.l;
    const h = rotated ? r.l : r.d;
    s.placements.push({ partId: r.id, label: r.label, x: f.x, y: f.y, w, h, rotated });
    s.free.splice(fi, 1);
    const splitVertical = f.w - w < f.h - h;
    const a = splitVertical ? { x: f.x + w, y: f.y, w: f.w - w, h } : { x: f.x + w, y: f.y, w: f.w - w, h: f.h };
    const b = splitVertical ? { x: f.x, y: f.y + h, w: f.w, h: f.h - h } : { x: f.x, y: f.y + h, w, h: f.h - h };
    for (const x of [a, b]) if (x.w > 1 && x.h > 1) s.free.push(x);
    return true;
  };
  for (const r of rects) {
    if (!fitsSlab(r.l, r.d, slab)) return null;
    if (slabs.some((s) => place(s, r))) continue;
    const s = { placements: [] as SlabPlacement[], free: [{ x: 0, y: 0, w: slab.lengthIn, h: slab.widthIn }] };
    place(s, r);
    slabs.push(s);
  }
  return slabs.map((s) => s.placements);
}

/** Try a few orders and keep the packing with the fewest slabs. */
export function packRects(rects: readonly Rect[], slab: SlabDimensions): SlabPlacement[][] | null {
  const orders = [
    (a: Rect, b: Rect) => b.l * b.d - a.l * a.d || b.l - a.l,
    (a: Rect, b: Rect) => b.l - a.l || b.d - a.d,
    (a: Rect, b: Rect) => b.d - a.d || b.l - a.l,
  ];
  let best: SlabPlacement[][] | null = null;
  for (const order of orders) {
    const packed = packOnce([...rects].sort(order), slab);
    if (packed && (!best || packed.length < best.length)) best = packed;
  }
  return best;
}

/** Part lengths for a piece cut at the given seam offsets. */
function partsFor(piece: Required<SlabPieceInput>, seams: readonly number[]): SlabPart[] {
  const cuts = [0, ...seams, piece.lengthIn];
  return cuts.slice(1).map((end, i) => ({
    id: seams.length ? `${piece.id}.${i + 1}` : piece.id,
    pieceId: piece.id,
    label: seams.length ? `${piece.label}${String.fromCharCode(97 + i)}` : piece.label,
    lengthIn: r1(end - cuts[i]!),
    depthIn: piece.depthIn,
    startIn: r1(cuts[i]!),
  }));
}

/** Fewest equal-ish seams that make every part fit the slab (for a piece longer than a slab). */
function forcedSeams(piece: Required<SlabPieceInput>, slab: SlabDimensions): number[] | null {
  if (fitsSlab(piece.lengthIn, piece.depthIn, slab)) return [];
  const maxLen = piece.depthIn <= slab.widthIn + EPS ? slab.lengthIn : piece.depthIn <= slab.lengthIn + EPS ? slab.widthIn : 0;
  if (maxLen <= 0) return null;
  const count = Math.ceil(piece.lengthIn / maxLen - 1e-9);
  return Array.from({ length: count - 1 }, (_, i) => r1((piece.lengthIn / count) * (i + 1)));
}

/** Seam options for one piece: none (or the forced ones), then single seams along its length. */
function seamOptions(piece: Required<SlabPieceInput>, slab: SlabDimensions, step: number): number[][] {
  const forced = forcedSeams(piece, slab);
  if (forced == null) return [];
  const options: number[][] = [forced];
  if (forced.length === 0 && piece.lengthIn >= 2 * MIN_SEAM_PART_IN) {
    for (let at = MIN_SEAM_PART_IN; at <= piece.lengthIn - MIN_SEAM_PART_IN + EPS; at += step) {
      const a = r1(at);
      if (fitsSlab(a, piece.depthIn, slab) && fitsSlab(piece.lengthIn - a, piece.depthIn, slab)) options.push([a]);
    }
  }
  if (forced.length === 1 && piece.lengthIn >= 2 * MIN_SEAM_PART_IN) {
    for (let at = MIN_SEAM_PART_IN; at <= piece.lengthIn - MIN_SEAM_PART_IN + EPS; at += step) {
      const a = r1(at);
      if (a !== forced[0] && fitsSlab(a, piece.depthIn, slab) && fitsSlab(piece.lengthIn - a, piece.depthIn, slab)) options.push([a]);
    }
  }
  return options;
}

function evaluate(pieces: Required<SlabPieceInput>[], seams: number[][], slab: SlabDimensions) {
  const parts = pieces.flatMap((p, i) => partsFor(p, seams[i]!));
  const slabs = packRects(parts.map((p) => ({ id: p.id, label: p.label, l: p.lengthIn, d: p.depthIn })), slab);
  return { parts, slabs };
}

/**
 * Fit pieces on slabs. "no-seams": every piece whole (a piece longer than a
 * slab gets the fewest forced seams and is listed in `oversize`). "seams":
 * straight cuts across the length chosen to use the fewest slabs; never more
 * slabs than "no-seams", and no seam at all when it saves nothing.
 */
export function fitPiecesOnSlabs(input: readonly SlabPieceInput[], slab: SlabDimensions, mode: CountertopSeamMode): PieceSlabFit {
  const pieces = cleanPieces(input);
  const forced = pieces.map((p) => forcedSeams(p, slab));
  const impossible = pieces.filter((_, i) => forced[i] == null).map((p) => p.label);
  const usable = pieces.filter((_, i) => forced[i] != null);
  const base = usable.map((p) => forcedSeams(p, slab)!);
  const oversize = [...impossible, ...usable.filter((_, i) => base[i]!.length > 0).map((p) => p.label)];
  const result = (seams: number[][], m: CountertopSeamMode): PieceSlabFit => {
    const { parts, slabs } = evaluate(usable, seams, slab);
    const seamsByPiece: Record<string, number[]> = {};
    usable.forEach((p, i) => { if (seams[i]!.length) seamsByPiece[p.id] = seams[i]!; });
    return { mode: m, slabCount: slabs?.length ?? 0, slabs: slabs ?? [], parts, seamsByPiece, oversize, seamsCut: seams.some((s) => s.length > 0) };
  };
  const noSeams = result(base, "no-seams");
  if (mode === "no-seams" || usable.length === 0) return noSeams;

  const area = usable.reduce((sum, p) => sum + p.lengthIn * p.depthIn, 0);
  const lowerBound = Math.max(1, Math.ceil(area / (slab.lengthIn * slab.widthIn) - 1e-9));
  if (noSeams.slabCount <= lowerBound) return { ...noSeams, mode: "seams" };

  const step = usable.length <= 2 ? 1 : usable.length <= 4 ? 3 : 6;
  const options = usable.map((p) => seamOptions(p, slab, step));
  let best = { seams: base, count: noSeams.slabCount, cuts: base.reduce((n, s) => n + s.length, 0) };
  const consider = (seams: number[][]) => {
    const { slabs } = evaluate(usable, seams, slab);
    if (!slabs) return;
    const cuts = seams.reduce((n, s) => n + s.length, 0);
    if (slabs.length < best.count || (slabs.length === best.count && cuts < best.cuts)) best = { seams: seams.map((s) => [...s]), count: slabs.length, cuts };
  };
  const combos = options.reduce((n, o) => n * Math.max(1, o.length), 1);
  if (combos <= 40000) {
    const walk = (i: number, acc: number[][]) => {
      if (best.count <= lowerBound && best.cuts <= 1) return;
      if (i === options.length) { consider(acc); return; }
      for (const option of options[i]!) walk(i + 1, [...acc, option]);
    };
    walk(0, []);
  } else {
    // Many pieces: improve one piece at a time, twice round.
    let current = base.map((s) => [...s]);
    for (let round = 0; round < 2; round += 1) {
      for (let i = 0; i < options.length; i += 1) {
        for (const option of options[i]!) consider(current.map((s, j) => (j === i ? option : s)));
        current = best.seams.map((s) => [...s]);
      }
    }
  }
  return best.count < noSeams.slabCount ? result(best.seams, "seams") : { ...noSeams, mode: "seams" };
}

const inch = (n: number) => (Number.isInteger(n) ? String(n) : String(r1(n)));

/** "No seams: 2 pieces (115×50, 118×35.5) on 126×63 slabs = 2 slabs" */
export function pieceSlabFitNote(fit: PieceSlabFit, slab: SlabDimensions): string {
  const label = fit.mode === "no-seams" ? "No seams" : fit.seamsCut ? "Seams approved" : "Seams approved, none needed";
  const list = fit.parts.map((p) => `${inch(p.lengthIn)}×${inch(p.depthIn)}`).join(", ");
  const n = fit.parts.length;
  const text = `${label}: ${n} ${n === 1 ? "piece" : "pieces"} (${list}) on ${inch(slab.lengthIn)}×${inch(slab.widthIn)} slabs = ${fit.slabCount} ${fit.slabCount === 1 ? "slab" : "slabs"}`;
  return fit.oversize.length ? `${text}. Longer than one slab, so it needs a seam: ${fit.oversize.join(", ")}` : text;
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
  const pieces = cleanPieces(l.pieces as SlabPieceInput[]);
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
  const fit = fitPiecesOnSlabs(pieces, slab, layout.seamMode === "seams" ? "seams" : "no-seams");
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
