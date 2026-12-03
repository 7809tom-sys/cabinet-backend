import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contractorOrderStoreDecision } from "./contractorOrderStore";

const approving = {
  affiliateId: 70,
  storeName: "Ada Cabinets",
  referralCode: "ADA",
};

describe("contractor order store", () => {
  it("keeps a house order with the contractor's approving store", () => {
    expect(contractorOrderStoreDecision({ scopeSlug: "owner", affiliateId: null, approving }))
      .toEqual({ store: approving });
  });

  it("keeps an order placed on the approving store", () => {
    expect(contractorOrderStoreDecision({ scopeSlug: "ada-store", affiliateId: 70, approving }))
      .toEqual({ store: approving });
  });

  it("blocks checkout on a different store and names the approving store", () => {
    expect(contractorOrderStoreDecision({ scopeSlug: "bea-store", affiliateId: 80, approving }))
      .toEqual({
        blocked: "Your contractor account is approved by Ada Cabinets. Place material orders through that store.",
      });
  });

  it("leaves a contractor without an approving store unchanged", () => {
    expect(contractorOrderStoreDecision({ scopeSlug: "owner", affiliateId: null, approving: null })).toBeNull();
    expect(contractorOrderStoreDecision({ scopeSlug: "bea-store", affiliateId: 80, approving: null })).toBeNull();
  });

  it("is wired into contractor order creation", () => {
    const source = readFileSync("server/routers/orders.ts", "utf8");
    expect(source).toContain('if (ctx.user?.role === "contractor")');
    expect(source).toContain("approvingAffiliateForContractor(db, ctx.user.id)");
    expect(source).toContain("contractorOrderStoreDecision({ scopeSlug, affiliateId, approving })");
    expect(source).toContain("affiliateId = decision.store.affiliateId");
  });
});
