import { describe, expect, it } from "vitest";
import { buildSinkGridPackageView, discoverSinkGridPairs, isSinkCatalogRow } from "./pelicanSinkPackages";

const sink = (name: string) => ({
  pelicanCode: name,
  name,
  category: "Sinks & Faucets",
  subCategory: "Sinks",
  description: `${name} Stainless Steel Sink`,
  listPrice: "100.00",
  priceTier2: null,
  priceTier3: null,
  priceTier4: null,
});
const grid = (code: string, name: string) => ({
  pelicanCode: code,
  name,
  category: "Sinks & Faucets",
  subCategory: "Sink & Faucet Accessories",
  description: `${name} Bottom Grid`,
  listPrice: "35.00",
  priceTier2: null,
  priceTier3: null,
  priceTier4: null,
});

describe("discoverSinkGridPairs", () => {
  it("pairs gauge and radius variants to the base-model grid", () => {
    const { pairs } = discoverSinkGridPairs([
      sink("PL-VS3018 16g"),
      sink("PL-VS3018 18g"),
      grid("PL-VS3018 Bottom Grid", "PL-VS3018"),
    ]);
    expect(pairs.map((pair) => pair.sinkCode)).toEqual(["PL-VS3018 16g", "PL-VS3018 18g"]);
    for (const pair of pairs) expect(pair.gridCode).toBe("PL-VS3018 Bottom Grid");
  });

  it("pairs every model named by a shared slash grid", () => {
    const shared = grid("PL-VS6040/PL-VS4060/PL-VT6040 Bottom Grid", "PL-VS6040/PL-VS4060/PL-VT6040");
    const { pairs, unpaired } = discoverSinkGridPairs([
      sink("PL-VS6040 16g"),
      sink("PL-VS4060 18g"),
      sink("PL-VT6040"),
      shared,
    ]);
    expect(pairs.map((pair) => pair.sinkCode).sort()).toEqual(["PL-VS6040 16g", "PL-VS4060 18g", "PL-VT6040"].sort());
    expect(unpaired).toEqual([]);
  });

  it("prefers a single-model grid over a shared grid", () => {
    const { pairs } = discoverSinkGridPairs([
      sink("PL-VS3018 ADA"),
      grid("PL-VS3018 Bottom Grid", "PL-VS3018"),
      grid("PL-VS3018 ADA Bottom Grid", "PL-VS3018 ADA"),
    ]);
    expect(pairs).toEqual([{ sinkCode: "PL-VS3018 ADA", gridCode: "PL-VS3018 ADA Bottom Grid" }]);
  });

  it("pairs a finish variant with the base-model grid", () => {
    const { pairs } = discoverSinkGridPairs([
      sink("PL-FC3018SB Black"),
      sink("PL-FC3018SB White"),
      grid("PL-FC3018SB Bottom Grid", "PL-FC3018SB"),
    ]);
    expect(pairs).toHaveLength(2);
    expect(pairs.every((pair) => pair.gridCode === "PL-FC3018SB Bottom Grid")).toBe(true);
  });

  it("keeps a retired (old) model on its own grid", () => {
    const { pairs, unpaired } = discoverSinkGridPairs([
      sink("PL-FC3018SB (old)"),
      grid("PL-FC3018SB (old) Bottom Grid", "PL-FC3018SB (OLD)"),
    ]);
    expect(pairs).toEqual([{ sinkCode: "PL-FC3018SB (old)", gridCode: "PL-FC3018SB (old) Bottom Grid" }]);
    expect(unpaired).toEqual([]);
  });

  it("reports a sink with no grid instead of dropping it", () => {
    const { pairs, unpaired } = discoverSinkGridPairs([sink("PL-FC2522SB")]);
    expect(pairs).toEqual([]);
    expect(unpaired).toEqual([{ sinkCode: "PL-FC2522SB", reason: "No bottom grid names PL-FC2522SB." }]);
  });

  it("never treats the grid row itself as a sink", () => {
    expect(isSinkCatalogRow(grid("PL-VS3018 Bottom Grid", "PL-VS3018"))).toBe(false);
    expect(isSinkCatalogRow(sink("PL-VS3018 16g"))).toBe(true);
  });

  it("never treats a sink accessory as a sink", () => {
    expect(isSinkCatalogRow({
      pelicanCode: "PL-STRAINER",
      name: "PL-STRAINER Basket Strainer",
      category: "Sinks & Faucets",
      subCategory: "Sink & Faucet Accessories",
    })).toBe(false);
    // One source row is mis-categorised as a sink.
    expect(isSinkCatalogRow({
      pelicanCode: "GoClips",
      name: 'GoClips Standard Sink Clips - 7/8" pack of 25',
      category: "Sinks & Faucets",
      subCategory: "Sinks",
    })).toBe(false);
  });
});

describe("buildSinkGridPackageView", () => {
  const markup = { "Sinks & Faucets": 3800, "Sink Accessories": 2000 };
  const packageRowBase = {
    id: 1,
    sinkCode: "PL-VS3018 16g",
    sinkProductId: 501,
    gridCode: "PL-VS3018 Bottom Grid",
    gridProductId: 502,
    isActive: true,
  };
  const packageRow = packageRowBase as never;
  const sinkRow = {
    id: 501,
    pelicanCode: "PL-VS3018 16g",
    slug: "pl-vs3018-16g",
    name: "PL-VS3018 16g",
    category: "Sinks & Faucets",
    subCategory: "Sinks",
    listPrice: "90.00",
    yourCost: null,
    tiered: false,
  } as never;
  const gridRow = {
    id: 502,
    pelicanCode: "PL-VS3018 Bottom Grid",
    slug: "pl-vs3018-bottom-grid",
    name: "PL-VS3018",
    category: "Sink Accessories",
    subCategory: "Sink & Faucet Accessories",
    listPrice: "34.65",
    yourCost: null,
    tiered: false,
  } as never;

  it("prices the package as each member's own sell price, not one blended markup", () => {
    const view = buildSinkGridPackageView({
      packageRow,
      sinkRow,
      gridRow,
      sinkShippingReady: true,
      gridShippingReady: true,
      markup,
    });
    // 90.00 * 1.38 = 124.20; 34.65 * 1.20 = 41.58.
    expect(view.sink.sellPrice).toBe(124.2);
    expect(view.grid.sellPrice).toBe(41.58);
    expect(view.packageSellPrice).toBe(165.78);
    expect(view.packageCost).toBe(124.65);
    expect(view.readyToSell).toBe(true);
    expect(view.blockedReason).toBeNull();
  });

  it("blocks the offer when the grid has no shippable profile, because freight would reject the cart", () => {
    const view = buildSinkGridPackageView({
      packageRow,
      sinkRow,
      gridRow,
      sinkShippingReady: true,
      gridShippingReady: false,
      markup,
    });
    expect(view.readyToSell).toBe(false);
    expect(view.blockedReason).toContain("shipping profile");
  });

  it("keeps an admin-disabled package priced but not offerable", () => {
    const view = buildSinkGridPackageView({
      packageRow: { ...packageRowBase, isActive: false } as never,
      sinkRow,
      gridRow,
      sinkShippingReady: true,
      gridShippingReady: true,
      markup,
    });
    expect(view.packageSellPrice).toBe(165.78);
    expect(view.isActive).toBe(false);
    expect(view.readyToSell).toBe(false);
  });
});
