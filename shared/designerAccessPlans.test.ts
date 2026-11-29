import { describe, expect, it } from "vitest";
import {
  DESIGNER_ACCESS_PLANS,
  FREE_DESIGN_ALLOWANCE,
  designerAccessPlanChoices,
  designerAccessPlan,
  designsRemainingAfter,
  formatPlanPrice,
  isDesignerAccessPlanId,
  isUnlimitedUntil,
  roleIsUnlimitedForTesting,
} from "./designerAccessPlans";
import {
  DESIGNER_SUBSCRIPTION_TIERS,
} from "./designerSubscriptionTiers";

describe("designer access plans", () => {
  it("prices the three consumer plans exactly as requested", () => {
    expect(DESIGNER_ACCESS_PLANS.design_pack_5.amountCents).toBe(999);
    expect(DESIGNER_ACCESS_PLANS.designer_unlimited_monthly.amountCents).toBe(16_900);
    expect(DESIGNER_ACCESS_PLANS.designer_unlimited_yearly.amountCents).toBe(149_900);
  });

  it("charges the pack once and the unlimited plans by subscription", () => {
    expect(DESIGNER_ACCESS_PLANS.design_pack_5.mode).toBe("payment");
    expect(DESIGNER_ACCESS_PLANS.design_pack_5.interval).toBeNull();
    expect(DESIGNER_ACCESS_PLANS.design_pack_5.designsIncluded).toBe(5);

    expect(DESIGNER_ACCESS_PLANS.designer_unlimited_monthly.mode).toBe("subscription");
    expect(DESIGNER_ACCESS_PLANS.designer_unlimited_monthly.interval).toBe("month");
    expect(DESIGNER_ACCESS_PLANS.designer_unlimited_monthly.designsIncluded).toBeNull();

    expect(DESIGNER_ACCESS_PLANS.designer_unlimited_yearly.mode).toBe("subscription");
    expect(DESIGNER_ACCESS_PLANS.designer_unlimited_yearly.interval).toBe("year");
    expect(DESIGNER_ACCESS_PLANS.designer_unlimited_yearly.designsIncluded).toBeNull();
  });

  it("gives every verified phone three free designs", () => {
    expect(FREE_DESIGN_ALLOWANCE).toBe(3);
    expect(designsRemainingAfter(0, 0)).toBe(3);
    expect(designsRemainingAfter(1, 0)).toBe(2);
    expect(designsRemainingAfter(3, 0)).toBe(0);
    // A pack stacks on top of whatever free designs are left.
    expect(designsRemainingAfter(1, 5)).toBe(7);
    // Never negative, even if counters drift.
    expect(designsRemainingAfter(9, 0)).toBe(0);
    expect(designsRemainingAfter(3, -2)).toBe(0);
  });

  it("labels prices the way the pricing page shows them", () => {
    expect(formatPlanPrice(DESIGNER_ACCESS_PLANS.design_pack_5)).toBe("$9.99 one-time");
    expect(formatPlanPrice(DESIGNER_ACCESS_PLANS.designer_unlimited_monthly)).toBe("$169/month");
    expect(formatPlanPrice(DESIGNER_ACCESS_PLANS.designer_unlimited_yearly)).toBe("$1,499/year");
  });

  it("orders the choices monthly, yearly, then the pack", () => {
    expect(designerAccessPlanChoices().map((plan) => plan.id)).toEqual([
      "designer_unlimited_monthly",
      "designer_unlimited_yearly",
      "design_pack_5",
    ]);
  });

  it("rejects unknown plan ids instead of inventing a price", () => {
    expect(isDesignerAccessPlanId("design_pack_5")).toBe(true);
    expect(isDesignerAccessPlanId("designer_website")).toBe(false);
    expect(designerAccessPlan("designer_website")).toBeNull();
    expect(designerAccessPlan(undefined)).toBeNull();
  });

  it("treats unlimited as active only before the paid-through date", () => {
    const now = new Date("2026-11-29T15:00:00Z");
    expect(isUnlimitedUntil(new Date("2026-12-29T15:00:00Z"), now)).toBe(true);
    expect(isUnlimitedUntil(new Date("2026-11-29T14:59:59Z"), now)).toBe(false);
    expect(isUnlimitedUntil(null, now)).toBe(false);
  });

  it("lets staff accounts skip the counter, but never a plain customer", () => {
    expect(roleIsUnlimitedForTesting("admin")).toBe(true);
    expect(roleIsUnlimitedForTesting("designer")).toBe(true);
    expect(roleIsUnlimitedForTesting("sales_rep")).toBe(true);
    // Customers and the other roles still spend their designs.
    expect(roleIsUnlimitedForTesting("user")).toBe(false);
    expect(roleIsUnlimitedForTesting("distributor")).toBe(false);
    expect(roleIsUnlimitedForTesting("contractor")).toBe(false);
    expect(roleIsUnlimitedForTesting(null)).toBe(false);
    expect(roleIsUnlimitedForTesting(undefined)).toBe(false);
    expect(roleIsUnlimitedForTesting("ADMIN")).toBe(false);
  });

  it("leaves the affiliate website-business plan at $1,199 and invents no $1,599 plan", () => {
    // Guard against this feature quietly repricing the plan already in Stripe.
    expect(DESIGNER_SUBSCRIPTION_TIERS.designer_website.amountCents).toBe(119_900);
    const amounts = Object.values(DESIGNER_SUBSCRIPTION_TIERS).map((tier) => tier.amountCents);
    expect(amounts).not.toContain(159_900);
  });
});
