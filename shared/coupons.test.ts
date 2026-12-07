import { describe, expect, it } from "vitest";
import {
  couponDiscountForSubtotal,
  couponLifecycleStatus,
  couponValueLabel,
  evaluateCoupon,
  normalizeCouponCode,
  type CouponRule,
} from "./coupons";

const NOW = new Date("2026-12-07T12:00:00Z");

function coupon(overrides: Partial<CouponRule> = {}): CouponRule {
  return {
    id: 1,
    code: "WELCOME10",
    label: "Welcome 10% off",
    discountType: "percent",
    discountBps: 1000,
    discountCents: 0,
    minSubtotalCents: 0,
    maxUses: null,
    timesUsed: 0,
    startsAt: null,
    endsAt: null,
    active: true,
    affiliateId: null,
    ...overrides,
  };
}

describe("coupon code normalization", () => {
  it("uppercases, strips whitespace, and keeps code punctuation", () => {
    expect(normalizeCouponCode("  welcome-10 ")).toBe("WELCOME-10");
    expect(normalizeCouponCode("save $10!")).toBe("SAVE10");
    expect(normalizeCouponCode("ab_cd")).toBe("AB_CD");
    expect(normalizeCouponCode("   ")).toBe("");
  });
});

describe("coupon discount amount", () => {
  it("rounds percent discounts to whole cents", () => {
    expect(couponDiscountForSubtotal({ discountType: "percent", discountBps: 1250, discountCents: 0 }, 19999)).toBe(2500);
    expect(couponDiscountForSubtotal({ discountType: "percent", discountBps: 1000, discountCents: 0 }, 64424)).toBe(6442);
  });

  it("caps every discount at the merchandise subtotal", () => {
    expect(couponDiscountForSubtotal({ discountType: "percent", discountBps: 10_000, discountCents: 0 }, 5000)).toBe(5000);
    expect(couponDiscountForSubtotal({ discountType: "fixed_amount", discountBps: 0, discountCents: 9000 }, 5000)).toBe(5000);
    expect(couponDiscountForSubtotal({ discountType: "fixed_amount", discountBps: 0, discountCents: -100 }, 5000)).toBe(0);
    expect(couponDiscountForSubtotal({ discountType: "percent", discountBps: 1000, discountCents: 0 }, 0)).toBe(0);
  });
});

describe("evaluateCoupon", () => {
  it("applies an active percent coupon to the server subtotal", () => {
    const result = evaluateCoupon(coupon(), { subtotalCents: 10000, now: NOW });
    expect(result).toMatchObject({
      ok: true,
      amountOffCents: 1000,
      label: "Welcome 10% off",
      discountType: "percent",
    });
  });

  it("uses a readable fallback label when the coupon has none", () => {
    const result = evaluateCoupon(coupon({ label: null }), { subtotalCents: 5000, now: NOW });
    expect(result.ok && result.label).toBe("Coupon WELCOME10");
  });

  it("rejects an unknown code, an inactive code, and one outside its window", () => {
    expect(evaluateCoupon(null, { subtotalCents: 1000, now: NOW })).toMatchObject({ ok: false, reason: "invalid_code" });
    expect(evaluateCoupon(coupon({ active: false }), { subtotalCents: 1000, now: NOW }))
      .toMatchObject({ ok: false, reason: "inactive" });
    expect(evaluateCoupon(coupon({ startsAt: "2026-12-08T00:00:00Z" }), { subtotalCents: 1000, now: NOW }))
      .toMatchObject({ ok: false, reason: "not_started" });
    expect(evaluateCoupon(coupon({ endsAt: "2026-12-06T00:00:00Z" }), { subtotalCents: 1000, now: NOW }))
      .toMatchObject({ ok: false, reason: "expired" });
  });

  it("rejects a used-up code and a code for a different store", () => {
    expect(evaluateCoupon(coupon({ maxUses: 2, timesUsed: 2 }), { subtotalCents: 1000, now: NOW }))
      .toMatchObject({ ok: false, reason: "exhausted" });
    expect(evaluateCoupon(coupon({ affiliateId: 7 }), { subtotalCents: 1000, affiliateId: 8, now: NOW }))
      .toMatchObject({ ok: false, reason: "wrong_store" });
    expect(evaluateCoupon(coupon({ affiliateId: 7 }), { subtotalCents: 1000, affiliateId: 7, now: NOW }).ok).toBe(true);
  });

  it("enforces the minimum merchandise subtotal", () => {
    const result = evaluateCoupon(coupon({ minSubtotalCents: 5000 }), { subtotalCents: 4999, now: NOW });
    expect(result).toMatchObject({ ok: false, reason: "minimum_not_met" });
    expect(result.ok ? "" : result.message).toContain("$50.00");
  });

  it("rejects a coupon that takes nothing off this order", () => {
    expect(evaluateCoupon(coupon({ discountType: "fixed_amount", discountBps: 0, discountCents: 0 }), {
      subtotalCents: 1000,
      now: NOW,
    })).toMatchObject({ ok: false, reason: "no_discount" });
  });
});

describe("coupon admin display", () => {
  it("labels the value and lifecycle status", () => {
    expect(couponValueLabel(coupon())).toBe("10% off");
    expect(couponValueLabel(coupon({ discountType: "fixed_amount", discountBps: 0, discountCents: 2500 }))).toBe("$25.00 off");
    expect(couponLifecycleStatus(coupon(), NOW)).toBe("active");
    expect(couponLifecycleStatus(coupon({ active: false }), NOW)).toBe("inactive");
    expect(couponLifecycleStatus(coupon({ maxUses: 1, timesUsed: 1 }), NOW)).toBe("exhausted");
    expect(couponLifecycleStatus(coupon({ startsAt: "2026-12-08T00:00:00Z" }), NOW)).toBe("scheduled");
    expect(couponLifecycleStatus(coupon({ endsAt: "2026-12-06T00:00:00Z" }), NOW)).toBe("expired");
  });
});
