import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { effectivePricingTier, resolveTierPrice } from "@shared/pricingTier";
import { sellPriceForTier } from "@shared/margins";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const SETTINGS = {
  homeownerMarkupBps: 16500,
  contractorMarkupBps: 12900,
  wholesaleMarkupBps: 12500,
};

const SB36_COST_ROW = {
  yourCost: 200,
  wholesalePrice: 200,
  contractorPrice: 200,
  homeownerPrice: 200,
  adjustedListPrice: 400,
  listPrice: 420,
};

describe("pricing tier enforcement wiring", () => {
  it("prices checkout, add-ons, designer quotes, and missing-price alternatives from the account tier", () => {
    const orders = read("server/routers/orders.ts");
    expect(orders).toContain("effectivePricingTier(ctx.user, input.tier)");
    expect(orders).not.toContain("sellPriceForTier(r, ps, orderTier(input.tier))");
    expect(orders).toContain("pricingTierToOrderTier(effectivePricingTier(ctx.user, input.tier))");

    const design = read("server/routers/design.ts");
    expect(design).toContain("effectivePricingTier(ctx.user, input.tier)");
    expect(design).toContain("gatedPricesForViewer");
    expect(design).not.toContain("sellPriceForTier(row, pricingSettings, input.tier)");
    expect(design).not.toContain("sellPriceForTier(r, csPs, input.tier)");

    const missing = read("server/routers/designMissingPrice.ts");
    expect(missing).toContain("effectivePricingTier(ctx.user, input.tier)");
    expect(missing).not.toContain("sellPriceForTier(row, ps, input.tier)");
  });

  it("returns Homeowner sell prices to a guest who asks for Wholesale", () => {
    const guestTier = effectivePricingTier(null, "Wholesale");
    const homeowner = sellPriceForTier(SB36_COST_ROW, SETTINGS, "homeowner");
    const wholesale = sellPriceForTier(SB36_COST_ROW, SETTINGS, "wholesale");
    expect(guestTier).toBe("homeowner");
    expect(homeowner).toBeGreaterThan(wholesale!);
    expect(sellPriceForTier(SB36_COST_ROW, SETTINGS, guestTier)).toBe(homeowner);
  });

  it("returns Homeowner sell prices to a Homeowner account that asks for Contractor or Wholesale", () => {
    const account = { role: "user", pricingTier: "homeowner" };
    for (const requested of ["Contractor", "Wholesale"] as const) {
      const tier = effectivePricingTier(account, requested);
      expect(tier).toBe("homeowner");
      expect(sellPriceForTier(SB36_COST_ROW, SETTINGS, tier)).toBe(
        sellPriceForTier(SB36_COST_ROW, SETTINGS, "homeowner"),
      );
    }
  });

  it("returns Contractor sell prices to an entitled contractor who asks for Wholesale", () => {
    const tier = effectivePricingTier({ role: "contractor", pricingTier: "contractor" }, "Wholesale");
    expect(tier).toBe("contractor");
    expect(sellPriceForTier(SB36_COST_ROW, SETTINGS, tier)).toBe(
      sellPriceForTier(SB36_COST_ROW, SETTINGS, "contractor"),
    );
    expect(sellPriceForTier(SB36_COST_ROW, SETTINGS, tier)).toBeGreaterThan(
      sellPriceForTier(SB36_COST_ROW, SETTINGS, "wholesale")!,
    );
  });

  it("returns Wholesale sell prices to an entitled wholesale account for every requested tier", () => {
    const account = { role: "user", pricingTier: "wholesale" };
    for (const requested of ["Homeowner", "Contractor", "Wholesale"] as const) {
      const tier = effectivePricingTier(account, requested);
      expect(tier).toBe("wholesale");
      expect(resolveTierPrice(tier, {
        wholesalePrice: 250,
        contractorPrice: 258,
        homeownerPrice: 330,
      })).toBe(250);
    }
  });
});
