import { describe, expect, it } from "vitest";
import { buildSinkGridPackage, gridSinkModel, planSinkGridPackages } from "./pelicanSinkPackage";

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

