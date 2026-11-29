import { describe, expect, it } from "vitest";
import {
  DESIGNER_SUBSCRIPTION_TIER_IDS,
  DESIGNER_SUBSCRIPTION_TIERS,
  designerSubscriptionTier,
  designerSubscriptionTierChoices,
  formatTierPrice,
  isDesignerSubscriptionTier,
} from "./designerSubscriptionTiers";
import { MEMBERSHIP_PLAN_OPTIONS } from "./affiliateMembershipPlans";

describe("designer subscription tiers", () => {
  it("offers the $1,199/year Designer + Website plan for affiliates with a website business", () => {
    expect(DESIGNER_SUBSCRIPTION_TIERS.designer_website.amountCents).toBe(119900);
    expect(formatTierPrice("designer_website")).toBe("$1,199/year");
    expect(DESIGNER_SUBSCRIPTION_TIERS.designer_website.includesWebsite).toBe(true);
    expect(DESIGNER_SUBSCRIPTION_TIERS.designer_website.includesPurchasingClub).toBe(true);
  });

  it("has no $1,599 plan any more", () => {
    // Retired Nov 29, 2026. Neither the roster nor any price may mention it.
    expect(DESIGNER_SUBSCRIPTION_TIER_IDS).toEqual(["designer_website"]);
    const amounts = Object.values(DESIGNER_SUBSCRIPTION_TIERS).map((tier) => tier.amountCents);
    expect(amounts).not.toContain(159900);
    expect(isDesignerSubscriptionTier("designer_only")).toBe(false);
    expect(designerSubscriptionTier("designer_only")).toBeNull();
  });

  it("bills yearly", () => {
    expect(DESIGNER_SUBSCRIPTION_TIERS.designer_website.interval).toBe("year");
  });

  it("shows exactly one plan and recommends it", () => {
    const choices = designerSubscriptionTierChoices();
    expect(choices.map((c) => c.id)).toEqual(["designer_website"]);
    expect(choices[0].recommended).toBe(true);
  });

  it("rejects unknown tiers", () => {
    expect(isDesignerSubscriptionTier("monthly")).toBe(false);
    expect(designerSubscriptionTier("nope")).toBeNull();
    expect(designerSubscriptionTier(undefined)).toBeNull();
  });

  it("leaves the affiliate membership prices alone", () => {
    expect(MEMBERSHIP_PLAN_OPTIONS.monthly.amountCents).toBe(16900);
    expect(MEMBERSHIP_PLAN_OPTIONS.annual.amountCents).toBe(119500);
  });
});
