import { describe, expect, it } from "vitest";
import { resolveLayoutCabinetIds, unresolvedLayoutCodes, type PriceShopLayoutItem } from "./priceShopLayout";

const layout: PriceShopLayoutItem[] = [
  { masterCodes: ["DCW-24-30", "WDC-24-30"], label: "Diagonal Corner Wall 24×30", qty: 1 },
  { masterCodes: ["W-30-30"], label: "Wall 30×30", qty: 1 },
  { masterCodes: ["ERB-36", "LSB36", "LS-36-12"], label: "36\" Easy Reach Base", qty: 1 },
];

describe("Price Shop layout resolution", () => {
  it("matches the current no-separator catalog codes to the legacy layout spelling", () => {
    const ids = resolveLayoutCabinetIds(layout, [
      { id: 1, masterCode: "DCW2430" },
      { id: 2, masterCode: "W3030" },
      { id: 3, masterCode: "LSB36" },
    ]);
    expect(ids).toEqual([[1], [2], [3]]);
  });

  it("tries every alternative code for one layout line", () => {
    const ids = resolveLayoutCabinetIds(layout, [
      { id: 7, masterCode: "WDC2430" },
      { id: 8, masterCode: "ERB36" },
    ]);
    expect(ids).toEqual([[7], [], [8]]);
  });

  it("keeps every catalog row that shares a normalized code, without duplicates", () => {
    const ids = resolveLayoutCabinetIds(layout, [
      { id: 4, masterCode: "W-30-30" },
      { id: 5, masterCode: "W3030" },
      { id: 4, masterCode: "W3030" },
    ]);
    expect(ids[1]).toEqual([4, 5]);
  });

  it("never fabricates a cabinet for an unresolved line", () => {
    const ids = resolveLayoutCabinetIds(layout, []);
    expect(ids).toEqual([[], [], []]);
    expect(unresolvedLayoutCodes(layout, [])).toEqual(["DCW-24-30", "W-30-30", "ERB-36"]);
  });

  it("reports a gap only when no alternative matches", () => {
    const missing = unresolvedLayoutCodes(layout, [
      { id: 1, masterCode: "DCW2430" },
      { id: 2, masterCode: "W3030" },
    ]);
    expect(missing).toEqual(["ERB-36"]);
  });

  it("resolves the full 19'L layout against the live no-separator catalog", () => {
    // Codes as they are actually stored today (checked 2026-12-02). Before the
    // normalized match the page priced only the easy-reach base, because every
    // other legacy code missed its reformatted catalog row.
    const items: PriceShopLayoutItem[] = [
      { masterCodes: ["DCW-24-30", "WDC-24-30"], label: "Diagonal Corner Wall", qty: 1 },
      { masterCodes: ["W-30-30"], label: "Wall 30×30", qty: 1 },
      { masterCodes: ["W-36-12-24"], label: "Refrigerator Wall", qty: 1 },
      { masterCodes: ["ERB-36", "LSB36", "LS-36-12"], label: "Easy Reach Base", qty: 1 },
      { masterCodes: ["B-18"], label: "Base 18", qty: 2 },
      { masterCodes: ["W-12-30"], label: "Wall 12×30", qty: 1 },
      { masterCodes: ["SB-36"], label: "Sink Base 36", qty: 1 },
      { masterCodes: ["W-18-30"], label: "Wall 18×30", qty: 2 },
      { masterCodes: ["DB-18-3", "3DB18"], label: "Drawer Base 18", qty: 1 },
      { masterCodes: ["W-30-12"], label: "Bridge Wall 30×12", qty: 1 },
    ];
    const liveCatalog = [
      "DCW2430", "W3030", "W361224", "LSB36", "B18",
      "W1230", "SB36", "W1830", "3DB18", "W3012",
    ].map((masterCode, index) => ({ id: index + 1, masterCode }));
    const ids = resolveLayoutCabinetIds(items, liveCatalog);
    expect(ids).toEqual([[1], [2], [3], [4], [5], [6], [7], [8], [9], [10]]);
    expect(unresolvedLayoutCodes(items, liveCatalog)).toEqual([]);
  });
});
