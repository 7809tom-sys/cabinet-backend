import { describe, expect, it } from "vitest";
import { buildSinkGridPackage, gridSinkModel, packageSellPrices, planSinkGridPackages, sellPriceForCost } from "./pelicanSinkPackage";

const sink = {
  pelicanCode: "PL-FC3018SB",
  name: "PL-FC3018SB",
  description: "Single Bowl Farmhouse Sink",
  listPrice: "699.00",
  priceTier2: "659.00",
  priceTier3: "619.00",
  priceTier4: "579.00",
};
const grid = {
  pelicanCode: "PL-FC3018SB Bottom Grid",
  name: "PL-FC3018SB",
  listPrice: "99.00",
  priceTier2: "89.00",
  priceTier3: "79.00",
  priceTier4: "69.00",
};

describe("sink + bottom grid package", () => {
  it("prices the package as the sum of its items, tier by tier", () => {
    const built = buildSinkGridPackage(sink, grid);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.prices).toEqual({ listPrice: 798, priceTier2: 748, priceTier3: 698, priceTier4: 648 });
    expect(built.members).toEqual(["PL-FC3018SB", "PL-FC3018SB Bottom Grid"]);
    expect(built.name).toContain("sink + bottom grid");
  });

  it("refuses a grid that does not carry the sink model", () => {
    const built = buildSinkGridPackage(sink, { ...grid, name: "PL-FC3321SB" });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.reason).toContain("must carry the sink model");
  });

  it("refuses a package with a missing price instead of selling a zero", () => {
    const built = buildSinkGridPackage(sink, { ...grid, priceTier3: null });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.reason).toContain("cannot be priced as the sum");
  });

  it("reads the mode from either grid naming: with the suffix, or the stripped model", () => {
    expect(gridSinkModel("PL-FC3018SB Bottom Grid")).toBe("PL-FC3018SB");
    // After the rename the grid name IS the model.
    expect(gridSinkModel("PL-FC3018SB")).toBe("PL-FC3018SB");
  });

  it("pairs a catalog and reports the sinks whose grid is missing", () => {
    const planned = planSinkGridPackages([
      sink,
      grid,
      { pelicanCode: "PL-FC2522SB", name: "PL-FC2522SB", description: "Farmhouse Sink", listPrice: "1", priceTier2: "1", priceTier3: "1", priceTier4: "1" },
    ]);
    expect(planned.packages).toHaveLength(1);
    expect(planned.packages[0]!.code).toBe("PL-FC3018SB");
    expect(planned.unpaired.map((entry) => entry.sinkCode)).toContain("PL-FC2522SB");
  });
});


describe("package sell price", () => {
  it("sells at the sum of the members' own sell prices, not one blended markup", () => {
    const sinkCosts = { listPrice: 699, priceTier2: 659, priceTier3: 619, priceTier4: 579 };
    const gridCosts = { listPrice: 99, priceTier2: 89, priceTier3: 79, priceTier4: 69 };
    // Sinks are marked up 25%, accessories 40%.
    const sell = packageSellPrices({ sinkCosts, gridCosts, sinkMarkupBps: 2500, gridMarkupBps: 4000 });
    expect(sell.listPrice).toBe(1012.35);   // 699*1.25=873.75 + 99*1.4=138.60
    expect(sell.priceTier4).toBe(820.35);  // 579*1.25=723.75 + 69*1.4=96.60
    // Never below cost.
    const costSum = sinkCosts.listPrice + gridCosts.listPrice;
    expect(sell.listPrice).toBeGreaterThanOrEqual(costSum);
  });

  it("applies a zero markup as cost, so a missing markup cannot invent margin", () => {
    expect(sellPriceForCost(100, 0)).toBe(100);
  });
});


