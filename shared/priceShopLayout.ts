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

export type PriceShopLayoutItem = {
  masterCodes: readonly string[];
  label: string;
  qty: number;
};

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
  cabinetRows: readonly PriceShopCabinetCode[],
): number[][] {
  const byNormalizedCode = new Map<string, number[]>();
  for (const row of cabinetRows) {
    const key = normalizeCode(row.masterCode);
    if (!key) continue;
    const ids = byNormalizedCode.get(key) ?? [];
    ids.push(row.id);
    byNormalizedCode.set(key, ids);
  }
  return items.map((item) => {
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
  cabinetRows: readonly PriceShopCabinetCode[],
): string[] {
  const known = new Set(cabinetRows.map((row) => normalizeCode(row.masterCode)));
  const missing: string[] = [];
  for (const item of items) {
    if (item.masterCodes.some((code) => known.has(normalizeCode(code)))) continue;
    missing.push(item.masterCodes[0] ?? item.label);
  }
  return missing;
}
