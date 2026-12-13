import { describe, expect, it } from "vitest";
import { buildHardwareValuePackOptions, hardwareValuePackCatalog, type HardwareValuePackRow } from "./hardwareValuePacks";

function row(overrides: Partial<HardwareValuePackRow> & Pick<HardwareValuePackRow, "id" | "sku" | "collection" | "finish" | "productType" | "unitPriceCents">): HardwareValuePackRow {
  return {
    name: overrides.sku,
    configurationLabel: `${overrides.productType} ${overrides.sku}`,
    imageUrl: null,
    ...overrides,
  } as HardwareValuePackRow;
}

describe("hardware Value Pack catalog", () => {
  const rows: HardwareValuePackRow[] = [
    row({ id: 1, sku: "K-SN", collection: "Brenton", finish: "Satin Nickel", productType: "Knob", unitPriceCents: 560 }),
    row({ id: 2, sku: "P96-SN", collection: "Brenton", finish: "Satin Nickel", productType: "Pull", unitPriceCents: 834, configurationLabel: "4-5/16\" pull, 96 mm center-to-center" }),
    row({ id: 3, sku: "P128-SN", collection: "Brenton", finish: "Satin Nickel", productType: "Pull", unitPriceCents: 700, configurationLabel: "5-9/16\" pull, 128 mm center-to-center" }),
    row({ id: 4, sku: "K-MB", collection: "Brenton", finish: "Matte Black", productType: "Knob", unitPriceCents: 600 }),
    row({ id: 5, sku: "P-MB", collection: "Brenton", finish: "Matte Black", productType: "Pull", unitPriceCents: 900, configurationLabel: "5\" pull, 96 mm center-to-center" }),
    row({ id: 6, sku: "K2-SN", collection: "Cosgrove", finish: "Satin Nickel", productType: "Knob", unitPriceCents: 474 }),
    row({ id: 7, sku: "P2-SN", collection: "Cosgrove", finish: "Satin Nickel", productType: "Pull", unitPriceCents: 1124, configurationLabel: "6-1/2\" pull, 96 mm center-to-center" }),
    row({ id: 8, sku: "ORPHAN", collection: "Zane", finish: "Satin Nickel", productType: "Knob", unitPriceCents: 400 }),
  ];

  it("offers only collections with both a knob and a pull", () => {
    const options = buildHardwareValuePackOptions(rows);
    expect(options.map((option) => `${option.collection}/${option.finish}`)).toEqual([
      "Brenton/Matte Black",
      "Brenton/Satin Nickel",
      "Cosgrove/Satin Nickel",
    ]);
  });

  it("prefers a 96 mm pull over a cheaper 128 mm pull", () => {
    const brenton = buildHardwareValuePackOptions(rows).find((option) => option.collection === "Brenton" && option.finish === "Satin Nickel");
    expect(brenton?.pull.row.sku).toBe("P96-SN");
  });

  it("prices all three recipes from the server-read unit prices", () => {
    const catalog = hardwareValuePackCatalog(rows);
    expect(catalog.selected).toEqual({ collection: "Brenton", finish: "Satin Nickel" });
    expect(catalog.packs).toHaveLength(3);
    const starter = catalog.packs.find((pack) => pack.templateId === "starter")!;
    // 10 × $5.60 + 5 × $8.34 = $97.70; 10% per-unit = $5.04 + $7.51 → $87.95.
    expect(starter.regularTotalCents).toBe(9770);
    expect(starter.packTotalCents).toBe(8795);
    expect(starter.savingsCents).toBe(975);
    expect(starter.items.map((item) => [item.role, item.qty, item.packUnitCents])).toEqual([
      ["knob", 10, 504],
      ["pull", 5, 751],
    ]);
  });

  it("honors a requested style and finish", () => {
    const catalog = hardwareValuePackCatalog(rows, { collection: "Cosgrove", finish: "Satin Nickel" });
    expect(catalog.selected).toEqual({ collection: "Cosgrove", finish: "Satin Nickel" });
    expect(catalog.packs[0]?.items[0]?.vendorProductId).toBe(6);
    expect(catalog.collections.find((collection) => collection.name === "Brenton")?.finishes).toEqual([
      "Matte Black",
      "Satin Nickel",
    ]);
    // A stale finish must stay in the requested style rather than jumping to
    // a different collection.
    expect(hardwareValuePackCatalog(rows, { collection: "Cosgrove", finish: "Retired Finish" }).selected)
      .toEqual({ collection: "Cosgrove", finish: "Satin Nickel" });
  });

  it("returns no packs when a collection lacks one of the two product roles", () => {
    const catalog = hardwareValuePackCatalog([
      row({ id: 9, sku: "ONLY-KNOB", collection: "Solo", finish: "Satin Nickel", productType: "Knob", unitPriceCents: 500 }),
    ]);
    expect(catalog).toEqual({ collections: [], selected: null, packs: [] });
  });
});
