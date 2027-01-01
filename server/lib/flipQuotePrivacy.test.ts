import { describe, expect, it } from "vitest";
import { flipQuoteForViewer } from "./flipQuotePrivacy";

const adminPayload = {
  optionA: {
    id: "reface",
    customerPriceUsd: 1670.98,
    wholesalePriceUsd: 1336.78,
    materialCostUsd: 1336.78,
    totalCostUsd: 1336.78,
    marginUsd: 334.2,
    marginPercent: 20,
    markupPercent: 25,
    supplierName: "Innovation (Eagle)",
    counts: { doors: 12 },
  },
  optionB: {
    id: "new_kitchen",
    customerPriceUsd: 6360.72,
    wholesalePriceUsd: 5284.45,
    materialCostUsd: 3587.56,
    totalCostUsd: 4387.56,
    marginUsd: 1973.16,
    marginPercent: 35.48,
    supplierName: "RTA Catalog",
  },
  designerHandoff: {
    refaceTotalUsd: 1670.98,
    refaceCostUsd: 1336.78,
    newKitchenTotalUsd: 6360.72,
    newKitchenCostUsd: 4387.56,
    walls: [{ id: 1, label: "Back Wall" }],
  },
};

describe("Flip My Kitchen admin quote privacy", () => {
  it("returns the complete commercial payload to admins", () => {
    expect(flipQuoteForViewer(adminPayload, true)).toBe(adminPayload);
  });

  it("removes wholesale, cost, margin, markup and supplier fields for customers at every depth", () => {
    const customer = flipQuoteForViewer(adminPayload, false);
    for (const side of [customer.optionA, customer.optionB]) {
      expect(side.customerPriceUsd).toBeGreaterThan(0);
      for (const key of [
        "wholesalePriceUsd",
        "materialCostUsd",
        "totalCostUsd",
        "marginUsd",
        "marginPercent",
        "markupPercent",
        "supplierName",
      ]) {
        expect(side).not.toHaveProperty(key);
      }
    }
    expect(customer.designerHandoff.refaceTotalUsd).toBe(1670.98);
    expect(customer.designerHandoff.newKitchenTotalUsd).toBe(6360.72);
    expect(customer.designerHandoff).not.toHaveProperty("refaceCostUsd");
    expect(customer.designerHandoff).not.toHaveProperty("newKitchenCostUsd");
  });

  it("does not mutate the admin payload while redacting", () => {
    const before = JSON.stringify(adminPayload);
    flipQuoteForViewer(adminPayload, false);
    expect(JSON.stringify(adminPayload)).toBe(before);
  });
});
