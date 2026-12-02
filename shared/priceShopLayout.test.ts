import { describe, expect, it } from "vitest";
import { CodeEquivalenceGroups } from "./codeEquivalence";
import {
  LAYOUT_19L,
  choosePriceShopLines,
  exactKeysForLayoutLine,
  resolveLayoutCabinetIds,
  summarizePriceShopChoices,
  toPriceShopCartLine,
  unresolvedLayoutCodes,
  type PriceShopLayoutItem,
  type PriceShopOffer,
} from "./priceShopLayout";

const layout: PriceShopLayoutItem[] = [
  {
    masterCodes: ["DCW-24-30", "WDC-24-30"],
    label: "Diagonal Corner Wall 24×30",
    qty: 1,
  },
  { masterCodes: ["W-30-30"], label: "Wall 30×30", qty: 1 },
  {
    masterCodes: ["ERB-36", "LSB36", "LS-36-12"],
    label: '36" Easy Reach Base',
    qty: 1,
  },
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
    expect(unresolvedLayoutCodes(layout, [])).toEqual([
      "DCW-24-30",
      "W-30-30",
      "ERB-36",
    ]);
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
      {
        masterCodes: ["DCW-24-30", "WDC-24-30"],
        label: "Diagonal Corner Wall",
        qty: 1,
      },
      { masterCodes: ["W-30-30"], label: "Wall 30×30", qty: 1 },
      { masterCodes: ["W-36-12-24"], label: "Refrigerator Wall", qty: 1 },
      {
        masterCodes: ["ERB-36", "LSB36", "LS-36-12"],
        label: "Easy Reach Base",
        qty: 1,
      },
      { masterCodes: ["B-18"], label: "Base 18", qty: 2 },
      { masterCodes: ["W-12-30"], label: "Wall 12×30", qty: 1 },
      { masterCodes: ["SB-36"], label: "Sink Base 36", qty: 1 },
      { masterCodes: ["W-18-30"], label: "Wall 18×30", qty: 2 },
      { masterCodes: ["DB-18-3", "3DB18"], label: "Drawer Base 18", qty: 1 },
      { masterCodes: ["W-30-12"], label: "Bridge Wall 30×12", qty: 1 },
    ];
    const liveCatalog = [
      "DCW2430",
      "W3030",
      "W361224",
      "LSB36",
      "B18",
      "W1230",
      "SB36",
      "W1830",
      "3DB18",
      "W3012",
    ].map((masterCode, index) => ({ id: index + 1, masterCode }));
    const ids = resolveLayoutCabinetIds(items, liveCatalog);
    expect(ids).toEqual([[1], [2], [3], [4], [5], [6], [7], [8], [9], [10]]);
    expect(unresolvedLayoutCodes(items, liveCatalog)).toEqual([]);
  });
});

const catalogLinks = new CodeEquivalenceGroups().addLinks([
  { aliasCode: "BER36", masterCode: "ERB36" },
  { aliasCode: "BER33", masterCode: "ERB33" },
  { aliasCode: "LS3612", masterCode: "LSB36" },
  { aliasCode: "WDC2430", masterCode: "DCW2430" },
  { aliasCode: "WDC2436", masterCode: "DCW2436" },
]);
const spellingsFor = (code: string) => catalogLinks.groupSpellings(code);

function offer(
  patch: Partial<PriceShopOffer> &
    Pick<PriceShopOffer, "masterCode" | "sellPrice">
): PriceShopOffer {
  return {
    cabinetId: patch.cabinetId ?? 1,
    masterCode: patch.masterCode,
    description: patch.description ?? patch.masterCode,
    category: patch.category ?? "Base",
    subCategory: patch.subCategory ?? null,
    width: patch.width ?? 36,
    height: patch.height ?? 34.5,
    skuId: patch.skuId ?? 1,
    platformSku: patch.platformSku ?? patch.masterCode,
    distributorId: patch.distributorId ?? 10,
    comparePrice: patch.comparePrice ?? patch.sellPrice,
    sellPrice: patch.sellPrice,
    unitCost: patch.unitCost ?? null,
    catalogImageUrl: patch.catalogImageUrl ?? null,
  };
}

const standard19L: PriceShopOffer[] = [
  offer({
    masterCode: "W3030",
    description: "30x30 wall",
    category: "Wall",
    width: 30,
    height: 30,
    sellPrice: 100,
    skuId: 2,
    cabinetId: 2,
  }),
  offer({
    masterCode: "W361224",
    description: "36x12 refrigerator wall",
    category: "Wall",
    width: 36,
    height: 12,
    sellPrice: 80,
    skuId: 3,
    cabinetId: 3,
  }),
  offer({
    masterCode: "B18",
    description: "18 base",
    width: 18,
    height: 34.5,
    sellPrice: 90,
    skuId: 4,
    cabinetId: 4,
  }),
  offer({
    masterCode: "W1230",
    description: "12x30 wall",
    category: "Wall",
    width: 12,
    height: 30,
    sellPrice: 70,
    skuId: 5,
    cabinetId: 5,
  }),
  offer({
    masterCode: "SB36",
    description: "36 sink base",
    subCategory: "Sink Base",
    width: 36,
    height: 34.5,
    sellPrice: 140,
    skuId: 6,
    cabinetId: 6,
  }),
  offer({
    masterCode: "W1830",
    description: "18x30 wall",
    category: "Wall",
    width: 18,
    height: 30,
    sellPrice: 85,
    skuId: 7,
    cabinetId: 7,
  }),
  offer({
    masterCode: "3DB18",
    description: "18 3 drawer base",
    width: 18,
    height: 34.5,
    sellPrice: 160,
    skuId: 8,
    cabinetId: 8,
  }),
  offer({
    masterCode: "W3012",
    description: "30x12 bridge",
    category: "Wall",
    width: 30,
    height: 12,
    sellPrice: 75,
    skuId: 9,
    cabinetId: 9,
  }),
];

describe("Price Shop same-style alternatives", () => {
  const easyReach = LAYOUT_19L.find(line => line.family === "base-lazy-susan")!;
  const diagonal = LAYOUT_19L.find(line => line.family === "wall-corner")!;

  it("treats ERB36, LSB36, and a BER36 alias as the same exact cabinet", () => {
    const keys = exactKeysForLayoutLine(easyReach, spellingsFor);
    expect(keys.has("ERB36")).toBe(true);
    expect(keys.has("LSB36")).toBe(true);
    expect(keys.has("LS3612")).toBe(true);
    expect(keys.has("BER36")).toBe(true);
    const [choice] = choosePriceShopLines(
      LAYOUT_19L,
      [
        ...standard19L,
        offer({
          masterCode: "BER36",
          description: '36" Base Easy Reach Cabinet',
          width: 36,
          height: 34.5,
          sellPrice: 376.59,
          skuId: 20,
          cabinetId: 20,
        }),
        offer({
          masterCode: "DCW2430",
          description: "24x30 diagonal wall",
          category: "Wall",
          subCategory: "Corner Wall",
          width: 24,
          height: 30,
          sellPrice: 265,
          skuId: 21,
          cabinetId: 21,
        }),
      ],
      spellingsFor
    );
    expect(choice?.isAlternative).toBe(false);
    expect(choice?.offer.masterCode).toBe("DCW2430");
    const easy = choosePriceShopLines(
      LAYOUT_19L,
      [
        ...standard19L,
        offer({
          masterCode: "BER36",
          description: '36" Base Easy Reach Cabinet',
          width: 36,
          height: 34.5,
          sellPrice: 376.59,
          skuId: 20,
          cabinetId: 20,
          distributorId: 180001,
        }),
        offer({
          masterCode: "LSB36",
          description: "36 lazy susan",
          width: 36,
          height: 34.5,
          sellPrice: 785,
          skuId: 22,
          cabinetId: 22,
        }),
        offer({
          masterCode: "DCW2430",
          description: "24x30 diagonal wall",
          category: "Wall",
          width: 24,
          height: 30,
          sellPrice: 265,
          skuId: 21,
          cabinetId: 21,
        }),
      ],
      spellingsFor
    );
    expect(easy[3]?.isAlternative).toBe(false);
    expect(easy[3]?.offer.masterCode).toBe("BER36");
    expect(easy[3]?.offer.distributorId).toBe(180001);
  });

  it("suggests the nearer lazy Susan and keeps the cheaper wall-corner substitute", () => {
    const choices = choosePriceShopLines(
      LAYOUT_19L,
      [
        ...standard19L,
        offer({
          masterCode: "LSB33",
          description: '33" Lazy Susan Corner Base',
          width: 33,
          height: 34.5,
          sellPrice: 500,
          skuId: 30,
          cabinetId: 30,
        }),
        offer({
          masterCode: "LSB30",
          description: "30 lazy susan",
          width: 30,
          height: 34.5,
          sellPrice: 100,
          skuId: 31,
          cabinetId: 31,
        }),
        offer({
          masterCode: "WER2430",
          description: "24x30 wall easy reach",
          category: "Wall",
          subCategory: "Wall Easy Reach Corner",
          width: 24,
          height: 30,
          sellPrice: 400,
          skuId: 32,
          cabinetId: 32,
        }),
        offer({
          masterCode: "DCW2436",
          description: "24x36 diagonal corner wall",
          category: "Wall",
          subCategory: "Corner Wall",
          width: 24,
          height: 36,
          sellPrice: 250,
          skuId: 33,
          cabinetId: 33,
        }),
        offer({
          masterCode: "DCW2436GD",
          description: "24x36 diagonal glass door",
          category: "Wall",
          width: 24,
          height: 36,
          sellPrice: 70,
          skuId: 34,
          cabinetId: 34,
        }),
        offer({
          masterCode: "BER36ADA",
          description: "ADA easy reach",
          width: 36,
          height: 34.5,
          sellPrice: 10,
          skuId: 35,
          cabinetId: 35,
        }),
        offer({
          masterCode: "B15",
          description: "15 base",
          width: 15,
          height: 34.5,
          sellPrice: 40,
          skuId: 36,
          cabinetId: 36,
        }),
      ],
      spellingsFor
    );
    expect(choices[3]?.offer.masterCode).toBe("LSB33");
    expect(choices[3]?.isAlternative).toBe(true);
    expect(choices[3]?.alternativeReason).toBe(
      'Suggested alternative: LSB33, 33" lazy Susan'
    );
    expect(choices[0]?.offer.masterCode).toBe("DCW2436");
    expect(choices[0]?.alternativeReason).toBe(
      "Suggested alternative: DCW2436, 24×36 diagonal corner wall"
    );
    const flipped = choosePriceShopLines(
      [diagonal],
      [
        offer({
          masterCode: "WER2430",
          description: "24x30 wall easy reach",
          category: "Wall",
          width: 24,
          height: 30,
          sellPrice: 200,
          skuId: 32,
          cabinetId: 32,
        }),
        offer({
          masterCode: "DCW2436",
          description: "24x36 diagonal",
          category: "Wall",
          width: 24,
          height: 36,
          sellPrice: 300,
          skuId: 33,
          cabinetId: 33,
        }),
      ],
      spellingsFor
    );
    expect(flipped[0]?.offer.masterCode).toBe("WER2430");
    expect(flipped[0]?.alternativeReason).toBe(
      "Suggested alternative: WER2430, 24×30 easy-reach wall corner"
    );
  });

  it("keeps an exact diagonal even when a wall easy-reach is cheaper", () => {
    const [choice] = choosePriceShopLines(
      [diagonal],
      [
        offer({
          masterCode: "WDC2430",
          description: "diagonal wall",
          category: "Wall",
          width: 24,
          height: 30,
          sellPrice: 333,
          skuId: 40,
          cabinetId: 40,
        }),
        offer({
          masterCode: "WER2430",
          description: "easy reach wall",
          category: "Wall",
          width: 24,
          height: 30,
          sellPrice: 50,
          skuId: 41,
          cabinetId: 41,
        }),
      ],
      spellingsFor
    );
    expect(choice?.isAlternative).toBe(false);
    expect(choice?.offer.masterCode).toBe("WDC2430");
  });

  it("prices a full 19'L from alias SKUs and one suggested wall corner", () => {
    const choices = choosePriceShopLines(
      LAYOUT_19L,
      [
        ...standard19L,
        offer({
          masterCode: "LS3612",
          description: "36 lazy susan base",
          width: 36,
          height: 34.5,
          sellPrice: 428.18,
          skuId: 50,
          cabinetId: 50,
          distributorId: 450001,
        }),
        offer({
          masterCode: "WER2430",
          description: "24x30 wall easy reach",
          category: "Wall",
          width: 24,
          height: 30,
          sellPrice: 299.79,
          skuId: 51,
          cabinetId: 51,
          distributorId: 540,
        }),
      ],
      spellingsFor
    );
    const summary = summarizePriceShopChoices(LAYOUT_19L, choices);
    expect(summary.completeness).toBe(1);
    expect(summary.hasAlternative).toBe(true);
    expect(choices[3]?.isAlternative).toBe(false);
    expect(choices[3]?.offer.masterCode).toBe("LS3612");
    expect(choices[0]?.isAlternative).toBe(true);
    const cartLine = toPriceShopCartLine(diagonal, choices[0]!);
    expect(cartLine).toMatchObject({
      masterCode: "WER2430",
      skuId: 51,
      cabinetId: 51,
      distributorId: 540,
      unitPrice: 299.79,
      qty: 1,
      priceLocked: true,
      isAlternative: true,
      requestedMasterCode: "DCW-24-30",
    });
    expect(cartLine.name).toContain("Suggested alternative");
  });

  it("leaves a style with no base cabinets incomplete and does not borrow another family", () => {
    const choices = choosePriceShopLines(
      LAYOUT_19L,
      standard19L.filter(row => row.category === "Wall"),
      spellingsFor
    );
    const summary = summarizePriceShopChoices(LAYOUT_19L, choices);
    expect(summary.completeness).toBe(0.5);
    expect(summary.hasAlternative).toBe(false);
    expect(choices[3]).toBeNull();
    expect(choices[4]).toBeNull();
    expect(choices[6]).toBeNull();
    expect(choices[8]).toBeNull();
  });
});
