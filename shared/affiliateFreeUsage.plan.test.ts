import { describe, expect, it } from "vitest";
import { freeUsageApplies, isPaidMembership } from "./affiliateFreeUsage";

/**
 * The $1,199 Designer + Website plan is what makes an affiliate a paying
 * customer, so holding it must remove the five-use cap even while the separate
 * affiliate membership is still pending.
 */
describe("affiliate free usage and the $1,199 website plan", () => {
  const pending = {
    role: "partner",
    hasAffiliate: true,
    membershipStatus: "pending" as const,
  };

  it("caps an affiliate who has neither the plan nor a paid membership", () => {
    expect(freeUsageApplies({ ...pending })).toBe(true);
    expect(freeUsageApplies({ ...pending, hasDesignerWebsitePlan: false })).toBe(true);
  });

  it("does not cap an affiliate holding the website plan", () => {
    expect(freeUsageApplies({ ...pending, hasDesignerWebsitePlan: true })).toBe(false);
  });

  it("does not cap an affiliate with an active membership", () => {
    expect(freeUsageApplies({ ...pending, membershipStatus: "active" })).toBe(false);
  });

  it("keeps capping past_due and cancelled memberships without the plan", () => {
    expect(freeUsageApplies({ ...pending, membershipStatus: "past_due" })).toBe(true);
    expect(freeUsageApplies({ ...pending, membershipStatus: "cancelled" })).toBe(true);
  });

  it("never caps admins or people with no affiliate relationship", () => {
    expect(freeUsageApplies({ role: "admin", hasAffiliate: true, membershipStatus: "pending" })).toBe(false);
    expect(freeUsageApplies({ role: "user", hasAffiliate: false, membershipStatus: null })).toBe(false);
  });

  it("treats only an active membership as paid", () => {
    expect(isPaidMembership("active")).toBe(true);
    expect(isPaidMembership("ACTIVE")).toBe(true);
    expect(isPaidMembership("past_due")).toBe(false);
    expect(isPaidMembership(null)).toBe(false);
  });
});
