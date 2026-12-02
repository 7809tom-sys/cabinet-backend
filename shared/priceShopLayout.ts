/**
 * Price Shop layout resolution.
 *
 * A comparison layout lists its cabinets as master codes. The live catalog has
 * changed code formatting over time (`W-30-30` became `W3030`, `SB-36` became
 * `SB36`, `W-36-12-24` became `W361224`), and one layout line may list
 * alternatives for different supply lines. Matching layout codes with an exact
 * string compare silently dropped every reformatted cabinet from the total.
 *
 * Resolve by `normalizeCode` instead (uppercase, separators removed), so both
 * the legacy layout spelling and the current catalog spelling find the same
 * cabinet.
 */
import { normalizeCode } from "./cabinetCodeMatch";

export type PriceShopFamily =
  | "base-lazy-susan"
  | "wall-corner"
  | "base-standard"
  | "base-sink"
  | "base-drawer"
  | "wall-standard"
  | "wall-bridge";

export type PriceShopLayoutItem = {
  masterCodes: readonly string[];
  label: string;
  qty: number;
};

/** A layout line plus the cabinet family and size used to find a same-style substitute. */
export type PriceShopLayoutLine = PriceShopLayoutItem & {
  family: PriceShopFamily;
  width: number;
  height: number;
  /** Set for drawer bases so a 3-drawer line stays a 3-drawer line. */
  drawers: number | null;
};

export const LAYOUT_19L: readonly PriceShopLayoutLine[] = [
  {
    masterCodes: ["DCW-24-30", "WDC-24-30"],
    label: "Diagonal Corner Wall 24×30",
    qty: 1,
    family: "wall-corner",
    width: 24,
    height: 30,
    drawers: null,
  },
  {
    masterCodes: ["W-30-30"],
    label: "Wall 30×30",
    qty: 1,
    family: "wall-standard",
    width: 30,
    height: 30,
    drawers: null,
  },
  {
    masterCodes: ["W-36-12-24"],
    label: 'Refrigerator Wall 36×12 (24" deep)',
    qty: 1,
    family: "wall-bridge",
    width: 36,
    height: 12,
    drawers: null,
  },
  {
    masterCodes: ["ERB-36", "LSB36", "LS-36-12"],
    label: '36" Easy Reach Base',
    qty: 1,
    family: "base-lazy-susan",
    width: 36,
    height: 34.5,
    drawers: null,
  },
  {
    masterCodes: ["B-18"],
    label: 'Base 18"',
    qty: 2,
    family: "base-standard",
    width: 18,
    height: 34.5,
    drawers: null,
  },
  {
    masterCodes: ["W-12-30"],
    label: "Wall 12×30",
    qty: 1,
    family: "wall-standard",
    width: 12,
    height: 30,
    drawers: null,
  },
  {
    masterCodes: ["SB-36"],
    label: 'Sink Base 36"',
    qty: 1,
    family: "base-sink",
    width: 36,
    height: 34.5,
    drawers: null,
  },
  {
    masterCodes: ["W-18-30"],
    label: "Wall 18×30",
    qty: 2,
    family: "wall-standard",
    width: 18,
    height: 30,
    drawers: null,
  },
  {
    masterCodes: ["DB-18-3", "3DB18"],
    label: 'Drawer Base 18" (3-drawer)',
    qty: 1,
    family: "base-drawer",
    width: 18,
    height: 34.5,
    drawers: 3,
  },
  {
    masterCodes: ["W-30-12"],
    label: "Bridge Wall 30×12",
    qty: 1,
    family: "wall-bridge",
    width: 30,
    height: 12,
    drawers: null,
  },
];

export const LAYOUT_10X10: readonly PriceShopLayoutLine[] = [
  {
    masterCodes: ["W-30-30"],
    label: "Wall 30×30",
    qty: 2,
    family: "wall-standard",
    width: 30,
    height: 30,
    drawers: null,
  },
  {
    masterCodes: ["W-36-30"],
    label: "Wall 36×30",
    qty: 1,
    family: "wall-standard",
    width: 36,
    height: 30,
    drawers: null,
  },
  {
    masterCodes: ["W-12-30"],
    label: "Wall 12×30",
    qty: 1,
    family: "wall-standard",
    width: 12,
    height: 30,
    drawers: null,
  },
  {
    masterCodes: ["W-18-30"],
    label: "Wall 18×30",
    qty: 1,
    family: "wall-standard",
    width: 18,
    height: 30,
    drawers: null,
  },
  {
    masterCodes: ["B-36"],
    label: 'Base 36"',
    qty: 1,
    family: "base-standard",
    width: 36,
    height: 34.5,
    drawers: null,
  },
  {
    masterCodes: ["B-18"],
    label: 'Base 18"',
    qty: 1,
    family: "base-standard",
    width: 18,
    height: 34.5,
    drawers: null,
  },
  {
    masterCodes: ["B-30"],
    label: 'Base 30"',
    qty: 1,
    family: "base-standard",
    width: 30,
    height: 34.5,
    drawers: null,
  },
  {
    masterCodes: ["SB-36"],
    label: 'Sink Base 36"',
    qty: 1,
    family: "base-sink",
    width: 36,
    height: 34.5,
    drawers: null,
  },
  {
    masterCodes: ["DB-18-3", "3DB18"],
    label: 'Drawer Base 18" (3-drawer)',
    qty: 1,
    family: "base-drawer",
    width: 18,
    height: 34.5,
    drawers: 3,
  },
];

export type PriceShopCabinetCode = {
  id: number;
  masterCode: string;
};

/**
 * Map every layout item to the active cabinet IDs that carry one of its codes.
 * The result is positional with `items`; an unresolved item gets `[]`, never a
 * fabricated cabinet.
 */
export function resolveLayoutCabinetIds(
  items: readonly PriceShopLayoutItem[],
  cabinetRows: readonly PriceShopCabinetCode[]
): number[][] {
  const byNormalizedCode = new Map<string, number[]>();
  for (const row of cabinetRows) {
    const key = normalizeCode(row.masterCode);
    if (!key) continue;
    const ids = byNormalizedCode.get(key) ?? [];
    ids.push(row.id);
    byNormalizedCode.set(key, ids);
  }
  return items.map(item => {
    const ids: number[] = [];
    for (const code of item.masterCodes) {
      for (const id of byNormalizedCode.get(normalizeCode(code)) ?? []) {
        if (!ids.includes(id)) ids.push(id);
      }
    }
    return ids;
  });
}

/** Layout codes that match no catalog row at all (an admin-facing gap report). */
export function unresolvedLayoutCodes(
  items: readonly PriceShopLayoutItem[],
  cabinetRows: readonly PriceShopCabinetCode[]
): string[] {
  const known = new Set(cabinetRows.map(row => normalizeCode(row.masterCode)));
  const missing: string[] = [];
  for (const item of items) {
    if (item.masterCodes.some(code => known.has(normalizeCode(code)))) continue;
    missing.push(item.masterCodes[0] ?? item.label);
  }
  return missing;
}

export type PriceShopOffer = {
  cabinetId: number;
  /** Cabinet master code that owns the published SKU. Cart and checkout match this string. */
  masterCode: string;
  description: string;
  category: string | null;
  subCategory: string | null;
  width: number | null;
  height: number | null;
  skuId: number;
  platformSku: string | null;
  distributorId: number;
  /** Lower wins. Trade cost when the row has one, otherwise the customer sell price. */
  comparePrice: number;
  sellPrice: number;
  unitCost: number | null;
  catalogImageUrl: string | null;
};

export type PriceShopLineChoice = {
  offer: PriceShopOffer;
  isAlternative: boolean;
  alternativeMasterCode: string | null;
  alternativeReason: string | null;
};

export type PriceShopCartLine = {
  cabinetId: number;
  skuId: number;
  platformSku: string | null;
  /** Published cabinet code to put in the cart. Alias and alternative lines use this real SKU. */
  masterCode: string;
  name: string;
  distributorId: number;
  unitPrice: number;
  qty: number;
  priceLocked: true;
  isAlternative: boolean;
  alternativeMasterCode: string | null;
  alternativeReason: string | null;
  requestedMasterCode: string;
  requestedLabel: string;
  category: string | null;
  catalogImageUrl: string | null;
};

const MAX_WIDTH_DELTA = 6;
const MAX_HEIGHT_DELTA: Record<PriceShopFamily, number> = {
  "base-lazy-susan": 6,
  "wall-corner": 12,
  "base-standard": 6,
  "base-sink": 6,
  "base-drawer": 6,
  "wall-standard": 6,
  "wall-bridge": 6,
};

type CabinetShape = {
  masterCode: string;
  description: string;
  category: string | null;
  subCategory: string | null;
  width: number | null;
  height: number | null;
};

type ClassifiedCabinet = {
  family: PriceShopFamily;
  cornerKind: "diagonal" | "easy-reach" | null;
};

function lineRequestsAda(line: PriceShopLayoutItem): boolean {
  return line.masterCodes.some(code => normalizeCode(code).includes("ADA"));
}

function isAdaCabinet(
  cabinet: Pick<CabinetShape, "masterCode" | "description">
): boolean {
  return (
    normalizeCode(cabinet.masterCode).includes("ADA") ||
    /\bada\b/i.test(cabinet.description)
  );
}

function isGlassCabinet(
  cabinet: Pick<CabinetShape, "masterCode" | "description" | "subCategory">
): boolean {
  const code = normalizeCode(cabinet.masterCode);
  if (code.endsWith("GD")) return true;
  return /\bglass door\b/i.test(
    `${cabinet.description} ${cabinet.subCategory ?? ""}`
  );
}

function isPartCabinet(
  cabinet: Pick<CabinetShape, "description" | "category" | "subCategory">
): boolean {
  const category = (cabinet.category ?? "").toLowerCase();
  if (
    category === "accessory" ||
    category === "molding" ||
    category === "moulding"
  )
    return true;
  return /\b(tray|insert|door only|moulding|molding|floor kit)\b/i.test(
    `${cabinet.description} ${cabinet.subCategory ?? ""}`
  );
}

function classifyCabinet(cabinet: CabinetShape): ClassifiedCabinet | null {
  if (
    isAdaCabinet(cabinet) ||
    isGlassCabinet(cabinet) ||
    isPartCabinet(cabinet)
  )
    return null;
  const code = normalizeCode(cabinet.masterCode);
  const text =
    `${cabinet.description} ${cabinet.subCategory ?? ""} ${cabinet.category ?? ""}`.toLowerCase();
  if (/^(DCW|WDC)/.test(code))
    return { family: "wall-corner", cornerKind: "diagonal" };
  if (/^WER/.test(code))
    return { family: "wall-corner", cornerKind: "easy-reach" };
  if (/^(ERB|BER|LSB|LS)\d/.test(code))
    return { family: "base-lazy-susan", cornerKind: null };
  if (
    /lazy susan|easy reach/.test(text) &&
    /\bbase\b/.test(text) &&
    !code.startsWith("W")
  ) {
    return { family: "base-lazy-susan", cornerKind: null };
  }
  if (/^SB\d+$/.test(code)) return { family: "base-sink", cornerKind: null };
  if (/^\dDB\d+$/.test(code) || /^DB\d+$/.test(code))
    return { family: "base-drawer", cornerKind: null };
  if (/^B\d+$/.test(code)) return { family: "base-standard", cornerKind: null };
  if (/^W\d+$/.test(code)) {
    if (cabinet.height != null && cabinet.height <= 18)
      return { family: "wall-bridge", cornerKind: null };
    return { family: "wall-standard", cornerKind: null };
  }
  return null;
}

function drawerCount(
  cabinet: Pick<CabinetShape, "masterCode" | "description">
): number | null {
  const code = normalizeCode(cabinet.masterCode);
  const fromCode = code.match(/^(\d)DB/);
  if (fromCode) return Number(fromCode[1]);
  const fromText = cabinet.description.toLowerCase().match(/(\d+)\s*drawer/);
  return fromText ? Number(fromText[1]) : null;
}

function withinWindow(
  line: PriceShopLayoutLine,
  cabinet: Pick<CabinetShape, "width" | "height">
): boolean {
  if (cabinet.width == null || !Number.isFinite(cabinet.width)) return false;
  if (Math.abs(cabinet.width - line.width) > MAX_WIDTH_DELTA + 0.01)
    return false;
  if (cabinet.height == null || !Number.isFinite(cabinet.height)) return false;
  return (
    Math.abs(cabinet.height - line.height) <=
    MAX_HEIGHT_DELTA[line.family] + 0.26
  );
}

function drawersMatch(
  line: PriceShopLayoutLine,
  cabinet: Pick<CabinetShape, "masterCode" | "description">
): boolean {
  if (line.drawers == null) return true;
  return drawerCount(cabinet) === line.drawers;
}

/**
 * Codes that price a line as the requested cabinet. ERB36 and LSB36 are the
 * same easy-reach base, and any catalog alias of either code (BER36, LS3612)
 * stays an exact match rather than a suggested alternative.
 */
export function exactKeysForLayoutLine(
  line: PriceShopLayoutItem,
  spellingsFor: (code: string) => readonly string[]
): Set<string> {
  const seeds = [...line.masterCodes];
  const seedNorms = new Set(seeds.map(code => normalizeCode(code)));
  if (seedNorms.has("ERB36") || seedNorms.has("LSB36"))
    seeds.push("ERB36", "ERB-36", "LSB36");
  const keys = new Set<string>();
  for (const code of seeds) {
    const self = normalizeCode(code);
    if (self) keys.add(self);
    for (const spelling of spellingsFor(code) ?? []) {
      const key = normalizeCode(spelling);
      if (key) keys.add(key);
    }
  }
  return keys;
}

/** Whether this cabinet can price the line, either as the requested code or as a near substitute. */
export function cabinetCouldSupplyLine(
  line: PriceShopLayoutLine,
  cabinet: CabinetShape,
  exactKeys: ReadonlySet<string>
): boolean {
  const code = normalizeCode(cabinet.masterCode);
  if (!code) return false;
  if (isAdaCabinet(cabinet) && !lineRequestsAda(line)) return false;
  if (exactKeys.has(code)) return true;
  if (isGlassCabinet(cabinet) || isPartCabinet(cabinet)) return false;
  const classified = classifyCabinet(cabinet);
  if (!classified || classified.family !== line.family) return false;
  if (line.family === "wall-corner" && classified.cornerKind == null)
    return false;
  if (!withinWindow(line, cabinet) || !drawersMatch(line, cabinet))
    return false;
  return true;
}

function priceRank(offer: PriceShopOffer): number {
  return Number.isFinite(offer.comparePrice)
    ? offer.comparePrice
    : offer.sellPrice;
}

function isCheaper(
  candidate: PriceShopOffer,
  current: PriceShopOffer
): boolean {
  const left = priceRank(candidate);
  const right = priceRank(current);
  if (left !== right) return left < right;
  if (candidate.sellPrice !== current.sellPrice)
    return candidate.sellPrice < current.sellPrice;
  return candidate.skuId < current.skuId;
}

function isCloser(
  line: PriceShopLayoutLine,
  candidate: PriceShopOffer,
  current: PriceShopOffer
): boolean {
  const widthGap =
    Math.abs((candidate.width ?? 0) - line.width) -
    Math.abs((current.width ?? 0) - line.width);
  if (Math.abs(widthGap) > 0.01) return widthGap < 0;
  const heightGap =
    Math.abs((candidate.height ?? 0) - line.height) -
    Math.abs((current.height ?? 0) - line.height);
  if (Math.abs(heightGap) > 0.01) return heightGap < 0;
  return isCheaper(candidate, current);
}

function formatInches(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "";
  const rounded = Math.round(value * 8) / 8;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function alternativeReason(
  offer: PriceShopOffer,
  classified: ClassifiedCabinet
): string {
  const width = formatInches(offer.width);
  const height = formatInches(offer.height);
  if (classified.family === "base-lazy-susan")
    return `Suggested alternative: ${offer.masterCode}, ${width}" lazy Susan`;
  if (classified.cornerKind === "easy-reach")
    return `Suggested alternative: ${offer.masterCode}, ${width}×${height} easy-reach wall corner`;
  if (classified.cornerKind === "diagonal")
    return `Suggested alternative: ${offer.masterCode}, ${width}×${height} diagonal corner wall`;
  if (classified.family === "base-drawer")
    return `Suggested alternative: ${offer.masterCode}, ${width}" drawer base`;
  if (classified.family === "base-sink")
    return `Suggested alternative: ${offer.masterCode}, ${width}" sink base`;
  if (classified.family === "base-standard")
    return `Suggested alternative: ${offer.masterCode}, ${width}" base cabinet`;
  return `Suggested alternative: ${offer.masterCode}, ${width}×${height} wall cabinet`;
}

function alternativePool(
  line: PriceShopLayoutLine,
  offers: readonly PriceShopOffer[]
): Array<{ offer: PriceShopOffer; classified: ClassifiedCabinet }> {
  const pool: Array<{ offer: PriceShopOffer; classified: ClassifiedCabinet }> =
    [];
  for (const offer of offers) {
    if (!(offer.sellPrice > 0)) continue;
    if (isAdaCabinet(offer) || isGlassCabinet(offer) || isPartCabinet(offer))
      continue;
    const classified = classifyCabinet(offer);
    if (!classified || classified.family !== line.family) continue;
    if (!withinWindow(line, offer) || !drawersMatch(line, offer)) continue;
    pool.push({ offer, classified });
  }
  return pool;
}

function nearestOffer(
  line: PriceShopLayoutLine,
  pool: readonly PriceShopOffer[]
): PriceShopOffer | null {
  let best: PriceShopOffer | null = null;
  for (const offer of pool) {
    if (!best || isCloser(line, offer, best)) best = offer;
  }
  return best;
}

function chooseAlternative(
  line: PriceShopLayoutLine,
  offers: readonly PriceShopOffer[]
): PriceShopLineChoice | null {
  const pool = alternativePool(line, offers);
  if (pool.length === 0) return null;
  let chosen: PriceShopOffer | null = null;
  if (line.family === "wall-corner") {
    const diagonal = nearestOffer(
      line,
      pool
        .filter(item => item.classified.cornerKind === "diagonal")
        .map(item => item.offer)
    );
    const easyReach = nearestOffer(
      line,
      pool
        .filter(item => item.classified.cornerKind === "easy-reach")
        .map(item => item.offer)
    );
    if (diagonal && easyReach) {
      const diagonalPrice = priceRank(diagonal);
      const easyPrice = priceRank(easyReach);
      if (diagonalPrice !== easyPrice)
        chosen = diagonalPrice < easyPrice ? diagonal : easyReach;
      else if (diagonal.sellPrice !== easyReach.sellPrice)
        chosen =
          diagonal.sellPrice < easyReach.sellPrice ? diagonal : easyReach;
      else chosen = isCloser(line, diagonal, easyReach) ? diagonal : easyReach;
    } else {
      chosen = diagonal ?? easyReach;
    }
  } else {
    chosen = nearestOffer(
      line,
      pool.map(item => item.offer)
    );
  }
  if (!chosen) return null;
  const classified = classifyCabinet(chosen);
  if (!classified) return null;
  return {
    offer: chosen,
    isAlternative: true,
    alternativeMasterCode: chosen.masterCode,
    alternativeReason: alternativeReason(chosen, classified),
  };
}

/**
 * Price one layout line from offers already limited to a single door style.
 * An alias of the requested cabinet is an exact match. A miss uses the nearest
 * same-family cabinet in that style. Nothing here invents a SKU or crosses styles.
 */
export function choosePriceShopLine(
  line: PriceShopLayoutLine,
  offers: readonly PriceShopOffer[],
  exactKeys: ReadonlySet<string>
): PriceShopLineChoice | null {
  let exact: PriceShopOffer | null = null;
  for (const offer of offers) {
    if (!(offer.sellPrice > 0)) continue;
    if (isAdaCabinet(offer) && !lineRequestsAda(line)) continue;
    if (!exactKeys.has(normalizeCode(offer.masterCode))) continue;
    if (!exact || isCheaper(offer, exact)) exact = offer;
  }
  if (exact) {
    return {
      offer: exact,
      isAlternative: false,
      alternativeMasterCode: null,
      alternativeReason: null,
    };
  }
  return chooseAlternative(line, offers);
}

export function choosePriceShopLines(
  lines: readonly PriceShopLayoutLine[],
  offers: readonly PriceShopOffer[],
  spellingsFor: (code: string) => readonly string[]
): Array<PriceShopLineChoice | null> {
  return lines.map(line =>
    choosePriceShopLine(
      line,
      offers,
      exactKeysForLayoutLine(line, spellingsFor)
    )
  );
}

export function summarizePriceShopChoices(
  lines: readonly PriceShopLayoutLine[],
  choices: readonly (PriceShopLineChoice | null)[]
): { completeness: number; hasAlternative: boolean } {
  const totalQty = lines.reduce((sum, line) => sum + line.qty, 0);
  let availableQty = 0;
  lines.forEach((line, index) => {
    if (choices[index]) availableQty += line.qty;
  });
  return {
    completeness: totalQty > 0 ? availableQty / totalQty : 0,
    hasAlternative: choices.some(choice => choice?.isAlternative === true),
  };
}

export function priceShopCartName(choice: PriceShopLineChoice): string {
  const description =
    choice.offer.description.trim() || choice.offer.masterCode;
  return choice.isAlternative
    ? `${description} — Suggested alternative`
    : description;
}

/** One priced line, ready for CartContext.addItem. styleId is added by the caller. */
export function toPriceShopCartLine(
  line: PriceShopLayoutLine,
  choice: PriceShopLineChoice
): PriceShopCartLine {
  return {
    cabinetId: choice.offer.cabinetId,
    skuId: choice.offer.skuId,
    platformSku: choice.offer.platformSku,
    masterCode: choice.offer.masterCode,
    name: priceShopCartName(choice),
    distributorId: choice.offer.distributorId,
    unitPrice: choice.offer.sellPrice,
    qty: line.qty,
    priceLocked: true,
    isAlternative: choice.isAlternative,
    alternativeMasterCode: choice.alternativeMasterCode,
    alternativeReason: choice.alternativeReason,
    requestedMasterCode: line.masterCodes[0] ?? line.label,
    requestedLabel: line.label,
    category: choice.offer.category,
    catalogImageUrl: choice.offer.catalogImageUrl,
  };
}
