import { describe, expect, it } from "vitest";
import type { DesignerAccess } from "../../drizzle/schema";
import {
  buildDesignerAccessCheckoutParams,
  canUseDesigner,
  designerAccessView,
  designerAccessMetadata,
  isDesignerAccessMetadata,
  isDesignerAccessSchemaError,
  loadDesignerAccess,
  paidThroughFor,
  DesignerAccessError,
} from "./designerAccess";
import { DESIGNER_ACCESS_PLANS } from "../../shared/designerAccessPlans";

const NOW = new Date("2026-11-29T15:00:00Z");

function row(overrides: Partial<DesignerAccess> = {}): DesignerAccess {
  return {
    id: 1,
    userId: 42,
    phoneHash: null,
    phoneLast4: null,
    phoneVerifiedAt: null,
    freeDesignsUsed: 0,
    designCredits: 0,
    unlimitedUntil: null,
    planId: null,
    stripeCustomerId: null,
    stripeSubscriptionId: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  } as DesignerAccess;
}

describe("designer access state", () => {
  it("reports no access for a user with no row", () => {
    const view = designerAccessView(null, NOW);
    expect(view.phoneVerified).toBe(false);
    expect(view.designsRemaining).toBe(3);
    expect(canUseDesigner(view)).toBe(false);
  });

  it("counts the three free designs down to zero", () => {
    expect(designerAccessView(row({ phoneVerifiedAt: NOW }), NOW).designsRemaining).toBe(3);
    expect(designerAccessView(row({ phoneVerifiedAt: NOW, freeDesignsUsed: 2 }), NOW).designsRemaining).toBe(1);
    expect(designerAccessView(row({ phoneVerifiedAt: NOW, freeDesignsUsed: 3 }), NOW).designsRemaining).toBe(0);
  });

  it("adds purchased credits on top of the free allowance", () => {
    const view = designerAccessView(row({ phoneVerifiedAt: NOW, freeDesignsUsed: 3, designCredits: 5 }), NOW);
    expect(view.designsRemaining).toBe(5);
    expect(canUseDesigner(view)).toBe(true);
  });

  it("reports unlimited as remaining=null while the plan is paid through", () => {
    const view = designerAccessView(
      row({ phoneVerifiedAt: NOW, unlimitedUntil: new Date("2026-12-29T15:00:00Z"), planId: "designer_unlimited_monthly" }),
      NOW,
    );
    expect(view.unlimited).toBe(true);
    expect(view.designsRemaining).toBeNull();
    expect(view.planId).toBe("designer_unlimited_monthly");
  });

  it("falls back to the counted allowance once the plan lapses", () => {
    const view = designerAccessView(
      row({ phoneVerifiedAt: NOW, freeDesignsUsed: 3, unlimitedUntil: new Date("2026-11-01T00:00:00Z") }),
      NOW,
    );
    expect(view.unlimited).toBe(false);
    expect(view.designsRemaining).toBe(0);
  });

  it("never returns an unknown stored plan id", () => {
    expect(designerAccessView(row({ planId: "designer_website" }), NOW).planId).toBeNull();
  });

  it("exposes only the last four digits of the phone number", () => {
    const view = designerAccessView(row({ phoneVerifiedAt: NOW, phoneLast4: "0199" }), NOW);
    expect(view.phoneLast4).toBe("0199");
    expect(view).not.toHaveProperty("phoneHash");
  });
});

describe("designer access schema detection", () => {
  it("recognises a missing 0298 column when Drizzle splits the SQL and MySQL detail", () => {
    const mysqlError = Object.assign(
      new Error("Unknown column 'phoneE164' in 'field list'"),
      { code: "ER_BAD_FIELD_ERROR", errno: 1054 },
    );
    const wrapped = new Error(
      "Failed query: select `phoneE164`, `freeAllowanceStartedAt` from `designer_access` where `designer_access`.`userId` = ?",
      { cause: mysqlError },
    );
    expect(isDesignerAccessSchemaError(wrapped)).toBe(true);
  });

  it("recognises a missing designer_access table", () => {
    expect(
      isDesignerAccessSchemaError(
        new Error("Table 'cabinet_dealz.designer_access' doesn't exist"),
      ),
    ).toBe(true);
  });

  it("does not classify an unrelated query failure as a designer schema problem", () => {
    expect(
      isDesignerAccessSchemaError(new Error("Failed query: select * from orders where userId = ?")),
    ).toBe(false);
  });

  it("falls back to the 0297 row when the 0298 columns are missing", async () => {
    const mysqlError = Object.assign(
      new Error("Unknown column 'phoneE164' in 'field list'"),
      { code: "ER_BAD_FIELD_ERROR", errno: 1054 },
    );
    const fullRowError = new Error(
      "Failed query: select `phoneE164`, `freeAllowanceStartedAt` from `designer_access` where `designer_access`.`userId` = ?",
      { cause: mysqlError },
    );
    const baseRow = {
      id: 1,
      userId: 42,
      phoneHash: null,
      phoneLast4: null,
      phoneVerifiedAt: NOW,
      freeDesignsUsed: 1,
      designCredits: 0,
      unlimitedUntil: null,
      planId: null,
      stripeCustomerId: null,
      stripeSubscriptionId: null,
      createdAt: NOW,
      updatedAt: NOW,
    };
    let call = 0;
    const builder = {
      from: () => builder,
      where: () => builder,
      limit: async () => {
        call += 1;
        if (call === 1) throw fullRowError;
        return [baseRow];
      },
    };
    const db = { select: () => builder } as unknown as Parameters<typeof loadDesignerAccess>[0];

    const row = await loadDesignerAccess(db, 42);
    expect(row?.freeDesignsUsed).toBe(1);
    expect(row?.phoneVerifiedAt).toEqual(NOW);
    expect(row?.phoneE164).toBeNull();
    expect(row?.freeAllowanceStartedAt).toBeNull();
  });
});

describe("paid-through dates", () => {
  it("runs a month plan one month and a year plan twelve", () => {
    const from = new Date("2026-11-29T15:00:00Z");
    expect(paidThroughFor(DESIGNER_ACCESS_PLANS.designer_unlimited_monthly, from)?.toISOString()).toBe(
      "2026-12-29T15:00:00.000Z",
    );
    expect(paidThroughFor(DESIGNER_ACCESS_PLANS.designer_unlimited_yearly, from)?.toISOString()).toBe(
      "2027-11-29T15:00:00.000Z",
    );
  });

  it("has no paid-through date for the one-time pack", () => {
    expect(paidThroughFor(DESIGNER_ACCESS_PLANS.design_pack_5, NOW)).toBeNull();
  });
});

describe("Stripe checkout for the consumer plans", () => {
  const base = {
    userId: 42,
    customerEmail: "buyer@example.com",
    successUrl: "https://www.cabinetdealz.com/plans?access=success",
    cancelUrl: "https://www.cabinetdealz.com/plans?access=cancelled",
  };

  it("creates the $9.99 pack as a one-time payment without a recurring block", () => {
    const params = buildDesignerAccessCheckoutParams({ ...base, planId: "design_pack_5" });
    expect(params.mode).toBe("payment");
    const line = params.line_items![0] as { price_data: Record<string, unknown> };
    expect(line.price_data.unit_amount).toBe(999);
    expect(line.price_data).not.toHaveProperty("recurring");
    expect(params).not.toHaveProperty("subscription_data");
  });

  it("creates the $169 plan as a monthly subscription", () => {
    const params = buildDesignerAccessCheckoutParams({ ...base, planId: "designer_unlimited_monthly" });
    expect(params.mode).toBe("subscription");
    const line = params.line_items![0] as { price_data: { unit_amount: number; recurring: unknown } };
    expect(line.price_data.unit_amount).toBe(16_900);
    expect(line.price_data.recurring).toEqual({ interval: "month", interval_count: 1 });
    expect(params.subscription_data?.metadata?.purpose).toBe("designer_access");
  });

  it("creates the $1,499 plan as a yearly subscription", () => {
    const params = buildDesignerAccessCheckoutParams({ ...base, planId: "designer_unlimited_yearly" });
    const line = params.line_items![0] as { price_data: { unit_amount: number; recurring: unknown } };
    expect(line.price_data.unit_amount).toBe(149_900);
    expect(line.price_data.recurring).toEqual({ interval: "year", interval_count: 1 });
  });

  it("tags every session so other webhook paths ignore it", () => {
    const metadata = designerAccessMetadata({ userId: 42, planId: "design_pack_5" });
    expect(metadata).toMatchObject({ purpose: "designer_access", user_id: "42", access_plan: "design_pack_5" });
    expect(isDesignerAccessMetadata(metadata)).toBe(true);
    expect(isDesignerAccessMetadata({ purpose: "affiliate_membership" })).toBe(false);
    expect(isDesignerAccessMetadata({ purpose: "designer_subscription" })).toBe(false);
    expect(isDesignerAccessMetadata(undefined)).toBe(false);
  });
});

describe("refusals", () => {
  it("carries a code the router can map to a tRPC error", () => {
    const error = new DesignerAccessError("no_designs_left", "Buy more designs.");
    expect(error.code).toBe("no_designs_left");
    expect(error.name).toBe("DesignerAccessError");
    expect(error).toBeInstanceOf(Error);
  });
});
