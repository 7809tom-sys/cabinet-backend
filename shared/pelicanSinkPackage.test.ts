import { describe, expect, it } from "vitest";
import {
  buildSinkGridPackage,
  costFromRow,
  gridModelCandidates,
  gridSinkModel,
  packageSellPrices,
  planSinkGridPackages,
  sellPriceForCost,
  sinkMatchesGrid,
  sinkModelCandidates,
} from "./pelicanSinkPackage";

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
  it("costs the package as the sum of its items, tier by tier", () => {
    const built = buildSinkGridPackage(sink, grid);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.costs).toEqual({ listCost: 798, costTier2: 748, costTier3: 698, costTier4: 648 });
    expect(built.members).toEqual(["PL-FC3018SB", "PL-FC3018SB Bottom Grid"]);
    expect(built.name).toContain("sink + bottom grid");
    // A package only ever exposes cost; a sell price needs a category markup.
    expect(built).not.toHaveProperty("prices");
    expect(built).not.toHaveProperty("sellPrices");
  });

  it("refuses a grid that does not carry the sink model", () => {
    const built = buildSinkGridPackage(sink, { ...grid, name: "PL-FC3321SB" });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.reason).toContain("must carry the sink model");
  });

  it("refuses a package with no list cost instead of selling a zero", () => {
    const built = buildSinkGridPackage(sink, { ...grid, listPrice: null });
    expect(built.ok).toBe(false);
    if (built.ok) return;
    expect(built.reason).toContain("cannot be priced as the sum");
  });

  it("keeps an absent tier absent instead of inventing a cost", () => {
    // The real seed data has only the list tier; a grid with no tier 3 cost
    // must yield an unpriced tier 3, never the sunk cost or zero.
    const built = buildSinkGridPackage(sink, { ...grid, priceTier3: null });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.costs.listCost).toBe(798);
    expect(built.costs.costTier3).toBeNull();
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

describe("model pairing", () => {
  it("pairs a shared grid with every sink model it names", () => {
    const shared = { pelicanCode: "PL-VS6040/PL-VS4060/PL-VT6040 Bottom Grid", name: "PL-VS6040/PL-VS4060/PL-VT6040" };
    expect(gridModelCandidates(shared)).toEqual(["PL-VS6040", "PL-VS4060", "PL-VT6040"]);
    expect(sinkMatchesGrid({ name: "PL-VS6040 16g" }, shared)).toBe(true);
    expect(sinkMatchesGrid({ name: "PL-VT6040" }, shared)).toBe(true);
    expect(sinkMatchesGrid({ name: "PL-VS3018 16g" }, shared)).toBe(false);
  });

  it("pairs gauge, radius and finish variants to the base-model grid", () => {
    expect(sinkModelCandidates({ name: "PL-HA108 R0 16g" })).toContain("PL-HA108");
    expect(sinkModelCandidates({ name: "PL-HA108 ADA R0 18g" })).toContain("PL-HA108 ADA");
    expect(sinkModelCandidates({ name: "PL-FC3018SB Black" })).toContain("PL-FC3018SB");
    // A fireclay colour that is not in the known list still yields its base model.
    expect(sinkModelCandidates({ name: "PL-100 Alpina" })).toContain("PL-100");
    expect(sinkMatchesGrid({ name: "PL-HA108 ADA R0 18g" }, { name: "PL-HA108/PL-HA108 ADA" })).toBe(true);
    expect(sinkMatchesGrid({ name: "PL-FC3018SB White" }, { name: "PL-FC3018SB" })).toBe(true);
  });

  it("keeps a retired (old) model on its own grid", () => {
    expect(sinkMatchesGrid({ name: "PL-FC3018SB (old)" }, { name: "PL-FC3018SB (OLD)" })).toBe(true);
    expect(sinkMatchesGrid({ name: "PL-FC3018SB (old)" }, { name: "PL-FC3018SB" })).toBe(false);
  });
});

describe("cost tiers", () => {
  it("maps the database price columns onto named cost tiers", () => {
    expect(costFromRow(sink, "listCost")).toBe(699);
    expect(costFromRow(sink, "costTier4")).toBe(579);
    // Missing and empty are missing, never zero.
    expect(costFromRow({}, "listCost")).toBeNull();
    expect(costFromRow({ listPrice: "" }, "listCost")).toBeNull();
  });
});

describe("package sell price", () => {
  it("sells at the sum of the members' own sell prices, not one blended markup", () => {
    const sinkCosts = { listCost: 699, costTier2: 659, costTier3: 619, costTier4: 579 };
    const gridCosts = { listCost: 99, costTier2: 89, costTier3: 79, costTier4: 69 };
    // Sinks are marked up 25%, accessories 40%.
    const sell = packageSellPrices({ sinkCosts, gridCosts, sinkMarkupBps: 2500, gridMarkupBps: 4000 });
    expect(sell.listPrice).toBe(1012.35);   // 699*1.25=873.75 + 99*1.4=138.60
    expect(sell.priceTier4).toBe(820.35);  // 579*1.25=723.75 + 69*1.4=96.60
    // Never below cost.
    const costSum = sinkCosts.listCost + gridCosts.listCost;
    expect(sell.listPrice).toBeGreaterThanOrEqual(costSum);
  });

  it("applies a zero markup as cost, so a missing markup cannot invent margin", () => {
    expect(sellPriceForCost(100, 0)).toBe(100);
  });

  it("keeps every sell tier equal to the sum of the two member sell prices", () => {
    const sinkCosts = { listCost: 699, costTier2: 659, costTier3: 619, costTier4: 579 };
    const gridCosts = { listCost: 99, costTier2: 89, costTier3: 79, costTier4: 69 };
    const sell = packageSellPrices({ sinkCosts, gridCosts, sinkMarkupBps: 2500, gridMarkupBps: 4000 });
    expect(sell.listPrice).toBe(sellPriceForCost(sinkCosts.listCost, 2500) + sellPriceForCost(gridCosts.listCost, 4000));
    expect(sell.priceTier2).toBe(sellPriceForCost(sinkCosts.costTier2, 2500) + sellPriceForCost(gridCosts.costTier2, 4000));
    expect(sell.priceTier3).toBe(sellPriceForCost(sinkCosts.costTier3, 2500) + sellPriceForCost(gridCosts.costTier3, 4000));
    expect(sell.priceTier4).toBe(sellPriceForCost(sinkCosts.costTier4, 2500) + sellPriceForCost(gridCosts.costTier4, 4000));
  });

  it("leaves a sell tier null when a member has no cost at that tier", () => {
    const sinkCosts = { listCost: 699, costTier2: null, costTier3: null, costTier4: null };
    const gridCosts = { listCost: 99, costTier2: null, costTier3: null, costTier4: null };
    const sell = packageSellPrices({ sinkCosts, gridCosts, sinkMarkupBps: 2500, gridMarkupBps: 4000 });
    expect(sell.listPrice).toBe(1012.35);
    expect(sell.priceTier2).toBeNull();
  });
});
