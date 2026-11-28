import { describe, expect, it } from "vitest";
import { escapeLikePattern, salePriceFromCost } from "./countertopCatalogMatch";

describe("countertop catalog match", () => {
  it("applies the category markup to the supplier cost", () => {
    expect(salePriceFromCost(100, 0)).toBe(100);
    expect(salePriceFromCost(100, 2500)).toBe(125);
    expect(salePriceFromCost(87.5, 1500)).toBe(100.63);
    expect(salePriceFromCost(null, 2500)).toBeNull();
  });

  it("escapes LIKE wildcards in a material name", () => {
    expect(escapeLikePattern("Pietra_Grey 100%")).toBe("Pietra\\_Grey 100\\%");
    expect(escapeLikePattern("Quartz")).toBe("Quartz");
  });
});
